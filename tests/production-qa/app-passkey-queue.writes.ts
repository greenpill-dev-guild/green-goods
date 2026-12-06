// Lane A App cases whose acts must send from a passkey session, in the background (QA catalog
// PWA-112, PWA-120 and PWA-121). A passkey's send is a UserOperation the page posts to the bundler
// itself, and the QA harness has no guarded passkey signer: the read-only guard refuses that post,
// and no write approval can let one through (qa-test.ts lets approved writes reach the QA wallet's
// signer only). So these cases have a read-only preview and no write path yet.
// QA-PASSKEY-QUEUED signs in with the QA passkey, takes up the test garden's open Request while
// the page is offline, and reads that the act waits on the phone, also after the App is closed and
// opened again. It never goes back online, so nothing is sent.
import type { Page } from "@playwright/test";
import { addQaPasskey } from "../fixtures/qa-passkey";
import {
  actButton,
  openPromise,
  openRequestBeforeDue,
  readPromise,
  STATE,
  watchIndexer,
} from "./qa-app-promise";
import { context } from "./qa-local-commitment";
import { blocked, expect, skipTermsWhenAsked, test } from "./qa-test";

const WAITING = "Your last act here is waiting to send from this phone.";

/** The App's queued commitment acts in this browser, from its job queue. */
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
              (jobs.result as { kind: string; payload?: { commitmentId?: unknown } }[]).filter(
                (job) => job.kind === "claim" && String(job.payload?.commitmentId) === commitmentId
              ).length
            );
        };
      }),
    String(id)
  );
}

test.describe("Passkey queue preview", () => {
  test.use({ identity: "visitor" });

  test("QA-PASSKEY-QUEUED Take up a promise offline with the QA passkey and read that it waits, also after a restart", async ({
    qa,
    qaPasskey,
  }) => {
    if (!qaPasskey.passkey) blocked(`Needs the QA passkey: ${qaPasskey.problem}`);
    const ctx = await context();
    watchIndexer(qa.browser.context);
    const app = await qa.openApp();
    await skipTermsWhenAsked(app);
    await addQaPasskey(app, qaPasskey.passkey);
    await app.getByRole("button", { name: /^continue with passkey$/i }).click({ timeout: 45_000 });
    await app.getByLabel(/username or ens handle/i).fill(qaPasskey.passkey.userName);
    await app.getByRole("button", { name: /^continue$/i }).click();
    await expect(app.getByTestId("authenticated-nav"), "the QA passkey signs in").toBeVisible({
      timeout: 60_000,
    });
    const id = await openRequestBeforeDue(app, ctx);
    await openPromise(app, ctx, id);
    const act = actButton(app, "takeUp").or(actButton(app, "askToTakeUp"));
    if (!(await act.isVisible({ timeout: 45_000 }).catch(() => false)))
      blocked(
        "The QA passkey account is offered no take-up on the test garden's open Request (it is not a member there, or it already asked)."
      );
    // Offline, the take-up queues on the phone instead of sending.
    await app.context().setOffline(true);
    await act.click();
    const review = app.getByRole("dialog", { name: "Review This Promise" });
    await expect(review).toBeVisible({ timeout: 30_000 });
    await review.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(review).toBeHidden({ timeout: 60_000 });
    await expect(app.getByText(WAITING, { exact: true }), "the bar says it waits").toBeVisible({
      timeout: 60_000,
    });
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
    await expect(app.getByText(WAITING, { exact: true })).toBeVisible({ timeout: 60_000 });
    expect(await readPromise(id)).toMatchObject({ state: STATE.requested });
    expect(qa.broadcasts).toEqual([]);
    test.info().annotations.push({
      type: "not sent",
      description: `The take-up on promise ${id} stayed offline and was dropped with the browser.`,
    });
  });
});

test.describe("Passkey acts that must land", () => {
  test.use({ identity: "visitor", writes: true });
  const harness =
    "A passkey's act sends as a UserOperation the page posts to the bundler, and the QA harness has no guarded passkey signer for an approval to let one through yet.";
  test("PWA-112 Try Again lands a commitment act that gave up", async () => blocked(harness));
  test("PWA-120 A queued commitment act survives closing the app and lands once", async () =>
    blocked(harness));
  test("PWA-121 The screen updates by itself once a queued act lands", async () =>
    blocked(harness));
});
