import { createHash } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import {
  createPublicClient,
  decodeFunctionData,
  getAddress,
  http,
  isHash,
  parseAbiItem,
  type Address,
} from "viem";
import { arbitrum } from "viem/chains";
import { getJsonByHash } from "../../packages/shared/src/modules/data/ipfs/resolve";
import { appPage, hubPage } from "./qa-promise-transition";
import { canonicalReceipt } from "./qa-receipt";
import { abi, event, hashes, pooling, read, root, steward } from "./qa-request-journey";
import { blocked, expect, identityAddress, profile, test, type QaCase } from "./qa-test";

const rpc = createPublicClient({ chain: arbitrum, transport: http() });

const readCycle = (id: bigint) =>
  rpc.readContract({ address: pooling, abi, functionName: "getCycle", args: [id] }) as Promise<{
    poolId: bigint;
    cycleType: number;
    state: number;
    liveCommitmentCount: number;
    metadataCID: string;
  }>;

async function document<T>(raw: string): Promise<T> {
  const cid = raw.replace(/^ipfs:\/\//, "");
  if (!/^(?:b[a-z2-7]{30,100}|Qm[1-9A-HJ-NP-Za-km-z]{44})$/.test(cid))
    throw new Error("Invalid QA cycle document CID");
  return getJsonByHash<T>(cid);
}

async function requirePendingCampaign(garden: Address, signer: Address, poolId: bigint) {
  if (hashes("ADM-059", garden, signer).length)
    blocked(
      "This job already canceled its cycle. Reconcile the original receipt before repeating."
    );
  const prior = hashes("ADM-212", garden, signer);
  if (prior.length !== 2) blocked("Needs this job's two successful ADM-212 Campaign receipts.");
  const seeded = await event(prior[0], pooling, signer, "CycleSeeded");
  const opened = await event(prior[1], pooling, signer, "CycleOpened");
  expect(seeded).toMatchObject({ poolId, cycleType: 1 });
  expect(opened).toMatchObject({ poolId, cycleId: seeded.cycleId });
  expect(typeof opened.cycleId).toBe("bigint");
  const id = opened.cycleId as bigint;
  const cycle = await readCycle(id);
  expect(cycle).toMatchObject({ poolId, cycleType: 1 });
  if (cycle.state !== 2 || cycle.liveCommitmentCount !== 0)
    blocked("Needs the current job's still-open Campaign with no live commitments.");
  const info = await document<{ version: number; name: string }>(cycle.metadataCID);
  expect(info.version).toBe(1);
  expect(info.name).toMatch(/^SYNTHETIC QA ONLY - ADM-212 [a-f0-9]{16}$/);
  return { id, name: info.name };
}

async function cycleReview(button: Locator, hub: Page) {
  await button.click();
  const dialog = hub.getByRole("dialog", { name: /^Cancel This (?:Season|Campaign)$/ });
  await expect(dialog.getByText(/ends it for everyone in it/i)).toBeVisible();
  await expect(dialog.getByText(/keeps its own record/i)).toBeVisible();
  const confirm = dialog.getByRole("button", { name: /^Cancel (?:Season|Campaign)$/ });
  await expect(confirm).toBeDisabled();
  return { dialog, confirm };
}

const publicRecord = (page: Page) =>
  page.locator('section[aria-labelledby="public-garden-detail-commitments"]');

async function publicPage(qa: QaCase, garden: Address) {
  if (!profile.gardenName) blocked("Needs the public name of the designated QA garden.");
  const path = new URL("/gardens/" + garden.toLowerCase(), profile.appOrigin);
  const page = await qa.openSite("/");
  await page.goto(path.href);
  const heading = page.getByRole("heading", { level: 1, name: profile.gardenName, exact: true });
  const hidden = page.getByText("Garden not found", { exact: true });
  await expect(heading.or(hidden).first()).toBeVisible({ timeout: 45_000 });
  if (!(await heading.isVisible()))
    blocked("Needs a designated QA garden visible in the public archive.");
  return page;
}

async function expandPublicCycles(page: Page) {
  const section = publicRecord(page);
  await expect(section.getByRole("listitem").first()).toBeVisible({ timeout: 45_000 });
  const more = section.getByRole("button", { name: "Show More Seasons", exact: true });
  while (await more.isVisible()) {
    const rowCount = await section.getByRole("listitem").count();
    await more.click();
    await expect.poll(() => section.getByRole("listitem").count()).toBeGreaterThan(rowCount);
  }
  return section;
}

test.use({ identity: "steward" });

test("QA-CANCEL-CYCLE Read the impact and required reason without canceling", async ({ qa }) => {
  const garden = profile.gardenAddress;
  if (!garden) blocked("Needs the designated QA garden.");
  const hub = await hubPage(qa, "/garden/pool?gardenId=" + garden);
  const cycles = hub.locator('[data-component="PoolCyclesCard"]');
  const reader = hub.locator('[data-component="GardenPoolReaderView"]');
  const missing = hub.getByText("This garden has no commitment pool", { exact: true });
  await expect(cycles.or(reader).or(missing).first()).toBeVisible({ timeout: 45_000 });
  if (!(await cycles.isVisible())) blocked("Needs a managed, registered QA pool.");
  const cancel = cycles.getByRole("button", { name: /^Cancel (?:Season|Campaign)(?:…|\.\.\.)$/ });
  if (!(await cancel.count()))
    blocked("Needs a cancelable QA Season or Campaign with no live promises.");
  const { dialog, confirm } = await cycleReview(cancel.first(), hub);
  await dialog.getByRole("textbox", { name: /^Reason/i }).fill("QA cancellation preview only");
  await expect(confirm).toBeEnabled();
  await dialog.getByRole("button", { name: "Keep It", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(cancel.first()).toBeVisible();
});

test.describe("Cancel a current-job Campaign", () => {
  test.use({ writes: true });

  test("ADM-059 Cancel the current Campaign with a reason and verify public exclusion", async ({
    qa,
  }) => {
    const stewardAddress = identityAddress("steward");
    if (!profile.gardenAddress || !stewardAddress || profile.chainId !== 42161)
      blocked("Needs the designated Arbitrum QA garden and its steward.");
    const garden = getAddress(profile.gardenAddress);
    const signer = getAddress(stewardAddress);
    expect(garden).not.toBe(root);
    const [poolId, pool] = (await rpc.readContract({
      address: pooling,
      abi,
      functionName: "getPoolByGarden",
      args: [garden],
    })) as [bigint, { garden: Address; poolType: number }];
    if (!poolId || pool.poolType !== 0 || !(await steward(garden, signer)))
      blocked("Needs a local QA pool managed by the acting steward.");
    expect(getAddress(pool.garden)).toBe(garden);
    const { id, name } = await requirePendingCampaign(garden, signer, poolId);
    const site = await publicPage(qa, garden);
    const section = await expandPublicCycles(site);
    const publicRow = section.getByRole("listitem").filter({ hasText: name });
    if (!(await publicRow.isVisible()))
      blocked("Needs the current QA Campaign published in the garden archive before cancellation.");
    if (!(await section.getByRole("listitem").filter({ hasNotText: name }).count()))
      blocked("Needs a separate published cycle so the archive has a positive control.");
    const hub = await hubPage(qa, "/garden/pool?gardenId=" + garden);
    const row = hub.getByTestId("pool-cycle-" + id);
    await expect(row).toContainText(name, { timeout: 45_000 });
    const { dialog, confirm } = await cycleReview(
      row.getByRole("button", { name: /^Cancel Campaign(?:…|\.\.\.)$/ }),
      hub
    );
    await expect(dialog).toContainText(name);
    const marker = createHash("sha256").update(name).digest("hex").slice(0, 12);
    const reason = "QA canceled an empty rehearsal Campaign " + marker;
    await dialog.getByRole("textbox", { name: /^Reason/i }).fill(reason);
    await expect(confirm).toBeEnabled();
    await qa.authorizeWrite(hub, garden, {
      contracts: [pooling],
      requests: [
        /^https:\/\/agent\.greengoods\.app\/api\/uploads\/sign$/,
        /^https:\/\/uploads\.pinata\.cloud\//,
      ],
      acceptsCall: async (data) => {
        const call = decodeFunctionData({ abi, data });
        if (call.functionName !== "cancelCycle" || call.args?.[0] !== id || qa.broadcasts.length)
          return false;
        const live = await readCycle(id);
        if (live.state !== 2 || live.liveCommitmentCount !== 0) return false;
        const cid = call.args?.[1];
        if (typeof cid !== "string") return false;
        const pinned = await document<{ version: number; reason: string }>(cid);
        return pinned.version === 1 && pinned.reason === reason;
      },
    });
    await confirm.click();
    await expect(dialog).toBeHidden({ timeout: 90_000 });
    expect(qa.broadcasts).toHaveLength(1);
    await qa.confirmBroadcasts();
    const hash = hashes("ADM-059", garden, signer);
    expect(hash).toHaveLength(1);
    const canceled = await event(hash[0], pooling, signer, "CycleCancelled");
    expect(canceled).toMatchObject({ cycleId: id, poolId });
    expect(await document(String(canceled.reasonCID))).toMatchObject({ version: 1, reason });
    expect(await readCycle(id)).toMatchObject({ state: 5 });
    await expect(row.getByText(/^Cancel(?:l)?ed$/)).toBeVisible({
      timeout: 60_000,
    });
    await expect(async () => {
      await site.reload();
      const refreshed = await expandPublicCycles(site);
      await expect(refreshed.getByRole("listitem").filter({ hasText: name })).toHaveCount(0);
    }).toPass({ intervals: [3000, 5000], timeout: 90_000 });
  });
});

const poolPauseEvent = parseAbiItem("event PoolPaused(uint256 indexed poolId, string reasonCID)");
const poolResumeEvent = parseAbiItem("event PoolResumed(uint256 indexed poolId)");

async function openPoolControls(qa: QaCase, garden: Address) {
  const hub = await hubPage(qa, "/garden/pool?gardenId=" + garden);
  const status = hub.locator('[data-component="PoolStatusCard"]');
  const reader = hub.locator('[data-component="GardenPoolReaderView"]');
  const missing = hub.getByText("This garden has no commitment pool", { exact: true });
  await expect(status.or(reader).or(missing).first()).toBeVisible({ timeout: 45_000 });
  if (!(await status.isVisible())) blocked("Needs a managed, registered QA pool.");
  const pause = status.getByRole("button", { name: /^Pause(?:…|\.\.\.)$/ });
  if (!(await pause.isVisible())) blocked("Needs a QA pool in the open state.");
  await pause.click();
  const dialog = hub.getByRole("dialog", { name: "Pause This Pool", exact: true });
  await expect(dialog.getByText(/resuming clears this reason/i)).toBeVisible();
  const confirm = dialog.getByRole("button", { name: "Pause Pool", exact: true });
  await expect(confirm).toBeDisabled();
  return { confirm, dialog, hub, status };
}

test("QA-PAUSE-POOL Review the reason field and leave the QA pool open", async ({ qa }) => {
  if (!profile.gardenAddress) blocked("Needs the designated QA garden.");
  const garden = getAddress(profile.gardenAddress);
  const { confirm, dialog, status } = await openPoolControls(qa, garden);
  await dialog.getByRole("textbox", { name: /^Reason/i }).fill("QA pause preview only");
  await expect(confirm).toBeEnabled();
  await dialog.getByRole("button", { name: "Keep Running", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(status.getByRole("button", { name: /^Pause(?:…|\.\.\.)$/ })).toBeVisible();
});

test.describe("Pause and resume the designated QA pool", () => {
  test.use({ writes: true });

  test("ADM-060 Verify the pause reason and restore promise composition when the pool resumes", async ({
    qa,
  }) => {
    const actor = identityAddress("steward");
    if (!profile.gardenAddress || !actor || profile.chainId !== arbitrum.id)
      blocked("Needs the designated Arbitrum QA garden and its steward.");
    const garden = getAddress(profile.gardenAddress),
      signer = getAddress(actor);
    expect(garden).not.toBe(root);
    const [id, pool] = (await rpc.readContract({
      address: pooling,
      abi,
      functionName: "getPoolByGarden",
      args: [garden],
    })) as [bigint, { garden: Address; poolType: number; state: number }];
    if (!id || pool.poolType !== 0 || pool.state !== 3 || !(await steward(garden, signer)))
      blocked("Needs an open local QA pool managed by the acting steward.");
    expect(getAddress(pool.garden)).toBe(garden);
    if (hashes("ADM-060", garden, signer).length)
      blocked("This job already changed the pool. Reconcile its prior pause and resume receipts.");

    const app = await appPage(qa);
    const appPool = async () => {
      await app.goto(new URL("/home/" + garden, profile.appOrigin).href);
      await app
        .getByTestId("garden-header")
        .filter({ visible: true })
        .getByTestId("tab-pool")
        .click();
    };
    const choice = app.getByRole("button", { name: "Offer or Request", exact: true });
    const offer = app.getByRole("button", { name: /^Offer(?:$| Something you can)/ });
    const entry = choice.or(offer);
    await appPool();
    if (!(await entry.first().isVisible()))
      blocked("Needs an eligible QA steward who can compose an offer in the open App pool.");
    const { confirm, dialog, hub, status } = await openPoolControls(qa, garden);
    const job = process.env.GREEN_GOODS_QA_JOB ?? "";
    const reason =
      "QA pause rehearsal " + createHash("sha256").update(job).digest("hex").slice(0, 12);
    await dialog.getByRole("textbox", { name: /^Reason/i }).fill(reason);
    await qa.authorizeWrite(hub, garden, {
      contracts: [pooling],
      requests: [
        /^https:\/\/agent\.greengoods\.app\/api\/uploads\/sign$/,
        /^https:\/\/uploads\.pinata\.cloud\//,
      ],
      acceptsCall: async (data) => {
        const call = decodeFunctionData({ abi, data });
        if (call.functionName !== "pausePool" || call.args?.[0] !== id || qa.broadcasts.length)
          return false;
        if ((await read("getPool", id)).state !== 3) return false;
        const cid = call.args?.[1];
        if (typeof cid !== "string") return false;
        const pinned = await document<{ version: number; reason: string }>(cid);
        return pinned.version === 1 && pinned.reason === reason;
      },
    });
    try {
      await confirm.click();
      await expect(dialog).toBeHidden({ timeout: 90_000 });
      expect(qa.broadcasts).toHaveLength(1);
      const pauseHash = qa.broadcasts[0];
      if (!isHash(pauseHash)) throw new Error("Expected the exact QA pause broadcast hash");
      const paused = await event(pauseHash, pooling, signer, "PoolPaused");
      expect(paused).toMatchObject({ poolId: id });
      expect(await document(String(paused.reasonCID))).toMatchObject({ version: 1, reason });
      await expect(async () => {
        await appPool();
        await expect(app.locator('[data-component="PoolPauseReason"]')).toContainText(reason);
        await expect(entry).toHaveCount(0);
      }).toPass({ intervals: [3000, 5000], timeout: 90_000 });
    } finally {
      const pauseHash = qa.broadcasts[0];
      // Restore only this run's own confirmed pause, including after a failed UI assertion.
      if (pauseHash && isHash(pauseHash)) {
        const receipt = await canonicalReceipt(arbitrum, pauseHash);
        const paused = await event(pauseHash, pooling, signer, "PoolPaused");
        expect(paused).toMatchObject({ poolId: id });
        await qa.confirmBroadcasts();
        await qa.authorizeWrite(hub, garden, {
          contracts: [pooling],
          requests: [],
          acceptsCall: async (data) => {
            const call = decodeFunctionData({ abi, data });
            if (
              call.functionName !== "resumePool" ||
              call.args?.[0] !== id ||
              qa.broadcasts.length !== 1
            )
              return false;
            const [pauses, resumes, live] = await Promise.all([
              rpc.getLogs({
                address: pooling,
                event: poolPauseEvent,
                args: { poolId: id },
                fromBlock: receipt.blockNumber,
              }),
              rpc.getLogs({
                address: pooling,
                event: poolResumeEvent,
                args: { poolId: id },
                fromBlock: receipt.blockNumber,
              }),
              read("getPool", id),
            ]);
            return (
              live.state === 4 &&
              resumes.length === 0 &&
              pauses.length === 1 &&
              pauses[0].transactionHash === pauseHash
            );
          },
        });
        await hub.reload();
        await status.getByRole("button", { name: "Resume Pool", exact: true }).click();
        await expect(status.getByRole("button", { name: /^Pause(?:…|\.\.\.)$/ })).toBeVisible({
          timeout: 90_000,
        });
        expect(qa.broadcasts).toHaveLength(2);
        await qa.confirmBroadcasts();
        const hashesOfRun = hashes("ADM-060", garden, signer);
        expect(hashesOfRun).toHaveLength(2);
        expect(await event(hashesOfRun[1], pooling, signer, "PoolResumed")).toMatchObject({
          poolId: id,
        });
        expect((await read("getPool", id)).state).toBe(3);
      }
    }
    await expect(async () => {
      await appPool();
      await expect(app.locator('[data-component="PoolPauseReason"]')).toHaveCount(0);
      await expect(entry.first()).toBeEnabled();
    }).toPass({ intervals: [3000, 5000], timeout: 90_000 });
    if (await choice.isVisible()) await choice.click();
    await offer.click();
    await expect(app.getByLabel("Name it", { exact: true })).toBeVisible();
  });
});
