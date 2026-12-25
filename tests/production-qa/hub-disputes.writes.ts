import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import {
  createPublicClient,
  decodeFunctionData,
  encodeFunctionData,
  getAddress,
  http,
  parseAbi,
  parseEventLogs,
  type Address,
  type Hex,
} from "viem";
import { arbitrum } from "viem/chains";
import release from "../../packages/contracts/deployments/42161-latest.json";
import { getJsonByHash } from "../../packages/shared/src/modules/data/ipfs/resolve";
import { DISPUTE_FIXTURES } from "./qa-app-promise";
import { deployedIndexer, query } from "./qa-indexer";
import { UPLOADS } from "./qa-learning-reflection";
import { appPage, detail, fixture, hubPage, type PromiseFixture } from "./qa-promise-transition";
import { canonicalReceipt } from "./qa-receipt";
import { abi, actors, hashes, landed, pooling, read, steward } from "./qa-request-journey";
import { blocked, expect, identityAddress, profile, test, type QaCase } from "./qa-test";

const rpc = createPublicClient({ chain: arbitrum, transport: http() });
const events = parseAbi([
  "event CommitmentDisputed(uint256 indexed commitmentId,address indexed raiser,uint8 previousState,string reasonCID)",
  "event DisputeResolved(uint256 indexed commitmentId,uint8 resolution,uint8 finalState,string reasonCID)",
]);
const registry = parseAbi([
  "function getClass(uint256) view returns ((uint256 poolId,uint256 cycleId,string unitLabel,uint256 quota,uint256 totalCommitted,uint256 totalFulfilled,uint8 accountingState,bool exists))",
]);
const outcomes = {
  "ADM-113": { code: 0, label: "Restore Previous State" },
  "ADM-114": { code: 1, label: "Kept" },
  "ADM-115": { code: 2, label: "Canceled" },
  "ADM-116": { code: 3, label: "Expired" },
} as const;
type Resolution = keyof typeof outcomes;
type CaseId = Resolution | "ADM-077";
type RecordState = {
  state: number;
  preDisputeState: number;
  contributorsFrozen: boolean;
  totalVerifiedCredits: bigint;
  cycleId: bigint;
  counterCommitmentId: bigint;
};
function record(id: bigint) {
  return rpc.readContract({
    address: pooling,
    abi,
    functionName: "getCommitment",
    args: [id],
  }) as Promise<RecordState>;
}
function units(id: bigint, blockNumber: bigint) {
  return rpc.readContract({
    address: getAddress(release.commitmentRegistry),
    abi: registry,
    functionName: "getClass",
    args: [id],
    blockNumber,
  });
}
function inspector(garden: Address, id: bigint) {
  return "/garden/pool/" + id + "?gardenId=" + garden;
}

async function disputeReason(raw: string) {
  const cid = raw.replace(/^ipfs:\/\//, "");
  if (!/^(?:b[a-z2-7]{30,100}|Qm[1-9A-HJ-NP-Za-km-z]{44})$/.test(cid))
    throw new Error("Invalid dispute reason CID");
  try {
    return await getJsonByHash<{ version: number; reason: string }>(cid);
  } catch (cause) {
    throw new Error(
      "The configured IPFS gateways could not return the recorded dispute reason JSON.",
      { cause }
    );
  }
}

async function timeline(page: Page, eventId: string, raised: boolean, reason: string) {
  expect(eventId).toMatch(/^42161-0x[0-9a-f]{64}-\d+$/);
  const list = page.getByRole("region", { name: "Timeline", exact: true });
  const row = list.locator('[data-event-id="' + eventId + '"]');
  await expect(row).toBeVisible({ timeout: 90000 });
  await expect(row).toContainText(raised ? "Under review by stewards" : "Review resolved");
  await expect(row.getByText("Reason: " + reason, { exact: true })).toBeVisible({ timeout: 45000 });
}

async function safeFixture(caseId: CaseId) {
  const { a, b, garden } = actors();
  const path = process.env.GREEN_GOODS_QA_PROMISE_FIXTURES;
  const manifests = path ? JSON.parse(readFileSync(path, "utf8")) : {};
  // Each resolution settles its own disputed request: the one Afo's private manifest names, or this
  // job's dispute fixture (app-dispute-fixtures.writes.ts). ADM-077 raises on its own record.
  const f = await fixture(
    caseId,
    "Needs a fresh job-marked, zero-reward individual promise in the designated local QA garden.",
    caseId === "ADM-077" ? undefined : DISPUTE_FIXTURES[caseId].placed
  );
  const state = await record(f.id);
  const pool = (await rpc.readContract({
    address: pooling,
    abi,
    functionName: "getPool",
    args: [f.row.poolId],
  })) as { poolType: number; state: number };
  if (
    pool.poolType !== 0 ||
    pool.state !== 3 ||
    state.cycleId !== 0n ||
    state.counterCommitmentId !== 0n ||
    f.row.claimType !== 1 ||
    ![a, b].includes(f.row.counterparty) ||
    ![a, b].includes(f.row.leadProvider) ||
    !(await steward(garden, a))
  )
    blocked(
      "Needs an open local pool, no reward, cycle or exchange, two QA participants and its designated managing steward."
    );
  if (hashes(caseId, garden, a).length)
    blocked(
      "This job already sent its " + caseId + " transaction. Reconcile it before another run."
    );
  return { f, state, a, b, designated: manifests[caseId]?.disputeHash as string | undefined };
}

async function observedRaise(f: PromiseFixture, hash: Hex, raisers: Address[]) {
  const receipt = await canonicalReceipt(arbitrum, hash);
  expect(getAddress(receipt.to!)).toBe(pooling);
  const raised = parseEventLogs({
    abi: events,
    eventName: "CommitmentDisputed",
    logs: receipt.logs.filter((l) => getAddress(l.address) === pooling),
  });
  expect(raised).toHaveLength(1);
  const [log] = raised;
  expect(log.args.commitmentId).toBe(f.id);
  expect(getAddress(log.args.raiser)).toBe(getAddress(receipt.from));
  expect(raisers).toContain(getAddress(receipt.from));
  // A restored and re-raised dispute is a different decision even on the same promise.
  const tip = await rpc.getBlockNumber({ cacheTime: 0 });
  if (tip < receipt.blockNumber)
    blocked("Needs an Arbitrum reader caught up with the recorded dispute.");
  for (let start = receipt.blockNumber; start <= tip; start += 2000n) {
    const stop = start + 1999n;
    const logs = await rpc.getContractEvents({
      address: pooling,
      abi: events,
      eventName: "CommitmentDisputed",
      args: { commitmentId: f.id },
      fromBlock: start,
      toBlock: stop < tip ? stop : tip,
      strict: true,
    });
    if (
      logs.some(
        (l) =>
          l.blockNumber > receipt.blockNumber ||
          (l.logIndex > log.logIndex && l.blockNumber === receipt.blockNumber)
      )
    )
      blocked("Needs the original QA dispute, with no later re-raise of this promise.");
  }
  return log.args;
}

async function submitReason(qa: QaCase, page: Page, f: PromiseFixture, caseId: CaseId) {
  const resolution = caseId === "ADM-077" ? undefined : outcomes[caseId];
  const action = resolution ? "resolveDispute" : "raiseDispute";
  const title = resolution ? "Resolve the Dispute" : "Raise a Dispute";
  const dialog = page
    .getByRole("dialog", { name: title, exact: true })
    .or(page.getByRole("alertdialog", { name: title, exact: true }));
  const confirm = dialog.getByRole("button", {
    name: resolution ? "Resolve" : "Raise Dispute",
    exact: true,
  });
  if (resolution) {
    await expect(dialog).toContainText(/every outcome records its reason/i);
    const choice = dialog.getByRole("radio", { name: new RegExp("^" + resolution.label) });
    await choice.click();
    await expect(choice).toBeChecked();
    if (resolution.code === 0)
      await expect(choice).toContainText(/exact stored state, no unit movement/i);
    if (resolution.code === 1)
      await expect(choice).toContainText(/counts as confirmed.*team is frozen/i);
  }
  const textbox = dialog.getByRole("textbox");
  await expect(textbox).toHaveValue("");
  await expect(confirm).toBeDisabled();
  expect(qa.broadcasts).toHaveLength(0);
  const reason = "Synthetic QA " + caseId + " for " + f.title;
  await textbox.fill(reason);
  await expect(confirm).toBeEnabled();
  let reserved = false;
  await qa.authorizeWrite(page, f.garden, {
    contracts: [pooling],
    requests: UPLOADS,
    acceptsCall: async (data) => {
      if (reserved) return false;
      const { functionName, args } = decodeFunctionData({ abi, data });
      const cid = args?.at(-1);
      if (functionName !== action || typeof cid !== "string") return false;
      const exactArgs = resolution ? [f.id, resolution.code, cid] : [f.id, cid];
      if (encodeFunctionData({ abi, functionName: action, args: exactArgs }) !== data) return false;
      const doc = await disputeReason(cid);
      if (reserved || doc.version !== 1 || doc.reason !== reason) return false;
      reserved = true;
      return true;
    },
  });
  await confirm.click();
  const hash = await landed(qa, 1);
  const receipt = await canonicalReceipt(arbitrum, hash);
  expect(getAddress(receipt.from)).toBe(actors().a);
  expect(getAddress(receipt.to!)).toBe(pooling);
  const logs = parseEventLogs({
    abi: events,
    logs: receipt.logs.filter((l) => getAddress(l.address) === pooling),
  });
  expect(logs).toHaveLength(1);
  const [log] = logs;
  expect(log.args.commitmentId).toBe(f.id);
  expect(await disputeReason(log.args.reasonCID)).toMatchObject({ version: 1, reason });
  return {
    receipt,
    reason,
    log,
    eventId: [arbitrum.id, hash.toLowerCase(), log.logIndex].join("-"),
  };
}

test.describe("Steward dispute decisions", () => {
  test.use({ identity: "steward", writes: true });
  test("ADM-077 Raise a dispute and verify its reason, held confirmation and member status", async ({
    qa,
  }) => {
    const { f, state, a } = await safeFixture("ADM-077");
    if (state.state !== 4)
      blocked("Needs a fresh QA promise ready for confirmation before raising the dispute.");
    const hub = await hubPage(qa, inspector(f.garden, f.id));
    const panel = hub.locator('[data-component="CommitmentDialogPanel"]');
    await expect(panel).toContainText(f.title, { timeout: 90000 });
    await panel.getByRole("button", { name: /^Raise Dispute/ }).click();
    const { reason, log, eventId } = await submitReason(qa, hub, f, "ADM-077");
    expect(log.eventName).toBe("CommitmentDisputed");
    expect(log.args).toMatchObject({ raiser: a, previousState: 4 });
    expect(await record(f.id)).toMatchObject({ state: 8, preDisputeState: 4 });
    await hub.reload();
    await expect(panel.locator("header").getByText("In dispute", { exact: true })).toBeVisible({
      timeout: 90000,
    });
    await expect(panel.getByRole("button", { name: /^Confirm Kept/ })).toHaveCount(0);
    await timeline(hub, eventId, true, reason);
    await hub.goto(new URL("/review/confirm?gardenId=" + f.garden, profile.hubOrigin).href);
    const inbox = hub.getByTestId("review-confirm-" + f.id);
    await expect(inbox).toContainText(f.title, { timeout: 90000 });
    await expect(inbox.getByText("Under review", { exact: true })).toBeVisible();
    await expect(inbox.getByRole("button", { name: /^Resolve/ })).toBeVisible();
    await expect(inbox.getByRole("button", { name: /^Confirm Kept/ })).toHaveCount(0);
    const app = await appPage(qa);
    await detail(app, f);
    await expect(app.locator('[data-component="CommitmentStatusBand"]')).toContainText(
      /stewards.*review|disputed|under review/i
    );
  });

  for (const caseId of Object.keys(outcomes) as Resolution[]) {
    const outcome = outcomes[caseId];
    test(
      caseId +
        " Resolve a disputed QA promise as " +
        outcome.label +
        " and verify its recorded reason",
      async ({ qa }) => {
        const { f, state, a, b, designated } = await safeFixture(caseId);
        if (state.state !== 8)
          blocked(
            "Needs a disputed, job-owned " +
              caseId +
              " promise. Use a fresh source record for each terminal outcome."
          );
        // The raise is this job's raise step's receipt, signed by its raiser, or the manifest's.
        const step = DISPUTE_FIXTURES[caseId];
        const configured = identityAddress(step.raiser);
        if (!configured) blocked("The private QA settings name no " + step.raiser + " address.");
        const raiser = getAddress(configured!);
        const raises = designated ? [designated] : hashes(step.raised, f.garden, raiser);
        if (raises.length !== 1)
          blocked(
            "Needs this job's single " +
              step.raised +
              " receipt or the branch fixture's exact QA disputeHash."
          );
        expect(raises[0]).toMatch(/^0x[a-f0-9]{64}$/i);
        const raised = await observedRaise(f, raises[0] as Hex, designated ? [a, b] : [raiser]);
        expect(state.preDisputeState).toBe(raised.previousState);
        if (
          outcome.code === 1 &&
          (raised.raiser === a ||
            state.preDisputeState === 7 ||
            !state.totalVerifiedCredits ||
            (await read("isContributor", f.id, a)))
        )
          blocked(
            "Kept needs a different QA raiser, a steward outside the team, approved contribution credit and a non-expired prior state."
          );
        const hub = await hubPage(qa, inspector(f.garden, f.id));
        const panel = hub.locator('[data-component="CommitmentDialogPanel"]');
        await expect(panel).toContainText(f.title, { timeout: 90000 });
        await panel.getByRole("button", { name: /^Resolve(…|\.\.\.)?$/ }).click();
        const { reason, log, eventId, receipt } = await submitReason(qa, hub, f, caseId);
        const finalState = [state.preDisputeState, 5, 6, 7][outcome.code];
        expect(log.eventName).toBe("DisputeResolved");
        expect(log.args).toMatchObject({ resolution: outcome.code, finalState });
        const final = await record(f.id);
        expect(final.state).toBe(finalState);
        if (outcome.code === 1) expect(final.contributorsFrozen).toBe(true);
        if (outcome.code === 0)
          expect(await units(f.id, receipt.blockNumber)).toEqual(
            await units(f.id, receipt.blockNumber - 1n)
          );
        await hub.reload();
        const states: Record<number, [string, RegExp]> = {
          3: ["accepted", /^(Accepted|Proof in)$/],
          4: ["ready_for_confirmation", /^Waiting to be confirmed$/],
          5: ["fulfilled", /^Kept$/],
          6: ["cancelled", /^Canceled$/],
          7: ["expired", /^Expired$/],
        };
        const [key, label] = states[finalState];
        await expect(panel).toHaveAttribute("data-state", key, { timeout: 90000 });
        await expect(panel.locator("header").getByText(label)).toBeVisible();
        await timeline(hub, eventId, false, reason);
      }
    );
  }
});

test("QA-HUB-DISPUTE-HISTORY Read an existing dispute reason in its own timeline event", async ({
  qa,
}) => {
  const { garden } = actors();
  const page = await hubPage(qa, "/garden/pool?gardenId=" + garden);
  const endpoint = await deployedIndexer(page);
  const pools = await query<{ CommitmentPool: { poolId: string }[] }>(
    page,
    endpoint,
    "query($garden:String!){CommitmentPool(where:{chainId:{_eq:42161},garden:{_ilike:$garden},registrationSeen:{_eq:true}}){poolId}}",
    { garden }
  );
  if (!pools.CommitmentPool.length) blocked("Needs a registered pool in the configured QA garden.");
  // The audit row records only fields emitted on chain. A dispute carries a promise
  // ID, so scope through the garden's commitments before looking up its history.
  type Entry = { id: string; commitmentId: string; eventType: string; data: string };
  const poolIds = pools.CommitmentPool.map((p) => p.poolId);
  let after = "0";
  let latest: Entry | undefined;
  while (!latest) {
    const { Commitment } = await query<{ Commitment: { commitmentId: string }[] }>(
      page,
      endpoint,
      "query($pools:[numeric!]!,$after:numeric!){Commitment(where:{chainId:{_eq:42161},poolId:{_in:$pools},creationSeen:{_eq:true},commitmentId:{_gt:$after}},order_by:{commitmentId:asc},limit:100){commitmentId}}",
      { pools: poolIds, after }
    );
    if (!Commitment.length) break;
    const ids = Commitment.map((row) => String(row.commitmentId));
    const data = await query<{ CommitmentEvent: Entry[] }>(
      page,
      endpoint,
      "query($ids:[numeric!]!){CommitmentEvent(where:{chainId:{_eq:42161},commitmentId:{_in:$ids},eventType:{_in:[DISPUTED,DISPUTE_RESOLVED]},data:{_is_null:false}},order_by:[{timestamp:desc},{id:desc}],limit:1){id commitmentId eventType data}}",
      { ids }
    );
    latest = data.CommitmentEvent[0];
    after = ids[ids.length - 1];
  }
  if (!latest)
    blocked("Needs a recorded dispute or resolution with a reason in the designated QA garden.");
  expect(latest.commitmentId).toMatch(/^\d+$/);
  const doc = await disputeReason(latest.data);
  expect(doc).toMatchObject({ version: 1, reason: expect.any(String) });
  expect(doc.reason.trim().length).toBeGreaterThan(0);
  await page.goto(new URL(inspector(garden, BigInt(latest.commitmentId)), profile.hubOrigin).href);
  await timeline(page, latest.id, latest.eventType === "DISPUTED", doc.reason);
});

test.describe("Resolution preview", () => {
  test.use({ identity: "steward" });
  test("QA-PREVIEW-RESOLVE Walk Resolve… on a disputed QA promise through its outcomes to an enabled Resolve and send nothing", async ({
    qa,
  }) => {
    const { a, garden } = actors();
    if (!(await steward(garden, a)))
      blocked("Needs the QA steward to steward the designated garden.");
    const page = await hubPage(qa, "/garden/pool?gardenId=" + garden);
    const endpoint = await deployedIndexer(page);
    const { CommitmentPool: pools } = await query<{ CommitmentPool: { poolId: string }[] }>(
      page,
      endpoint,
      "query($garden:String!){CommitmentPool(where:{chainId:{_eq:42161},garden:{_ilike:$garden},registrationSeen:{_eq:true}}){poolId}}",
      { garden }
    );
    if (!pools.length) blocked("Needs a registered pool in the configured QA garden.");
    const { Commitment: disputed } = await query<{ Commitment: { commitmentId: string }[] }>(
      page,
      endpoint,
      "query($pools:[numeric!]!){Commitment(where:{chainId:{_eq:42161},poolId:{_in:$pools},state:{_eq:DISPUTED}},order_by:{commitmentId:asc},limit:1){commitmentId}}",
      { pools: pools.map((p) => p.poolId) }
    );
    if (!disputed.length)
      blocked(
        "Needs a disputed promise in the designated QA garden; a dispute raise step leaves one."
      );
    const id = BigInt(disputed[0].commitmentId);
    if ((await record(id)).state !== 8)
      blocked("The indexer's disputed promise is no longer disputed on chain.");
    await page.goto(new URL(inspector(garden, id), profile.hubOrigin).href);
    const panel = page.locator('[data-component="CommitmentDialogPanel"]');
    await panel.getByRole("button", { name: /^Resolve(…|\.\.\.)?$/ }).click({ timeout: 90000 });
    const title = "Resolve the Dispute";
    const dialog = page
      .getByRole("dialog", { name: title, exact: true })
      .or(page.getByRole("alertdialog", { name: title, exact: true }));
    await expect(dialog).toContainText(/every outcome records its reason/i);
    for (const outcome of Object.values(outcomes)) {
      const choice = dialog.getByRole("radio", { name: new RegExp("^" + outcome.label) });
      // Kept is offered only to a steward off the team who did not raise the dispute.
      if (outcome.code === 1 && !(await choice.count())) {
        await expect(dialog).toContainText(/can.t mark this kept/i);
        test.info().annotations.push({ type: "kept", description: "not offered on this promise" });
        continue;
      }
      await choice.click();
      await expect(choice).toBeChecked();
      if (outcome.code === 0)
        await expect(choice).toContainText(/exact stored state, no unit movement/i);
      if (outcome.code === 1)
        await expect(choice).toContainText(/counts as confirmed.*team is frozen/i);
    }
    const textbox = dialog.getByRole("textbox");
    const resolve = dialog.getByRole("button", { name: "Resolve", exact: true });
    await expect(textbox).toHaveValue("");
    await expect(resolve, "an empty reason holds Resolve").toBeDisabled();
    await textbox.fill("SYNTHETIC QA ONLY - QA-PREVIEW-RESOLVE, never sent");
    await expect(resolve).toBeEnabled();
    expect(qa.broadcasts).toEqual([]);
  });
});
