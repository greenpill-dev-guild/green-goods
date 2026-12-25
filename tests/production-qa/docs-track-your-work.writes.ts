// DOCS-017's resubmission, sent: the Track Your Work guide's "If it is rejected" steps
// (docs/docs/community/gardener-guide/track-status-and-attestations.mdx) as the QA gardener. It
// opens the gardener's own rejected work from Your Work's Completed tab, reads its Review feedback,
// then submits the work again as a new submission (a synthetic Learning Reflection, which needs
// no media) under Afo's approval, and checks that the new one is In review while the rejected one
// stays rejected and unchanged. docs-track-your-work.spec.ts reads the other steps; the jar claim
// and the promise confirmation stay named blocked steps there.
// A Work attestation is permanent; it waits in the garden's review queue like any other.
import type { Page } from "@playwright/test";
import { getAddress, type Address } from "viem";
import { passUploadTerms, prepareLearningReflection, UPLOADS } from "./qa-learning-reflection";
import { eas } from "./qa-request-journey";
import { blocked, expect, profile, signInApp, skipTermsWhenAsked, test } from "./qa-test";

const GUIDE = "/community/gardener-guide/track-status-and-attestations";
const job = process.env.GREEN_GOODS_QA_JOB ?? "preview";
const NOTES = `SYNTHETIC QA ONLY: DOCS-017 resubmission of rejected work, job ${job}`;

function garden(): Address {
  if (!profile.gardenAddress) blocked("Needs the designated QA garden.");
  return getAddress(profile.gardenAddress);
}

/** Your Work, opened from Home on `tab`. */
async function yourWork(app: Page, tab: "pending" | "completed") {
  await app.goto(new URL("/home", app.url()).href);
  const button = app.getByTestId("work-dashboard-button");
  await expect(button, "Home's Your Work button").toBeEnabled({ timeout: 45_000 });
  await button.click();
  const sheet = app.getByRole("dialog", { name: "Your Work" });
  await expect(sheet, "Your Work opens").toBeVisible({ timeout: 30_000 });
  await sheet.getByTestId(`tab-${tab}`).click();
  return sheet;
}

/** The gardener's own rejected work from Completed, this year: its page and its Review feedback. */
async function rejectedWork(app: Page) {
  const sheet = await yourWork(app, "completed");
  await sheet
    .getByRole("combobox", { name: "Completed work filter" })
    .selectOption({ label: "My work" });
  await sheet.getByRole("combobox", { name: "Time period" }).selectOption({ label: "Year" });
  const rejected = sheet
    .locator('button[data-component="WorkCard"],button.cv-work-card')
    .filter({ hasText: "Rejected" });
  const empty = sheet.getByText("Approved and rejected work will appear here", { exact: true });
  await expect(rejected.first().or(empty).first()).toBeVisible({ timeout: 45_000 });
  if (!(await rejected.count()))
    blocked("Needs the QA gardener's own work rejected in the last year, to submit again.");
  await rejected.first().click();
  await expect(app).toHaveURL(/\/work\/0x[\da-f]{64}$/i, { timeout: 30_000 });
  const url = app.url();
  await expect(app.getByText("Not yet approved", { exact: true }).first()).toBeVisible({
    timeout: 30_000,
  });
  await expect(app.getByText("Review feedback", { exact: true })).toBeVisible();
  return url;
}

test.describe("Track Your Work, resubmitted", () => {
  test.use({ identity: "gardener", writes: true });

  test("DOCS-017 Track Your Work guide step sent: submit rejected work again as a new submission, which is In review while the rejected one stays in Completed", async ({
    qa,
  }) => {
    test.setTimeout(600_000);
    const app = await qa.openApp();
    await skipTermsWhenAsked(app);
    await signInApp(app);
    const rejectedUrl = await rejectedWork(app);

    // Submit the work again: a new submission through the Submit Work flow.
    await prepareLearningReflection(app, NOTES);
    await qa.authorizeWrite(app, garden(), {
      requests: UPLOADS,
      contracts: [eas],
      calldata: [garden().slice(2).toLowerCase()],
    });
    await app.getByRole("button", { name: /^upload work$/i }).click();
    await passUploadTerms(app, qa);
    await expect.poll(() => qa.broadcasts.length, { timeout: 180_000 }).toBe(1);
    await qa.confirmBroadcasts();

    const pending = await yourWork(app, "pending");
    const row = pending.getByTestId("pending-list").locator("li").filter({ hasText: NOTES });
    await expect(row, `${GUIDE}: the new submission is listed`).toBeVisible({ timeout: 120_000 });
    await expect(row).toContainText("In review", { timeout: 120_000 });

    // The rejected one stays as it was.
    await app.goto(rejectedUrl);
    await expect(
      app.getByText("Not yet approved", { exact: true }).first(),
      `${GUIDE}: the rejected work stays rejected`
    ).toBeVisible({ timeout: 30_000 });
    expect(qa.broadcasts).toHaveLength(1);
  });
});
