// Lane B's first write cases (QA catalog), in the test garden the private settings name. They
// record, never move funds: the QA signer calls only the contracts a case names, never with value,
// and only after Afo's approval file accepts the case (tests/production-qa/qa-test.ts). Each run
// leaves a marker with its job id, so the steward cases act only on what this run made:
// - PWA-077 submits a Learning Reflection (no media) and ADM-012 approves that work in the Hub;
// - PWA-085 asks to take up the garden's decline fixture (a promise titled "SYNTHETIC QA ONLY -
//   decline claim") and PWA-103 declines that ask with a reason, so the promise stays open and the
//   pair can run on every build.
// A precondition the live data does not meet (no approval in force, no work or ask from this run)
// is Blocked, never Pass.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Page } from "@playwright/test";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  type QaCase,
  signInApp,
  signInHub,
  skipTermsNotice,
  test,
} from "./qa-test";

const job = process.env.GREEN_GOODS_QA_JOB ?? "unknown-job";
const MARKER = `SYNTHETIC QA ONLY: Jarvis automated QA, job ${job}`;
const FIXTURE_TITLE = /SYNTHETIC QA ONLY - decline claim/;

/** The chain's deployment record: the contracts these cases may call. */
const deployment = JSON.parse(
  readFileSync(
    resolve("packages/contracts/deployments", `${profile.chainId ?? 0}-latest.json`),
    "utf8"
  )
) as { eas: { address: string }; commitmentPoolingModule: string };
const EAS = deployment.eas.address;
const COMMITMENTS = deployment.commitmentPoolingModule;

/** The upload path: the Agent signs an upload URL, then the browser posts the file to Pinata. */
const UPLOADS = [
  /^https:\/\/agent\.greengoods\.app\/api\/uploads\/sign$/,
  /^https:\/\/uploads\.pinata\.cloud\//,
];

function testGarden(): string {
  if (!profile.gardenAddress || !profile.gardenName) {
    throw new Error(
      "The private QA settings must name the test garden (gardenAddress, gardenName)"
    );
  }
  return profile.gardenAddress;
}

/** The garden a Hub or App address names (gardenId=… or /home/<garden>/…), lower case. */
function gardenInUrl(page: Page): string {
  const url = new URL(page.url());
  const found =
    url.searchParams.get("gardenId") ?? url.pathname.match(/^\/home\/(0x[0-9a-fA-F]{40})/)?.[1];
  if (!found) throw new Error(`${url.pathname} names no garden`);
  return found.toLowerCase();
}

/**
 * The App asks for its upload Terms of Use ("Before You Share") in each fresh browser. The case
 * accepts them only when Afo's approval says the QA accounts may; otherwise it is Blocked.
 */
async function passUploadTerms(page: Page, qa: QaCase): Promise<void> {
  const terms = page.getByRole("dialog").filter({ hasText: "Before You Share" });
  const asked = await terms
    .waitFor({ state: "visible", timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  if (!asked) return;
  if (!qa.acceptsUploadTerms()) {
    blocked("the App asks to accept its upload Terms of Use, and the approval does not allow it");
  }
  await terms.getByRole("checkbox", { name: /i agree to the terms of use/i }).check();
  await terms.getByRole("button", { name: /^agree and continue$/i }).click();
  await expect(terms, "the terms dialog closes").toBeHidden({ timeout: 15_000 });
}

/** Waits until the case broadcast exactly `count` transactions and each landed. */
async function expectLanded(qa: QaCase, count: number, what: string): Promise<void> {
  await expect
    .poll(() => qa.broadcasts.length, { message: `${what} was sent`, timeout: 180_000 })
    .toBe(count);
  await qa.confirmBroadcasts();
}

/** Opens the decline fixture's page from the garden's Promises tab, or reports it missing. */
async function openDeclineFixture(app: Page): Promise<void> {
  await app.goto(new URL(`/home/${testGarden()}`, app.url()).toString());
  await skipTermsNotice(app);
  await app.getByTestId("tab-pool").click({ timeout: 45_000 });
  const card = app.getByRole("button", { name: FIXTURE_TITLE }).first();
  const found = await card
    .waitFor({ timeout: 45_000 })
    .then(() => true)
    .catch(() => false);
  if (!found) blocked("the test garden has no open decline fixture promise");
  await card.click();
  await expect(app.getByRole("heading", { name: FIXTURE_TITLE })).toBeVisible({ timeout: 30_000 });
}

test.describe("as the gardener", () => {
  test.use({ identity: "gardener", writes: true });

  test("PWA-077 Submit work online through the four wizard steps", async ({ qa }) => {
    const garden = testGarden();
    const app = await qa.openApp();
    await signInApp(app);
    await app.goto(new URL("/home/garden", app.url()).toString());
    await skipTermsNotice(app);
    await expect(
      app.getByText(`Logging work in ${profile.gardenName}`),
      "the flow logs work in the test garden"
    ).toBeVisible({ timeout: 45_000 });
    // Start: an action that asks for no media, so the work uploads only its own record.
    await app
      .getByRole("radio", { name: /learning reflection/i })
      .or(app.getByRole("button", { name: /learning reflection/i }))
      .or(app.getByRole("option", { name: /learning reflection/i }))
      .first()
      .click({ timeout: 45_000 });
    // Media (optional for this action), then Details.
    await app.getByRole("button", { name: /^details$/i }).click();
    await app.getByLabel(/time spent/i).fill("1");
    await app.getByLabel(/key insights/i).click();
    await app.getByRole("option", { name: "1", exact: true }).click();
    await app.getByRole("button", { name: /^what worked well$/i }).click();
    await app.getByRole("button", { name: /^no change needed$/i }).click();
    await app.locator("textarea").last().fill(MARKER);
    await app.getByRole("button", { name: /^review work$/i }).click();
    // Review shows what will be sent before anything is.
    await expect(app.getByText(MARKER), "Review shows the work's notes").toBeVisible();
    await expect(app.getByText(profile.gardenName ?? "").first()).toBeVisible();
    await qa.authorizeWrite(app, garden, {
      requests: UPLOADS,
      contracts: [EAS],
      calldata: [garden],
    });
    await app.getByRole("button", { name: /^upload work$/i }).click();
    await passUploadTerms(app, qa);
    await expectLanded(qa, 1, "the work");
    await expect(
      app.getByRole("button", { name: /^upload work$/i }),
      "the flow leaves Review once the work landed"
    ).toBeHidden({ timeout: 60_000 });
  });

  test("PWA-085 Ask to take up an approval-gated commitment and read the pending claim", async ({
    qa,
  }) => {
    const app = await qa.openApp();
    await signInApp(app);
    await openDeclineFixture(app);
    const ask = app.getByRole("button", { name: /^(ask to take up|ask again|request it again)$/i });
    const canAsk = await ask
      .first()
      .waitFor({ timeout: 30_000 })
      .then(() => true)
      .catch(() => false);
    if (!canAsk) {
      blocked("the decline fixture has an ask still waiting for a steward (PWA-103 declines it)");
    }
    await qa.authorizeWrite(app, gardenInUrl(app), { requests: [], contracts: [COMMITMENTS] });
    await ask.first().click();
    // Current builds show a take-up review to confirm; builds before it send the ask at once.
    const review = app.getByRole("dialog").filter({ hasText: "Review This Promise" });
    const reviewed = await review
      .waitFor({ state: "visible", timeout: 15_000 })
      .then(() => true)
      .catch(() => false);
    if (reviewed) await review.getByRole("button", { name: /^confirm$/i }).click();
    await expectLanded(qa, 1, "the ask");
    if (reviewed) await expect(review).toBeHidden({ timeout: 60_000 });
    await app.reload();
    await expect(
      app.getByText(/asked to take it up|waiting/i).first(),
      "the page shows the pending ask"
    ).toBeVisible({ timeout: 90_000 });
  });
});

test.describe("as the steward", () => {
  test.use({ identity: "steward", writes: true });

  test("ADM-012 Full review decision path completes with actions visible", async ({ qa }) => {
    testGarden();
    const hub = await qa.openHub("/");
    await signInHub(hub);
    // This run's work, by its notes: the indexer can take a minute to list it.
    const queue = new URL("/review/work", hub.url()).toString();
    const detail = hub.getByRole("dialog").filter({ hasText: "Steward Review" });
    let ours = false;
    for (let attempt = 0; attempt < 6 && !ours; attempt++) {
      await hub.goto(queue);
      // The terms notice can open after the page has drawn; it covers the queue until skipped.
      await hub.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => undefined);
      await skipTermsNotice(hub);
      const rows = hub
        .locator("section.review-results-shell")
        .locator("button, a")
        .filter({ hasText: /pending/i });
      await rows
        .first()
        .waitFor({ timeout: 30_000 })
        .catch(() => undefined);
      for (let i = 0; i < Math.min(await rows.count(), 6) && !ours; i++) {
        await skipTermsNotice(hub);
        await rows.nth(i).click();
        await expect(detail).toBeVisible({ timeout: 30_000 });
        ours = await detail.getByText(MARKER).isVisible();
        if (!ours) {
          await hub.getByTestId("admin-dialog-close").click();
          // The next row is clickable only once the dialog and its overlay have gone.
          await expect(detail)
            .toBeHidden({ timeout: 10_000 })
            .catch(() => hub.keyboard.press("Escape"));
          await expect(detail).toBeHidden({ timeout: 10_000 });
        }
      }
      if (!ours) await hub.waitForTimeout(20_000);
    }
    if (!ours) blocked("no work from this run is waiting for review (PWA-077 sent none)");
    const workId = new URL(hub.url()).pathname.match(/\/review\/work\/(0x[0-9a-fA-F]{64})/)?.[1];
    if (!workId)
      throw new Error(`the work detail's address names no work: ${new URL(hub.url()).pathname}`);
    // The confidence level is a radio group (required for approval); each chip is named "<level> confidence".
    await detail.getByRole("radio", { name: /^medium confidence$/i }).click();
    await detail.locator("textarea").first().fill(`${MARKER}: approved`);
    await qa.authorizeWrite(hub, gardenInUrl(hub), {
      requests: [],
      contracts: [EAS],
      calldata: [workId],
    });
    await detail.getByRole("button", { name: /^approve$/i }).click();
    await expectLanded(qa, 1, "the approval");
    await expect(hub.getByText(/approved/i).first(), "the work shows its approval").toBeVisible({
      timeout: 90_000,
    });
  });

  test("PWA-103 Steward declines a claim request with a reason", async ({ qa }) => {
    const gardener = identityAddress("gardener");
    if (!gardener) throw new Error("The private QA settings name no gardener address");
    const app = await qa.openApp();
    await signInApp(app);
    await openDeclineFixture(app);
    const waiting = app.getByRole("region", { name: /waiting on you/i });
    const found = await waiting
      .waitFor({ timeout: 30_000 })
      .then(() => true)
      .catch(() => false);
    if (!found) blocked("no ask is waiting on the decline fixture (PWA-085 asked none)");
    await waiting
      .getByRole("button", { name: /^decline$/i })
      .first()
      .click();
    await waiting.locator("textarea").first().fill(`${MARKER}: declined, the fixture stays open`);
    await qa.authorizeWrite(app, gardenInUrl(app), {
      requests: UPLOADS,
      contracts: [COMMITMENTS],
      calldata: [gardener],
    });
    await waiting
      .getByRole("button", { name: /^decline$/i })
      .last()
      .click();
    await passUploadTerms(app, qa);
    await expectLanded(qa, 1, "the decline");
    // The steward's side of success: once the decline is read back, nothing waits on the steward here.
    await expect
      .poll(
        async () => {
          await app.reload();
          await skipTermsNotice(app);
          return app
            .getByRole("region", { name: /waiting on you/i })
            .isVisible({ timeout: 10_000 })
            .catch(() => false);
        },
        { message: "the ask leaves Waiting on you", intervals: [15_000], timeout: 120_000 }
      )
      .toBe(false);
  });
});
