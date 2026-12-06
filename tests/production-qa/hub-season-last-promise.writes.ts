// ADM-137: Cancel Season… is withheld while the open season has a live promise, and offered again
// once its last live promise is canceled from the inspector (ADM-081's act). The case acts only
// when the designated pool's open season has exactly one live promise and that promise can still be
// canceled; it never cancels the season itself, so the pool stays open with an open season that has
// no live promises, which is the state ADM-138 and ADM-151 start from. Promises outside the season
// (the decline fixture and other cycle-less promises) are never candidates.
import { createHash } from "node:crypto";
import type { Locator } from "@playwright/test";
import { decodeFunctionData } from "viem";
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
import { blocked, expect, test, type QaCase } from "./qa-test";

const LIVE = ["OFFERED", "REQUESTED", "ACCEPTED", "READY_FOR_CONFIRMATION"];
/** Cancel Promise… is offered only before a promise is ready for confirmation. */
const CANCELABLE = ["OFFERED", "REQUESTED", "ACCEPTED"];
const CID = /^(?:b[a-z2-7]{30,100}|Qm[1-9A-HJ-NP-Za-km-z]{44})$/;

const readCycle = (id: bigint) =>
  rpc.readContract({ address: pooling, abi, functionName: "getCycle", args: [id] }) as Promise<{
    poolId: bigint;
    state: number;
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
