// Lane B App cases about a steward's confirmation whose wallet answer is lost (QA catalog PWA-130
// and PWA-131): on a service promise ready for confirmation in the test garden, with the QA
// steward an eligible confirmer outside its team. The read-only preview (QA-CONFIRM-PREVIEW)
// presses Confirm and rejects the wallet's prompt in the page, so it checks the exact unsigned
// confirmFulfillment call. The catalog cases send that call once under Afo's approval
// (tests/production-qa/qa-test.ts), with the wallet answering after the App's tab has closed
// (qa-wallet-prompt.ts). A kept promise is final.
import type { Page } from "@playwright/test";
import { getAddress, type Hex } from "viem";
import { context } from "./qa-local-commitment";
import {
  call,
  expectPrompts,
  isContributor,
  jobFixture,
  moduleAddress,
  openPromise,
  openWatchedApp,
  poolPromises,
  readPromise,
  SERVICE_FIXTURES,
  STATE,
  type LocalContext,
} from "./qa-app-promise";
import { read } from "./qa-request-journey";
import { blocked, expect, test, type QaCase } from "./qa-test";
import { planAnswers, promptedSends, releaseHeld } from "./qa-wallet-prompt";

/**
 * The oldest service promise in the test garden ready for confirmation that the QA steward may
 * confirm: a named confirmer, or without named confirmers the person it was for, and never one of
 * its own team.
 */
async function readyForSteward(app: Page, ctx: LocalContext): Promise<bigint> {
  const ids = await poolPromises(
    app,
    ctx,
    "state:{_eq:READY_FOR_CONFIRMATION},commitmentType:{_eq:SUPPORT_SERVICE}"
  );
  for (const id of ids) if (await confirmableBySteward(ctx, id)) return id;
  return blocked(
    "Needs a service promise ready for confirmation in the test garden with the QA steward as an eligible confirmer outside its team."
  );
}

/** Whether the QA steward may confirm the ready service promise now, from outside its team. */
async function confirmableBySteward(ctx: LocalContext, id: bigint): Promise<boolean> {
  const row = await readPromise(id);
  if (row.poolId !== ctx.poolId || row.state !== STATE.ready || row.commitmentType !== 1)
    return false;
  if (await isContributor(id, ctx.creator)) return false;
  const named = ((await read("getConfirmers", id)) as string[]).map((a) => getAddress(a));
  const forWhom = row.direction === 1 ? row.creator : row.counterparty;
  return named.length ? named.includes(ctx.creator) : getAddress(forWhom) === ctx.creator;
}

/** Presses the promise's confirm act and the sheet's confirm, which asks the wallet. */
async function confirmKept(app: Page) {
  const act = app.locator('[data-component="CommitmentActionBar"][data-act="confirm"]');
  await expect(act).toBeEnabled({ timeout: 45_000 });
  await act.click();
  const sheet = app.getByRole("dialog");
  await expect(sheet).toBeVisible();
  await sheet
    .getByRole("button", { name: /^confirm/i })
    .last()
    .click();
}

/** The queued confirmation above the status band, and its buttons. */
function queuedConfirmation(app: Page) {
  const body = app.locator('[data-component="QueuedActRow"][data-kind="confirmation"]');
  const notice = app.locator('[role="status"], [role="alert"]').filter({ has: body });
  return {
    body,
    notice,
    check: notice.getByRole("button", { name: "Check Again", exact: true }),
    send: notice.getByRole("button", { name: "Send confirmation", exact: true }),
    discard: notice.getByRole("button", { name: "Discard unsent confirmation", exact: true }),
  };
}

/**
 * The steward's context and the promise, and the exact call its confirmation must be: the case's
 * own ready fixture from this job (SERVICE_FIXTURES) for a catalog case, otherwise the oldest.
 */
async function stewardPromise(app: Page, caseId?: "PWA-130" | "PWA-131") {
  const ctx = await context();
  if (!ctx.canSeed) blocked("Needs the QA steward to steward the test garden.");
  let id: bigint;
  if (caseId) {
    const fixture = SERVICE_FIXTURES[caseId];
    id = await jobFixture(fixture, ctx);
    if (!(await confirmableBySteward(ctx, id)))
      blocked(
        `This job's ${fixture} request is not ready for the QA steward to confirm; the gardener takes it up, adds proof and sends it first.`
      );
  } else id = await readyForSteward(app, ctx);
  return { ctx, id, expected: call("confirmFulfillment", [id]) };
}

/** Starts the confirmation with its prompt held, then closes the App's tab. */
async function confirmThenCloseTab(
  qa: QaCase,
  answer: "pass" | "close",
  caseId: "PWA-130" | "PWA-131"
) {
  const app = await openWatchedApp(qa, ["hold"]);
  const { ctx, id, expected } = await stewardPromise(app, caseId);
  await qa.authorizeWrite(app, ctx.garden, {
    requests: [],
    contracts: [moduleAddress],
    acceptsCall: (data) => data === expected,
  });
  await openPromise(app, ctx, id);
  await confirmKept(app);
  const [held] = await expectPrompts(app, 1);
  expect(held).toEqual({ to: moduleAddress, data: expected, value: 0n, answer: "hold" });
  const asked = Date.now();
  if (answer === "pass") {
    // The wallet approves just as the tab closes, so the answer never reaches the App.
    await releaseHeld(app, "pass");
    await app.waitForTimeout(300);
  }
  // Closing the installed window crashed the runner's Chromium, so the App unloads in place (as a
  // closed window does) and reopens in the same window, rejecting any send it asks for.
  await app.goto("about:blank");
  const reopened = app;
  await openPromise(reopened, ctx, id);
  await planAnswers(reopened, []);
  return { ctx, id, expected, reopened, asked };
}

async function landedOnce(qa: QaCase) {
  await expect
    .poll(() => qa.broadcasts.length, { message: "the confirmation was sent", timeout: 180_000 })
    .toBe(1);
  await qa.confirmBroadcasts();
}

test.describe("Confirmation preview", () => {
  test.use({ identity: "steward" });
  test("QA-CONFIRM-PREVIEW Press Confirm on a ready service promise and check its unsigned call", async ({
    qa,
  }) => {
    const app = await openWatchedApp(qa);
    const { ctx, id, expected } = await stewardPromise(app);
    await openPromise(app, ctx, id);
    await confirmKept(app);
    const [send] = await expectPrompts(app, 1);
    expect(send).toEqual({ to: moduleAddress, data: expected, value: 0n, answer: "reject" });
    expect(await readPromise(id)).toMatchObject({ state: STATE.ready });
    expect(qa.broadcasts).toEqual([]);
  });
});

test.describe("Lost confirmations", () => {
  test.use({ identity: "steward", writes: true });

  test("PWA-130 A lost approval decision that was sent is found without another send", async ({
    qa,
  }) => {
    const { id, reopened } = await confirmThenCloseTab(qa, "pass", "PWA-130");
    await landedOnce(qa);
    const row = queuedConfirmation(reopened);
    await expect(row.notice).toContainText("May already be sent", { timeout: 90_000 });
    await expect(row.discard).toHaveCount(0);
    // Check Again until the indexer has the decision; it settles once and never asks again.
    await expect
      .poll(
        async () => {
          if (!(await row.check.isVisible().catch(() => false))) return "settled";
          await row.check.click();
          return "held";
        },
        { message: "the decision is found", intervals: [30_000], timeout: 15 * 60_000 }
      )
      .toBe("settled");
    await expect(row.body).toHaveCount(0);
    expect(await promptedSends(reopened), "no second wallet prompt").toEqual([]);
    expect(await readPromise(id)).toMatchObject({ state: STATE.fulfilled });
    expect(qa.broadcasts).toHaveLength(1);
  });

  test("PWA-131 A lost approval decision rejected after tab close reopens only after the chain-clock wait and a later look", async ({
    qa,
  }) => {
    test.setTimeout(55 * 60_000);
    const { id, reopened, asked } = await confirmThenCloseTab(qa, "close", "PWA-131");
    const looks: { at: number; outcome: "held" | "reopened" }[] = [];
    let row = queuedConfirmation(reopened);
    for (;;) {
      const at = Date.now() - asked;
      await expect(row.body).toBeVisible({ timeout: 60_000 });
      if (await row.send.isVisible().catch(() => false)) {
        looks.push({ at, outcome: "reopened" });
        break;
      }
      await expect(row.discard).toHaveCount(0);
      await row.check.click();
      looks.push({ at, outcome: "held" });
      if (at > 50 * 60_000) break;
      await reopened.waitForTimeout(5.5 * 60_000);
      await reopened.reload();
      await planAnswers(reopened, []);
      row = queuedConfirmation(reopened);
    }
    test.info().annotations.push({
      type: "looks",
      description: looks.map((l) => `${Math.round(l.at / 60_000)} min: ${l.outcome}`).join(", "),
    });
    const windowMs = 30 * 60_000;
    expect(looks.filter((l) => l.at < windowMs).every((l) => l.outcome === "held")).toBe(true);
    expect(
      looks.some((l) => l.at >= windowMs && l.outcome === "held"),
      "the first look after the window still holds it"
    ).toBe(true);
    expect(looks.at(-1)?.outcome, "a later look offers Send confirmation").toBe("reopened");
    expect(await promptedSends(reopened), "no prompt before Send confirmation").toEqual([]);
    // Send confirmation once: one prompt, one send.
    await planAnswers(reopened, ["pass"]);
    await row.send.click();
    await landedOnce(qa);
    const sends = await promptedSends(reopened);
    expect(sends).toHaveLength(1);
    expect(sends[0].data).toBe(call("confirmFulfillment", [id]) as Hex);
    await expect(row.body).toHaveCount(0, { timeout: 120_000 });
    expect(await readPromise(id)).toMatchObject({ state: STATE.fulfilled });
    expect(qa.broadcasts).toHaveLength(1);
  });
});
