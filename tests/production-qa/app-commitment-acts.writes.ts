// Lane B App cases that act on an existing promise in the test garden as the QA gardener (QA
// catalog PWA-114, PWA-092, PWA-125 and PWA-126). Their read-only previews (QA-*) press the act and
// answer the wallet's prompt in the page before the QA wallet sees it (qa-wallet-prompt.ts): a
// rejection (EIP-1193 4001), a failed send, or a prompt held open. So they check the exact unsigned
// call the App asked for and what the App shows after each answer, and nothing is signed. The
// catalog cases send that same call once, only under Afo's approval (tests/production-qa/
// qa-test.ts), on a promise picked from live data and checked on chain. Each take-up case uses its
// own open Request, the oldest one still untaken when it runs.
import type { Locator, Page } from "@playwright/test";
import { getAddress, type Hex } from "viem";
import { planAnswers, promptedSends, releaseHeld } from "./qa-wallet-prompt";
import {
  actButton,
  call,
  expectPrompts,
  isContributor,
  memberContext,
  moduleAddress,
  notDue,
  openPromise,
  openRequestForTakeUp,
  openWatchedApp,
  pendingClaim,
  poolPromises,
  readPromise,
  STATE,
  type LocalContext,
  type TakeUpTarget,
} from "./qa-app-promise";
import { blocked, expect, profile, test } from "./qa-test";

/** The queue's words for an act left on the phone, which a declined act must not show. */
const LEFT_WAITING = [
  "Your last act here is waiting to send from this phone.",
  "Saved on this phone, not sent",
  "Signature canceled. Nothing was sent",
  "May already be sent",
  "The send gave up",
  "It couldn't be sent",
];

/**
 * Asserts the promise's page holds no act on the phone (no waiting line in the bar, no queued or
 * failed act above the status band), then that the Promises drawer on Home shows no "Didn't send".
 * The queue drops a rejected act just after it marks it, so each check waits for the absence.
 */
async function nothingLeftWaiting(app: Page) {
  for (const words of LEFT_WAITING)
    await expect(app.getByText(words, { exact: true }), `no "${words}"`).toHaveCount(0);
  await expect(app.locator('[data-component="QueuedActRow"]')).toHaveCount(0);
  await expect(app.locator('[data-component="FailedActAlert"]')).toHaveCount(0);
}

/** Opens the Promises drawer from Home and checks no promise carries a failure badge. */
async function drawerHasNoFailure(app: Page) {
  await app.goto(new URL("/home", profile.appOrigin).href);
  await app.getByTestId("commitments-sheet-button").click({ timeout: 45_000 });
  const sheet = app.getByRole("dialog");
  await expect(sheet).toBeVisible();
  await sheet.getByTestId("tab-live").click();
  await expect(
    sheet.locator('[data-component="CommitmentRow"][data-pending="sendFailed"]')
  ).toHaveCount(0);
  await expect(sheet.getByText("Didn't send", { exact: true })).toHaveCount(0);
  await app.keyboard.press("Escape");
}

const ACT_LABEL = { takeUp: "Take This Up", askToTakeUp: "Ask to Take Up" } as const;

/** Presses Take This Up (or Ask to Take Up) and confirms its review, which asks the wallet. */
async function takeUp(app: Page, target: TakeUpTarget) {
  const act = actButton(app, target.act);
  await expect(act).toHaveText(ACT_LABEL[target.act], { timeout: 45_000 });
  await expect(act).toBeEnabled();
  await act.click();
  const review = app.getByRole("dialog", { name: "Review This Promise" });
  await expect(review).toBeVisible({ timeout: 30_000 });
  await review.getByRole("button", { name: "Confirm", exact: true }).click();
  return review;
}

/**
 * Closes the take-up review once the App lets go of it: a failed send keeps it busy (Cancel
 * disabled) for a moment, and the App may close it itself.
 */
async function closeReview(review: Locator) {
  const cancel = review.getByRole("button", { name: "Cancel", exact: true });
  await expect
    .poll(
      async () => {
        if (!(await review.isVisible())) return true;
        if (await cancel.isEnabled().catch(() => false))
          await cancel.click({ timeout: 2_000 }).catch(() => undefined);
        return !(await review.isVisible());
      },
      { message: "the take-up review closes", intervals: [1_000], timeout: 60_000 }
    )
    .toBe(true);
}

/** The words the App uses when the wallet's answer was a rejection. */
const NOT_SENT = /transaction (was )?cancel+ed|nothing was sent/i;

/**
 * PWA-114's first press: Take This Up, rejected at the wallet. The App says the act was not sent,
 * closing the review leaves nothing waiting on the phone, and the promise is unchanged on chain.
 */
async function firstTakeUpRejected(
  app: Page,
  ctx: LocalContext,
  target: TakeUpTarget,
  expected: Hex
) {
  const { id } = target;
  await openPromise(app, ctx, id);
  const review = await takeUp(app, target);
  const [first] = await expectPrompts(app, 1);
  expect(first, "the unsigned take-up").toEqual({
    to: moduleAddress,
    data: expected,
    value: 0n,
    answer: "reject",
  });
  await expect(app.getByText(NOT_SENT).first(), "the App says the act was not sent").toBeVisible({
    timeout: 30_000,
  });
  // A rejected review stays open to try again; Cancel shows the promise and its bar behind it.
  if (await review.isVisible()) {
    await expect(review.getByRole("button", { name: "Confirm", exact: true })).toBeEnabled();
    await review.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(review).toBeHidden();
  }
  await nothingLeftWaiting(app);
  await expect(actButton(app, target.act), "the act is offered again").toBeEnabled();
  await untouched(ctx, id);
  await drawerHasNoFailure(app);
  await openPromise(app, ctx, id);
}

/** Nothing reached the chain: the Request is still open and the gardener neither took nor asked. */
async function untouched(ctx: LocalContext, id: bigint) {
  expect(await readPromise(id)).toMatchObject({ state: STATE.requested });
  expect(await isContributor(id, ctx.gardener)).toBe(false);
  expect(await pendingClaim(id, ctx.gardener)).toBe(false);
}

/**
 * The take-up landed: in open claim mode the gardener now provides it; when a steward approves who
 * takes it, the gardener's ask waits for them. The page says the same after a reload.
 */
async function taken(app: Page, ctx: LocalContext, target: TakeUpTarget) {
  if (target.act === "takeUp") {
    expect(await readPromise(target.id)).toMatchObject({
      state: STATE.accepted,
      leadProvider: ctx.gardener,
    });
  } else {
    expect(await readPromise(target.id)).toMatchObject({ state: STATE.requested });
    expect(await pendingClaim(target.id, ctx.gardener)).toBe(true);
  }
  await openPromise(app, ctx, target.id);
  await expect(actButton(app, target.act)).toHaveCount(0, { timeout: 90_000 });
  await expect(
    target.act === "takeUp"
      ? app.locator('[data-component="CommitmentStatusBand"]')
      : app.getByText(/asked to take it up|waiting/i).first()
  ).toContainText(
    target.act === "takeUp" ? /add proof as you go/i : /asked to take it up|waiting/i,
    {
      timeout: 90_000,
    }
  );
}

/**
 * The oldest in-progress promise in the test garden with an open team that the QA gardener is not
 * on and has no other seat in, before its due date.
 */
async function openTeam(app: Page, ctx: LocalContext): Promise<bigint> {
  const ids = await poolPromises(app, ctx, "state:{_eq:ACCEPTED},contributorPolicy:{_eq:OPEN}");
  for (const id of ids) {
    const row = await readPromise(id);
    const seats = [row.creator, row.leadProvider, row.counterparty].map((a) => getAddress(a));
    if (
      row.poolId === ctx.poolId &&
      row.state === STATE.accepted &&
      row.contributorPolicy === 0 &&
      !row.contributorsFrozen &&
      notDue(row.dueDate) &&
      !seats.includes(ctx.gardener) &&
      !(await isContributor(id, ctx.gardener)) &&
      !(await pendingClaim(id, ctx.gardener))
    )
      return id;
  }
  return blocked(
    "Needs an in-progress promise in the test garden with an open team the QA gardener is not on."
  );
}

/** Opens the Team section of an open team and presses Join the Team, which asks the wallet. */
async function joinTeam(app: Page) {
  const team = app.locator('[data-component="CommitmentTeam"]');
  await expect(team).toBeVisible({ timeout: 45_000 });
  await expect(team.getByText("Open team", { exact: true })).toBeVisible();
  const join = team.getByRole("button", { name: "Join the Team", exact: true });
  await expect(join).toBeEnabled();
  await expect(team.getByText("Connect to join the team.", { exact: true })).toHaveCount(0);
  await join.click();
  return team;
}

/** The parked take-up above the status band: its notice, its body line and its two ways out. */
function parkedTakeUp(app: Page) {
  const body = app.locator('[data-component="QueuedActRow"][data-kind="claim"]');
  const notice = app.locator('[role="status"], [role="alert"]').filter({ has: body });
  return {
    body,
    notice,
    send: notice.getByRole("button", { name: "Send take-up", exact: true }),
    check: notice.getByRole("button", { name: "Check Again", exact: true }),
    discard: notice.getByRole("button", { name: "Discard unsent take-up", exact: true }),
  };
}

/** Whether the parked notice is drawn above the promise's status band. */
async function aboveStatusBand(app: Page) {
  return app.evaluate(() => {
    const row = document.querySelector('[data-component="QueuedActRow"]');
    const band = document.querySelector('[data-component="CommitmentStatusBand"]');
    return Boolean(
      row && band && row.compareDocumentPosition(band) & Node.DOCUMENT_POSITION_FOLLOWING
    );
  });
}

/**
 * Takes up a promise whose send the wallet refuses before sending anything (not a rejection by the
 * person), so the App parks the take-up: the row names the act and why it waits, and offers to send
 * it or, since nothing was sent, to discard it. (A wallet failure that does not say whether it sent,
 * such as -32603, parks it as "May already be sent" instead, with no Discard.)
 */
async function parkTakeUp(
  app: Page,
  ctx: LocalContext,
  target: TakeUpTarget,
  expected: Hex,
  prompt: number
) {
  const review = await takeUp(app, target);
  const sends = await expectPrompts(app, prompt);
  expect(sends[prompt - 1]).toEqual({
    to: moduleAddress,
    data: expected,
    value: 0n,
    answer: "refuse",
  });
  await closeReview(review);
  const parked = parkedTakeUp(app);
  await expect(parked.notice, "the parked take-up").toBeVisible({ timeout: 45_000 });
  await expect(parked.notice).toContainText("Taking up this promise");
  await expect(parked.notice).toContainText("Saved on this phone, not sent");
  await expect(parked.body).toHaveAttribute("data-in-flight", "false");
  expect(await aboveStatusBand(app), "the row sits above the status band").toBe(true);
  await expect(parked.send).toBeEnabled();
  await expect(parked.discard, "Discard, since nothing was sent").toBeEnabled();
  await expect(actButton(app, target.act), "no second act while one waits").toHaveCount(0);
  await untouched(ctx, target.id);
  return parked;
}

test.describe("Act previews", () => {
  test.use({ identity: "gardener" });

  test("QA-TAKEUP-DECLINE Reject the take-up prompt twice and read that nothing waits", async ({
    qa,
  }) => {
    const ctx = await memberContext();
    const app = await openWatchedApp(qa);
    const target = await openRequestForTakeUp(app, ctx);
    const { id } = target;
    const expected = call("claimCommitment", [id, 1, ctx.garden]);
    await firstTakeUpRejected(app, ctx, target, expected);
    // Pressing again (on the reloaded page) opens a new prompt for the same call; rejected too.
    await takeUp(app, target);
    const [again] = await expectPrompts(app, 1);
    expect(again).toEqual({ to: moduleAddress, data: expected, value: 0n, answer: "reject" });
    await expect(app.getByText(NOT_SENT).first()).toBeVisible({ timeout: 30_000 });
    expect(qa.broadcasts).toEqual([]);
  });

  test("QA-JOIN-TEAM-PREVIEW Press Join the Team on an open team and check its unsigned call", async ({
    qa,
  }) => {
    const ctx = await memberContext();
    const app = await openWatchedApp(qa);
    const id = await openTeam(app, ctx);
    await openPromise(app, ctx, id);
    await joinTeam(app);
    const [send] = await expectPrompts(app, 1);
    expect(send, "the unsigned join").toEqual({
      to: moduleAddress,
      data: call("joinCommitment", [id]),
      value: 0n,
      answer: "reject",
    });
    expect(await isContributor(id, ctx.gardener)).toBe(false);
    expect(qa.broadcasts).toEqual([]);
  });
});

test.describe("Queue previews", () => {
  test.use({ identity: "gardener" });

  test("QA-PARKED-TAKEUP Park a failed take-up, send it to a rejected prompt, then discard it", async ({
    qa,
  }) => {
    const ctx = await memberContext();
    const app = await openWatchedApp(qa, ["refuse"]);
    const target = await openRequestForTakeUp(app, ctx);
    const { id } = target;
    const expected = call("claimCommitment", [id, 1, ctx.garden]);
    await openPromise(app, ctx, id);
    const parked = await parkTakeUp(app, ctx, target, expected, 1);
    // Send asks the wallet again for the same call; rejected, the act stays parked as not sent.
    await parked.send.click();
    const sends = await expectPrompts(app, 2);
    expect(sends[1]).toEqual({ to: moduleAddress, data: expected, value: 0n, answer: "reject" });
    await expect(parked.notice).toContainText("Signature canceled. Nothing was sent", {
      timeout: 45_000,
    });
    await expect(parked.body).toHaveAttribute("data-reason", "send-intent-expired");
    await expect(parked.discard).toBeEnabled();
    // Discard removes it, and the act bar returns.
    await parked.discard.click();
    await expect(parked.body).toHaveCount(0, { timeout: 45_000 });
    await expect(actButton(app, target.act)).toBeEnabled({ timeout: 45_000 });
    await nothingLeftWaiting(app);
    await app.reload();
    await expect(actButton(app, target.act)).toBeEnabled({ timeout: 90_000 });
    await expect(parkedTakeUp(app).body).toHaveCount(0);
    await untouched(ctx, id);
    expect(qa.broadcasts).toEqual([]);
  });

  test("QA-TAKEUP-HELD Hold the take-up prompt while the page goes offline, then reject it", async ({
    qa,
  }) => {
    const ctx = await memberContext();
    const app = await openWatchedApp(qa, ["hold"]);
    const target = await openRequestForTakeUp(app, ctx);
    const { id } = target;
    const expected = call("claimCommitment", [id, 1, ctx.garden]);
    await openPromise(app, ctx, id);
    await takeUp(app, target);
    const [held] = await expectPrompts(app, 1);
    expect(held).toEqual({ to: moduleAddress, data: expected, value: 0n, answer: "hold" });
    await app.context().setOffline(true);
    await releaseHeld(app, "reject");
    await expect(app.getByText(NOT_SENT).first()).toBeVisible({ timeout: 30_000 });
    await app.context().setOffline(false);
    await closeReview(app.getByRole("dialog", { name: "Review This Promise" }));
    await nothingLeftWaiting(app);
    await untouched(ctx, id);
    expect(qa.broadcasts).toEqual([]);
  });
});

test.describe("Acts on a promise", () => {
  test.use({ identity: "gardener", writes: true });

  test("PWA-114 With a wallet, declining the prompt drops the act instead of queueing it", async ({
    qa,
  }) => {
    const ctx = await memberContext();
    const app = await openWatchedApp(qa);
    const target = await openRequestForTakeUp(app, ctx);
    const { id } = target;
    const expected = call("claimCommitment", [id, 1, ctx.garden]);
    await qa.authorizeWrite(app, ctx.garden, {
      requests: [],
      contracts: [moduleAddress],
      acceptsCall: (data) => data === expected,
    });
    await firstTakeUpRejected(app, ctx, target, expected);
    expect(qa.broadcasts).toEqual([]);
    // The page reloaded with the promise, so this is its first prompt: it goes to the QA signer.
    await planAnswers(app, ["pass"]);
    await takeUp(app, target);
    const [second] = await expectPrompts(app, 1);
    expect(second).toEqual({ to: moduleAddress, data: expected, value: 0n, answer: "pass" });
    await expect
      .poll(() => qa.broadcasts.length, { message: "the take-up was sent", timeout: 180_000 })
      .toBe(1);
    await qa.confirmBroadcasts();
    await taken(app, ctx, target);
    await nothingLeftWaiting(app);
    expect(qa.broadcasts).toHaveLength(1);
  });

  test("PWA-092 Join an open team on an in-progress commitment", async ({ qa }) => {
    const ctx = await memberContext();
    const app = await openWatchedApp(qa, ["pass"]);
    const id = await openTeam(app, ctx);
    const expected = call("joinCommitment", [id]);
    await qa.authorizeWrite(app, ctx.garden, {
      requests: [],
      contracts: [moduleAddress],
      acceptsCall: (data) => data === expected,
    });
    await openPromise(app, ctx, id);
    await joinTeam(app);
    await expect
      .poll(() => qa.broadcasts.length, { message: "the join was sent", timeout: 180_000 })
      .toBe(1);
    await qa.confirmBroadcasts();
    expect(await isContributor(id, ctx.gardener)).toBe(true);
    await app.reload();
    const team = app.locator('[data-component="CommitmentTeam"]');
    const roster = team.getByRole("list", { name: "Team" });
    await expect(roster.getByText("You", { exact: true })).toBeVisible({ timeout: 90_000 });
    await expect(team.getByRole("button", { name: "Join the Team", exact: true })).toHaveCount(0);
    await expect(app.getByRole("button", { name: "Add Proof", exact: true })).toBeVisible();
  });
});

test.describe("Queued acts on a promise", () => {
  test.use({ identity: "gardener", writes: true });

  test("PWA-125 A parked act says why it waits and can be sent or dropped from the commitment", async ({
    qa,
  }) => {
    const ctx = await memberContext();
    // Two refused sends park the take-up twice; the third, from Send take-up, goes to the signer.
    const app = await openWatchedApp(qa, ["refuse", "refuse", "pass"]);
    const target = await openRequestForTakeUp(app, ctx);
    const { id } = target;
    const expected = call("claimCommitment", [id, 1, ctx.garden]);
    await qa.authorizeWrite(app, ctx.garden, {
      requests: [],
      contracts: [moduleAddress],
      acceptsCall: (data) => data === expected,
    });
    await openPromise(app, ctx, id);
    // A parked act whose transaction was never sent: Discard removes it and the bar returns.
    const first = await parkTakeUp(app, ctx, target, expected, 1);
    await first.discard.click();
    await expect(first.body).toHaveCount(0, { timeout: 45_000 });
    await expect(actButton(app, target.act)).toBeEnabled({ timeout: 45_000 });
    // Parked again, then sent: the wallet is asked once and the row clears when it lands.
    const second = await parkTakeUp(app, ctx, target, expected, 2);
    await second.send.click();
    const sends = await expectPrompts(app, 3);
    expect(sends[2]).toEqual({ to: moduleAddress, data: expected, value: 0n, answer: "pass" });
    await expect
      .poll(() => qa.broadcasts.length, { message: "the take-up was sent", timeout: 180_000 })
      .toBe(1);
    await qa.confirmBroadcasts();
    await expect(second.body).toHaveCount(0, { timeout: 120_000 });
    await taken(app, ctx, target);
    expect(qa.broadcasts).toHaveLength(1);
  });

  test("PWA-126 A take-up whose confirmation is lost waits as sent, and is never dropped or sent twice", async ({
    qa,
  }) => {
    const ctx = await memberContext();
    const app = await openWatchedApp(qa, ["hold"]);
    const target = await openRequestForTakeUp(app, ctx);
    const { id } = target;
    const expected = call("claimCommitment", [id, 1, ctx.garden]);
    await qa.authorizeWrite(app, ctx.garden, {
      requests: [],
      contracts: [moduleAddress],
      acceptsCall: (data) => data === expected,
    });
    await openPromise(app, ctx, id);
    await takeUp(app, target);
    const [held] = await expectPrompts(app, 1);
    expect(held).toEqual({ to: moduleAddress, data: expected, value: 0n, answer: "hold" });
    // While the wallet asks, the page goes offline; then the wallet approves.
    await app.context().setOffline(true);
    await releaseHeld(app, "pass");
    await expect
      .poll(() => qa.broadcasts.length, { message: "the take-up was sent", timeout: 180_000 })
      .toBe(1);
    const parked = parkedTakeUp(app);
    const waitsAsSent = async () => {
      await expect(parked.notice).toContainText("May already be sent", { timeout: 90_000 });
      await expect(parked.notice).toContainText(
        "It left this phone. It can't be discarded or sent twice while we check."
      );
      await expect(parked.body).toHaveAttribute("data-reason", "awaiting-confirmation");
      await expect(parked.check).toBeVisible();
      await expect(parked.discard, "no Discard once it left the phone").toHaveCount(0);
    };
    await closeReview(app.getByRole("dialog", { name: "Review This Promise" }));
    await waitsAsSent();
    await qa.confirmBroadcasts();
    // Back online and reloaded, it still waits as sent; Check Again settles it without a prompt.
    await app.context().setOffline(false);
    await app.reload();
    // Any prompt from here would be a second send: reject it, and the check below fails.
    await planAnswers(app, []);
    await waitsAsSent();
    await parked.check.click();
    await expect(parked.body).toHaveCount(0, { timeout: 120_000 });
    expect(await promptedSends(app), "no second wallet prompt").toEqual([]);
    await taken(app, ctx, target);
    expect(await promptedSends(app)).toEqual([]);
    expect(qa.broadcasts).toHaveLength(1);
  });
});
