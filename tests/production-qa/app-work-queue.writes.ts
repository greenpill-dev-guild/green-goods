// Lane B App cases about a Work whose wallet send is held or lost (QA catalog PWA-127, PWA-128 and
// PWA-129), as the QA gardener in the test garden, each with a synthetic Learning Reflection (no
// media). Uploading a Work first uploads its record, which is a write, so the read-only preview
// (QA-WORK-REVIEW) stops at an enabled Upload Work. The catalog cases upload under Afo's approval
// (tests/production-qa/qa-test.ts): the Work's uploads and one EAS attest of the work schema to the
// test garden, and they answer the wallet in the page (qa-wallet-prompt.ts): a prompt held open
// past a minute, approved after its tab closed, or never answered before the tab closed. Each case
// has its own QA browser (tests/production-qa/qa-test.ts) and shares no state with the others.
// A Work attestation is permanent; it waits in the garden's review queue like any other.
import type { Page } from "@playwright/test";
import { decodeFunctionData, getAddress, parseAbi, type Hex } from "viem";
import { passUploadTerms, prepareLearningReflection, UPLOADS } from "./qa-learning-reflection";
import { attestationAbi, eas, schemas } from "./qa-request-journey";
import { expectPrompts, memberContext, openWatchedApp } from "./qa-app-promise";
import { rpc } from "./qa-local-commitment";
import { blocked, expect, profile, test, type QaCase } from "./qa-test";
import { planAnswers, type PromptAnswer, promptedSends, releaseHeld } from "./qa-wallet-prompt";

const job = process.env.GREEN_GOODS_QA_JOB;
const marker = (caseId: string) => `SYNTHETIC QA ONLY: ${caseId} Jarvis automated QA, job ${job}`;

/** Whether a call is one EAS attest of the work schema to the test garden. */
const workAttest = (garden: string) => (data: Hex) => {
  const { functionName, args } = decodeFunctionData({ abi: attestationAbi, data });
  const request = args?.[0] as { schema: Hex; data: { recipient: string; value: bigint } };
  return (
    functionName === "attest" &&
    request.schema.toLowerCase() === schemas.workSchemaUID.toLowerCase() &&
    getAddress(request.data.recipient) === getAddress(garden) &&
    request.data.value === 0n
  );
};

/** Starts Upload Work for this case's Learning Reflection, after the case's approval. */
async function startUpload(qa: QaCase, app: Page, caseId: string) {
  if (!job) blocked("Needs the private QA job identifier for this Work's marker.");
  const ctx = await memberContext();
  await prepareLearningReflection(app, marker(caseId));
  await qa.authorizeWrite(app, ctx.garden, {
    requests: UPLOADS,
    contracts: [eas],
    acceptsCall: workAttest(ctx.garden),
  });
  await app.getByRole("button", { name: /^upload work$/i }).click();
  await passUploadTerms(app, qa);
  const [held] = await expectPrompts(app, 1);
  expect(held).toMatchObject({ to: eas, value: 0n, answer: "hold" });
  expect(workAttest(ctx.garden)(held.data), "the unsigned Work attest").toBe(true);
  return { ctx, held };
}

/**
 * Opens this case's queued Work from Your Work › Pending, and its footer. The page loads afresh,
 * so its wallet prompts are answered from `plan`, and any send past it is rejected.
 */
async function openQueuedWork(page: Page, plan: PromptAnswer[] = []) {
  await page.goto(new URL("/home", profile.appOrigin).href);
  await planAnswers(page, plan);
  await page.getByTestId("work-dashboard-button").click({ timeout: 45_000 });
  const pending = page.getByRole("button", { name: /^pending/i });
  if (await pending.isVisible({ timeout: 5_000 }).catch(() => false)) await pending.click();
  const card = page.getByTestId("pending-list").locator('[data-component="PendingCard"]').first();
  await expect(card, "the queued Work in Your Work › Pending").toBeVisible({ timeout: 60_000 });
  await card.click();
  const footer = page.getByTestId("work-upload-footer");
  await expect(footer).toBeVisible({ timeout: 60_000 });
  return {
    footer,
    check: page.getByTestId("work-send-now"),
    discard: page.getByTestId("work-discard"),
    retry: page.getByTestId("work-try-again"),
  };
}

/** The footer of a Work that may already be on its way: Check again, and no Discard or retry. */
async function heldAsSent(work: Awaited<ReturnType<typeof openQueuedWork>>) {
  await expect(work.check).toHaveText(/^check again$/i, { timeout: 60_000 });
  await expect(work.discard).toHaveCount(0);
  await expect(work.retry).toHaveCount(0);
}

/** Waits until the case's one Work send landed. */
async function landedOnce(qa: QaCase) {
  await expect
    .poll(() => qa.broadcasts.length, { message: "the Work was sent", timeout: 180_000 })
    .toBe(1);
  await qa.confirmBroadcasts();
}

/**
 * A second tab of the App, signed in to the same wallet. The App shows its installed routes only
 * in installed display mode and sends an ordinary tab at /home to the website, and Chromium opens
 * no second window of an installed app on demand (PWA.openCurrentPageInApp refuses, PWA.launch
 * reuses the open window). So this tab reports `display-mode: standalone` to the App, as a second
 * window of the installed App would; it shares the first window's storage and wallet.
 */
async function secondTab(qa: QaCase): Promise<Page> {
  const page = await qa.browser.context.newPage();
  await page.addInitScript(() => {
    const original = window.matchMedia.bind(window);
    window.matchMedia = (query: string) => {
      if (!/display-mode/.test(query)) return original(query);
      const list = original(query);
      return Object.defineProperty(list, "matches", {
        value: /display-mode:\s*standalone/.test(query),
      });
    };
  });
  await page.goto(new URL("/home", profile.appOrigin).href);
  await expect
    .poll(() => page.evaluate(() => matchMedia("(display-mode: standalone)").matches))
    .toBe(true);
  return page;
}

/**
 * Unloads the App as closing its window does: the page and anything it held, such as an open wallet
 * prompt, are gone. Closing the installed App's window itself crashed the runner's Chromium
 * (BUS_ADRALN) and took the case's browser with it, so the window goes to a blank page instead,
 * and the App reopens in the same window.
 */
async function closeApp(app: Page) {
  await app.goto("about:blank");
}

test.describe("Work preview", () => {
  test.use({ identity: "gardener" });
  test("QA-WORK-REVIEW Prepare a Learning Reflection to an enabled Upload Work without uploading", async ({
    qa,
  }) => {
    await memberContext();
    const app = await openWatchedApp(qa);
    await prepareLearningReflection(app, `SYNTHETIC QA ONLY: read-only Work preview`);
    await expect(app.getByRole("button", { name: /^upload work$/i })).toBeEnabled();
    expect(await promptedSends(app)).toEqual([]);
    expect(qa.broadcasts).toEqual([]);
  });
});

test.describe("Work tabs preview", () => {
  test.use({ identity: "gardener" });
  test("QA-WORK-TABS Open the App in a second tab, then close and reopen the installed window", async ({
    qa,
  }) => {
    await memberContext();
    const app = await openWatchedApp(qa, ["hold"]);
    // A second tab reaches Your Work, and answers its own sends from its own plan.
    const other = await secondTab(qa);
    await other.goto(new URL("/home", profile.appOrigin).href);
    await planAnswers(other, []);
    await expect(other.getByTestId("work-dashboard-button")).toBeVisible({ timeout: 60_000 });
    await other.reload();
    expect(await promptedSends(other)).toEqual([]);
    // The installed window unloads and reopens signed in, without taking the browser down.
    await closeApp(app);
    await app.goto(new URL("/home", profile.appOrigin).href);
    await expect(app.getByTestId("authenticated-nav")).toBeVisible({ timeout: 60_000 });
    await expect(app.getByTestId("work-dashboard-button")).toBeVisible({ timeout: 60_000 });
    expect(await promptedSends(app)).toEqual([]);
    expect(qa.broadcasts).toEqual([]);
  });
});

const easReads = parseAbi([
  "function getAttestation(bytes32 uid) view returns ((bytes32 uid,bytes32 schema,uint64 time,uint64 expirationTime,uint64 revocationTime,bytes32 refUID,address recipient,address attester,bool revocable,bytes data))",
]);

/** The rows of Your Work › Pending that are on the record and waiting for a review. */
async function inReviewRows(page: Page) {
  await page.goto(new URL("/home", profile.appOrigin).href);
  await page.getByTestId("work-dashboard-button").click({ timeout: 45_000 });
  const pending = page.getByRole("button", { name: /^pending/i });
  if (await pending.isVisible({ timeout: 5_000 }).catch(() => false)) await pending.click();
  await page.getByLabel("Pending work filter").selectOption("review", { timeout: 60_000 });
  const rows = page.getByTestId("pending-list").locator('[data-component="PendingCard"]');
  await expect(rows.first(), "sent Work waiting for a review").toBeVisible({ timeout: 60_000 });
  return rows;
}

/**
 * The newest sent Work in Your Work › Pending whose notes carry `caseId`'s marker, from any job:
 * the row as it read and the Work's page, opened from it. Rows list newest first.
 */
async function newestSentWork(page: Page, caseId: string) {
  const tag = `${caseId} Jarvis automated QA`;
  const count = Math.min(await (await inReviewRows(page)).count(), 15);
  for (let i = 0; i < count; i++) {
    const row = (await inReviewRows(page)).nth(i);
    const rowText = (await row.textContent()) ?? "";
    await row.click();
    await page.waitForURL(/\/work\/0x[0-9a-fA-F]{64}/, { timeout: 30_000 });
    if (
      await page
        .getByText(tag)
        .first()
        .isVisible({ timeout: 30_000 })
        .catch(() => false)
    ) {
      const uid = new URL(page.url()).pathname.split("/").pop() as Hex;
      return { rowText, uid };
    }
  }
  return blocked(`Needs a sent ${caseId} Work waiting for review in the test garden.`);
}

// PWA-128's end state, read-only: the Work its approved send put on the record shows as sent and
// waiting for a review, in Your Work and on its page. This reads it from a fresh browser, so it
// shows what the record says, not what the sending device kept.
test.describe("Sent Work preview", () => {
  test.use({ identity: "gardener" });
  test("QA-WORK-SENT-IN-REVIEW Read the newest PWA-128 Work as sent and waiting for a review", async ({
    qa,
  }) => {
    const ctx = await memberContext({ seat: false });
    const app = await openWatchedApp(qa);
    const { rowText, uid } = await newestSentWork(app, "PWA-128");
    test.info().annotations.push({ type: "work", description: uid });
    expect(rowText).toContain("In review");
    expect(rowText).toContain("Waiting for a review");
    // Its page: the gardener's own submission, waiting for review, with nothing left to send.
    await expect(app.getByText("Your work submission", { exact: true }).first()).toBeVisible();
    await expect(app.getByText("Submitted for review", { exact: true }).first()).toBeVisible();
    await expect(app.getByTestId("work-upload-footer")).toHaveCount(0);
    // On the record: the gardener's work attestation to the test garden, not revoked.
    const record = await rpc.readContract({
      address: eas,
      abi: easReads,
      functionName: "getAttestation",
      args: [uid],
    });
    expect(record.schema.toLowerCase()).toBe(schemas.workSchemaUID.toLowerCase());
    expect(getAddress(record.attester)).toBe(ctx.gardener);
    expect(getAddress(record.recipient)).toBe(ctx.garden);
    expect(record.revocationTime).toBe(0n);
    test.info().annotations.push({ type: "attested at", description: String(record.time) });
    expect(await promptedSends(app)).toEqual([]);
    expect(qa.broadcasts).toEqual([]);
  });
});

test.describe("Held and lost Work sends", () => {
  test.use({ identity: "gardener", writes: true });

  test("PWA-127 A wallet Work prompt held open past one minute cannot be sent or discarded from another tab", async ({
    qa,
  }) => {
    const app = await openWatchedApp(qa, ["hold"]);
    await startUpload(qa, app, "PWA-127");
    // Longer than the queue's one-minute execution claim, which the open prompt keeps renewing.
    await app.waitForTimeout(70_000);
    const other = await secondTab(qa);
    const work = await openQueuedWork(other);
    await heldAsSent(work);
    await work.check.click();
    // "Checking whether it was sent" is also the queued Work's row status, in Your Work and on Home,
    // so the App's answer is read from its toast, by the toast's own message. The case's catalog
    // checks are the ones after it: still held, no Discard, no retry, and no second prompt.
    const told = await other
      .getByTestId("toast-content")
      .filter({ hasText: "Your media stays saved. This page updates once we know." })
      .first()
      .waitFor({ timeout: 30_000 })
      .then(() => true)
      .catch(() => false);
    test.info().annotations.push({
      type: "check again",
      description: told
        ? "the App said it is checking whether it was sent"
        : "the App showed no toast; the Work still reads as checking",
    });
    await heldAsSent(work);
    expect(await promptedSends(other), "the second tab never asks the wallet").toEqual([]);
    // The first prompt is answered: the one Work lands once and both tabs read it.
    await releaseHeld(app, "pass");
    await landedOnce(qa);
    await expect(app.getByRole("button", { name: /^upload work$/i })).toBeHidden({
      timeout: 90_000,
    });
    await other.reload();
    await expect(other.getByTestId("work-upload-footer")).toHaveCount(0, { timeout: 120_000 });
    expect(await promptedSends(other)).toEqual([]);
    expect(qa.broadcasts).toHaveLength(1);
  });

  test("PWA-128 A lost Work confirmation that was approved is found without another send", async ({
    qa,
  }) => {
    const app = await openWatchedApp(qa, ["hold"]);
    await startUpload(qa, app, "PWA-128");
    // The wallet approves just as the App's tab closes, so the answer never reaches the App.
    await releaseHeld(app, "pass");
    await app.waitForTimeout(300);
    await closeApp(app);
    await landedOnce(qa);
    const reopened = app;
    const work = await openQueuedWork(reopened);
    await heldAsSent(work);
    // Check again until the indexer has the Work; the row stays held, then clears as submitted.
    await expect
      .poll(
        async () => {
          if (!(await work.check.isVisible().catch(() => false))) return "cleared";
          await work.check.click();
          return (await reopened.getByText("Your work was sent", { exact: true }).isVisible())
            ? "cleared"
            : "held";
        },
        { message: "the Work is found", intervals: [30_000], timeout: 15 * 60_000 }
      )
      .toBe("cleared");
    expect(await promptedSends(reopened), "no second wallet prompt").toEqual([]);
    expect(qa.broadcasts).toHaveLength(1);
  });

  test("PWA-129 A lost Work send rejected after tab close reopens only after the chain-clock wait and a later look", async ({
    qa,
  }) => {
    // The 30-minute chain-clock window, then a later look at least five minutes after the first.
    test.setTimeout(55 * 60_000);
    const app = await openWatchedApp(qa, ["hold"]);
    const { ctx } = await startUpload(qa, app, "PWA-129");
    const asked = Date.now();
    // The App closes with the prompt open; the wallet's answer is a rejection, so nothing is sent.
    await closeApp(app);
    const reopened = app;
    // From here one send is allowed, from the reopened App; the look that reopens may send it.
    await reopened.goto(new URL("/home", profile.appOrigin).href);
    await qa.authorizeWrite(reopened, ctx.garden, {
      requests: UPLOADS,
      contracts: [eas],
      acceptsCall: workAttest(ctx.garden),
    });
    const looks: { at: number; outcome: "held" | "offered" | "sent" }[] = [];
    for (;;) {
      const work = await openQueuedWork(reopened, ["pass"]);
      const at = Date.now() - asked;
      if (
        await work.discard
          .or(work.retry)
          .first()
          .isVisible({ timeout: 10_000 })
          .catch(() => false)
      ) {
        looks.push({ at, outcome: "offered" });
        await ((await work.retry.isVisible()) ? work.retry : work.check).click();
        break;
      }
      await heldAsSent(work);
      await work.check.click();
      await reopened.waitForTimeout(15_000);
      const sent = (await promptedSends(reopened)).length > 0;
      looks.push({ at, outcome: sent ? "sent" : "held" });
      if (sent || at > 50 * 60_000) break;
      await reopened.waitForTimeout(5.5 * 60_000);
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
    expect(looks.at(-1)?.outcome, "a later look offers or sends the retry").not.toBe("held");
    // One retry sends one Work.
    await landedOnce(qa);
    expect(await promptedSends(reopened)).toHaveLength(1);
    await expect(reopened.getByTestId("work-upload-footer")).toHaveCount(0, { timeout: 120_000 });
    expect(qa.broadcasts).toHaveLength(1);
  });
});
