// DOCS-021: the Review Work guide walked as the QA steward it addresses
// (docs/docs/community/steward-guide/reviewing-work.mdx). docs.spec.ts checks that the page's
// labels ship and its images load; this file follows its dashboard and phone steps on work the QA
// gardener sent and nobody has decided: the Pending queue, a submission's evidence and Steward
// Review, Approve waiting for a confidence level, Reject Work asking why, and on the phone To
// Review, Approve and Reject, and Add Feedback starting on Medium. Every decision is left
// unsent, so the work stays Pending. docs-review-work.writes.ts sends the decisions on this job's
// own fixture Work; the chat steps are a named blocked step.
import type { Locator, Page } from "@playwright/test";
import { go } from "./hub-review";
import {
  blocked,
  expect,
  profile,
  signInApp,
  signInHub,
  skipTermsWhenAsked,
  test,
} from "./qa-test";

const GUIDE = "/community/steward-guide/reviewing-work";

/** Lists the drift on the test and fails the case when there is any. */
function judge(drift: string[]): void {
  if (drift.length) test.info().annotations.push({ type: "drift", description: drift.join("; ") });
  expect(drift, `drift on ${GUIDE}`).toEqual([]);
}

/** Opens Pending submissions in turn until one offers Steward Review, up to five. */
async function reviewable(hub: Page, cards: Locator): Promise<Locator> {
  const total = Math.min(await cards.count(), 5);
  for (let i = 0; i < total; i++) {
    await cards.nth(i).click();
    const dialog = hub.getByRole("dialog").first();
    const form = dialog.getByRole("heading", { name: "Steward Review", exact: true });
    const guard = dialog.getByText(
      /^(Independent review required|Action expired|Owner or steward access required)$/
    );
    await expect(form.or(guard).first(), "the submission settles").toBeVisible({
      timeout: 30_000,
    });
    if (await form.isVisible()) return dialog;
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog).toBeHidden();
  }
  blocked(
    "Needs Pending work in the QA garden that the QA steward did not send and can still decide."
  );
}

/** Your Work's To Review, opened from Home, with its row for the QA garden. */
async function toReview(app: Page): Promise<void> {
  const button = app.getByTestId("work-dashboard-button");
  // A steward of more than one garden first picks the garden Home opens in.
  const choose = app.getByRole("heading", { level: 1, name: "Choose a Garden" });
  await expect(button.or(choose).first(), "Home settles").toBeVisible({ timeout: 45_000 });
  if (await choose.isVisible()) {
    if (!profile.gardenName) blocked("Needs the named QA garden to choose it.");
    const name = profile.gardenName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    await app
      .getByRole("region", { name: "Your Gardens" })
      .getByRole("button", { name: new RegExp(`^${name}\\b`) })
      .click();
  }
  await expect(button, "Home's Your Work button").toBeEnabled({ timeout: 45_000 });
  await button.click();
  const sheet = app.getByRole("dialog", { name: "Your Work" });
  await expect(sheet).toBeVisible({ timeout: 30_000 });
  const tab = sheet.getByTestId("tab-toReview");
  await expect(tab, "a steward's Your Work has To Review").toBeVisible({ timeout: 30_000 });
  await tab.click();
  const row = sheet
    .getByRole("button")
    .filter({ hasText: /to review/i })
    .filter({ has: app.locator(".gg-item-row-title") });
  const none = sheet.getByText("Nothing to review", { exact: true });
  await expect(row.or(none).first(), "To Review settles").toBeVisible({ timeout: 30_000 });
  if (await none.isVisible()) blocked("Needs work waiting for the QA steward's review.");
  test.info().annotations.push({
    type: "to review",
    description: (await row.first().innerText()).replace(/\s+/g, " "),
  });
  await app.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
}

test.describe("Review Work, walked as the steward", () => {
  test.use({ identity: "steward" });

  test("DOCS-021 Review Work guide steps in the dashboard: Work on Pending, the submission's evidence and Steward Review, Approve waiting for a confidence level, and Reject Work asking why, with nothing sent", async ({
    qa,
  }) => {
    test.setTimeout(300_000);
    const hub = await qa.openHub("/");
    await skipTermsWhenAsked(hub);
    await signInHub(hub);
    await expect(hub, "the dashboard opens on the Work review").toHaveURL(/\/review\/work/, {
      timeout: 45_000,
    });
    await go(hub, "/review/work");
    const stages = hub.getByRole("tablist", { name: "Review pipeline stages" });
    await expect(stages.getByRole("tab", { name: /^Work\b/ })).toHaveAttribute(
      "aria-selected",
      "true",
      { timeout: 30_000 }
    );
    const status = hub.getByRole("group", { name: "Work status" });
    await expect(
      status.getByRole("button", { name: /^Pending/ }),
      "filtered to Pending"
    ).toHaveAttribute("aria-pressed", "true");
    const cards = hub
      .locator("ul.review-workbench-grid > li button")
      .filter({ hasText: "Pending" });
    const empty = hub.getByText("All caught up", { exact: true });
    await expect(cards.first().or(empty).first()).toBeVisible({ timeout: 45_000 });
    if (await empty.isVisible()) blocked("Needs Pending work in the QA garden.");

    // Open a submission: evidence on one side, Steward Review on the other.
    const dialog = await reviewable(hub, cards);
    for (const section of ["Media Evidence", "Submission Details"])
      await expect(dialog.getByRole("heading", { name: section, exact: true })).toBeVisible();

    // To approve: nothing is chosen for you, and Approve waits for a confidence level.
    const confidence = dialog.getByRole("radiogroup", { name: "Confidence level" });
    for (const level of ["Low", "Medium", "High"])
      await expect(confidence.getByRole("radio", { name: `${level} confidence` })).toBeVisible();
    await expect(confidence.getByRole("radio", { checked: true })).toHaveCount(0);
    await expect(dialog.getByText("Choose a confidence level to approve.")).toBeVisible();
    const approve = dialog.locator('[data-action="approve"]');
    await expect(approve, "Approve stays gray with no confidence level").toBeDisabled();
    await expect(dialog.getByLabel(/^Feedback/)).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Start recording audio note" })).toBeVisible();
    await confidence.getByRole("radio", { name: "Medium confidence" }).click();
    await expect(approve, "a confidence level turns Approve on").toBeEnabled();

    // To reject: Reject Work asks why, offers three suggestions and needs a reason.
    await dialog.getByRole("button", { name: "Reject", exact: true }).click();
    const reject = hub.getByRole("dialog", { name: "Reject Work" });
    await expect(reject).toBeVisible();
    const reason = reject.getByLabel(/^Why are you rejecting this\?/);
    await expect(reason).toHaveValue("");
    const send = reject.getByRole("button", { name: "Reject Work", exact: true });
    await expect(send, "a reason is required").toBeDisabled();
    const suggestions = reject.getByRole("button", {
      name: /^(Media doesn't show the work|Details are missing|Wrong action chosen)$/,
    });
    await expect(suggestions).toHaveCount(3);
    await reject.getByRole("button", { name: "Details are missing", exact: true }).click();
    await expect(reason).not.toHaveValue("");
    await expect(send, "with a reason, Reject Work turns on").toBeEnabled();
    await reject.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(reject).toBeHidden();
    expect(qa.writes, "no decision was sent").toHaveLength(0);
  });

  test("DOCS-021 Review Work guide steps in the app: To Review lists the garden's work, its page offers Approve and Reject, and Add Feedback starts on Medium, with nothing sent", async ({
    qa,
  }) => {
    test.setTimeout(300_000);
    const drift: string[] = [];
    const app = await qa.openApp();
    await skipTermsWhenAsked(app);
    await signInApp(app);
    await toReview(app);

    // The garden's Work tab lists the same work; open Pending submissions until one is not your own.
    if (!profile.gardenAddress) blocked("Needs the designated QA garden.");
    const gardenPage = new URL(`/home/${profile.gardenAddress}`, app.url()).href;
    const pending = app
      .locator('[data-component="WorkCard"]')
      .filter({ has: app.getByText("Pending", { exact: true }) });
    const bar = app.getByTestId("work-approval-action-bar");
    const ownWork = app.getByText(/^(Independent review required|Needs another steward)$/);
    let opened = false;
    for (let i = 0; i < 5 && !opened; i++) {
      await app.goto(gardenPage);
      await expect(pending.first(), "the garden's Work tab lists Pending work").toBeVisible({
        timeout: 45_000,
      });
      if (i >= (await pending.count())) break;
      await pending.nth(i).click();
      await expect(bar.or(ownWork).first(), "the work page settles").toBeVisible({
        timeout: 30_000,
      });
      opened = await bar.isVisible();
    }
    if (!opened) blocked("Needs Pending work in the QA garden that the QA steward did not send.");
    if (!(await app.getByRole("heading", { name: "Evaluate Work", exact: true }).count()))
      drift.push(`${GUIDE}: the work's page is headed by its action, not "Evaluate Work"`);

    const feedback = app.getByTestId("work-feedback-sheet");
    const open = async (decision: "Approve" | "Reject") => {
      await bar.getByRole("button", { name: decision, exact: true }).click();
      await expect(feedback.getByRole("heading", { name: "Add Feedback" })).toBeInViewport();
    };
    await open("Approve");
    await expect(
      feedback.getByRole("radio", { name: "Medium confidence" }),
      "Confidence starts on Medium"
    ).toHaveAttribute("aria-checked", "true");
    // Cancel and Submit sit in the bar under the sheet (Work.tsx's work-approval-action-bar).
    await expect(bar.getByRole("button", { name: "Submit", exact: true })).toBeEnabled();
    await bar.getByRole("button", { name: "Cancel", exact: true }).click();
    // The sheet slides back behind the bar, which offers Approve and Reject again.
    await expect(bar.getByRole("button", { name: "Reject", exact: true })).toBeVisible();
    await open("Reject");
    await expect(
      bar.getByRole("button", { name: "Submit", exact: true }),
      "a rejection needs a reason"
    ).toBeDisabled();
    await feedback.locator("#approval-feedback-input").fill("SYNTHETIC QA ONLY: not sent");
    await expect(bar.getByRole("button", { name: "Submit", exact: true })).toBeEnabled();
    await bar.getByRole("button", { name: "Cancel", exact: true }).click();
    expect(qa.writes, "no decision was sent").toHaveLength(0);
    judge(drift);
  });

  // The dashboard and phone decisions are sent by docs-review-work.writes.ts, on this job's own
  // fixture Work, under Afo's approval; the real Pending work stays Pending.
  const writes: Record<string, string> = {
    "Steps in chat (REVIEW, Check and sign, Record Decision)":
      "Chat review runs in the Telegram bot, which the browser suite cannot drive; it needs the linked chat fixture and a decision scope.",
  };
  for (const [step, reason] of Object.entries(writes)) {
    test(`DOCS-021 Review Work guide step: ${step}`, async () => {
      blocked(reason);
    });
  }
});
