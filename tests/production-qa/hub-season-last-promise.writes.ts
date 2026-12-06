// ADM-137: Cancel Season… is withheld while the open season has a live promise, and offered again
// once its last live promise is canceled from the inspector (ADM-081's act). The case acts only
// when the designated pool's open season has exactly one live promise and that promise can still be
// canceled; it never cancels the season itself, so the pool stays open with an open season that has
// no live promises, which is the state ADM-138 and ADM-151 start from. Promises outside the season
// (the decline fixture and other cycle-less promises) are never candidates.
// QA-SEASON2-WINDDOWN, below, is the fixture step before it: it expires the listed past-due
// promises in Season 2 so that one cancelable promise is left.
import { createHash } from "node:crypto";
import type { Locator } from "@playwright/test";
import { decodeFunctionData, encodeFunctionData } from "viem";
import { getJsonByHash } from "../../packages/shared/src/modules/data/ipfs/resolve";
import { abi, pooling } from "./qa-request-journey";
import {
  DECLINE_FIXTURE,
  designatedPool,
  openInspector,
  poolConsole,
  poolPromises,
  rpc,
  UPLOAD_REQUESTS,
} from "./qa-hub-acts";
import { blocked, expect, profile, test, type QaCase } from "./qa-test";

const LIVE = ["OFFERED", "REQUESTED", "ACCEPTED", "READY_FOR_CONFIRMATION"];
/** Cancel Promise… is offered only before a promise is ready for confirmation. */
const CANCELABLE = ["OFFERED", "REQUESTED", "ACCEPTED"];
const CID = /^(?:b[a-z2-7]{30,100}|Qm[1-9A-HJ-NP-Za-km-z]{44})$/;

const readCycle = (id: bigint) =>
  rpc.readContract({ address: pooling, abi, functionName: "getCycle", args: [id] }) as Promise<{
    poolId: bigint;
    state: number;
    endTime: bigint;
    liveCommitmentCount: number;
  }>;
const promiseState = async (id: bigint) =>
  (
    (await rpc.readContract({
      address: pooling,
      abi,
      functionName: "getCommitment",
      args: [id],
    })) as { state: number; cycleId: bigint }
  ).state;

const cancelSeasonAct = (slot: Locator) =>
  slot.getByRole("button", { name: /^Cancel Season(?:…|\.\.\.)$/ });

async function lastLivePromise(qa: QaCase, mode: "preview" | "write") {
  const { garden, poolId, pool } = await designatedPool();
  const seasonId = pool.openSeasonCycleId;
  if (pool.state !== 3 || !seasonId) return blocked("Needs an open QA pool with an open season.");
  const season = await readCycle(seasonId);
  expect(season.poolId).toBe(poolId);
  if (season.state !== 2) return blocked("Needs the pool's season open on chain.");
  const { hub, cycles } = await poolConsole(qa, garden);
  const slot = cycles.getByTestId("pool-cycles-season");
  await expect(slot).toBeVisible({ timeout: 45_000 });
  if (season.liveCommitmentCount === 0)
    return blocked(
      "Needs an open season with one live promise; the designated season already has none, so the withheld state cannot be read."
    );
  // While a promise is live, the season's cancel act is withheld and the slot says why.
  await expect(cancelSeasonAct(slot)).toHaveCount(0);
  await expect(slot).toContainText(
    new RegExp(
      `${season.liveCommitmentCount} promises? (?:are|is) still live\\. It can end once each is kept, canceled or expired\\.`
    )
  );
  const live = (await poolPromises(hub, poolId)).filter(
    (p) => p.cycleId === String(seasonId) && LIVE.includes(p.state)
  );
  test.info().annotations.push({
    type: "season live promises",
    description: live.map((p) => `#${p.commitmentId} ${p.state.toLowerCase()}`).join(", "),
  });
  if (live.length !== season.liveCommitmentCount)
    return blocked(
      `The index lists ${live.length} live promises in the season and the chain counts ${season.liveCommitmentCount}; rerun once the index has caught up.`
    );
  if (live.length !== 1)
    return blocked(
      `Needs exactly one live promise in the open season; it has ${live.length}. The others must be expired or canceled first, leaving one that can still be canceled.`
    );
  const [last] = live;
  const id = BigInt(last.commitmentId);
  test.info().annotations.push({ type: "write target", description: `promise #${id}` });
  if (!CANCELABLE.includes(last.state))
    return blocked(
      `The season's last live promise (#${id}) is ready for confirmation, and Cancel Promise… is offered only before that. Leave a promise that can still be canceled.`
    );
  const { dialog: inspector } = await openInspector(hub, garden, id);
  const title = (await inspector.getByRole("heading").first().innerText()).trim();
  if (DECLINE_FIXTURE.test(title)) return blocked("The decline fixture is never a candidate.");
  await inspector.getByRole("button", { name: /^Cancel Promise(?:…|\.\.\.)$/ }).click();
  const dialog = hub.getByRole("dialog", { name: "Cancel This Promise" });
  const confirm = dialog.getByRole("button", { name: "Cancel Promise", exact: true });
  await expect(confirm).toBeDisabled();
  const job = process.env.GREEN_GOODS_QA_JOB ?? "preview";
  const reason =
    "QA canceled the season's last live promise ADM-137 " +
    createHash("sha256").update(job).digest("hex").slice(0, 12);
  await dialog.getByRole("textbox", { name: /^Reason/ }).fill(reason);
  await expect(confirm).toBeEnabled();
  const backToCycles = async () => {
    await hub.goto(new URL(`/garden/pool?gardenId=${garden}`, hub.url()).href);
    await expect(slot).toBeVisible({ timeout: 45_000 });
  };
  if (mode === "preview") {
    await dialog.getByRole("button", { name: "Keep It Live", exact: true }).click();
    await expect(dialog).toBeHidden();
    await backToCycles();
    await expect(cancelSeasonAct(slot)).toHaveCount(0);
    return;
  }
  await qa.authorizeWrite(hub, garden, {
    contracts: [pooling],
    requests: UPLOAD_REQUESTS,
    acceptsCall: async (data) => {
      const call = decodeFunctionData({ abi, data });
      if (qa.broadcasts.length || call.functionName !== "cancelCommitment" || call.args?.[0] !== id)
        return false;
      // Still the season's only live promise, and still cancelable.
      const [current, cycle] = await Promise.all([promiseState(id), readCycle(seasonId)]);
      if (![1, 2, 3].includes(current) || cycle.state !== 2 || cycle.liveCommitmentCount !== 1)
        return false;
      const cid = String(call.args?.[1]).replace(/^ipfs:\/\//, "");
      if (!CID.test(cid)) return false;
      const pinned = await getJsonByHash<{ version: number; reason: string }>(cid);
      return pinned.version === 1 && pinned.reason === reason;
    },
  });
  await confirm.click();
  await expect(dialog).toBeHidden({ timeout: 120_000 });
  expect(qa.broadcasts).toHaveLength(1);
  await qa.confirmBroadcasts();
  expect(await promiseState(id)).toBe(6);
  expect(await readCycle(seasonId)).toMatchObject({ state: 2, liveCommitmentCount: 0 });
  // With no live promise left, the season's cancel act is offered again. It is not pressed.
  await expect(async () => {
    await backToCycles();
    await expect(cancelSeasonAct(slot)).toBeVisible({ timeout: 10_000 });
  }).toPass({ intervals: [5_000, 10_000], timeout: 120_000 });
}

test.use({ identity: "steward" });

test("QA-SEASON-LAST-PROMISE Read the withheld season cancel and the last promise's cancel dialog", async ({
  qa,
}) => lastLivePromise(qa, "preview"));

test.describe("Cancel the season's last live promise", () => {
  test.use({ writes: true });
  test("ADM-137 Cancel Season… is offered only while the season has no live commitments", async ({
    qa,
  }) => lastLivePromise(qa, "write"));
});

// QA-SEASON2-WINDDOWN: the fixture ADM-137 needs, approved on its own. It expires the past-due
// promises Afo named in beta pool 2's Season 2, and nothing else, so one promise that can still be
// canceled (#84) is left for ADM-137. It runs after the Hub batch (ADM-064 expires #10 and ADM-081
// cancels #11) and before ADM-137. Before each signature it reads the promise again on chain: in
// pool 2, in Season 2, expirable (offered, requested, accepted or ready for confirmation, as
// TerminalLib.expireCommitment requires) and past its due date; a promise that no longer qualifies
// is skipped and the reason recorded. Cycle-less promises are never on the list.
const WINDDOWN = [12n, 13n, 14n, 17n, 18n, 83n] as const;
const WINDDOWN_POOL = 2n;
const WINDDOWN_SEASON = 2n;
const STATES = [
  "none",
  "offered",
  "requested",
  "accepted",
  "ready for confirmation",
  "fulfilled",
  "canceled",
  "expired",
  "disputed",
];

/** Whether a listed promise may be expired now, and why, read on chain. */
async function standing(id: bigint) {
  const [promise, block] = await Promise.all([
    rpc.readContract({
      address: pooling,
      abi,
      functionName: "getCommitment",
      args: [id],
    }) as Promise<{ poolId: bigint; cycleId: bigint; state: number; dueDate: bigint }>,
    rpc.getBlock(),
  ]);
  const state = STATES[promise.state] ?? `state ${promise.state}`;
  const no = (why: string) => ({ id, eligible: false, why });
  if (promise.poolId !== WINDDOWN_POOL) return no(`in pool ${promise.poolId}, not pool 2`);
  if (promise.cycleId !== WINDDOWN_SEASON)
    return no(promise.cycleId ? `in cycle ${promise.cycleId}, not Season 2` : "outside any season");
  if (![1, 2, 3, 4].includes(promise.state)) return no(`${state}, so it cannot be expired`);
  const due = promise.dueDate || (await readCycle(promise.cycleId)).endTime;
  if (!due || block.timestamp <= due) return no(`${state} but not past due yet`);
  const date = new Date(Number(due) * 1000).toISOString().slice(0, 10);
  return { id, eligible: true, why: `${state}, due ${date}` };
}

async function windDown(qa: QaCase, mode: "preview" | "write") {
  if (!new URL(profile.hubOrigin).hostname.startsWith("beta."))
    return blocked("The Season 2 wind-down is scoped to beta only.");
  const { garden, poolId, pool } = await designatedPool();
  if (poolId !== WINDDOWN_POOL || pool.openSeasonCycleId !== WINDDOWN_SEASON)
    return blocked("Needs pool 2 with Season 2 open, as the approved scope names.");
  const note = (type: string, description: string) =>
    test.info().annotations.push({ type, description });
  const plan = await Promise.all(WINDDOWN.map(standing));
  for (const step of plan)
    note(step.eligible ? "would expire" : "would skip", `#${step.id}: ${step.why}`);
  const expiring = plan.filter((step) => step.eligible);
  const season = await readCycle(WINDDOWN_SEASON);
  note(
    "Season 2 live promises",
    `${season.liveCommitmentCount} now, ${season.liveCommitmentCount - expiring.length} after the wind-down`
  );
  if (!expiring.length)
    return blocked("No promise on the approved list can still be expired; nothing would be sent.");
  const { hub } = await poolConsole(qa, garden);
  const list = hub.getByTestId("pool-commitments");
  await list.getByRole("button", { name: /^Past due \(\d+\)$/ }).click();
  const expireAct = (id: bigint) =>
    list
      .getByTestId(`pool-commitment-${id}`)
      .getByRole("button", { name: /^Expire Now(?:…|\.\.\.)$/ })
      .filter({ visible: true });
  // Each promise it would expire is offered Expire Now… in the Past due list.
  for (const step of expiring) await expect(expireAct(step.id)).toBeVisible({ timeout: 45_000 });
  if (mode === "preview") return;
  let current: bigint | undefined;
  const expired: bigint[] = [];
  await qa.authorizeWrite(hub, garden, {
    contracts: [pooling],
    requests: [],
    acceptsCall: async (data) =>
      current !== undefined &&
      !expired.includes(current) &&
      qa.broadcasts.length < WINDDOWN.length &&
      data === encodeFunctionData({ abi, functionName: "expireCommitment", args: [current] }) &&
      (await standing(current)).eligible,
  });
  for (const id of WINDDOWN) {
    const now = await standing(id);
    if (!now.eligible) {
      note("skipped", `#${id}: ${now.why}`);
      continue;
    }
    const before = qa.broadcasts.length;
    current = id;
    await expireAct(id).click();
    const dialog = hub.getByRole("alertdialog", { name: "Expire This Promise" });
    await expect(dialog).toContainText("is past due.");
    await dialog.getByRole("button", { name: "Expire Now", exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 120_000 });
    await expect
      .poll(() => qa.broadcasts.length, { message: `#${id}'s expiry was sent`, timeout: 120_000 })
      .toBe(before + 1);
    await qa.confirmBroadcasts();
    expect(await promiseState(id)).toBe(7);
    expired.push(id);
    current = undefined;
    note("expired", `#${id}`);
  }
  expect(qa.broadcasts).toHaveLength(expired.length);
  note(
    "Season 2 live promises after",
    String((await readCycle(WINDDOWN_SEASON)).liveCommitmentCount)
  );
}

test("QA-WINDDOWN-PLAN List what the Season 2 wind-down would expire and why", async ({ qa }) =>
  windDown(qa, "preview"));

test.describe("Wind Season 2 down for ADM-137", () => {
  test.use({ writes: true });
  test("QA-SEASON2-WINDDOWN Expire Season 2's past-due promises #12, #13, #14, #17, #18 and #83", async ({
    qa,
  }) => windDown(qa, "write"));
});
