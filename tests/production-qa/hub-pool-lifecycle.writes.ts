// Lane B: the pool console's lifecycle acts in the designated QA garden (Close, Archive and Reopen
// the pool; Resume; Cancel, End and Archive a season; open a seeded season; approve a take-up).
// Each act has a read-only preview (QA-…) that walks to the act's confirmation, reads it and backs
// out, or reads why the act is not offered and stops Blocked with that reason. The catalog case
// (ADM-…) makes the one write Afo's approval names, with the exact call checked before signing.
// A preview that reaches a wallet prompt answers it in the page (qa-hub-acts.ts), never sends.
import { createHash } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { decodeFunctionData, encodeFunctionData, getAddress, type Address } from "viem";
import { abi, pooling } from "./qa-request-journey";
import {
  CONFIRM_IN_WALLET,
  CONFIRMING,
  designatedPool,
  dialogNamed,
  holdSends,
  jobPromise,
  NOTHING_CHANGED,
  poolConsole,
  poolingCall,
  rpc,
  UPLOAD_REQUESTS,
} from "./qa-hub-acts";
import { blocked, expect, test, type QaCase } from "./qa-test";

type Mode = "preview" | "write";

interface CycleOnChain {
  poolId: bigint;
  cycleType: number;
  state: number;
  liveCommitmentCount: number;
}
const readCycle = (id: bigint) =>
  rpc.readContract({
    address: pooling,
    abi,
    functionName: "getCycle",
    args: [id],
  }) as Promise<CycleOnChain>;
const readPool = (id: bigint) =>
  rpc.readContract({ address: pooling, abi, functionName: "getPool", args: [id] }) as Promise<{
    state: number;
    openSeasonCycleId: bigint;
    liveCommitmentCount: number;
    nonTerminalCycleCount: number;
  }>;

/** A synthetic name or reason tied to this job, so a rerun never mistakes another job's record. */
function marker(caseId: string) {
  const job = process.env.GREEN_GOODS_QA_JOB ?? "preview";
  return caseId + " " + createHash("sha256").update(job).digest("hex").slice(0, 12);
}

/** The one call a write case may send: exactly this calldata, once, while `still` holds. */
function exactly(qa: QaCase, data: `0x${string}`, still: () => Promise<boolean>, index = 0) {
  return async (sent: `0x${string}`) =>
    qa.broadcasts.length === index && sent === data && (await still());
}

/** The wind-down line the console shows instead of Close Pool…, read against the chain. */
async function expectCloseBlocked(status: Locator, live: number, cycles: number) {
  const line = status.locator('[data-slot="close-blocked"]');
  await expect(line).toBeVisible({ timeout: 45_000 });
  await expect(line).toContainText(
    new RegExp(`${live} live promises? and ${cycles} unfinished cycles? must be wound down`)
  );
}

async function closePool(qa: QaCase, mode: Mode) {
  const { garden, poolId, pool } = await designatedPool();
  if (![3, 4].includes(pool.state)) blocked("Needs an open or paused QA pool to close.");
  const { hub, status } = await poolConsole(qa, garden);
  const open = status.getByRole("button", { name: /^Close Pool(?:…|\.\.\.)$/ });
  if (pool.liveCommitmentCount || pool.nonTerminalCycleCount) {
    await expectCloseBlocked(status, pool.liveCommitmentCount, pool.nonTerminalCycleCount);
    await expect(open).toHaveCount(0);
    return blocked(
      `Needs a pool with no live promises and every cycle finished. The designated pool has live promises (${pool.liveCommitmentCount}) and unfinished cycles (${pool.nonTerminalCycleCount}) that hold the QA garden's own fixtures, so ADM-061 needs a disposable QA pool.`
    );
  }
  await open.click();
  const dialog = dialogNamed(hub, "Close This Pool");
  await expect(dialog).toContainText(
    "Closing ends participation for every member. Every cycle is finished and no promise is live; history stays with the garden. Archiving and reopening stay available."
  );
  const confirm = dialog.getByRole("button", { name: "Close Pool", exact: true });
  if (mode === "preview") {
    await dialog.getByRole("button", { name: "Keep Open", exact: true }).click();
    await expect(dialog).toBeHidden();
    return;
  }
  await qa.authorizeWrite(hub, garden, {
    contracts: [pooling],
    requests: [],
    acceptsCall: exactly(
      qa,
      encodeFunctionData({ abi, functionName: "closePool", args: [poolId] }),
      async () => {
        const live = await readPool(poolId);
        return (
          [3, 4].includes(live.state) && !live.liveCommitmentCount && !live.nonTerminalCycleCount
        );
      }
    ),
  });
  await confirm.click();
  await expect(dialog).toBeHidden({ timeout: 120_000 });
  expect(qa.broadcasts).toHaveLength(1);
  await qa.confirmBroadcasts();
  expect((await readPool(poolId)).state).toBe(5);
  await expect(
    status.getByText(
      "The pool is closed. Its history stays with the garden. Archiving it keeps that history; reopening starts the next era.",
      { exact: true }
    )
  ).toBeVisible({ timeout: 90_000 });
  return blocked(
    "Close verified in the Hub and on chain. The App's closed Pool tab is read by the App owner's PWA case once its closed-pool copy is named in the catalog."
  );
}

async function archiveAndReopen(qa: QaCase, mode: Mode) {
  const { garden, poolId, pool } = await designatedPool();
  if (pool.state !== 5)
    return blocked(
      "Needs a closed QA pool. The designated pool is not closed; ADM-061 closes a disposable pool first."
    );
  const { hub, status } = await poolConsole(qa, garden);
  await status.getByRole("button", { name: /^Archive Pool(?:…|\.\.\.)$/ }).click();
  const archive = dialogNamed(hub, "Archive This Pool");
  await expect(archive).toContainText(
    "Archiving keeps this closed pool’s seasons, promises, reasons, and history readable. Reopening later begins from set-up."
  );
  if (mode === "preview") {
    await archive.getByRole("button", { name: "Keep Closed", exact: true }).click();
    await expect(archive).toBeHidden();
    return;
  }
  const still = (state: number) => async () => (await readPool(poolId)).state === state;
  await qa.authorizeWrite(hub, garden, {
    contracts: [pooling],
    requests: [],
    acceptsCall: async (data) =>
      (await exactly(
        qa,
        encodeFunctionData({ abi, functionName: "compostPool", args: [poolId] }),
        still(5)
      )(data)) ||
      (await exactly(
        qa,
        encodeFunctionData({ abi, functionName: "reopenPool", args: [poolId, false] }),
        still(6),
        1
      )(data)),
  });
  await archive.getByRole("button", { name: "Archive Pool", exact: true }).click();
  await expect(archive).toBeHidden({ timeout: 120_000 });
  await qa.confirmBroadcasts();
  expect((await readPool(poolId)).state).toBe(6);
  await expect(status.getByText("Archived", { exact: true })).toBeVisible({ timeout: 90_000 });
  await status.getByRole("button", { name: /^Reopen Pool(?:…|\.\.\.)$/ }).click();
  const reopen = dialogNamed(hub, "Reopen This Pool");
  await expect(reopen).toContainText(
    "Reopening moves the archived pool back to set-up. Members still cannot take part until a season opens again; history is preserved."
  );
  await reopen.getByRole("button", { name: "Reopen to Set-Up", exact: true }).click();
  await expect(reopen).toBeHidden({ timeout: 120_000 });
  expect(qa.broadcasts).toHaveLength(2);
  await qa.confirmBroadcasts();
  expect((await readPool(poolId)).state).toBe(2);
  await expect(status.getByText("Set up, no season yet", { exact: true })).toBeVisible({
    timeout: 90_000,
  });
  return blocked(
    "Archive and reopen verified. Starting and opening a season again is ADM-057's guarded write in the same job."
  );
}

async function resumePool(qa: QaCase, mode: Mode) {
  const { garden, poolId, pool } = await designatedPool();
  const { hub, status } = await poolConsole(qa, garden);
  const resume = status.getByRole("button", { name: "Resume Pool", exact: true });
  const reasonText = marker("ADM-164");
  if (pool.state !== 4) {
    if (pool.state !== 3) blocked("Needs an open or paused QA pool.");
    if (mode === "preview") {
      await expect(status.getByRole("button", { name: /^Pause(?:…|\.\.\.)$/ })).toBeVisible();
      await expect(resume).toHaveCount(0);
      return blocked(
        "Needs a paused QA pool. The designated pool is open; pausing it is part of ADM-164's guarded write (ADM-060's pause)."
      );
    }
    // The write pauses first, with a reason of its own, then resumes.
    await status.getByRole("button", { name: /^Pause(?:…|\.\.\.)$/ }).click();
    const dialog = dialogNamed(hub, "Pause This Pool");
    await dialog
      .getByRole("textbox", { name: /^Reason/i })
      .fill("QA pause before resume " + reasonText);
    await qa.authorizeWrite(hub, garden, {
      contracts: [pooling],
      requests: UPLOAD_REQUESTS,
      acceptsCall: async (data) => {
        const call = decodeFunctionData({ abi, data });
        return (
          qa.broadcasts.length === 0 &&
          call.functionName === "pausePool" &&
          call.args?.[0] === poolId &&
          (await readPool(poolId)).state === 3
        );
      },
    });
    await dialog.getByRole("button", { name: "Pause Pool", exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 120_000 });
    await qa.confirmBroadcasts();
    await expect(resume).toBeVisible({ timeout: 90_000 });
  }
  const prior = qa.broadcasts.length;
  const sends = await holdSends(hub);
  const line = status.locator('[data-component="ActPhaseLine"]');
  if (mode === "write")
    await qa.authorizeWrite(hub, garden, {
      contracts: [pooling],
      requests: [],
      acceptsCall: exactly(
        qa,
        encodeFunctionData({ abi, functionName: "resumePool", args: [poolId] }),
        async () => (await readPool(poolId)).state === 4,
        prior
      ),
    });
  await resume.click();
  expect(poolingCall(await sends.waitForAsk()).functionName).toBe("resumePool");
  await expect(line).toHaveText(CONFIRM_IN_WALLET);
  await expect(resume).toBeDisabled();
  if (mode === "preview") {
    await sends.decline();
    await expect(line).toHaveText(NOTHING_CHANGED, { timeout: 30_000 });
    await expect(resume).toBeEnabled();
    expect((await readPool(poolId)).state).toBe(4);
    return;
  }
  await sends.release();
  await expect(line).toHaveText(
    new RegExp(`${CONFIRMING.source}|^Resumed\\. The pool reads open once the index shows it\\.$`),
    { timeout: 60_000 }
  );
  await expect(resume).toBeDisabled();
  await expect(line).toHaveText("Resumed. The pool reads open once the index shows it.", {
    timeout: 120_000,
  });
  expect(qa.broadcasts).toHaveLength(prior + 1);
  await qa.confirmBroadcasts();
  expect((await readPool(poolId)).state).toBe(3);
  await expect(status.getByRole("button", { name: /^Pause(?:…|\.\.\.)$/ })).toBeVisible({
    timeout: 120_000,
  });
  await expect(line).toHaveCount(0);
}

/** The current season's slot, with the chain's open season. */
async function seasonSlot(qa: QaCase) {
  const { garden, poolId, pool } = await designatedPool();
  const { hub, cycles } = await poolConsole(qa, garden);
  const slot = cycles.getByTestId("pool-cycles-season");
  await expect(slot).toBeVisible({ timeout: 45_000 });
  const seasonId = pool.openSeasonCycleId;
  const season = seasonId ? await readCycle(seasonId) : undefined;
  return { garden, poolId, pool, hub, cycles, slot, seasonId, season };
}

/** Why a season act is not offered, as the slot says it, then Blocked with the chain's reason. */
async function seasonStillLive(slot: Locator, live: number, caseId: string): Promise<never> {
  await expect(slot).toContainText(
    new RegExp(
      `${live} promises? (?:are|is) still live\\. It can end once each is kept, canceled or expired\\.`
    )
  );
  return blocked(
    `${caseId} needs an open season with no live promises. The designated pool's open season has ${live} live promises; they are the QA garden's own fixtures (past-due promises can be expired by ADM-064 first).`
  );
}

async function cancelSeason(qa: QaCase, mode: Mode) {
  const { garden, poolId, hub, cycles, slot, seasonId, season } = await seasonSlot(qa);
  if (!season || ![1, 2].includes(season.state))
    return blocked("Needs a seeded or open QA season.");
  const cancel = slot.getByRole("button", { name: /^Cancel Season(?:…|\.\.\.)$/ });
  if (season.liveCommitmentCount) {
    await expect(cancel).toHaveCount(0);
    return seasonStillLive(slot, season.liveCommitmentCount, "ADM-138");
  }
  await cancel.click();
  const dialog = dialogNamed(hub, "Cancel This Season");
  await expect(dialog).toContainText(
    "has no live promises. Canceling ends it for everyone in it; each promise keeps its own record, and members see the reason you give here."
  );
  const confirm = dialog.getByRole("button", { name: "Cancel Season", exact: true });
  await expect(confirm).toBeDisabled();
  const reason = "QA canceled a rehearsal season " + marker("ADM-138");
  await dialog.getByRole("textbox", { name: /^Reason/i }).fill(reason);
  await expect(confirm).toBeEnabled();
  if (mode === "preview") {
    await dialog.getByRole("button", { name: "Keep It", exact: true }).click();
    await expect(dialog).toBeHidden();
    return;
  }
  await qa.authorizeWrite(hub, garden, {
    contracts: [pooling],
    requests: UPLOAD_REQUESTS,
    acceptsCall: async (data) => {
      const call = decodeFunctionData({ abi, data });
      if (qa.broadcasts.length === 0)
        return (
          call.functionName === "cancelCycle" &&
          call.args?.[0] === seasonId &&
          (await readCycle(seasonId)).liveCommitmentCount === 0
        );
      // The replacement season: its seed, then its opening (ADM-057's calls).
      if (qa.broadcasts.length === 1)
        return (
          call.functionName === "seedCycle" && call.args?.[0] === poolId && call.args?.[1] === 0
        );
      return qa.broadcasts.length === 2 && call.functionName === "openCycle";
    },
  });
  await confirm.click();
  await expect(dialog).toBeHidden({ timeout: 120_000 });
  await qa.confirmBroadcasts();
  expect((await readCycle(seasonId)).state).toBe(5);
  await expect(slot.getByText("No season running", { exact: true })).toBeVisible({
    timeout: 90_000,
  });
  await startSeason(hub, cycles, "ADM-138");
  expect(qa.broadcasts).toHaveLength(3);
  await qa.confirmBroadcasts();
  const replaced = await readPool(poolId);
  expect(replaced.openSeasonCycleId).not.toBe(seasonId);
  expect((await readCycle(replaced.openSeasonCycleId)).state).toBe(2);
}

/** Starts and opens a season with the standard split, as ADM-057 does. */
async function startSeason(hub: Page, cycles: Locator, caseId: string) {
  await cycles.getByRole("button", { name: "Start Season", exact: true }).click();
  const dialog = hub.getByRole("dialog", { name: "Start a Season" });
  await dialog
    .getByRole("textbox", { name: /^Name(?:\s*\*)?$/i })
    .fill("SYNTHETIC QA ONLY - " + marker(caseId));
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  await dialog.getByLabel(/^Starts(?:\s*\*)?$/i).fill(day(0));
  await dialog.getByLabel(/^Runs through(?:\s*\*)?$/i).fill(day(14));
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await dialog.getByText("Garden-led (standard)", { exact: true }).click();
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await dialog.getByRole("button", { name: "Open to the Garden", exact: true }).click();
  await expect(dialog.getByText("The season is open", { exact: true })).toBeVisible({
    timeout: 180_000,
  });
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
}

async function endSeason(qa: QaCase, mode: Mode) {
  const { garden, hub, cycles, slot, seasonId, season } = await seasonSlot(qa);
  if (!season || season.state !== 2) return blocked("Needs an open QA season.");
  const end = slot.getByRole("button", { name: /^End Season(?:…|\.\.\.)$/ });
  if (season.liveCommitmentCount) {
    await expect(end).toHaveCount(0);
    return seasonStillLive(slot, season.liveCommitmentCount, "ADM-151");
  }
  await end.click();
  const dialog = dialogNamed(hub, "End This Season");
  await expect(dialog).toContainText("Writing to");
  await expect(dialog).toContainText("’s pool");
  await expect(dialog).toContainText(
    "Nobody can make or take up promises in this season any more. Its record is reconciled and ready for an impact certificate, and a new season can start."
  );
  if (mode === "preview") {
    await dialog.getByRole("button", { name: "Keep Running", exact: true }).click();
    await expect(dialog).toBeHidden();
    return;
  }
  await qa.authorizeWrite(hub, garden, {
    contracts: [pooling],
    requests: [],
    acceptsCall: exactly(
      qa,
      encodeFunctionData({ abi, functionName: "closeCycle", args: [seasonId] }),
      async () => {
        const live = await readCycle(seasonId);
        return live.state === 2 && live.liveCommitmentCount === 0;
      }
    ),
  });
  await dialog.getByRole("button", { name: "End Season", exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 120_000 });
  expect(qa.broadcasts).toHaveLength(1);
  await qa.confirmBroadcasts();
  expect((await readCycle(seasonId)).state).toBe(3);
  await expect(slot.getByText("No season running", { exact: true })).toBeVisible({
    timeout: 90_000,
  });
  await expect(slot.getByRole("button", { name: "Start Season", exact: true })).toBeVisible();
  const row = cycles.getByTestId("pool-cycle-" + seasonId);
  await expect(row.getByText("Reconciled", { exact: true })).toBeVisible({ timeout: 90_000 });
  await expect(row.getByRole("button", { name: /^Archive(?:…|\.\.\.)/ })).toBeVisible();
}

async function archiveSeason(qa: QaCase, mode: Mode) {
  const { garden, hub, cycles } = await seasonSlot(qa);
  const reconciled = cycles
    .locator('[data-testid^="pool-cycle-"]')
    .filter({ has: hub.getByText("Reconciled", { exact: true }) });
  const found = await reconciled
    .first()
    .waitFor({ timeout: 30_000 })
    .then(() => true)
    .catch(() => false);
  if (!found)
    return blocked(
      "Needs a season listed under Finished as Reconciled. The designated pool has none; ADM-151 ends one first."
    );
  const row = reconciled.first();
  const id = BigInt((await row.getAttribute("data-testid"))!.replace("pool-cycle-", ""));
  expect((await readCycle(id)).state).toBe(3);
  await row.getByRole("button", { name: /^Archive(?:…|\.\.\.)/ }).click();
  const dialog = dialogNamed(hub, "Archive This Season");
  await expect(dialog).toContainText(
    "Archiving is final. After it, no impact certificate can be made for this season, so make one first if the garden wants it. The season stays readable in the pool’s history."
  );
  await expect(dialog).toContainText("’s pool");
  if (mode === "preview") {
    await dialog.getByRole("button", { name: "Not Now", exact: true }).click();
    await expect(dialog).toBeHidden();
    return;
  }
  await qa.authorizeWrite(hub, garden, {
    contracts: [pooling],
    requests: [],
    acceptsCall: exactly(
      qa,
      encodeFunctionData({ abi, functionName: "compostCycle", args: [id] }),
      async () => (await readCycle(id)).state === 3
    ),
  });
  await dialog.getByRole("button", { name: "Archive Season", exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 120_000 });
  expect(qa.broadcasts).toHaveLength(1);
  await qa.confirmBroadcasts();
  expect((await readCycle(id)).state).toBe(4);
  const archived = cycles.getByTestId("pool-cycle-" + id);
  await expect(archived.getByText("Finished", { exact: true })).toBeVisible({ timeout: 90_000 });
  await expect(archived.getByRole("button")).toHaveCount(0);
}

/**
 * Leaves the next season prepared, not open, for ADM-209: Start Season's first prompt (seedCycle)
 * goes to the QA wallet and its second (openCycle) is declined in the page, as a steward who stops
 * after preparing it would. Runs only when no season is running or prepared, so after ADM-151 and
 * ADM-153 in the same job. One broadcast.
 */
async function seedNextSeason(qa: QaCase, mode: Mode) {
  const { garden, poolId, pool, hub, cycles, slot } = await seasonSlot(qa);
  if (pool.openSeasonCycleId)
    return blocked("Needs no running season. ADM-151 ends the open one first.");
  if (await slot.getByText("Prepared, not open yet", { exact: true }).isVisible())
    return blocked("A season is already prepared; ADM-209 opens it.");
  if (pool.state !== 3) return blocked("Needs the QA pool open.");
  const name = "SYNTHETIC QA ONLY - " + marker("QA-SEED-NEXT-SEASON");
  await cycles.getByRole("button", { name: "Start Season", exact: true }).click();
  const dialog = hub.getByRole("dialog", { name: "Start a Season" });
  await dialog.getByRole("textbox", { name: /^Name(?:\s*\*)?$/i }).fill(name);
  // The page's own calendar days, as the date fields read them: today through two weeks on, so
  // the relay Campaigns (ADM-038, ADM-212) fit inside it.
  const [first, last] = await hub.evaluate(() => {
    const day = (offset: number) => {
      const d = new Date(Date.now() + offset * 86_400_000);
      const pad = (n: number) => String(n).padStart(2, "0");
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    };
    return [day(0), day(14)];
  });
  await dialog.getByLabel(/^Starts(?:\s*\*)?$/i).fill(first);
  await dialog.getByLabel(/^Runs through(?:\s*\*)?$/i).fill(last);
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await dialog.getByText("Garden-led (standard)", { exact: true }).click();
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await expect(
    dialog.getByText("Your wallet will ask you twice, one after the other.", { exact: true })
  ).toBeVisible();
  await expect(dialog).toContainText(name);
  const submit = dialog.getByRole("button", { name: "Open to the Garden", exact: true });
  await expect(submit).toBeEnabled();
  if (mode === "preview") {
    await hub.keyboard.press("Escape");
    return;
  }
  const sends = await holdSends(hub);
  await qa.authorizeWrite(hub, garden, {
    contracts: [pooling],
    requests: UPLOAD_REQUESTS,
    acceptsCall: async (data) => {
      const call = decodeFunctionData({ abi, data });
      const live = await readPool(poolId);
      return (
        qa.broadcasts.length === 0 &&
        call.functionName === "seedCycle" &&
        call.args?.[0] === poolId &&
        call.args?.[1] === 0 &&
        live.openSeasonCycleId === 0n
      );
    },
  });
  await submit.click();
  expect(poolingCall(await sends.waitForAsk(1)).functionName).toBe("seedCycle");
  await sends.release();
  await expect.poll(() => qa.broadcasts.length, { timeout: 120_000 }).toBe(1);
  await qa.confirmBroadcasts();
  // The second prompt opens it: the steward stops here, so the season stays prepared.
  expect(poolingCall(await sends.waitForAsk(2)).functionName).toBe("openCycle");
  expect(await sends.decline()).toBe(1);
  expect(await sends.failures()).toEqual([]);
  expect(qa.broadcasts).toHaveLength(1);
  await hub.keyboard.press("Escape");
  const [, after] = (await rpc.readContract({
    address: pooling,
    abi,
    functionName: "getPoolByGarden",
    args: [garden],
  })) as [bigint, { openSeasonCycleId: bigint }];
  expect(after.openSeasonCycleId, "the season is prepared, not open").toBe(0n);
  await hub.reload();
  await expect(slot.getByText("Prepared, not open yet", { exact: true })).toBeVisible({
    timeout: 90_000,
  });
  await expect(slot).toContainText(name);
}

async function openSeeded(qa: QaCase, mode: Mode) {
  const { garden, poolId, pool, hub, slot } = await seasonSlot(qa);
  const open = slot.getByRole("button", { name: "Open to the Garden", exact: true });
  const seeded = slot.getByText("Prepared, not open yet", { exact: true });
  if (!(await seeded.isVisible())) {
    await expect(open).toHaveCount(0);
    return blocked(
      pool.openSeasonCycleId
        ? "Needs a seeded season. The designated pool already runs an open season, and only one season runs at a time."
        : "Needs a seeded season. The designated pool has none; one is left by declining the second prompt of Start Season."
    );
  }
  await expect(slot).toContainText("nobody can commit yet");
  await open.click();
  const dialog = hub.getByRole("dialog", { name: "Start a Season" });
  await expect(
    dialog.getByText(
      "This split is fixed for good once the season opens, and it decides how the season's impact certificate is shared.",
      { exact: true }
    )
  ).toBeVisible();
  await dialog.getByText("Garden-led (standard)", { exact: true }).click();
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await expect(dialog.getByText("Your wallet will ask you once.", { exact: true })).toBeVisible();
  const submit = dialog.getByRole("button", { name: "Open to the Garden", exact: true });
  await expect(submit).toBeEnabled();
  if (mode === "preview") {
    await hub.keyboard.press("Escape");
    return;
  }
  const seasonId = BigInt(
    (await slot.locator('[id^="pool-cycle-name-"]').first().getAttribute("id"))!.replace(
      "pool-cycle-name-",
      ""
    )
  );
  expect(await readCycle(seasonId)).toMatchObject({ poolId, cycleType: 0, state: 1 });
  await qa.authorizeWrite(hub, garden, {
    contracts: [pooling],
    requests: [],
    acceptsCall: exactly(
      qa,
      encodeFunctionData({
        abi,
        functionName: "openCycle",
        args: [
          seasonId,
          {
            gardeners: 6000,
            treasury: 1500,
            operator: 1000,
            evaluator: 500,
            community: 500,
            funder: 500,
          },
          { equalParticipationBps: 2000, verifiedContributionBps: 8000 },
        ],
      }),
      async () => (await readCycle(seasonId)).state === 1
    ),
  });
  await submit.click();
  await expect(dialog.getByText("The season is open", { exact: true })).toBeVisible({
    timeout: 120_000,
  });
  expect(qa.broadcasts).toHaveLength(1);
  await qa.confirmBroadcasts();
  expect((await readCycle(seasonId)).state).toBe(2);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(slot.getByText("Open", { exact: true })).toBeVisible({ timeout: 90_000 });
}

async function approveClaim(qa: QaCase, mode: Mode) {
  const { garden, signer, pool } = await designatedPool();
  if (pool.state !== 3) blocked("Needs an open QA pool; a paused pool holds take-up requests.");
  const { hub } = await poolConsole(qa, garden);
  const card = hub.getByTestId("pool-claims");
  await expect(card).toBeVisible({ timeout: 45_000 });
  // The write approves only the ask on this job's gated offer (QA-FIXTURE-GATED-OFFER), never the
  // decline fixture's ask PWA-103 handles.
  const target =
    mode === "write" ? `pool-claim-${await jobPromise("QA-FIXTURE-GATED-OFFER", signer)}` : "";
  const waiting = card.locator(
    target
      ? `[data-testid="${target}"][data-state="waiting"]`
      : '[data-testid^="pool-claim-"][data-state="waiting"]'
  );
  const found = await waiting
    .first()
    .waitFor({ timeout: 30_000 })
    .then(() => true)
    .catch(() => false);
  if (!found) {
    await expect(card.getByText("Nothing to review.", { exact: true })).toBeVisible();
    return blocked(
      target
        ? "Needs this job's QA-FIXTURE-GATED-ASK: the gardener's pending ask on QA-FIXTURE-GATED-OFFER."
        : "Needs a pending take-up request on an approval-gated QA promise."
    );
  }
  // Pinned by its own id: the row leaves the waiting state as soon as Approve is pressed.
  const testId = (await waiting.first().getAttribute("data-testid"))!;
  const row = card.getByTestId(testId);
  const commitmentId = BigInt(testId.replace("pool-claim-", ""));
  await expect(row).toContainText(/(?:Offer|Request) · /);
  const approve = row.getByRole("button", { name: "Approve", exact: true });
  const sends = await holdSends(hub);
  if (mode === "write") {
    await qa.authorizeWrite(hub, garden, {
      contracts: [pooling],
      requests: [],
      acceptsCall: async (data) => {
        const call = decodeFunctionData({ abi, data });
        return (
          qa.broadcasts.length === 0 &&
          call.functionName === "acceptClaim" &&
          call.args?.[0] === commitmentId
        );
      },
    });
  }
  await approve.click();
  const asked = poolingCall(await sends.waitForAsk());
  expect(asked.functionName).toBe("acceptClaim");
  expect(asked.args?.[0]).toBe(commitmentId);
  await expect(row).toHaveAttribute("data-state", "signing");
  await expect(row.getByText(CONFIRM_IN_WALLET)).toBeVisible();
  // While it signs, the Hub takes the row's acts off it: no second answer can start.
  await expect(row.getByRole("button", { name: /^(?:Decline|Approve)/ })).toHaveCount(0);
  if (mode === "preview") {
    await sends.decline();
    await expect(row).toHaveAttribute("data-state", "failed", { timeout: 30_000 });
    await expect(row.getByRole("status")).toHaveText(
      /^Didn’t go through\s*, and nothing changed\. You can try again\.$/
    );
    await expect(row.getByRole("button", { name: "Try Again", exact: true })).toBeEnabled();
    return;
  }
  await sends.release();
  await expect(row).toHaveAttribute("data-state", /^(?:confirming|approved)$/, { timeout: 60_000 });
  await expect(row).toHaveAttribute("data-state", "approved", { timeout: 120_000 });
  await expect(row.getByText("Approved", { exact: true })).toBeVisible();
  expect(qa.broadcasts).toHaveLength(1);
  await qa.confirmBroadcasts();
  const claimant = asked.args?.[1] as Address;
  expect(
    getAddress(
      (
        (await rpc.readContract({
          address: pooling,
          abi,
          functionName: "getCommitment",
          args: [commitmentId],
        })) as { counterparty: Address }
      ).counterparty
    )
  ).toBe(getAddress(claimant));
}

test.use({ identity: "steward" });

test.describe("Pool lifecycle previews", () => {
  test("QA-CLOSE-POOL Read the close confirmation or why the pool cannot close yet", async ({
    qa,
  }) => closePool(qa, "preview"));
  test("QA-ARCHIVE-POOL Read the archive confirmation on a closed pool", async ({ qa }) =>
    archiveAndReopen(qa, "preview"));
  test("QA-RESUME-POOL Hold the resume prompt, read its line, then decline it", async ({ qa }) =>
    resumePool(qa, "preview"));
  test("QA-CANCEL-SEASON Read the season's cancel confirmation and its required reason", async ({
    qa,
  }) => cancelSeason(qa, "preview"));
  test("QA-END-SEASON Read the end-season confirmation for the pool's season", async ({ qa }) =>
    endSeason(qa, "preview"));
  test("QA-ARCHIVE-SEASON Read the final archive warning on a reconciled season", async ({ qa }) =>
    archiveSeason(qa, "preview"));
  test("QA-SEED-PREVIEW Read Start Season through its two-prompt count once no season runs", async ({
    qa,
  }) => seedNextSeason(qa, "preview"));
  test("QA-OPEN-SEEDED Read the seeded season's opening flow through its prompt count", async ({
    qa,
  }) => openSeeded(qa, "preview"));
  test("QA-APPROVE-CLAIM Hold an approval prompt, read the row, then decline it", async ({ qa }) =>
    approveClaim(qa, "preview"));
});

test.describe("Pool lifecycle writes", () => {
  test.use({ writes: true });
  test("ADM-061 Close the pool", async ({ qa }) => closePool(qa, "write"));
  test("ADM-062 Archive a closed pool, then reopen it", async ({ qa }) =>
    archiveAndReopen(qa, "write"));
  test("ADM-164 Resume Pool says where it stands and stays closed until the pool reads open", async ({
    qa,
  }) => resumePool(qa, "write"));
  test("ADM-138 Canceling the open season frees the pool to start another", async ({ qa }) =>
    cancelSeason(qa, "write"));
  test("ADM-151 End Season… ends a season whose commitments have all finished", async ({ qa }) =>
    endSeason(qa, "write"));
  test("ADM-153 Archive… on a finished season warns that no impact certificate can be made afterwards", async ({
    qa,
  }) => archiveSeason(qa, "write"));
  test("QA-SEED-NEXT-SEASON Prepare the next season and leave it unopened for ADM-209", async ({
    qa,
  }) => seedNextSeason(qa, "write"));
  test("ADM-209 Open an already seeded season with Open to the Garden", async ({ qa }) =>
    openSeeded(qa, "write"));
  test("ADM-159 Accept names who asks and says where it stands on its own row", async ({ qa }) =>
    approveClaim(qa, "write"));
});
