// Lane A App cases (QA catalog tab "Green Goods App"), read-only, in the installed App window. Each title starts
// with its catalog Test ID; the steps and expected results are the catalog's. A case that needs two identities runs
// once per identity, under the same Test ID.
import type { Locator, Page } from "@playwright/test";
import { expect, signInApp, test } from "./qa-test";

/** The number in a label such as "To Review 1" or "1 submission to review", or 0. */
async function countIn(locator: Locator): Promise<number> {
  if (!(await locator.isVisible().catch(() => false))) return 0;
  return Number((await locator.innerText()).match(/\d+/)?.[0] ?? 0);
}

async function openYourWork(app: Page): Promise<Locator> {
  await app.getByTestId("work-dashboard-button").click();
  const sheet = app.getByRole("dialog").filter({ hasText: "Your Work" });
  await expect(sheet, "Your Work opens").toBeVisible({ timeout: 30_000 });
  return sheet;
}

/** Pending's item count, as the sheet's list header states it ("0 items", "1 item"). */
async function listCount(sheet: Locator): Promise<number> {
  const header = sheet.getByText(/^\d+ items?$/).first();
  await expect(header, "the list states its count").toBeVisible({ timeout: 30_000 });
  return Number((await header.innerText()).match(/\d+/)?.[0] ?? 0);
}

test("PWA-075 Your Work's Pending holds your own work, and To Review the queue you may review (steward)", async ({
  qa,
}) => {
  const app = await qa.openApp();
  await signInApp(app);
  const needsAttention = await countIn(app.getByText(/\d+ submissions? to review/i).first());
  const homeBadge = await countIn(
    app.getByTestId("work-dashboard-button").locator("text=/\\d+/").first()
  );
  test.info().annotations.push({
    type: "home counts",
    description: `Needs Your Attention ${needsAttention}, Your Work badge ${homeBadge}`,
  });

  const sheet = await openYourWork(app);
  const toReviewTab = sheet.getByTestId("tab-toReview");
  await expect(toReviewTab, "a steward's Your Work has a To Review tab").toBeVisible();

  await sheet.getByTestId("tab-pending").click();
  const pending = await listCount(sheet);
  expect(pending, "Pending's count matches the Home badge").toBe(homeBadge);
  await expect(
    sheet.getByText(/waiting for your review/i),
    "Pending never lists the queue waiting for your review"
  ).toHaveCount(0);
  if (pending === 0) {
    test.info().annotations.push({
      type: "precondition",
      description:
        "the steward has no own pending work in the garden, so Pending was checked empty",
    });
  }

  const tabCount = await countIn(toReviewTab);
  expect(tabCount, "To Review's count matches Needs Your Attention").toBe(needsAttention);
  await toReviewTab.click();
  // The list's rows, not the tab bar (whose To Review tab also says "To review").
  const rows = sheet
    .locator('button:not([data-testid^="tab-"]):not([role="tab"])')
    .filter({ hasText: /to review/i });
  expect(await rows.count(), "To Review lists each waiting item, marked To review").toBe(tabCount);
  if (tabCount > 0) {
    await rows.first().click();
    await expect(app.getByRole("heading").first(), "a row opens its work detail").toBeVisible({
      timeout: 30_000,
    });
  }
});

test.describe("gardener", () => {
  test.use({ identity: "gardener" });

  test("PWA-075 Your Work's Pending holds your own work, and To Review the queue you may review (gardener)", async ({
    qa,
  }) => {
    const app = await qa.openApp();
    await signInApp(app);
    const sheet = await openYourWork(app);
    await expect(
      sheet.getByTestId("tab-pending"),
      "a gardener's Your Work has Pending"
    ).toBeVisible();
    await expect(
      sheet.getByTestId("tab-toReview"),
      "a gardener alone sees no To Review tab"
    ).toHaveCount(0);
  });
});
