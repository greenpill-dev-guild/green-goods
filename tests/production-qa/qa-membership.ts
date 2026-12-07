import { GuardRefusal, preflight } from "../fixtures/production-qa-guard";
import { loadApproval, QA_APPROVAL_ENV } from "../fixtures/qa-signer";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createPublicClient,
  encodeFunctionData,
  getAddress,
  http,
  parseAbi,
  type Address,
  type Hex,
} from "viem";
import { arbitrum } from "viem/chains";
import release from "../../packages/contracts/deployments/42161-latest.json";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  signInApp,
  signInHub,
  skipTermsWhenAsked,
  type QaCase,
} from "./qa-test";
import { canonicalReceipt } from "./qa-receipt";

export const rpc = createPublicClient({ chain: arbitrum, transport: http() });
export const hats = getAddress(release.hatsModule);
export const hatsAbi = parseAbi([
  "function grantRole(address garden,address account,uint8 role)",
  "function revokeRole(address garden,address account,uint8 role)",
  "function hats() view returns(address)",
  "function protocolGardenersHatId() view returns(uint256)",
  "function isProtocolTeam(address) view returns(bool)",
  "event RoleGranted(address indexed garden,address indexed account,uint8 role)",
  "event RoleRevoked(address indexed garden,address indexed account,uint8 role)",
  "function isGardenerOf(address,address) view returns(bool)",
  "function isFunderOf(address,address) view returns(bool)",
  "function isCommunityOf(address,address) view returns(bool)",
  "function isEvaluatorOf(address,address) view returns(bool)",
  "function isOperatorOf(address,address) view returns(bool)",
  "function isOwnerOf(address,address) view returns(bool)",
]);
export const gardenAbi = parseAbi([
  "function joinGarden()",
  "function openJoining() view returns(bool)",
  "function isGardener(address) view returns(bool)",
  "function isOperator(address) view returns(bool)",
  "function gardenMemberCount() view returns(uint256)",
  "function maxGardeners() view returns(uint256)",
]);
export function membershipTarget() {
  if (
    profile.chainId !== 42161 ||
    !profile.gardenAddress ||
    !profile.gardenName ||
    !identityAddress("gardener") ||
    !identityAddress("steward")
  )
    return blocked("Needs the designated Arbitrum QA garden and both test identities.");
  const garden = getAddress(profile.gardenAddress),
    gardener = getAddress(identityAddress("gardener")!),
    steward = getAddress(identityAddress("steward")!);
  expect(garden).not.toBe(getAddress(release.rootGarden.address));
  expect(steward).not.toBe(gardener);
  return { garden, gardener, steward };
}
export async function flags() {
  const { garden, gardener, steward } = membershipTarget();
  const base = { address: garden, abi: gardenAbi } as const;
  const blockNumber = await rpc.getBlockNumber();
  const [open, member, manager, ownAccess, count, max] = await Promise.all([
    rpc.readContract({ ...base, functionName: "openJoining", blockNumber }),
    rpc.readContract({ ...base, functionName: "isGardener", args: [gardener], blockNumber }),
    rpc.readContract({ ...base, functionName: "isOperator", args: [steward], blockNumber }),
    rpc.readContract({ ...base, functionName: "isOperator", args: [gardener], blockNumber }),
    rpc.readContract({ ...base, functionName: "gardenMemberCount", blockNumber }),
    rpc.readContract({ ...base, functionName: "maxGardeners", blockNumber }),
  ]);
  return { open, member, manager, ownAccess, full: max > 0n && count >= max };
}
export function exactRole(
  account: Address,
  role:
    | "isEvaluatorOf"
    | "isGardenerOf"
    | "isOperatorOf"
    | "isOwnerOf"
    | "isFunderOf"
    | "isCommunityOf",
  blockNumber?: bigint
) {
  return rpc.readContract({
    address: hats,
    abi: hatsAbi,
    functionName: role,
    args: [membershipTarget().garden, account],
    blockNumber,
  });
}
export async function appGarden(qa: QaCase) {
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  await app.goto(new URL("/home/" + membershipTarget().garden, profile.appOrigin).href);
  const header = app.getByTestId("garden-header").filter({ visible: true });
  await expect(header.getByRole("heading", { name: profile.gardenName, exact: true })).toBeVisible({
    timeout: 45000,
  });
  return { app, header };
}
export async function hubMembers(qa: QaCase, item?: string) {
  const hub = await qa.openHub("/");
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  const url = new URL("/community/members", profile.hubOrigin);
  url.searchParams.set("gardenId", membershipTarget().garden);
  if (item) url.searchParams.set("item", item);
  await hub.goto(url.href);
  return hub;
}
export function jobTxs(caseId: string, signer: Address) {
  const ledger = process.env.GREEN_GOODS_QA_LEDGER,
    job = process.env.GREEN_GOODS_QA_JOB;
  if (!job || !ledger) return blocked("Needs the approved job and its persistent claim ledger.");
  const dir = join(
    ledger,
    caseId,
    ["42161", membershipTarget().garden, signer].join("-").toLowerCase()
  );
  if (!existsSync(dir)) return [];
  const hashes: Hex[] = [];
  for (const f of readdirSync(dir).filter((name) => /^claim-\d+\.json$/.test(name))) {
    const claim = JSON.parse(readFileSync(join(dir, f), "utf8"));
    if (claim.jobId !== job || claim.reconciled?.nothingSent === true) continue;
    if (!claim.reconciled?.hash) blocked(caseId + " needs its earlier attempt reconciled.");
    expect(claim.reconciled.hash).toMatch(/^0x[a-f0-9]{64}$/i);
    hashes.push(claim.reconciled.hash);
  }
  return hashes;
}
export async function landed(qa: QaCase, count: number) {
  await expect.poll(() => qa.broadcasts.length, { timeout: 120000 }).toBe(count);
  await qa.confirmBroadcasts();
  const hash = qa.broadcasts[count - 1] as Hex;
  return canonicalReceipt(arbitrum, hash);
}

export function approvedMembershipCycle(
  caseId: "ADM-053" | "ADM-202" | "ADM-215" | "PWA-162",
  needed: number
) {
  const { garden, steward } = membershipTarget();
  const approvalFile = process.env[QA_APPROVAL_ENV];
  if (!approvalFile || !existsSync(approvalFile))
    return blocked(caseId + " needs an approved grant and restoration cycle.");
  const approval = loadApproval(approvalFile);
  let scoped;
  try {
    scoped = preflight(approval, {
      caseId,
      machine: profile.machine,
      origin: profile.hubOrigin,
      chainId: 42161,
      gardenAddress: garden,
      signerAddress: steward,
      signerRole: "steward",
      feeWei: "0",
    });
  } catch (error) {
    if (error instanceof GuardRefusal) return blocked(error.message);
    throw error;
  }
  const ledger = process.env.GREEN_GOODS_QA_LEDGER;
  if (!ledger)
    return blocked(
      "Needs the persistent ledger to verify funding approval covers the role restoration."
    );
  const dir = join(ledger, caseId, ["42161", garden, steward].join("-").toLowerCase());
  const claims = existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => /^claim-\d+\.json$/.test(f))
        .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")))
    : [];
  if (
    claims.some(
      (c) =>
        c.reconciled?.nothingSent !== true && !/^0x[a-f\d]{64}$/i.test(c.reconciled?.hash ?? "")
    )
  )
    blocked(caseId + " needs all earlier claims reconciled before the role cycle.");
  const used = claims.filter((c) => c.approvalId === approval.id && c.reconciled?.hash).length;
  if (scoped.maxBroadcasts - used < needed)
    blocked(
      caseId + " needs remaining capacity for " + needed + " broadcasts, including restoration."
    );
  return scoped;
}

export async function requireStewardSubroles(account: Address) {
  const blockNumber = await rpc.getBlockNumber({ cacheTime: 0 });
  const [evaluator, member] = await Promise.all([
    exactRole(account, "isEvaluatorOf", blockNumber),
    exactRole(account, "isGardenerOf", blockNumber),
  ]);
  if (!evaluator || !member)
    blocked(
      "Needs a QA requester already wearing both Gardener and Evaluator hats so the grant changes only Steward."
    );
}

export async function requireExistingProtocolHat(account: Address) {
  const blockNumber = await rpc.getBlockNumber({ cacheTime: 0 });
  const base = { address: hats, abi: hatsAbi, blockNumber } as const;
  const hatId = await rpc.readContract({ ...base, functionName: "protocolGardenersHatId" });
  if (hatId === 0n) return;
  const registry = await rpc.readContract({ ...base, functionName: "hats" });
  const held = await rpc.readContract({
    address: registry,
    blockNumber,
    abi: parseAbi(["function isWearerOfHat(address,uint256) view returns(bool)"]),
    functionName: "isWearerOfHat",
    args: [account, hatId],
  });
  if (!held) blocked("Needs an established QA account already wearing the protocol Gardener hat.");
}

export async function hasCommitmentRole(account: Address, blockNumber: bigint) {
  const roles = [
    "isGardenerOf",
    "isEvaluatorOf",
    "isOperatorOf",
    "isOwnerOf",
    "isFunderOf",
    "isCommunityOf",
  ] as const;
  return (await Promise.all(roles.map((role) => exactRole(account, role, blockNumber)))).some(
    Boolean
  );
}

export function requireSoleGardenerReset() {
  const { gardener } = membershipTarget();
  const grant = approvedMembershipCycle("PWA-162", 1);
  if (!grant.soleGardenerReset || getAddress(grant.soleGardenerReset.recipient) !== gardener)
    blocked(
      "Needs a separate PWA-162 steward approval for restoring only the named applicant's new Gardener hat."
    );
}

// The current hat must still belong to the QA grant. Check both event kinds including
// events later in the grant block, just before requesting the scoped removal.
export async function requireCurrentGrant(
  account: Address,
  role: number,
  hash: Hex,
  fromBlock: bigint
) {
  const { garden } = membershipTarget();
  const tip = await rpc.getBlockNumber({ cacheTime: 0 });
  if (tip < fromBlock) blocked("Needs a role history reader caught up to the QA grant.");
  for (let end = tip; end >= fromBlock; ) {
    const start = end - fromBlock >= 1999n ? end - 1999n : fromBlock;
    const base = {
      address: hats,
      abi: hatsAbi,
      args: { garden, account },
      fromBlock: start,
      toBlock: end,
      strict: true,
    } as const;
    const [grants, removals] = await Promise.all([
      rpc.getContractEvents({ ...base, eventName: "RoleGranted" }),
      rpc.getContractEvents({ ...base, eventName: "RoleRevoked" }),
    ]);
    const latest = [...grants, ...removals]
      .filter((event) => event.args.role === role)
      .sort((a, b) =>
        a.blockNumber === b.blockNumber
          ? b.logIndex - a.logIndex
          : a.blockNumber > b.blockNumber
            ? -1
            : 1
      )[0];
    if (latest) {
      if (latest.eventName === "RoleGranted" && latest.transactionHash === hash) return;
      break;
    }
    end = start - 1n;
  }
  blocked(
    "The current hat must still be the grant from this QA job. Reconcile any later role changes."
  );
}

export async function requireGardenerReset(allowSoleGardener = false) {
  const { gardener } = membershipTarget();
  await requireExistingProtocolHat(gardener);
  const roles = await Promise.all(
    (["isFunderOf", "isCommunityOf", "isEvaluatorOf"] as const).map((role) =>
      exactRole(gardener, role)
    )
  );
  const state = await flags();
  if (allowSoleGardener && state.manager && !state.ownAccess && !roles.some(Boolean)) {
    requireSoleGardenerReset();
    return;
  }
  approvedMembershipCycle("ADM-053", 1);
  if (!state.manager || state.ownAccess || !roles.some(Boolean))
    blocked(
      "Needs the independent ADM-053 steward and a separate non-management hat retained by the designated QA applicant."
    );
}

// Temporary role grants in the designated QA garden only (Afo, December 6: role grants in the QA
// test garden, restored each run). A grant case gives one QA account one role just before the case
// that needs it; its revoke case removes only that job's grant just after.

/** The roles a temporary grant may give, with their GardenRole index (IHatsModule.sol). */
const GRANTS = {
  gardener: { code: 0, label: "Gardener", check: "isGardenerOf" },
  evaluator: { code: 1, label: "Evaluator", check: "isEvaluatorOf" },
  steward: { code: 2, label: "Steward", check: "isOperatorOf" },
} as const;
type Grant = keyof typeof GRANTS;
const grantAbi = parseAbi([
  "function grantRole(address garden,address account,uint8 role)",
  "function grantRoles(address garden,address[] accounts,uint8[] roles)",
  "function revokeRole(address garden,address account,uint8 role)",
]);
const MANAGEMENT = ["isGardenerOf", "isEvaluatorOf", "isOperatorOf", "isOwnerOf"] as const;

/**
 * Gives `account` the QA garden's `role` from the Hub's Add Members dialog. A Gardener or Evaluator
 * grant refuses unless the account holds no QA garden role; a Steward grant refuses unless the
 * account holds neither Steward nor Owner. The preview stages it to its enabled Add button and sends nothing.
 */
export async function grantQaRole(
  qa: QaCase,
  account: Address,
  role: Grant,
  mode: "preview" | "write"
) {
  const { garden } = membershipTarget();
  const { code, label, check } = GRANTS[role];
  const held = await Promise.all(MANAGEMENT.map((name) => exactRole(account, name)));
  if (role === "steward" ? held[2] || held[3] : held.some(Boolean))
    blocked(`The account already holds a QA garden role that rules out this ${label} grant.`);
  const hub = await hubMembers(qa, "add-member");
  const dialog = hub.getByRole("dialog", { name: "Add Members", exact: true });
  await dialog.getByLabel("Role", { exact: true }).selectOption(role);
  await dialog.getByLabel(/Ethereum Address or ENS Name/i).fill(account);
  await dialog.getByRole("button", { name: /^(Add to list|Add)$/ }).click();
  await expect(
    dialog.getByRole("group", { name: "Members to add" }).getByRole("listitem")
  ).toHaveCount(1);
  const add = dialog.getByRole("button", { name: `Add 1 ${label}`, exact: true });
  await expect(add).toBeEnabled();
  if (mode === "preview") return;
  const calls = [
    encodeFunctionData({ abi: grantAbi, functionName: "grantRole", args: [garden, account, code] }),
    encodeFunctionData({
      abi: grantAbi,
      functionName: "grantRoles",
      args: [garden, [account], [code]],
    }),
  ];
  await qa.authorizeWrite(hub, garden, {
    contracts: [hats],
    requests: [],
    acceptsCall: (data) => qa.broadcasts.length === 0 && calls.includes(data),
  });
  await add.click();
  await landed(qa, 1);
  expect(await exactRole(account, check), `the account holds the ${label} role`).toBe(true);
}

/**
 * Removes the QA garden `role` that this job's `grantCaseId` gave `account`, from the Hub's Manage
 * Roles. A role held before this job stays: without that grant's receipt the case is Blocked.
 */
export async function revokeQaRole(qa: QaCase, account: Address, role: Grant, grantCaseId: string) {
  const { garden, steward } = membershipTarget();
  const { code, label, check } = GRANTS[role];
  if (!(await exactRole(account, check)))
    blocked(`The account holds no ${label} role in the QA garden; nothing to remove.`);
  if (!jobTxs(grantCaseId, steward).length)
    blocked(`Needs this job's ${grantCaseId} receipt; a role held before this job stays.`);
  const hub = await hubMembers(qa, "manage-members");
  const row = hub
    .locator('[data-component="ManageRolesPersonRow"]')
    .filter({ has: hub.locator('[title$="' + account + '" i]') });
  const chip = row.getByRole("checkbox", { name: new RegExp(`^Remove ${label} from `) });
  // The roster reads a new role back from the index, which can lag the grant.
  await expect(async () => {
    await hub.reload();
    await expect(chip).toHaveCount(1, { timeout: 20_000 });
  }).toPass({ timeout: 180_000, intervals: [10_000] });
  await chip.check();
  await hub.getByRole("button", { name: "Review Removal", exact: true }).click();
  const remove = hub
    .getByRole("dialog")
    .getByRole("button", { name: "Remove 1 Role", exact: true });
  await expect(remove).toBeEnabled();
  const data: Hex = encodeFunctionData({
    abi: grantAbi,
    functionName: "revokeRole",
    args: [garden, account, code],
  });
  await qa.authorizeWrite(hub, garden, {
    contracts: [hats],
    requests: [],
    acceptsCall: (call) => qa.broadcasts.length === 0 && call === data,
  });
  await remove.click();
  await landed(qa, 1);
  expect(await exactRole(account, check), `the ${label} role is gone again`).toBe(false);
  if (role !== "steward") {
    const left = await Promise.all(MANAGEMENT.map((name) => exactRole(account, name)));
    expect(left.some(Boolean), "the account is a non-member again").toBe(false);
  }
}
