// ADM-084's preview, read-only. The garden-beneficiary payout ADM-084 prepares exists only in the
// protocol pool: a Garden claim needs the protocol pool (CreationChecksLib), only a Garden-claim
// Request makes a garden-beneficiary plan (Settlement PlanLib), and that plan's payer is the
// protocol root garden. Preparing it (prepareGardenBeneficiaryPayout) needs a steward or owner of
// the payer, a finalized plan with no prepared payout, an unpaused settlement module and active
// settlement accounts for the payer and the beneficiary garden; it queues one disbursement record
// and moves no tokens.
//
// As the QA steward, this reads those conditions on chain, finds such a plan in the indexer, opens
// its settlement section in the Hub and reads Prepare Garden Payout's review, then cancels. Nothing
// is signed or sent. With no plan to prepare it is Blocked, naming what the protocol pool holds.
import type { Page } from "@playwright/test";
import { createPublicClient, getAddress, http, parseAbi, type Address } from "viem";
import { arbitrum } from "viem/chains";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import { formatTokenAmount } from "../../packages/shared/src/utils/blockchain/vaults";
import { deployedIndexer, query } from "./qa-indexer";
import { blocked, expect, identityAddress, profile, signInHub, test } from "./qa-test";

test.use({ identity: "steward" });

const rpc = createPublicClient({ chain: arbitrum, transport: http() });
const reads = parseAbi([
  "function rootGarden() view returns (address)",
  "function isStewardOf(address garden, address account) view returns (bool)",
  "function isOwnerOf(address garden, address account) view returns (bool)",
  "function paused() view returns (bool)",
  "function settlementAccountOf(address garden) view returns ((uint64 chainId,address account,bool active,address[3] recoveryOwners,address rolesModifier,bytes32 roleKey,bytes32 allowanceKey,bytes32 permissionsConfigHash,bytes32 recoveryConfigHash,uint8 recoveryThreshold))",
]);

interface Plan {
  payoutPlanId: string;
  commitmentId: string;
  finalized: boolean;
  status: string;
  beneficiaryGarden: string | null;
  beneficiaryRecipient: string | null;
  beneficiaryAmount: string;
  beneficiaryDisbursementId: string | null;
}

const unprepared = (plan: Plan) =>
  plan.finalized &&
  BigInt(plan.beneficiaryAmount) > 0n &&
  (!plan.beneficiaryDisbursementId || BigInt(plan.beneficiaryDisbursementId) === 0n);

function note(type: string, value: unknown) {
  test.info().annotations.push({
    type,
    description: typeof value === "string" ? value : JSON.stringify(value),
  });
}

async function protocolPlans(site: Page, root: Address) {
  const endpoint = await deployedIndexer(site);
  const { CommitmentPayoutPlan: plans } = await query<{ CommitmentPayoutPlan: Plan[] }>(
    site,
    endpoint,
    `query($g:String!){
      CommitmentPayoutPlan(where:{chainId:{_eq:42161},payerGarden:{_ilike:$g},payoutKind:{_eq:GARDEN_BENEFICIARY}},
        order_by:{payoutPlanId:asc}){
        payoutPlanId commitmentId finalized status beneficiaryGarden beneficiaryRecipient
        beneficiaryAmount beneficiaryDisbursementId
      }}`,
    { g: root }
  );
  // ADM-118's candidates in the protocol pool: kept Garden-claim Requests with a positive Celo
  // reward and no plan yet.
  const { Commitment: unplanned } = await query<{ Commitment: { commitmentId: string }[] }>(
    site,
    endpoint,
    `query($g:String!){
      Commitment(where:{chainId:{_eq:42161},payerGarden:{_ilike:$g},state:{_eq:FULFILLED},
        counterpartyKind:{_eq:GARDEN},considerationRail:{_eq:CELO_SETTLEMENT},considerationAmount:{_gt:"0"},
        _or:[{payoutPlanId:{_is_null:true}},{payoutPlanId:{_eq:"0"}}]},order_by:{commitmentId:asc}){
        commitmentId
      }}`,
    { g: root }
  );
  return { plans, unplanned };
}

test("QA-PREVIEW-ADM-084 Find a protocol-pool garden-beneficiary plan the QA steward can prepare, and read Prepare Garden Payout's review without sending", async ({
  qa,
}) => {
  test.setTimeout(240_000);
  const steward = identityAddress("steward");
  if (!steward || profile.chainId !== arbitrum.id) blocked("Needs the Arbitrum QA steward.");
  const pooling = getAddress(deployment.commitmentPoolingModule);
  const hats = getAddress(deployment.hatsModule);
  const settlement = getAddress(deployment.settlementModule);
  const blockNumber = await rpc.getBlockNumber();
  const at = { blockNumber, abi: reads } as const;
  const root = await rpc.readContract({ ...at, address: pooling, functionName: "rootGarden" });
  const [isSteward, isOwner, paused, payerAccount] = await Promise.all([
    rpc.readContract({
      ...at,
      address: hats,
      functionName: "isStewardOf",
      args: [root, getAddress(steward)],
    }),
    rpc.readContract({
      ...at,
      address: hats,
      functionName: "isOwnerOf",
      args: [root, getAddress(steward)],
    }),
    rpc.readContract({ ...at, address: settlement, functionName: "paused" }),
    rpc.readContract({
      ...at,
      address: settlement,
      functionName: "settlementAccountOf",
      args: [root],
    }),
  ]);
  note("protocol garden", {
    block: String(blockNumber),
    stewardOrOwner: isSteward || isOwner,
    modulePaused: paused,
    payerAccountActive: payerAccount.active,
  });
  if (!isSteward && !isOwner)
    blocked(
      `The QA steward is neither steward nor owner of the protocol root garden at block ${blockNumber}.`
    );

  const site = await qa.openSite("/fund");
  const { plans, unplanned } = await protocolPlans(site, root);
  const target = plans.find(unprepared);
  note("protocol pool plans", {
    gardenBeneficiaryPlans: plans.length,
    drafts: plans.filter((plan) => !plan.finalized).length,
    prepared: plans.filter((plan) => plan.finalized && !unprepared(plan)).length,
    finalizedUnprepared: plans.filter(unprepared).length,
    keptRequestsWithoutPlan: unplanned.length,
  });
  if (!target)
    blocked(
      `The protocol pool has ${plans.length} garden-beneficiary plans (${plans.filter((plan) => !plan.finalized).length} drafts) and none finalized with its payout unprepared; ${unplanned.length} kept Garden-claim Requests with a Celo reward have no plan yet. ADM-084 needs ADM-118 then ADM-119 on one of them first.`
    );
  note("target", { payoutPlanId: target.payoutPlanId, commitmentId: target.commitmentId });
  if (paused) blocked("The settlement module is paused, so no payout can be prepared.");
  if (!payerAccount.active)
    blocked("The protocol root garden's Celo settlement account is not active.");
  if (target.beneficiaryGarden) {
    const beneficiaryAccount = await rpc.readContract({
      ...at,
      address: settlement,
      functionName: "settlementAccountOf",
      args: [getAddress(target.beneficiaryGarden)],
    });
    note("beneficiary account active", beneficiaryAccount.active);
    if (!beneficiaryAccount.active)
      blocked("The beneficiary garden's Celo settlement account is not active.");
  }

  // The Hub: the commitment's settlement section, Prepare Garden Payout… and its review.
  const hub = await qa.openHub();
  await signInHub(hub);
  await hub.goto(
    new URL(`/garden/pool/${BigInt(target.commitmentId)}?gardenId=${root}`, profile.hubOrigin).href
  );
  const panel = hub.locator('[data-component="CommitmentSettlement"]');
  await expect(panel, "the commitment's settlement section").toBeVisible({ timeout: 45_000 });
  const prepare = panel.getByRole("button", { name: /^prepare garden payout/i });
  const reason = panel.getByTestId("settlement-blockers");
  await expect(prepare.or(reason).first()).toBeVisible({ timeout: 45_000 });
  if (!(await prepare.isVisible())) blocked(await reason.innerText());
  await expect(
    panel.getByRole("button", { name: /^prepare payout for /i }),
    "a garden-beneficiary plan offers no contributor action"
  ).toHaveCount(0);
  await prepare.click();
  const review = hub.getByRole("alertdialog", { name: /review before sending/i });
  await expect(review).toBeVisible();
  await expect(review).toContainText(/one transaction/i);
  await expect(review).toContainText(
    `${formatTokenAmount(BigInt(target.beneficiaryAmount), 18, 2, "en-US", true)} G$`
  );
  if (target.beneficiaryRecipient)
    await expect(review).toContainText(
      new RegExp(
        `${target.beneficiaryRecipient.slice(0, 6)}…${target.beneficiaryRecipient.slice(-4)}`,
        "i"
      )
    );
  await expect(review.getByRole("button", { name: "Send Transaction" })).toBeEnabled();
  await review.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(review).toBeHidden();
  expect(qa.writes, "nothing was sent").toHaveLength(0);
});
