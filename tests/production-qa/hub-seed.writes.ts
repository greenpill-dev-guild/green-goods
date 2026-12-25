// Lane B: seeding promises into the designated QA pool from the Hub's Seed Promises wizard, and the
// rows a creation leaves queued on this device. The wizard pins each promise's words to IPFS before
// the wallet asks (packages/shared/src/modules/commitment-pooling/job-executors.ts), so even a
// declined prompt needs Afo's approval for that pin; the read-only previews stop at Review, or make
// a queued row offline, which stays on this device and is discarded at the end. The QA wallet has
// no atomic bundle support (wallet_getCapabilities is refused), so every pass asks once per promise.
import { createHash } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { decodeFunctionData, type Hex } from "viem";
import { getJsonByHash } from "../../packages/shared/src/modules/data/ipfs/resolve";
import { abi, pooling } from "./qa-request-journey";
import {
  designatedPool,
  holdSends,
  NOTHING_CHANGED,
  poolConsole,
  poolingCall,
  UPLOAD_REQUESTS,
} from "./qa-hub-acts";
import { passUploadTerms } from "./qa-learning-reflection";
import { blocked, expect, test, type QaCase } from "./qa-test";

type Mode = "preview" | "write";

function titleFor(caseId: string, n = 1) {
  const job = process.env.GREEN_GOODS_QA_JOB ?? "preview";
  const tag = createHash("sha256").update(job).digest("hex").slice(0, 10);
  return `SYNTHETIC QA ONLY - ${caseId} ${tag} #${n}`;
}

/** The designated pool, open, and its console signed in. */
async function openPool(qa: QaCase) {
  const target = await designatedPool();
  if (target.pool.state !== 3)
    blocked("Needs an open QA pool: the wizard seeds nothing into a pool that is not open.");
  const { hub } = await poolConsole(qa, target.garden);
  return { ...target, hub, list: hub.getByTestId("pool-commitments") };
}

async function openWizard(hub: Page) {
  await hub
    .getByTestId("pool-commitments")
    .getByRole("button", { name: "Seed Promises", exact: true })
    .click();
  const dialog = hub.getByRole("dialog", { name: "Seed Promises" });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  return dialog;
}

const next = (dialog: Locator) => dialog.getByRole("button", { name: "Next", exact: true }).click();

/**
 * Composes one cycle-less support offer of one hour with the given title and goes to Review. The
 * rehearsal season ran past its end date, so a promise tied to it would be past due at creation.
 */
async function compose(dialog: Locator, title: string, first = true) {
  if (first)
    await dialog
      .getByLabel("What does this promise tie to?")
      .selectOption({ label: "No cycle (runs on its own)" });
  const name = dialog.getByRole("textbox", { name: "Title", exact: true });
  await name.fill(title);
  await next(dialog);
  const unit = dialog.getByRole("textbox", { name: "Unit", exact: true });
  await expect(dialog.getByRole("textbox", { name: "Promises", exact: true })).toHaveValue("1");
  if (first) await unit.fill("hours");
  else await expect(unit, "Add Another Like This keeps the answers").toHaveValue("hours");
  await next(dialog);
  await next(dialog);
  await expect(dialog.getByTestId("seed-review")).toBeVisible();
  await expect(dialog.getByTestId("seed-review")).toContainText(title);
}

/** Composes `titles` in one sitting with Add Another Like This, ending on Review. */
async function composeAll(dialog: Locator, titles: string[]) {
  await compose(dialog, titles[0]);
  for (const [i, title] of titles.slice(1).entries()) {
    await dialog.getByRole("button", { name: "Add Another Like This", exact: true }).click();
    // The copy starts from the promise just composed, with every answer kept.
    await expect(dialog.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(
      titles[i]
    );
    await compose(dialog, title, false);
  }
  const count = titles.length;
  await expect(dialog.getByTestId("seed-review").getByRole("status").first()).toContainText(
    count === 1 ? "Creates one promise" : `Creates ${count} separate promises`
  );
  const note =
    count === 1
      ? "Your wallet will ask you once."
      : count === 2
        ? "Your wallet will ask you twice, one after the other."
        : `Your wallet will ask you ${count} times, one after another.`;
  await expect(dialog.getByTestId("seed-prompt-count")).toHaveText(note, { timeout: 30_000 });
  const create = dialog.getByRole("button", {
    name: count === 1 ? "Create Promise" : `Create ${count} Promises`,
    exact: true,
  });
  await expect(create).toBeEnabled();
  return create;
}

/**
 * Approves only createCommitment calls into this pool, cycle-less, whose pinned words carry one of
 * this sitting's titles, each title at most once and no more sends than `max`.
 */
function seedScope(qa: QaCase, poolId: bigint, titles: string[], max: number) {
  const sent = new Set<string>();
  return {
    contracts: [pooling],
    requests: UPLOAD_REQUESTS,
    acceptsCall: async (data: Hex) => {
      const call = decodeFunctionData({ abi, data });
      if (call.functionName !== "createCommitment" || qa.broadcasts.length >= max) return false;
      const params = call.args?.[0] as {
        poolId: bigint;
        cycleId: bigint;
        metadataCID: string;
      };
      if (params.poolId !== poolId || params.cycleId !== 0n) return false;
      const cid = params.metadataCID.replace(/^ipfs:\/\//, "");
      if (!/^(?:b[a-z2-7]{30,100}|Qm[1-9A-HJ-NP-Za-km-z]{44})$/.test(cid)) return false;
      const words = await getJsonByHash<{ title?: string }>(cid);
      if (!words.title || !titles.includes(words.title) || sent.has(words.title)) return false;
      sent.add(words.title);
      return true;
    },
  };
}

/** Rows of the pool's list carrying a title, outside the queued rows. */
function listed(list: Locator, title: string) {
  return list.locator('li[data-testid^="pool-commitment-"]').filter({ hasText: title });
}
/** A queued row's list item: its title, pill, buttons and the line saying where its send stands. */
function queuedRow(list: Locator, title: string) {
  return list
    .getByTestId("pool-queued")
    .getByRole("listitem")
    .filter({ has: list.page().locator('[data-component="PoolQueuedRow"]') })
    .filter({ hasText: title });
}

async function declineThenSend(qa: QaCase, mode: Mode) {
  const { garden, poolId, hub, list } = await openPool(qa);
  const title = titleFor("ADM-126");
  const dialog = await openWizard(hub);
  const create = await composeAll(dialog, [title]);
  if (mode === "preview") return;
  const sends = await holdSends(hub);
  await qa.authorizeWrite(hub, garden, seedScope(qa, poolId, [title], 1));
  await create.click();
  await passUploadTerms(hub, qa);
  expect(poolingCall(await sends.waitForAsk(1)).functionName).toBe("createCommitment");
  await sends.decline();
  const status = dialog.getByTestId("seed-review").getByRole("status").first();
  await expect(status).toContainText("Nothing was created", { timeout: 60_000 });
  await expect(status).toContainText(
    "Your wallet declined the request. Your answers are still here, and Try Again asks once more."
  );
  await expect(dialog.getByRole("button", { name: "Try Again", exact: true })).toBeEnabled();
  // Back returns to the last step; Next comes back to Review with every answer kept.
  await dialog.getByRole("button", { name: "Back", exact: true }).click();
  await next(dialog);
  await expect(dialog.getByTestId("seed-review")).toContainText(title);
  // Review words the amount in the singular for one ("1 hour"); the queued row keeps the unit as typed.
  await expect(dialog.getByTestId("seed-review")).toContainText(/\b1 hours?\b/);
  await expect(queuedRow(list, title)).toHaveCount(0);
  await expect(listed(list, title)).toHaveCount(0);
  await dialog.getByRole("button", { name: /^(?:Create Promise|Try Again)$/ }).click();
  await sends.waitForAsk(2);
  await sends.release();
  await expect(dialog.getByText("The promise is created", { exact: true })).toBeVisible({
    timeout: 180_000,
  });
  expect(qa.broadcasts).toHaveLength(1);
  await qa.confirmBroadcasts();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(listed(list, title)).toHaveCount(1, { timeout: 120_000 });
}

/**
 * Leaves one creation queued on this device: Create while the browser is offline writes the job
 * locally and sends nothing. Then the network comes back and the row offers Send Now.
 */
async function queueOne(qa: QaCase, caseId: string) {
  const target = await openPool(qa);
  const title = titleFor(caseId);
  const dialog = await openWizard(target.hub);
  const create = await composeAll(dialog, [title]);
  await target.hub.context().setOffline(true);
  await create.click();
  await expect(dialog.getByText(/0 created · 1 didn't send/)).toBeVisible({ timeout: 60_000 });
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(dialog).toBeHidden();
  const row = queuedRow(target.list, title);
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row).toContainText("Not sent");
  await expect(row).toContainText("1 hours");
  const send = row.getByRole("button", { name: "Send Now", exact: true });
  await expect(send).toBeDisabled();
  await expect(row.getByRole("button", { name: "Discard", exact: true })).toBeVisible();
  await target.hub.context().setOffline(false);
  await expect(send).toBeEnabled({ timeout: 30_000 });
  return { ...target, title, row, send };
}

/** Removes the preview's queued row from this device; nothing was ever sent. */
async function discard(row: Locator, hub: Page) {
  await row.getByRole("button", { name: "Discard", exact: true }).click();
  const confirm = hub.getByRole("alertdialog").or(hub.getByRole("dialog")).last();
  const asked = await confirm
    .getByRole("button", { name: /^Discard/ })
    .waitFor({ timeout: 3_000 })
    .then(() => true)
    .catch(() => false);
  if (asked) await confirm.getByRole("button", { name: /^Discard/ }).click();
  await expect(row).toHaveCount(0, { timeout: 30_000 });
}

async function sendQueued(qa: QaCase, mode: Mode) {
  const { garden, poolId, hub, list, title, row, send } = await queueOne(qa, "ADM-127");
  if (mode === "preview") return discard(row, hub);
  await qa.authorizeWrite(hub, garden, seedScope(qa, poolId, [title], 1));
  const sends = await holdSends(hub);
  await send.click();
  await passUploadTerms(hub, qa);
  expect(poolingCall(await sends.waitForAsk(1)).functionName).toBe("createCommitment");
  await sends.release();
  await expect(row).toHaveCount(0, { timeout: 180_000 });
  expect(qa.broadcasts).toHaveLength(1);
  await qa.confirmBroadcasts();
  await expect(listed(list, title)).toHaveCount(1, { timeout: 60_000 });
}

async function sendQueuedStatus(qa: QaCase, mode: Mode) {
  const { garden, poolId, hub, list, title, row, send } = await queueOne(qa, "ADM-166");
  if (mode === "preview") return discard(row, hub);
  await qa.authorizeWrite(hub, garden, seedScope(qa, poolId, [title], 1));
  const sends = await holdSends(hub);
  await send.click();
  await passUploadTerms(hub, qa);
  await sends.waitForAsk(1);
  await expect(row).toContainText(/Confirm in your wallet/);
  await expect(row.getByRole("button", { name: "Discard", exact: true })).toBeDisabled();
  await sends.decline();
  await expect(row).toContainText(NOTHING_CHANGED, { timeout: 60_000 });
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: /^(?:Send Now|Try Again)$/ }).click();
  await sends.waitForAsk(2);
  await sends.release();
  await expect(row).toContainText(
    new RegExp(`Confirming…|Sent\\. This row leaves once the index shows the promise\\.`),
    { timeout: 60_000 }
  );
  await expect(row).toHaveCount(0, { timeout: 180_000 });
  expect(qa.broadcasts).toHaveLength(1);
  await qa.confirmBroadcasts();
  await expect(listed(list, title)).toHaveCount(1, { timeout: 60_000 });
}

/**
 * Three promises in one sitting: decline the first prompt, confirm the second, decline the third
 * (ADM-131); then Try Again (2) sends the two that did not, as themselves (ADM-132).
 */
async function batchSitting(qa: QaCase, mode: Mode, through: "ADM-131" | "ADM-132") {
  const { garden, poolId, hub, list } = await openPool(qa);
  const titles = [1, 2, 3].map((n) => titleFor("ADM-131", n));
  const dialog = await openWizard(hub);
  const create = await composeAll(dialog, titles);
  if (mode === "preview") return;
  const max = through === "ADM-131" ? 1 : 3;
  await qa.authorizeWrite(hub, garden, seedScope(qa, poolId, titles, max));
  const sends = await holdSends(hub);
  await create.click();
  await passUploadTerms(hub, qa);
  await sends.waitForAsk(1);
  await sends.decline();
  await sends.waitForAsk(2);
  await sends.release();
  await sends.waitForAsk(3);
  await sends.decline();
  const status = dialog.getByTestId("seed-review").getByRole("status").first();
  await expect(status).toContainText("1 created · 2 didn't send", { timeout: 180_000 });
  await expect(status).toContainText(
    "Try Again (2) sends only the ones that didn't send, with the same answers and deadline."
  );
  expect(qa.broadcasts).toHaveLength(1);
  await qa.confirmBroadcasts();
  const retry = dialog.getByRole("button", { name: "Try Again (2)", exact: true });
  await expect(retry).toBeEnabled();
  if (through === "ADM-131") {
    await expect(listed(list, titles[1])).toHaveCount(1, { timeout: 120_000 });
    for (const title of [titles[0], titles[2]]) await expect(listed(list, title)).toHaveCount(0);
    return;
  }
  await retry.click();
  await sends.waitForAsk(4);
  await sends.release();
  await sends.waitForAsk(5);
  await sends.release();
  await expect(dialog.getByText("3 promises created", { exact: true })).toBeVisible({
    timeout: 180_000,
  });
  expect(qa.broadcasts).toHaveLength(3);
  await qa.confirmBroadcasts();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  for (const title of titles)
    await expect(listed(list, title)).toHaveCount(1, { timeout: 120_000 });
}

/** Two promises in one sitting; the QA wallet asks once per promise. */
async function twoPromises(qa: QaCase, mode: Mode, caseId: "ADM-190" | "ADM-191") {
  const { garden, poolId, hub, list } = await openPool(qa);
  const titles = [1, 2].map((n) => titleFor(caseId, n));
  const dialog = await openWizard(hub);
  const create = await composeAll(dialog, titles);
  if (mode === "preview") return;
  await qa.authorizeWrite(hub, garden, seedScope(qa, poolId, titles, 2));
  const sends = await holdSends(hub);
  await create.click();
  await passUploadTerms(hub, qa);
  await sends.waitForAsk(1);
  await expect(dialog.getByText(/1 of 2/).first()).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Title", exact: true })).toHaveCount(0);
  await sends.release();
  await sends.waitForAsk(2);
  await expect(dialog.getByText(/2 of 2/).first()).toBeVisible();
  await sends.release();
  await expect(dialog.getByText("2 promises created", { exact: true })).toBeVisible({
    timeout: 180_000,
  });
  expect(qa.broadcasts).toHaveLength(2);
  await qa.confirmBroadcasts();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  for (const title of titles)
    await expect(listed(list, title)).toHaveCount(1, { timeout: 120_000 });
  return blocked(
    "The one-prompt-per-promise pass is verified. The bundling pass needs a wallet with atomic bundle support (EIP-5792) and a legacy passkey on Arbitrum, which the QA wallet fixtures do not provide."
  );
}

test.use({ identity: "steward" });

test.describe("Seed previews", () => {
  test("QA-SEED-ONE Compose one promise to Review and read its single wallet prompt", async ({
    qa,
  }) => declineThenSend(qa, "preview"));
  test("QA-SEED-QUEUED Leave a creation queued offline, read its row, then discard it", async ({
    qa,
  }) => sendQueued(qa, "preview"));
  test("QA-SEED-THREE Compose three promises and read the three-prompt note", async ({ qa }) =>
    batchSitting(qa, "preview", "ADM-131"));
  test("QA-SEED-TWO Compose two promises and read the two-prompt note", async ({ qa }) =>
    twoPromises(qa, "preview", "ADM-190"));
});

test.describe("Seed writes", () => {
  test.use({ writes: true });
  test("ADM-126 Declining the wallet prompt while seeding leaves nothing queued and keeps the answers", async ({
    qa,
  }) => declineThenSend(qa, "write"));
  test("ADM-127 Send Now sends a creation that was left queued", async ({ qa }) =>
    sendQueued(qa, "write"));
  test("ADM-131 Declining one wallet prompt in a batch skips that commitment only", async ({
    qa,
  }) => batchSitting(qa, "write", "ADM-131"));
  test("ADM-132 A commitment left Not sent is sent again as itself and lands once", async ({
    qa,
  }) => batchSitting(qa, "write", "ADM-132"));
  test("ADM-166 Send Now on a queued row says where the send stands", async ({ qa }) =>
    sendQueuedStatus(qa, "write"));
  test("ADM-190 Seed several independent promises with the prompt count matched to wallet capability", async ({
    qa,
  }) => twoPromises(qa, "write", "ADM-190"));
  test("ADM-191 Creation progress follows bundle requests or individual prompts and reports the final promise count", async ({
    qa,
  }) => twoPromises(qa, "write", "ADM-191"));
});
