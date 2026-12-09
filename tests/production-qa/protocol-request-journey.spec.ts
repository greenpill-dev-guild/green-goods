import type { Page } from "@playwright/test";
import {
  createPublicClient,
  decodeAbiParameters,
  getAddress,
  http,
  parseAbi,
  parseAbiParameters,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import { arbitrum } from "viem/chains";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import { formatTokenAmount } from "../../packages/shared/src/utils/blockchain/vaults";
import { deployedIndexer, query } from "./qa-indexer";
import { blocked, expect, identityAddress, profile, signInApp, signInHub, test } from "./qa-test";

// These read-only witnesses use QA check names. An indexed record cannot certify that Scout
// performed a catalog write in the current run. Use one named Request for a current-cycle check.
const rpc = createPublicClient({ chain: arbitrum, transport: http() });
const root = getAddress(deployment.rootGarden.address);
const settlement = getAddress(deployment.settlementModule);
const abi = parseAbi([
  "function settlementAccountOf(address garden) view returns ((uint64 chainId,address account,bool active,address[3] recoveryOwners,address rolesModifier,bytes32 roleKey,bytes32 allowanceKey,bytes32 permissionsConfigHash,bytes32 recoveryConfigHash,uint8 recoveryThreshold))",
  "function rootGarden() view returns (address)",
  "function isOperator(address account) view returns (bool)",
  "function isOwner(address account) view returns (bool)",
  "function payoutPlanOfCommitment(uint256 id) view returns (uint256)",
  "function getAttestation(bytes32 uid) view returns ((bytes32 uid,bytes32 schema,uint64 time,uint64 expirationTime,uint64 revocationTime,bytes32 refUID,address recipient,address attester,bool revocable,bytes data))",
]);

function garden() {
  if (profile.chainId !== arbitrum.id || !profile.gardenAddress)
    blocked("Needs the designated Arbitrum QA garden.");
  return getAddress(profile.gardenAddress);
}

async function accounts() {
  const blockNumber = await rpc.getBlockNumber();
  const [payer, beneficiary] = await Promise.all(
    [root, garden()].map((address) =>
      rpc.readContract({
        address: settlement,
        abi,
        functionName: "settlementAccountOf",
        args: [address],
        blockNumber,
      })
    )
  );
  return { payer, beneficiary, blockNumber };
}

function observed(value: string) {
  test.info().annotations.push({ type: "observed", description: value });
}

interface RequestRecord {
  commitmentId: string;
  poolId: string;
  cycleId: string | null;
  creator: Address;
  payerGarden: Address;
  providerGarden: Address | null;
  leadProvider: Address | null;
  counterparty: Address | null;
  counterpartyKind: string | null;
  state: string;
  direction: string;
  commitmentType: string;
  claimType: string;
  claimMode: string;
  considerationRail: string;
  considerationAmount: string;
  targetUnits: string;
  fulfilledBy: Address | null;
  readyOverridden: boolean;
}
const fields = `commitmentId poolId cycleId creator payerGarden providerGarden leadProvider counterparty counterpartyKind state
  direction commitmentType claimType claimMode considerationRail considerationAmount targetUnits fulfilledBy readyOverridden`;
type Claim = {
  claimant: Address;
  requestedBy: Address;
  state: string;
  claimType: string;
  gardenContext: Address;
  requestedAt: number;
  resolvedAt: number | null;
};

async function claims(page: Page, endpoint: string, id: string) {
  return (
    await query<{ CommitmentClaimRequest: Claim[] }>(
      page,
      endpoint,
      `query($id:numeric!,$g:String!){
    CommitmentClaimRequest(where:{chainId:{_eq:42161},commitmentId:{_eq:$id},claimant:{_ilike:$g},requestSeen:{_eq:true}}){
      claimant requestedBy state claimType gardenContext requestedAt resolvedAt}}`,
      { id, g: garden() }
    )
  ).CommitmentClaimRequest;
}

async function selectRequest(page: Page, endpoint: string) {
  const pinned = process.env.GREEN_GOODS_QA_RELAY_REQUEST_ID;
  if (pinned !== undefined) {
    if (!/^[1-9]\d*$/.test(pinned))
      throw new Error("GREEN_GOODS_QA_RELAY_REQUEST_ID must be a positive decimal commitment ID");
    const { Commitment } = await query<{ Commitment: RequestRecord[] }>(
      page,
      endpoint,
      `query($id:numeric!){Commitment(where:{chainId:{_eq:42161},commitmentId:{_eq:$id},creationSeen:{_eq:true}}){${fields}}}`,
      { id: pinned }
    );
    if (!Commitment.length)
      blocked("The pinned Request has no indexed creation record on this deployment.");
    expect(Commitment).toHaveLength(1);
    return Commitment[0];
  }
  // An unclaimed public Request has no evidence connecting it to this QA garden. Walk the
  // garden's own claim history so an unrelated Request never supplies a downstream handoff.
  const { CommitmentCycle: cycles } = await query<{ CommitmentCycle: { cycleId: string }[] }>(
    page,
    endpoint,
    `query($root:String!){CommitmentCycle(where:{chainId:{_eq:42161},garden:{_ilike:$root},seedSeen:{_eq:true},state:{_eq:OPEN}}){cycleId}}`,
    { root }
  );
  if (!cycles.length) blocked("ADM-139 needs an open protocol cycle for its Garden-work Request.");
  const openCycleIds = cycles.map((cycle) => cycle.cycleId);
  let after = "";
  for (;;) {
    const { CommitmentClaimRequest: rows } = await query<{
      CommitmentClaimRequest: { id: string; commitmentId: string }[];
    }>(
      page,
      endpoint,
      `query($g:String!,$after:String!){
      CommitmentClaimRequest(where:{id:{_gt:$after},chainId:{_eq:42161},claimant:{_ilike:$g},requestSeen:{_eq:true},state:{_in:[PENDING,ACCEPTED]}},order_by:{id:asc},limit:100){id commitmentId}}`,
      { g: garden(), after }
    );
    if (!rows.length) break;
    const {
      Commitment: [request],
    } = await query<{ Commitment: RequestRecord[] }>(
      page,
      endpoint,
      `query($ids:[numeric!]!,$root:String!,$cycles:[numeric!]!){Commitment(where:{chainId:{_eq:42161},commitmentId:{_in:$ids},cycleId:{_in:$cycles},
        creationSeen:{_eq:true},payerGarden:{_ilike:$root},direction:{_eq:REQUEST},commitmentType:{_eq:DOMAIN_IMPACT},
        claimMode:{_eq:APPROVAL_GATED},claimType:{_eq:GARDEN},considerationRail:{_eq:CELO_SETTLEMENT}},
        order_by:{commitmentId:desc},limit:1){${fields}}}`,
      { ids: rows.map((row) => row.commitmentId), root, cycles: openCycleIds }
    );
    if (request) return request;
    after = rows[rows.length - 1].id;
  }
  return blocked(
    "Needs the ID of a current-cycle protocol Garden-work Request or an existing matching institutional claim for the QA garden."
  );
}

test.describe("Signed-out service relay prerequisites", () => {
  test.use({ identity: "visitor" });
  test("QA-RELAY-POOLS Locate the protocol and delivering garden pools", async ({ qa }) => {
    const endpointPage = await qa.openSite("/fund");
    const endpoint = await deployedIndexer(endpointPage);
    const chainRoot = await rpc.readContract({
      address: getAddress(deployment.commitmentPoolingModule),
      abi,
      functionName: "rootGarden",
    });
    expect(getAddress(chainRoot)).toBe(root);
    expect(garden()).not.toBe(root);
    const { CommitmentPool: pools } = await query<{
      CommitmentPool: {
        poolId: string;
        garden: Address;
        state: string;
        poolType: string;
        openSeasonCycleId: string | null;
        openCampaignIds: string[];
      }[];
    }>(
      endpointPage,
      endpoint,
      `query($r:String!,$g:String!){
      CommitmentPool(where:{chainId:{_eq:42161},registrationSeen:{_eq:true},_or:[{garden:{_ilike:$r}},{garden:{_ilike:$g}}]}){poolId garden state poolType openSeasonCycleId openCampaignIds}}`,
      { r: root, g: garden() }
    );
    const protocol = pools.find((p) => getAddress(p.garden) === root);
    const provider = pools.find((p) => getAddress(p.garden) === garden());
    if (!protocol || !provider)
      blocked("Both protocol and delivering garden need registered pools.");
    expect(protocol.poolType).toBe("PROTOCOL");
    expect(provider.poolType).toBe("GARDEN");
    expect(provider.poolId).not.toBe(protocol.poolId);
    observed(
      `Protocol pool ${protocol.poolId} and delivering pool ${provider.poolId}: ${protocol.state}, ${provider.state}.`
    );
    if (
      protocol.state !== "OPEN" ||
      (!Number(protocol.openSeasonCycleId) && !protocol.openCampaignIds.length)
    )
      blocked("ADM-139 needs an open cycle in the open protocol pool.");
  });
  test("QA-RELAY-SAFES Verify the earned payout's protocol payer and garden beneficiary bindings", async ({
    qa,
  }) => {
    const page = await qa.openSite("/fund");
    const endpoint = await deployedIndexer(page);
    const { payer, beneficiary, blockNumber } = await accounts();
    const { SettlementAccount: records } = await query<{
      SettlementAccount: {
        garden: Address;
        account: Address;
        active: boolean;
        accountChainId: string;
      }[];
    }>(
      page,
      endpoint,
      `query($r:String!,$g:String!){SettlementAccount(where:{chainId:{_eq:42161},_or:[{garden:{_ilike:$r}},{garden:{_ilike:$g}}]}){garden account active accountChainId}}`,
      { r: root, g: garden() }
    );
    for (const [address, binding] of [
      [root, payer],
      [garden(), beneficiary],
    ] as const) {
      if (!binding.active || binding.account === zeroAddress)
        blocked(
          "The protocol payer and delivering garden each need an active Celo settlement account."
        );
      expect(binding.chainId).toBe(42220n);
      const row = records.find((r) => getAddress(r.garden) === address);
      expect(row?.active).toBe(true);
      expect(row?.accountChainId).toBe("42220");
      expect(getAddress(row!.account)).toBe(getAddress(binding.account));
    }
    expect(payer.account).not.toBe(beneficiary.account);
    observed(
      "Both indexed Celo accounts match the distinct active on-chain bindings at Arbitrum block " +
        blockNumber
    );
  });
});

test("QA-RELAY-DISCOVERY Open the protocol garden's Requests in the installed App", async ({
  qa,
}) => {
  const app = await qa.openApp();
  await signInApp(app);
  await app.goto(new URL("/home/" + root.toLowerCase(), profile.appOrigin).href);
  const header = app.getByTestId("garden-header").filter({ visible: true });
  const tab = header.getByTestId("tab-pool");
  await tab.click({ timeout: 30_000 });
  await expect(tab).toHaveAttribute("aria-current", "true");
  const kind = app.getByRole("combobox", { name: "Kind" });
  await kind.selectOption("REQUEST");
  await expect(kind).toHaveValue("REQUEST");
  expect(new URL(app.url()).pathname.toLowerCase()).toContain(root.toLowerCase());
});

test("QA-RELAY-REQUEST Trace one protocol Request to its earned garden payout preview", async ({
  qa,
}) => {
  const site = await qa.openSite("/fund");
  const endpoint = await deployedIndexer(site);
  const request = await selectRequest(site, endpoint);
  const id = request.commitmentId;
  if (!request.cycleId || request.cycleId === "0")
    blocked("ADM-139 needs a protocol Garden-work Request attached to an open cycle.");
  expect(request).toMatchObject({
    direction: "REQUEST",
    commitmentType: "DOMAIN_IMPACT",
    claimMode: "APPROVAL_GATED",
    claimType: "GARDEN",
    considerationRail: "CELO_SETTLEMENT",
  });
  expect(getAddress(request.payerGarden)).toBe(root);
  expect(BigInt(request.considerationAmount)).toBeGreaterThan(0n);
  expect(BigInt(request.targetUnits)).toBeGreaterThan(0n);
  const {
    CommitmentPool: pool,
    CommitmentCycle: cycle,
    CommitmentRequirement: requirements,
  } = await query<{
    CommitmentPool: { garden: Address; poolType: string }[];
    CommitmentCycle: { poolId: string; state: string }[];
    CommitmentRequirement: { actionUID: string; requiredCount: number; approvedCount: number }[];
  }>(
    site,
    endpoint,
    `query($id:numeric!,$pool:numeric!,$cycle:numeric!){
    CommitmentPool(where:{chainId:{_eq:42161},poolId:{_eq:$pool}}){garden poolType}
    CommitmentCycle(where:{chainId:{_eq:42161},cycleId:{_eq:$cycle}}){poolId state}
    CommitmentRequirement(where:{chainId:{_eq:42161},commitmentId:{_eq:$id},creationSeen:{_eq:true}}){actionUID requiredCount approvedCount}}`,
    { id, pool: request.poolId, cycle: request.cycleId }
  );
  expect(pool).toHaveLength(1);
  expect(pool[0].poolType).toBe("PROTOCOL");
  expect(getAddress(pool[0].garden)).toBe(root);
  if (!cycle.length) blocked("ADM-139 needs an indexed cycle for the protocol Request.");
  expect(cycle).toHaveLength(1);
  expect(cycle[0].poolId).toBe(request.poolId);
  if (cycle[0].state !== "OPEN")
    blocked(
      "ADM-139 needs a Request in an open protocol cycle. Current cycle state: " + cycle[0].state
    );
  expect(requirements).toHaveLength(1);
  expect(requirements[0].requiredCount).toBeGreaterThan(0);
  observed("ADM-139: located protocol Request " + id + " with one Garden work action row.");
  const [claim] = await claims(site, endpoint, id);
  if (!claim)
    blocked("PWA-047 needs an existing claim from the designated garden on this Request.");
  expect(claim.claimType).toBe("GARDEN");
  expect(getAddress(claim.gardenContext)).toBe(garden());
  expect(claim.requestedAt).toBeGreaterThan(0);
  observed("PWA-047: found the institutional claim on the same Request.");
  if (claim.state !== "ACCEPTED")
    blocked(
      "ADM-040 needs an accepted institutional claim on this Request. Current claim state: " +
        claim.state
    );
  expect(request.counterpartyKind).toBe("GARDEN");
  expect(getAddress(request.counterparty!)).toBe(garden());
  expect(getAddress(request.providerGarden!)).toBe(garden());
  expect(getAddress(request.leadProvider!)).toBe(getAddress(claim.requestedBy));
  observed("ADM-040: the garden is the accepted provider and its claimant is the lead.");
  const { CommitmentWorkAttribution: links, CommitmentContributor: roster } = await query<{
    CommitmentWorkAttribution: {
      workUID: Hex;
      contributor: Address;
      requirementIndex: number;
      latestDecisionUID: Hex | null;
      creditActive: boolean;
    }[];
    CommitmentContributor: { contributor: Address }[];
  }>(
    site,
    endpoint,
    `query($id:numeric!){
    CommitmentWorkAttribution(where:{chainId:{_eq:42161},commitmentId:{_eq:$id},linked:{_eq:true},linkSeen:{_eq:true}}){workUID contributor requirementIndex latestDecisionUID creditActive}
    CommitmentContributor(where:{chainId:{_eq:42161},commitmentId:{_eq:$id},active:{_eq:true}}){contributor}}`,
    { id }
  );
  const work = links.filter(
    (l) => getAddress(l.contributor) === getAddress(claim.requestedBy) && l.requirementIndex === 0
  );
  if (!work.length)
    blocked("PWA-048 needs the garden lead's Work linked to this Request and its action.");
  const link = work.find((l) => l.creditActive) ?? work[0];
  const blockNumber = await rpc.getBlockNumber();
  const attestation = (uid: Hex) =>
    rpc.readContract({
      address: getAddress(deployment.eas.address),
      abi,
      functionName: "getAttestation",
      args: [uid],
      blockNumber,
    });
  const submission = await attestation(link.workUID);
  expect(submission.uid).toBe(link.workUID);
  expect(submission.schema).toBe(deployment.schemas.workSchemaUID);
  expect(getAddress(submission.recipient)).toBe(garden());
  expect(getAddress(submission.attester)).toBe(getAddress(claim.requestedBy));
  const [action, , , metadata, media] = decodeAbiParameters(
    parseAbiParameters("uint256,string,string,string,string[]"),
    submission.data
  );
  expect(action).toBe(BigInt(requirements[0].actionUID));
  expect(Boolean(metadata.trim() || media.some((m) => m.trim()))).toBe(true);
  observed("PWA-048: linked evidence matches the lead, provider and action.");
  if (!link.latestDecisionUID || !link.creditActive)
    blocked("ADM-041 needs the lead's linked Work independently approved.");
  const approval = await attestation(link.latestDecisionUID);
  const [reviewedAction, reviewedWork, approved] = decodeAbiParameters(
    parseAbiParameters("uint256,bytes32,bool,string,uint8,uint8,string"),
    approval.data
  );
  expect(approval.schema).toBe(deployment.schemas.workApprovalSchemaUID);
  expect(getAddress(approval.recipient)).toBe(garden());
  expect(approval.uid).toBe(link.latestDecisionUID);
  expect(reviewedWork).toBe(link.workUID);
  expect(reviewedAction).toBe(action);
  expect(approved).toBe(true);
  expect(getAddress(approval.attester)).not.toBe(getAddress(submission.attester));
  expect(roster.map((r) => getAddress(r.contributor))).not.toContain(getAddress(approval.attester));
  observed("ADM-041: the independent review credits the original Work.");
  if (request.state !== "FULFILLED")
    blocked("ADM-042 needs creator confirmation on this Request. Current state: " + request.state);
  expect(request.readyOverridden).toBe(false);
  expect(requirements[0].approvedCount).toBeGreaterThanOrEqual(requirements[0].requiredCount);
  expect(getAddress(request.fulfilledBy!)).toBe(getAddress(request.creator));
  observed("ADM-042: the creator confirmed after the linked Work satisfied its requirement.");
  const { payer, beneficiary } = await accounts();
  if (!payer.active || !beneficiary.active)
    blocked("ADM-043 needs active payer and beneficiary settlement accounts.");
  const plan = await rpc.readContract({
    address: settlement,
    abi,
    functionName: "payoutPlanOfCommitment",
    args: [BigInt(id)],
  });
  if (plan !== 0n)
    blocked(
      "The create-plan preview needs a fulfilled Request that has not already acquired a payout plan."
    );
  const viewer = identityAddress(qa.identity);
  if (!viewer) blocked("The Hub preview needs a configured protocol steward.");
  const viewerRole = { address: root, abi, args: [getAddress(viewer)] } as const;
  const [operator, owner] = await Promise.all([
    rpc.readContract({ ...viewerRole, functionName: "isOperator" }),
    rpc.readContract({ ...viewerRole, functionName: "isOwner" }),
  ]);
  if (!operator && !owner)
    blocked("The earned plan preview needs an existing protocol garden steward or owner.");
  const hub = await qa.openHub();
  await signInHub(hub);
  await hub.goto(new URL(`/garden/pool/${id}?gardenId=${root}`, profile.hubOrigin).href);
  const panel = hub.locator('[data-component="CommitmentSettlement"]');
  await expect(panel).toBeVisible({ timeout: 30_000 });
  const create = panel.getByRole("button", { name: /^create payout plan/i });
  await expect(create).toBeEnabled();
  await create.click();
  const dialog = hub.getByRole("alertdialog", { name: "Review Before Sending" });
  const short = (a: string) => a.slice(0, 6) + "…" + a.slice(-4);
  await expect(dialog).toContainText(
    formatTokenAmount(BigInt(request.considerationAmount), 18, 2, "en-US", true) + " G$"
  );
  await expect(dialog).toContainText(
    new RegExp("from " + short(payer.account) + " to " + short(beneficiary.account), "i")
  );
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(qa.broadcasts).toEqual([]);
});
