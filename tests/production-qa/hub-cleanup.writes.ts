// Lane B cleanup: frees the QA gardener's open-promise slots in the designated QA pool. Each person
// may hold a limited number of live promises in a pool (providerOpenCommitmentCapOf, 24 in the QA
// pool); a slot is held by an offer's creator or a request's lead provider and released when the
// promise is kept, canceled or expires. The job-scoped fixtures of earlier runs (titled
// "SYNTHETIC QA ONLY - …") stay live for thirty days, so they fill the gardener's slots and block
// every case that needs the gardener to take something up.
//
// The cleanup acts as the QA steward in the Hub, on promises that meet every one of these:
// - in the QA garden's own pool (never the root garden's);
// - live, with the slot held by the QA gardener, as the chain reads it at send time;
// - titled "SYNTHETIC QA ONLY - …" in the promise's pinned metadata, and the Hub's inspector shows
//   that title;
// - no reward (consideration amount 0);
// - not the decline fixture PWA-085 and PWA-103 keep open, and not placed by this job.
// It cancels an offered, requested or accepted one with a recorded reason (cancelCommitment), and
// confirms a ready one as kept only when the steward's confirmation is the last one needed and the
// steward is off its team (confirmFulfillment). Anything else it leaves and lists: a disputed
// promise, a ready one waiting on another confirmer, a promise the Hub offers no act on. It sends
// at most the approval's remaining broadcasts, oldest promise first, and reports the gardener's
// slots before and after. The preview (QA-CLEANUP-PREVIEW) reads the same plan and sends nothing.
import type { Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { decodeFunctionData, encodeFunctionData, getAddress, parseAbi, type Address } from "viem";
import release from "../../packages/contracts/deployments/42161-latest.json";
import { getJsonByHash } from "../../packages/shared/src/modules/data/ipfs/resolve";
import { abi, pooling } from "./qa-request-journey";
import {
  DECLINE_FIXTURE,
  designatedPool,
  dialogNamed,
  openInspector,
  poolConsole,
  rpc,
  UPLOAD_REQUESTS,
} from "./qa-hub-acts";
import { deployedIndexer, query } from "./qa-indexer";
import { approvedMembershipCycle } from "./qa-membership";
import { blocked, expect, identityAddress, profile, test, type QaCase } from "./qa-test";

const CASE = "QA-CLEANUP-GARDENER-SLOTS";
const SYNTHETIC = /^SYNTHETIC QA ONLY - /;
const CID = /^(?:b[a-z2-7]{30,100}|Qm[1-9A-HJ-NP-Za-km-z]{44})$/;
/** CommitmentState: Offered 1, Requested 2, Accepted 3, ReadyForConfirmation 4, Disputed 8. */
const CANCELABLE = [1, 2, 3];
const READY = 4;
const LIVE_STATES = [
  "OFFERED",
  "REQUESTED",
  "ACCEPTED",
  "READY_FOR_CONFIRMATION",
  "DISPUTED",
] as const;

const registry = {
  address: getAddress(release.commitmentRegistry),
  abi: parseAbi([
    "function openCommitmentCountOf(uint256,address) view returns (uint256)",
    "function providerOpenCommitmentCapOf(uint256) view returns (uint256)",
  ]),
} as const;

interface Row {
  poolId: bigint;
  creator: Address;
  leadProvider: Address;
  direction: number;
  state: number;
  confirmationCount: number;
  confirmationThreshold: number;
  metadataCID: string;
  consideration: { amount: bigint };
}
const readRow = (id: bigint) =>
  rpc.readContract({
    address: pooling,
    abi,
    functionName: "getCommitment",
    args: [id],
  }) as Promise<Row>;
const onTeam = (id: bigint, account: Address) =>
  rpc.readContract({
    address: pooling,
    abi,
    functionName: "isContributor",
    args: [id, account],
  }) as Promise<boolean>;

/** The account whose slot the promise holds: an offer's creator, a request's lead provider. */
const holderOf = (row: Row) => getAddress(row.direction === 0 ? row.creator : row.leadProvider);

async function slots(poolId: bigint, gardener: Address) {
  const [used, cap] = await Promise.all([
    rpc.readContract({
      ...registry,
      functionName: "openCommitmentCountOf",
      args: [poolId, gardener],
    }),
    rpc.readContract({ ...registry, functionName: "providerOpenCommitmentCapOf", args: [poolId] }),
  ]);
  return { used: Number(used), cap: Number(cap) };
}

/** Whether `title` carries this job's token, as syntheticTitle writes it (qa-promise-transition.ts). */
function placedByThisJob(title: string) {
  const job = process.env.GREEN_GOODS_QA_JOB;
  if (!job) return false;
  const token = title.split(" ").at(-1) ?? "";
  const full = createHash("sha256").update(job).digest("hex");
  return token.length >= 4 && /^[0-9a-f]+$/.test(token) && full.startsWith(token);
}

type Act = "cancel" | "confirm";
interface Candidate {
  id: bigint;
  state: number;
  title: string;
  act?: Act;
  /** Why the cleanup leaves it, when it does. */
  left?: string;
}

/** Every live promise in the pool whose slot the gardener holds, with what the cleanup would do. */
async function plan(hub: Page, poolId: bigint, steward: Address, gardener: Address) {
  const { Commitment: indexed } = await query<{ Commitment: { commitmentId: string }[] }>(
    hub,
    await deployedIndexer(hub),
    `query QaCleanupLive($pool: numeric!) {
      Commitment(where: {chainId: {_eq: 42161}, poolId: {_eq: $pool}, state: {_in: [${LIVE_STATES.join(", ")}]}}, order_by: {commitmentId: asc}, limit: 500) {
        commitmentId
      }
    }`,
    { pool: poolId.toString() }
  );
  const candidates: Candidate[] = [];
  for (const { commitmentId } of indexed) {
    const id = BigInt(commitmentId);
    const row = await readRow(id);
    if (row.poolId !== poolId || ![...CANCELABLE, READY, 8].includes(row.state)) continue;
    if (holderOf(row) !== gardener) continue;
    const cid = row.metadataCID.replace(/^ipfs:\/\//, "");
    const title = CID.test(cid)
      ? String((await getJsonByHash<{ title?: unknown }>(cid).catch(() => ({}))).title ?? "")
      : "";
    const candidate: Candidate = { id, state: row.state, title };
    if (!SYNTHETIC.test(title)) candidate.left = "not titled SYNTHETIC QA ONLY";
    else if (DECLINE_FIXTURE.test(title)) candidate.left = "the decline fixture PWA-085 keeps";
    else if (placedByThisJob(title)) candidate.left = "placed by this job";
    else if (row.consideration.amount !== 0n) candidate.left = "carries a reward";
    else if (CANCELABLE.includes(row.state)) candidate.act = "cancel";
    else if (row.state === 8) candidate.left = "disputed";
    else if (await onTeam(id, steward)) candidate.left = "ready, the steward is on its team";
    else if (row.confirmationCount + 1 < row.confirmationThreshold)
      candidate.left = "ready, waiting on another confirmer";
    else candidate.act = "confirm";
    candidates.push(candidate);
  }
  return candidates;
}

function describe(candidates: Candidate[]) {
  const count = (pick: (c: Candidate) => boolean) => candidates.filter(pick).length;
  const left = new Map<string, number>();
  for (const c of candidates) if (c.left) left.set(c.left, (left.get(c.left) ?? 0) + 1);
  return [
    `cancel ${count((c) => c.act === "cancel")}`,
    `confirm ${count((c) => c.act === "confirm")}`,
    ...[...left].map(([why, n]) => `left ${n} (${why})`),
  ].join(", ");
}

function note(type: string, description: string) {
  test.info().annotations.push({ type, description });
}

async function setup(qa: QaCase) {
  const { garden, signer: steward, poolId } = await designatedPool();
  const member = identityAddress("gardener");
  if (!member) return blocked("Needs the QA gardener's address.");
  const gardener = getAddress(member);
  expect(gardener).not.toBe(steward);
  const { hub } = await poolConsole(qa, garden);
  return { garden, steward, gardener, poolId, hub };
}

const reasonFor = (id: bigint) =>
  "QA cleanup: closes a synthetic QA fixture to free the QA gardener's slot, #" +
  id +
  " " +
  createHash("sha256")
    .update(process.env.GREEN_GOODS_QA_JOB ?? "preview")
    .digest("hex")
    .slice(0, 12);

/** Cancels one vetted promise from its inspector, with a recorded reason. */
async function cancel(qa: QaCase, hub: Page, garden: Address, c: Candidate, gardener: Address) {
  const { panel } = await openInspector(hub, garden, c.id);
  await expect(panel.getByText(c.title, { exact: true }).first()).toBeVisible({
    timeout: 45_000,
  });
  const button = panel.getByRole("button", { name: /^Cancel Promise(?:…|\.\.\.)$/ });
  if (!(await button.count()) || !(await button.first().isEnabled())) return false;
  await button.first().click();
  const confirmDialog = hub.getByRole("dialog", { name: "Cancel This Promise" });
  const confirm = confirmDialog.getByRole("button", { name: "Cancel Promise", exact: true });
  const reason = reasonFor(c.id);
  await confirmDialog.getByRole("textbox", { name: /^Reason/ }).fill(reason);
  await expect(confirm).toBeEnabled();
  const before = qa.broadcasts.length;
  await qa.authorizeWrite(hub, garden, {
    contracts: [pooling],
    requests: UPLOAD_REQUESTS,
    acceptsCall: async (sent) => {
      const call = decodeFunctionData({ abi, data: sent });
      if (qa.broadcasts.length !== before || call.functionName !== "cancelCommitment") return false;
      if (call.args?.[0] !== c.id) return false;
      const row = await readRow(c.id);
      if (!CANCELABLE.includes(row.state) || holderOf(row) !== gardener) return false;
      if (row.consideration.amount !== 0n) return false;
      const cid = String(call.args?.[1]).replace(/^ipfs:\/\//, "");
      if (!CID.test(cid)) return false;
      const pinned = await getJsonByHash<{ version: number; reason: string }>(cid);
      return pinned.version === 1 && pinned.reason === reason;
    },
  });
  await confirm.click();
  await expect(confirmDialog).toBeHidden({ timeout: 120_000 });
  expect(qa.broadcasts).toHaveLength(before + 1);
  await qa.confirmBroadcasts();
  expect((await readRow(c.id)).state, `#${c.id} canceled`).toBe(6);
  return true;
}

/** Confirms one vetted ready promise as kept from Review → Confirm, the last confirmation it needs. */
async function confirmKept(
  qa: QaCase,
  hub: Page,
  garden: Address,
  c: Candidate,
  gardener: Address
) {
  await hub.goto(new URL("/review/confirm?gardenId=" + garden, profile.hubOrigin).href);
  const row = hub.getByTestId("review-confirm-" + c.id);
  const offered = await row
    .waitFor({ timeout: 60_000 })
    .then(() => true)
    .catch(() => false);
  if (!offered) return false;
  await expect(row).toContainText(c.title);
  await row.getByRole("button", { name: /^Confirm Kept/ }).click();
  const review = dialogNamed(hub, "Confirm This Promise Kept");
  await expect(review).toContainText(c.title);
  await expect(review).toContainText(/closes.*kept.*cannot be undone/i);
  const before = qa.broadcasts.length;
  const call = encodeFunctionData({ abi, functionName: "confirmFulfillment", args: [c.id] });
  await qa.authorizeWrite(hub, garden, {
    contracts: [pooling],
    requests: [],
    acceptsCall: async (sent) => {
      if (qa.broadcasts.length !== before || sent !== call) return false;
      const live = await readRow(c.id);
      return (
        live.state === READY &&
        holderOf(live) === gardener &&
        live.consideration.amount === 0n &&
        live.confirmationCount + 1 >= live.confirmationThreshold
      );
    },
  });
  await review.getByRole("button", { name: "Confirm Kept", exact: true }).click();
  await expect.poll(() => qa.broadcasts.length, { timeout: 120_000 }).toBe(before + 1);
  await qa.confirmBroadcasts();
  expect((await readRow(c.id)).state, `#${c.id} kept`).toBe(5);
  return true;
}

test.use({ identity: "steward" });

test("QA-CLEANUP-PREVIEW List the synthetic promises holding the QA gardener's slots and what the cleanup would do", async ({
  qa,
}) => {
  const { steward, gardener, poolId, hub, garden } = await setup(qa);
  const start = await slots(poolId, gardener);
  const candidates = await plan(hub, poolId, steward, gardener);
  note("gardener slots", `${start.used} of ${start.cap} in use`);
  note("cleanup plan", describe(candidates));
  // The first promise the cleanup would cancel shows the act in its inspector, read and backed out.
  const first = candidates.find((c) => c.act === "cancel");
  if (first) {
    const { panel } = await openInspector(hub, garden, first.id);
    await expect(panel.getByText(first.title, { exact: true }).first()).toBeVisible({
      timeout: 45_000,
    });
    await panel.getByRole("button", { name: /^Cancel Promise(?:…|\.\.\.)$/ }).click();
    const confirmDialog = hub.getByRole("dialog", { name: "Cancel This Promise" });
    await expect(
      confirmDialog.getByRole("button", { name: "Cancel Promise", exact: true })
    ).toBeDisabled();
    await confirmDialog.getByRole("button", { name: "Keep It Live", exact: true }).click();
    await expect(confirmDialog).toBeHidden();
  }
  // The first promise it would confirm is listed in Review → Confirm with Confirm Kept.
  const ready = candidates.find((c) => c.act === "confirm");
  if (ready) {
    await hub.goto(new URL("/review/confirm?gardenId=" + garden, profile.hubOrigin).href);
    const row = hub.getByTestId("review-confirm-" + ready.id);
    await expect(row).toContainText(ready.title, { timeout: 60_000 });
    await expect(row.getByRole("button", { name: /^Confirm Kept/ })).toBeEnabled();
  }
  expect(qa.broadcasts).toHaveLength(0);
  if (!candidates.some((c) => c.act))
    blocked(`Nothing the cleanup may close holds the gardener's slots (${describe(candidates)}).`);
});

test.describe("Gardener slot cleanup", () => {
  test.use({ writes: true });
  test(`${CASE} Close the synthetic zero-value promises holding the QA gardener's slots`, async ({
    qa,
  }) => {
    // One Hub act and receipt per promise, up to the approval's 24.
    test.setTimeout(60 * 60_000);
    const { garden, steward, gardener, poolId, hub } = await setup(qa);
    const scoped = approvedMembershipCycle(CASE, 1);
    const start = await slots(poolId, gardener);
    note("gardener slots before", `${start.used} of ${start.cap} in use`);
    const candidates = await plan(hub, poolId, steward, gardener);
    note("cleanup plan", describe(candidates));
    const acts = candidates.filter((c) => c.act).slice(0, scoped.remaining);
    if (!acts.length)
      blocked(
        `Nothing the cleanup may close holds the gardener's slots (${describe(candidates)}).`
      );
    let freed = 0;
    const skipped: string[] = [];
    for (const c of acts) {
      const done =
        c.act === "cancel"
          ? await cancel(qa, hub, garden, c, gardener)
          : await confirmKept(qa, hub, garden, c, gardener);
      if (done) freed++;
      else skipped.push(`#${c.id} (the Hub offered no ${c.act})`);
    }
    const end = await slots(poolId, gardener);
    note("gardener slots after", `${end.used} of ${end.cap} in use; freed ${freed}`);
    if (skipped.length) note("left by the Hub", skipped.join(", "));
    expect(qa.broadcasts).toHaveLength(freed);
    // Each cancel or final confirmation releases exactly the gardener's slot for that promise.
    expect(end.used).toBe(start.used - freed);
    expect(freed).toBeGreaterThan(0);
  });
});
