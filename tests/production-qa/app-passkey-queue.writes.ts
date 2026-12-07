// Lane A App cases whose acts send from a passkey session, in the background (QA catalog PWA-112,
// PWA-120 and PWA-121), as the QA passkey account in the test garden. A passkey's act is a
// UserOperation the page builds, has the passkey sign, and posts to the bundler itself.
//
// QA-PASSKEY-QUEUED, the read-only preview, signs in with the QA passkey, takes up the test
// garden's open Request while the page is offline, and reads that the act waits on the phone, also
// after the App is closed and opened again. It never goes back online, so nothing is sent.
//
// The catalog cases send their take-up under Afo's approval, through the passkey gate
// (tests/fixtures/qa-passkey-gate.ts, test.use({ passkey: true })): only the passkey account's
// UserOperation calling CommitmentPoolingModule.claimCommitment(<the request>, 1, <the garden>)
// with no value leaves the browser, once. Each takes up its own open help request, which the QA
// steward placed for this job (QA-FIXTURE-PASSKEY-REQUEST, app-compose.writes.ts), so no case takes
// up a request another case or person is counting on.
// - PWA-120 takes it up offline, restarts the App, and comes back online: it sends on its own once.
// - PWA-121 takes it up online and stays on the screen until the band shows the account as provider.
// - PWA-112 takes it up while the bundler cannot be reached, so every send fails before the passkey
//   signs anything; once the act has given up, the bundler is reachable again and Try Again lands it.
// Taking up a request is permanent; the request stays with the passkey account as its provider.
import type { Locator, Page } from "@playwright/test";
import { type Address, getAddress } from "viem";
import { addQaPasskey } from "../fixtures/qa-passkey";
import {
  actButton,
  appears,
  call,
  isContributor,
  moduleAddress,
  notDue,
  openPromise,
  openRequestBeforeDue,
  pendingClaim,
  readPromise,
  STATE,
  watchIndexer,
} from "./qa-app-promise";
import { context, type LocalContext } from "./qa-local-commitment";
import { gardenAbi, rpc } from "./qa-membership";
import { metadata } from "./qa-promise-transition";
import { event, hashes } from "./qa-request-journey";
import {
  blocked,
  expect,
  profile,
  type QaCase,
  type QaPasskeyGiven,
  skipTermsWhenAsked,
  test,
} from "./qa-test";

/** What the screen says while a take-up waits on the phone (the catalog's words, and the App's). */
const WAITING = "Your last act here is waiting to send from this phone.";
const SAVED = "Saved on this phone, not sent";
const GAVE_UP = "The send gave up";

/** The App's unsent commitment acts on this promise, from its job queue in this browser. */
async function queuedClaims(page: Page, id: bigint): Promise<number> {
  return page.evaluate(
    (commitmentId) =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open("green-goods-job-queue");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const jobs = open.result.transaction("jobs", "readonly").objectStore("jobs").getAll();
          jobs.onerror = () => reject(jobs.error);
          jobs.onsuccess = () =>
            resolve(
              (
                jobs.result as {
                  kind: string;
                  synced?: boolean;
                  payload?: { commitmentId?: unknown };
                }[]
              ).filter(
                (job) =>
                  job.kind === "claim" &&
                  !job.synced &&
                  String(job.payload?.commitmentId) === commitmentId
              ).length
            );
        };
      }),
    String(id)
  );
}

/** The waiting notice, in the catalog's words or the App's. */
const waiting = (app: Page): Locator =>
  app
    .getByText(WAITING, { exact: true })
    .or(app.getByText(SAVED, { exact: true }))
    .first();

/** Opens the installed App signed in with the QA passkey. */
async function passkeyApp(qa: QaCase, given: QaPasskeyGiven): Promise<Page> {
  if (!given.passkey) blocked(`Needs the QA passkey: ${given.problem}`);
  watchIndexer(qa.browser.context);
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await addQaPasskey(app, given.passkey);
  await app.getByRole("button", { name: /^continue with passkey$/i }).click({ timeout: 45_000 });
  await app.getByLabel(/username or ens handle/i).fill(given.passkey.userName);
  await app.getByRole("button", { name: /^continue$/i }).click();
  await expect(app.getByTestId("authenticated-nav"), "the QA passkey signs in").toBeVisible({
    timeout: 60_000,
  });
  return app;
}

/** The passkey account the App signed in as. */
async function signedInAccount(app: Page): Promise<Address> {
  const account = await app.evaluate(() =>
    localStorage.getItem("greengoods_smart_account_address")
  );
  if (!account) throw new Error("The App names no passkey account after sign-in");
  return getAddress(account);
}

/**
 * This case's request: the first of the help requests the QA steward placed for this job
 * (QA-FIXTURE-PASSKEY-REQUEST) that is still open to take up at once, before its due date, and not
 * yet taken up or asked for by the passkey account. The account must be a member of the garden.
 */
async function jobRequest(ctx: LocalContext, account: Address): Promise<bigint> {
  const member = await rpc.readContract({
    address: ctx.garden,
    abi: gardenAbi,
    functionName: "isGardener",
    args: [account],
  });
  if (!member) blocked("Needs the QA passkey account's membership in the test garden.");
  for (const hash of hashes("QA-FIXTURE-PASSKEY-REQUEST", ctx.garden, ctx.creator)) {
    const { commitmentId } = await event(hash, moduleAddress, ctx.creator, "CommitmentCreated");
    const id = commitmentId as bigint;
    const row = await readPromise(id);
    if (
      row.state === STATE.requested &&
      row.claimMode === 0 &&
      row.consideration.amount === 0n &&
      notDue(row.dueDate) &&
      !(await isContributor(id, account)) &&
      !(await pendingClaim(id, account))
    )
      return id;
  }
  return blocked(
    "Needs one of this job's open help requests for the passkey (QA-FIXTURE-PASSKEY-REQUEST) still untaken."
  );
}

/** Signs in, picks this case's request, opens it, and lets exactly its take-up through. */
async function prepareTakeUp(qa: QaCase, given: QaPasskeyGiven) {
  const ctx = await context();
  const app = await passkeyApp(qa, given);
  const account = await signedInAccount(app);
  const id = await jobRequest(ctx, account);
  await openPromise(app, ctx, id);
  const takeUp = actButton(app, "takeUp");
  if (!(await appears(takeUp, 45_000)))
    blocked("The QA passkey account is offered no Take This Up on its request.");
  const expected = call("claimCommitment", [id, 1, ctx.garden]);
  await qa.authorizeWrite(app, ctx.garden, {
    requests: [],
    contracts: [moduleAddress],
    acceptsCall: (data) => qa.broadcasts.length === 0 && data === expected,
  });
  return { ctx, app, account, id, takeUp };
}

/** Presses Take This Up and confirms the review. */
async function confirmTakeUp(app: Page, takeUp: Locator) {
  await takeUp.click();
  const review = app.getByRole("dialog", { name: "Review This Promise" });
  await expect(review).toBeVisible({ timeout: 30_000 });
  await review.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(review).toBeHidden({ timeout: 60_000 });
}

/** Waits for the one take-up to land, and reads the account as the request's provider on chain. */
async function landedOnce(qa: QaCase, id: bigint, account: Address, message: string) {
  await expect
    .poll(() => qa.broadcasts.length, { message, intervals: [2_000], timeout: 180_000 })
    .toBe(1);
  await qa.confirmBroadcasts();
  expect(await readPromise(id)).toMatchObject({ state: STATE.accepted, leadProvider: account });
}

/** The page shows the account as the request's provider: no act to take it up, no waiting notice. */
async function showsProvider(app: Page, id: bigint, timeout: number) {
  await expect(actButton(app, "takeUp"), "no Take This Up once it landed").toHaveCount(0, {
    timeout,
  });
  await expect(waiting(app)).toHaveCount(0, { timeout });
  await expect(app.getByText(GAVE_UP, { exact: true })).toHaveCount(0);
  expect(await queuedClaims(app, id), "nothing left waiting").toBe(0);
}

/** Opens the Promises drawer from Home and returns it. */
async function openDrawer(app: Page): Promise<Locator> {
  await app.goto(new URL("/home", profile.appOrigin).href);
  await app.getByTestId("commitments-sheet-button").click({ timeout: 45_000 });
  const drawer = app.getByRole("dialog").filter({ has: app.getByRole("tab", { name: "Live" }) });
  await expect(drawer).toBeVisible({ timeout: 30_000 });
  return drawer;
}

test.describe("Passkey queue preview", () => {
  test.use({ identity: "visitor" });

  test("QA-PASSKEY-QUEUED Take up a promise offline with the QA passkey and read that it waits, also after a restart", async ({
    qa,
    qaPasskey,
  }) => {
    const ctx = await context();
    const app = await passkeyApp(qa, qaPasskey);
    const id = await openRequestBeforeDue(app, ctx);
    await openPromise(app, ctx, id);
    const act = actButton(app, "takeUp").or(actButton(app, "askToTakeUp"));
    if (!(await appears(act, 45_000)))
      blocked(
        "The QA passkey account is offered no take-up on the test garden's open Request (it is not a member there, or it already asked)."
      );
    // Offline, the take-up queues on the phone instead of sending.
    await app.context().setOffline(true);
    await confirmTakeUp(app, act);
    await expect(waiting(app), "the screen says it waits").toBeVisible({ timeout: 60_000 });
    expect(await queuedClaims(app, id), "one take-up waits in the queue").toBe(1);
    // Closed and opened again, still offline: the act is still waiting on the phone. Closing the
    // installed window crashes the runner's Chromium, so the App unloads and reopens in place.
    const url = app.url();
    await app.goto("about:blank");
    await app.goto(url).catch(() => undefined);
    await expect
      .poll(() => queuedClaims(app, id).catch(() => -1), {
        message: "the take-up survives the restart",
        timeout: 60_000,
      })
      .toBe(1);
    await expect(waiting(app)).toBeVisible({ timeout: 60_000 });
    expect(await readPromise(id)).toMatchObject({ state: STATE.requested });
    expect(qa.broadcasts).toEqual([]);
    test.info().annotations.push({
      type: "not sent",
      description: `The take-up on promise ${id} stayed offline and was dropped with the browser.`,
    });
  });
});

test.describe("Passkey acts that land", () => {
  test.use({ identity: "visitor", writes: true, passkey: true });
  // Sign-in, a restart or several failed tries, then the landing and its confirmation.
  test.beforeEach(() => test.setTimeout(15 * 60_000));

  test("PWA-120 A queued commitment act survives closing the app and lands once", async ({
    qa,
    qaPasskey,
  }) => {
    const { app, account, id, takeUp } = await prepareTakeUp(qa, qaPasskey);
    await app.context().setOffline(true);
    await confirmTakeUp(app, takeUp);
    await expect(waiting(app), "offline, the screen says it waits").toBeVisible({
      timeout: 60_000,
    });
    expect(await queuedClaims(app, id)).toBe(1);
    // Closed completely and opened again (the window unloads and reopens in place; closing it
    // crashes the runner's Chromium), still offline: the act still waits.
    const url = app.url();
    await app.goto("about:blank");
    await app.goto(url).catch(() => undefined);
    await expect
      .poll(() => queuedClaims(app, id).catch(() => -1), {
        message: "the take-up survives the restart",
        timeout: 60_000,
      })
      .toBe(1);
    await expect(waiting(app), "after the restart it still waits").toBeVisible({
      timeout: 60_000,
    });
    expect(qa.broadcasts, "nothing sent while offline").toEqual([]);
    // Back online, it sends on its own, once.
    await app.context().setOffline(false);
    await landedOnce(qa, id, account, "back online, the take-up sent on its own");
    await showsProvider(app, id, 120_000);
    expect(qa.broadcasts).toHaveLength(1);
  });

  test("PWA-121 The screen updates by itself once a queued act lands", async ({
    qa,
    qaPasskey,
  }) => {
    const { app, account, id, takeUp } = await prepareTakeUp(qa, qaPasskey);
    const { title } = await metadata(app, (await readPromise(id)).metadataCID);
    await confirmTakeUp(app, takeUp);
    await expect(waiting(app), "while it is on its way, the screen says it waits").toBeVisible({
      timeout: 30_000,
    });
    // It sends on its own: the case presses nothing more and never reloads.
    await landedOnce(
      qa,
      id,
      account,
      "the take-up sent on its own from the screen (the QA browser has kept a passkey take-up made online as Saved on this phone, not sent, until Send was pressed)"
    );
    const landedAt = Date.now();
    await showsProvider(app, id, 90_000);
    test.info().annotations.push({
      type: "screen updated",
      description: `${Math.round((Date.now() - landedAt) / 1000)} s after the take-up landed`,
    });
    // The drawer, opened without a reload, lists it under Live.
    const drawer = await openDrawer(app);
    await expect(drawer.getByRole("tab", { name: "Live" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    await expect(drawer.getByText(title, { exact: false }).first()).toBeVisible({
      timeout: 60_000,
    });
    expect(qa.broadcasts).toHaveLength(1);
  });

  test("PWA-112 Try Again lands a commitment act that gave up", async ({ qa, qaPasskey }) => {
    const { app, account, id, takeUp } = await prepareTakeUp(qa, qaPasskey);
    // The bundler cannot be reached: each send fails before the passkey signs, so nothing is sent.
    qa.setBundlerDown(true);
    await confirmTakeUp(app, takeUp);
    const gaveUp = app.getByText(GAVE_UP, { exact: true });
    const send = app.getByRole("button", { name: /^send take-up$/i });
    // The act tries on its own, and the case sends it again whenever the screen offers to, until
    // it gives up: the queue stops after five failed tries.
    for (let tries = 0; tries < 8 && !(await gaveUp.isVisible()); tries++) {
      const outages = qa.bundlerOutages();
      if (await appears(send, 15_000)) await send.click({ timeout: 30_000 }).catch(() => undefined);
      await expect
        .poll(async () => qa.bundlerOutages() > outages || (await gaveUp.isVisible()), {
          message: "the send tried the bundler",
          timeout: 120_000,
        })
        .toBe(true);
    }
    await expect(gaveUp, "the alert says the send gave up").toBeVisible({ timeout: 120_000 });
    await expect(
      app.getByText("It stopped after several tries. Nothing else is affected.", { exact: true })
    ).toBeVisible();
    expect(qa.bundlerOutages(), "several tries failed").toBeGreaterThanOrEqual(5);
    expect(qa.broadcasts, "nothing was sent").toEqual([]);
    // The drawer shows the failure.
    const promiseUrl = app.url();
    const drawer = await openDrawer(app);
    await expect(
      drawer.getByText(/Didn't send|could not be sent/).first(),
      "the drawer's failure mark"
    ).toBeVisible({ timeout: 60_000 });
    await app.goto(promiseUrl);
    await expect(gaveUp).toBeVisible({ timeout: 60_000 });
    // The cause is fixed: Try Again sends only that act, and it lands.
    qa.setBundlerDown(false);
    await app.getByRole("button", { name: "Try Again", exact: true }).click();
    await landedOnce(qa, id, account, "Try Again sent the take-up");
    await showsProvider(app, id, 120_000);
    const after = await openDrawer(app);
    await expect(after.getByText(/Didn't send|could not be sent/)).toHaveCount(0, {
      timeout: 60_000,
    });
    expect(qa.broadcasts).toHaveLength(1);
  });
});
