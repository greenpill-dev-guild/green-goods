import { GuardRefusal, preflight } from "../fixtures/production-qa-guard";
import { loadApproval, QA_APPROVAL_ENV } from "../fixtures/qa-signer";
import { gatePreviewVerdict, untilIndexed } from "../fixtures/qa-write-safety";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Locator, Page } from "@playwright/test";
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
import en from "../../packages/shared/src/i18n/en.json";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  signInApp,
  signInHub,
  skipTermsWhenAsked,
  test,
  type QaCase,
} from "./qa-test";
import { canonicalReceipt } from "./qa-receipt";

export const rpc = createPublicClient({ chain: arbitrum, transport: http() });
export const hats = getAddress(release.hatsModule);
export const hatsAbi = parseAbi([
  "function grantRole(address garden,address account,uint8 role)",
  "function grantRoles(address garden,address[] accounts,uint8[] roles)",
  "function revokeRole(address garden,address account,uint8 role)",
  "function leaveGarden(address garden)",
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

/**
 * The approval entry for `caseId` and its signer, checked before a case starts a role change it
 * must later undo, so the change never lands without capacity left for its restoration. The
 * steward signs in the Hub by default; the gardener's Leave Garden signs in the App.
 */
export function approvedMembershipCycle(
  caseId: string,
  needed: number,
  signer: "steward" | "gardener" = "steward"
) {
  const { garden } = membershipTarget();
  const signerAddress = membershipTarget()[signer];
  const approvalFile = process.env[QA_APPROVAL_ENV];
  if (!approvalFile || !existsSync(approvalFile))
    return blocked(caseId + " needs an approved grant and restoration cycle.");
  const approval = loadApproval(approvalFile);
  let scoped;
  try {
    scoped = preflight(approval, {
      caseId,
      machine: profile.machine,
      origin: signer === "steward" ? profile.hubOrigin : profile.appOrigin,
      chainId: 42161,
      gardenAddress: garden,
      signerAddress,
      signerRole: signer,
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
  const dir = join(ledger, caseId, ["42161", garden, signerAddress].join("-").toLowerCase());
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
  return { ...scoped, remaining: scoped.maxBroadcasts - used };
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

/** A writing step runs only after its read-only preview passed in this job. */
export function previewPassed(preview: string) {
  const decision = gatePreviewVerdict(preview, profile.evidenceDir);
  if (!decision.passed) blocked(decision.reason ?? preview + " did not pass in this job");
}

/**
 * Checks a role chip as a person does: the checkbox is visually hidden inside its chip label
 * (RoleCheckChip), which takes the click.
 */
export async function checkChip(chip: Locator) {
  await chip.locator("xpath=ancestor::label[1]").click();
  await expect(chip).toBeChecked();
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ─── Each QA account's roles, recorded before a case and restored after it ───────────────────

/** The garden roles in the Hats module's GardenRole order (Gardener is 0). */
const GARDEN_ROLES = [
  { name: "Gardener", check: "isGardenerOf", option: "gardener" },
  { name: "Evaluator", check: "isEvaluatorOf", option: "evaluator" },
  { name: "Steward", check: "isOperatorOf", option: "steward" },
  { name: "Owner", check: "isOwnerOf", option: "owner" },
  { name: "Funder", check: "isFunderOf", option: "funder" },
  { name: "Community", check: "isCommunityOf", option: "community" },
] as const;
export type RoleName = (typeof GARDEN_ROLES)[number]["name"];

/** A role's id on chain, its exact-hat view, and the Hub's names for it. */
export function gardenRole(name: RoleName) {
  const id = GARDEN_ROLES.findIndex((role) => role.name === name);
  const { check, option } = GARDEN_ROLES[id];
  return {
    name,
    id,
    check,
    option,
    label: en[`app.roles.${option}`],
    plural: en[`app.roles.${option}.plural`],
  };
}

const QA_ACCOUNTS = ["steward", "gardener", "evaluator"] as const;
export type QaAccount = (typeof QA_ACCOUNTS)[number];
/** Each QA account's roles in the designated garden, in GardenRole order. */
export type RoleSnapshot = Record<QaAccount, RoleName[]>;

/** The three QA accounts whose roles the membership cases change. */
function qaAccounts(): Record<QaAccount, Address> {
  const { gardener, steward } = membershipTarget();
  const evaluator = identityAddress("evaluator");
  if (!evaluator) return blocked("Needs the QA evaluator's address to read its roles.");
  const accounts = { steward, gardener, evaluator: getAddress(evaluator) };
  expect(new Set(Object.values(accounts)).size).toBe(3);
  return accounts;
}

/** The roles an account holds in the designated garden. */
export async function rolesOf(account: Address, blockNumber?: bigint): Promise<RoleName[]> {
  const held = await Promise.all(
    GARDEN_ROLES.map((role) => exactRole(account, role.check, blockNumber))
  );
  return GARDEN_ROLES.filter((_, i) => held[i]).map((role) => role.name);
}

/** Every QA account's roles, read at one block. */
export async function readRoles(): Promise<RoleSnapshot> {
  const accounts = qaAccounts();
  const blockNumber = await rpc.getBlockNumber({ cacheTime: 0 });
  const [steward, gardener, evaluator] = await Promise.all(
    QA_ACCOUNTS.map((account) => rolesOf(accounts[account], blockNumber))
  );
  return { steward, gardener, evaluator };
}

/** A snapshot as a receipt annotation: role names only, no addresses. */
function describeRoles(roles: RoleSnapshot) {
  return QA_ACCOUNTS.map((a) => `${a}: ${roles[a].join(", ") || "none"}`).join("; ");
}

/**
 * A case's starting roles, kept where the next job can find them. In a guarded job they go to the
 * persistent claim ledger, keyed by case and garden rather than job: a job that changed roles and
 * could not confirm them back leaves its record open, and the next job restores to it instead of
 * reading the changed roles as its start. A read-only run keeps its own record in the evidence
 * folder. Delete an open record by hand only when a person changed those roles on purpose.
 */
interface Baseline {
  caseId: string;
  /** The job that last adopted the record. */
  job: string;
  recordedAt: string;
  roles: RoleSnapshot;
  /** True until the end check finds every account holding exactly these roles. */
  open: boolean;
}

function baselineFile(key: string) {
  const ledger = process.env.GREEN_GOODS_QA_LEDGER;
  const guarded = Boolean(process.env.GREEN_GOODS_QA_JOB && ledger);
  const tag = createHash("sha256")
    .update([guarded ? "" : "preview", key, membershipTarget().garden].join("|"))
    .digest("hex")
    .slice(0, 16);
  const name = `${key.toLowerCase()}-${tag}.json`;
  return guarded
    ? join(ledger!, "role-baselines", name)
    : join(profile.evidenceDir, `starting-roles-${name}`);
}
function readBaseline(key: string): Baseline | undefined {
  const file = baselineFile(key);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined;
}
function writeBaseline(key: string, baseline: Baseline) {
  const file = baselineFile(key);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, JSON.stringify(baseline), { mode: 0o600 });
}

/** The roles each case's restoration may change, as its record step declared them. */
const RESTORE_SCOPES = new Map<string, RoleScope>();

/**
 * The roles recorded before `caseId` changed any, adopted by this job's record step. A case's own
 * steps read this; without it they stop Blocked rather than change roles from an unknown start.
 */
export function startingRoles(caseId: string): RoleSnapshot {
  const baseline = readBaseline(caseId);
  if (!baseline || baseline.job !== (process.env.GREEN_GOODS_QA_JOB ?? ""))
    return blocked(`Needs the QA accounts' roles recorded before ${caseId} in this job.`);
  return baseline.roles;
}

/** The roles to put back after `caseId`: its open record from whichever job made it. */
function rolesToRestore(caseId: string): RoleSnapshot {
  const baseline = readBaseline(caseId);
  if (!baseline) return blocked(`No starting roles were ever recorded for ${caseId}.`);
  return baseline.roles;
}

/** One role of one QA account, to grant or to remove. */
export interface RoleChange {
  account: QaAccount;
  role: RoleName;
}
/** The roles a restoration may change, by account. */
export type RoleScope = Partial<Record<QaAccount, RoleName[]>>;

/**
 * What returns each account to `start`: the roles it lost, to grant again, and the roles it
 * gained, to remove. Only roles in `scope` are changed; any other difference is left in `outside`
 * for the end check to report.
 */
export function restoringChanges(start: RoleSnapshot, now: RoleSnapshot, scope: RoleScope) {
  const grant: RoleChange[] = [];
  const revoke: RoleChange[] = [];
  const outside: RoleChange[] = [];
  for (const account of QA_ACCOUNTS)
    for (const { name: role } of GARDEN_ROLES) {
      const was = start[account].includes(role);
      if (was === now[account].includes(role)) continue;
      if (!scope[account]?.includes(role)) outside.push({ account, role });
      else (was ? grant : revoke).push({ account, role });
    }
  return { grant, revoke, outside };
}

/**
 * Removes roles in Manage Roles, one `revokeRole` each, as the steward. The roster follows the
 * indexer, so a role granted moments ago is waited for.
 */
async function removeRoles(qa: QaCase, removals: RoleChange[]) {
  const { garden } = membershipTarget();
  const accounts = qaAccounts();
  const hub = await hubMembers(qa, "manage-members");
  const chips = removals.map(({ account, role }) =>
    hub
      .locator('[data-component="ManageRolesPersonRow"]')
      .filter({ has: hub.locator('[title$="' + accounts[account] + '" i]') })
      .getByRole("checkbox", {
        name: new RegExp("^Remove " + escaped(gardenRole(role).label) + " from "),
      })
  );
  await untilIndexed(
    hub,
    async () => {
      for (const chip of chips) await expect(chip).toBeEnabled({ timeout: 5_000 });
    },
    { label: "the roles to remove in Manage Roles" }
  );
  for (const chip of chips) await checkChip(chip);
  await hub.getByRole("button", { name: "Review Removal", exact: true }).click();
  const calls = new Set(
    removals.map(({ account, role }) =>
      encodeFunctionData({
        abi: hatsAbi,
        functionName: "revokeRole",
        args: [garden, accounts[account], gardenRole(role).id],
      })
    )
  );
  const before = qa.broadcasts.length;
  await qa.authorizeWrite(hub, garden, {
    contracts: [hats],
    requests: [],
    // Each removal once, and nothing else.
    acceptsCall: (data) => calls.delete(data),
  });
  const count = removals.length;
  await hub
    .getByRole("button", { name: `Remove ${count} Role${count === 1 ? "" : "s"}`, exact: true })
    .click();
  await landed(qa, before + count);
  for (const { account, role } of removals)
    expect(await exactRole(accounts[account], gardenRole(role).check), `${account} ${role}`).toBe(
      false
    );
}

/** Grants one role to the given accounts in Add Members, one `grantRoles` call, as the steward. */
async function addRole(qa: QaCase, role: RoleName, holders: QaAccount[]) {
  const { garden } = membershipTarget();
  const accounts = qaAccounts();
  const { id, option, label, plural, check } = gardenRole(role);
  const addresses = holders.map((holder) => accounts[holder]);
  const hub = await hubMembers(qa, "add-member");
  const dialog = hub.getByRole("dialog", { name: "Add Members", exact: true });
  await dialog.getByLabel("Role", { exact: true }).selectOption(option);
  const field = dialog.getByLabel(/Ethereum Address or ENS Name/i);
  const stage = dialog.getByRole("button", { name: /^(Add to list|Add)$/ });
  for (const address of addresses) {
    await field.fill(address);
    await stage.click();
  }
  await expect(
    dialog.getByRole("group", { name: "Members to add" }).getByRole("listitem")
  ).toHaveCount(addresses.length);
  await expect(dialog.getByText("1 signature", { exact: true })).toBeVisible();
  const batch = encodeFunctionData({
    abi: hatsAbi,
    functionName: "grantRoles",
    args: [garden, addresses, addresses.map(() => id)],
  });
  const before = qa.broadcasts.length;
  await qa.authorizeWrite(hub, garden, {
    contracts: [hats],
    requests: [],
    acceptsCall: (data) => qa.broadcasts.length === before && data === batch,
  });
  const count = addresses.length;
  await dialog
    .getByRole("button", { name: `Add ${count} ${count === 1 ? label : plural}`, exact: true })
    .click();
  await landed(qa, before + 1);
  for (const address of addresses) expect(await exactRole(address, check), role).toBe(true);
}

/**
 * Grants and removes QA accounts' roles through the Hub as the steward: removals first in Manage
 * Roles, then each role's grants in Add Members. The Hub leaves a Steward's Steward role to an
 * owner, so Owner and Steward changes are refused before anything is sent.
 */
export async function changeRoles(
  qa: QaCase,
  { grant = [], revoke = [] }: { grant?: RoleChange[]; revoke?: RoleChange[] }
) {
  const managed = [...grant, ...revoke].filter((c) => c.role === "Owner" || c.role === "Steward");
  if (managed.length)
    blocked(
      "Only an owner can change these roles in the Hub: " +
        managed.map((c) => `${c.account} ${c.role}`).join(", ")
    );
  if (!(await flags()).manager) blocked("Needs a steward who can manage the designated QA garden.");
  if (revoke.length) await removeRoles(qa, revoke);
  for (const role of new Set(grant.map((c) => c.role)))
    await addRole(
      qa,
      role,
      grant.filter((c) => c.role === role).map((c) => c.account)
    );
}

/**
 * Returns the accounts in `scope` to the roles in `target`, as the steward. Nothing is sent when
 * they already hold them. A difference outside the scope is left for the end check to report.
 */
export async function restoreRoles(qa: QaCase, target: RoleSnapshot, scope: RoleScope) {
  const { grant, revoke } = restoringChanges(target, await readRoles(), scope);
  if (!grant.length && !revoke.length) return;
  if (revoke.length) previewPassed("QA-MEMBER-ROLES");
  if (grant.length) previewPassed("QA-MEMBER-PASTE");
  test.info().annotations.push({
    type: "restored roles",
    description: [
      ...grant.map((c) => `granted ${c.account} ${c.role}`),
      ...revoke.map((c) => `removed ${c.account} ${c.role}`),
    ].join(", "),
  });
  await changeRoles(qa, { grant, revoke });
}

/** The ID of a case's role-fixture steps, apart from the case's own result. */
export const rolesStepId = (caseId: string) => `QA-ROLES-${caseId}`;

/**
 * Declares the step that records each QA account's roles before `caseId` changes any. Place it
 * before the case's first step. When an earlier job left this case's record open (it changed roles
 * and never confirmed them back), the step first returns the accounts in `scope` to that record, as
 * the steward, under the QA-ROLES-<caseId> approval, and keeps it as this job's start. Otherwise it
 * reads the roles now, and a rerun in the same job keeps the job's first record.
 */
export function recordStartingRolesStep(caseId: string, scope: RoleScope) {
  RESTORE_SCOPES.set(caseId, scope);
  test.describe(`${rolesStepId(caseId)} starting roles`, () => {
    test.use({ identity: "steward", writes: true });
    test(`${rolesStepId(caseId)} Record each QA account's roles before ${caseId} changes any`, async ({
      qa,
    }) => {
      const job = process.env.GREEN_GOODS_QA_JOB ?? "";
      const earlier = readBaseline(caseId);
      let roles: RoleSnapshot;
      if (earlier?.open && earlier.job !== job) {
        test.info().annotations.push({
          type: "recovered starting roles",
          description: `left open by job ${earlier.job}: ${describeRoles(earlier.roles)}`,
        });
        await restoreRoles(qa, earlier.roles, scope);
        const now = await readRoles();
        const { outside } = restoringChanges(earlier.roles, now, scope);
        if (outside.length)
          throw new Error(
            `${caseId}'s accounts differ from the roles job ${earlier.job} recorded outside what its restore may change: ${outside.map((c) => `${c.account} ${c.role}`).join(", ")}`
          );
        roles = earlier.roles;
        writeBaseline(caseId, { ...earlier, job });
      } else if (earlier?.open) {
        roles = earlier.roles;
      } else {
        roles = await readRoles();
        writeBaseline(caseId, {
          caseId,
          job,
          recordedAt: new Date().toISOString(),
          roles,
          open: true,
        });
      }
      test.info().annotations.push({ type: "starting roles", description: describeRoles(roles) });
    });
  });
}

/**
 * Declares the step in which the steward takes away the gardener's Gardener hat, so the gardener
 * stands outside the closed garden and can ask to join. The gardener must start with that hat
 * alone. Its approval must also cover giving the hat back: 2 broadcasts in all.
 */
export function gardenerStepsOutStep(caseId: string) {
  test.describe(`${rolesStepId(caseId)} the gardener steps out`, () => {
    test.use({ identity: "steward", writes: true });
    test(`${rolesStepId(caseId)} The steward removes the gardener's Gardener hat so the gardener can ask to join`, async ({
      qa,
    }) => {
      previewPassed("QA-MEMBER-ROLES");
      previewPassed("QA-MEMBER-PASTE");
      if (startingRoles(caseId).gardener.join() !== "Gardener")
        blocked(`Needs the QA gardener to start ${caseId} holding the Gardener hat alone.`);
      const now = await rolesOf(membershipTarget().gardener);
      if (!now.length) return; // An earlier attempt in this job already did.
      approvedMembershipCycle(rolesStepId(caseId), 2);
      await changeRoles(qa, { revoke: [{ account: "gardener", role: "Gardener" }] });
      expect((await flags()).member).toBe(false);
    });
  });
}

/**
 * Declares the step that returns the accounts in `scope` to the roles recorded before `caseId`,
 * as the steward. It runs whatever the case's steps found, and sends nothing when no role in its
 * scope changed.
 */
export function restoreStartingRolesStep(caseId: string, scope: RoleScope) {
  test.describe(`${rolesStepId(caseId)} restore`, () => {
    test.use({ identity: "steward", writes: true });
    test(`${rolesStepId(caseId)} Restore each QA account's roles from before ${caseId}`, async ({
      qa,
    }) => {
      expect(RESTORE_SCOPES.get(caseId), "the record step declares the same scope").toEqual(scope);
      await restoreRoles(qa, rolesToRestore(caseId), scope);
    });
  });
}

/** Declares the read-only end check: each QA account holds exactly its roles from before `caseId`. */
export function expectStartingRolesStep(caseId: string) {
  test.describe(`${rolesStepId(caseId)} ending roles`, () => {
    test.use({ identity: "steward" });
    test(`${rolesStepId(caseId)} Each QA account ends ${caseId} holding exactly its starting roles`, async ({
      qa,
    }) => {
      const baseline = readBaseline(caseId);
      const start = rolesToRestore(caseId);
      const now = await readRoles();
      test.info().annotations.push({ type: "ending roles", description: describeRoles(now) });
      for (const account of QA_ACCOUNTS)
        expect(now[account], `the QA ${account}'s roles after ${caseId}`).toEqual(start[account]);
      expect(qa.broadcasts).toHaveLength(0);
      // Every account is back where the case began, so the record is closed.
      if (baseline?.open) writeBaseline(caseId, { ...baseline, open: false });
    });
  });
}

// ─── The App's Leave Garden, used by PWA-139 and by ADM-202's restoration ───────────────────

/** The member's card for the garden in Profile's My gardens, and its Leave Garden action. */
export async function myGardenCard(qa: QaCase) {
  const name = profile.gardenName;
  if (!name) return blocked("The environment needs the name of the designated QA garden.");
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  // A click while the App is still settling can leave it on Home, so press Profile until it opens.
  const mine = app.getByRole("heading", { name: "My gardens", exact: true });
  await expect(async () => {
    await app.getByRole("link", { name: "Profile", exact: true }).click();
    await expect(mine).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 45_000 });
  const card = app.getByRole("listitem").filter({ has: app.getByText(name, { exact: true }) });
  const none = app.getByText("No gardens yet", { exact: true });
  await expect(card.or(none).first()).toBeVisible({ timeout: 45_000 });
  if (!(await card.count()))
    blocked("Needs the QA " + qa.identity + " to be a member of the designated garden.");
  const leave = card.getByRole("button", { name: `Leave Garden: ${name}`, exact: true });
  await expect(leave, "the membership card offers Leave Garden").toBeVisible();
  return { app, card, leave, name };
}

/** Opens the Leave Garden sheet and reads its warnings; returns its confirm button. */
export async function openLeaveSheet(app: Page, leave: Locator, name: string) {
  await leave.click();
  const sheet = app.getByRole("dialog", { name: `Leave ${name}?`, exact: true });
  await expect(sheet).toBeVisible();
  for (const key of ["effects", "queue", "obligations", "rejoin"] as const)
    await expect(sheet).toContainText(en[`app.garden.leave.${key}`]);
  await expect(sheet.getByRole("status")).toHaveCount(0, { timeout: 30_000 });
  const confirm = sheet.getByRole("button", { name: "Leave Garden", exact: true });
  if (await sheet.getByRole("alert").count())
    blocked(
      `The deployed Leave Garden is unavailable: ${await sheet.getByRole("alert").first().innerText()}`
    );
  await expect(confirm).toBeEnabled();
  return { sheet, confirm };
}

/**
 * Confirms Leave Garden as the gardener (`leaveGarden(garden)`, which gives up every role the
 * gardener holds there) and checks on chain that none is left.
 */
export async function confirmLeave(qa: QaCase, app: Page, confirm: Locator) {
  const { garden, gardener } = membershipTarget();
  const call = encodeFunctionData({ abi: hatsAbi, functionName: "leaveGarden", args: [garden] });
  const before = qa.broadcasts.length;
  await qa.authorizeWrite(app, garden, {
    requests: [],
    contracts: [hats],
    acceptsCall: (data) => qa.broadcasts.length === before && data === call,
  });
  await confirm.click();
  const receipt = await landed(qa, before + 1);
  expect(getAddress(receipt.from)).toBe(gardener);
  expect(getAddress(receipt.to!)).toBe(hats);
  expect(await rolesOf(gardener), "no role in the garden is left").toEqual([]);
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
  // The roles before the grant, kept in the ledger, so a later job's revoke can take back a grant
  // this job could not (revokeQaRole).
  const grantCaseId = test.info().title.split(" ")[0];
  writeBaseline(grantKey(grantCaseId), {
    caseId: grantCaseId,
    job: process.env.GREEN_GOODS_QA_JOB ?? "",
    recordedAt: new Date().toISOString(),
    roles: await readRoles(),
    open: true,
  });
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

const grantKey = (grantCaseId: string) => `grant-${grantCaseId}`;

/**
 * Removes the QA garden `role` that `grantCaseId` gave `account`, from the Hub's Manage Roles: this
 * job's grant, or an earlier job's grant whose ledger record shows the account without the role
 * before it and was never revoked. A role held before any such grant stays: the case is Blocked.
 */
export async function revokeQaRole(qa: QaCase, account: Address, role: Grant, grantCaseId: string) {
  const { garden, steward } = membershipTarget();
  const { code, label, check } = GRANTS[role];
  if (!(await exactRole(account, check)))
    blocked(`The account holds no ${label} role in the QA garden; nothing to remove.`);
  const record = readBaseline(grantKey(grantCaseId));
  const holder = (Object.entries(qaAccounts()) as [QaAccount, Address][]).find(
    ([, address]) => address === getAddress(account)
  )?.[0];
  const grantedEarlier = Boolean(
    record?.open && holder && !record.roles[holder].includes(label as RoleName)
  );
  if (!jobTxs(grantCaseId, steward).length && !grantedEarlier)
    blocked(
      `Needs ${grantCaseId}'s receipt from this job, or its open record from an earlier one; a role held before the grant stays.`
    );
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
  if (record?.open) writeBaseline(grantKey(grantCaseId), { ...record, open: false });
  if (role !== "steward") {
    const left = await Promise.all(MANAGEMENT.map((name) => exactRole(account, name)));
    expect(left.some(Boolean), "the account is a non-member again").toBe(false);
  }
}
