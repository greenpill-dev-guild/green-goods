import { go, signedInReview } from "./hub-review";
import { blocked, expect, test } from "./qa-test";

// The guide follows the Hub entry used by readers of both releases. Stop at the unsigned preview.
test("QA-GUIDE-CERTIFICATE DOCS-022 select approved Work and review the certificate distribution", async ({
  qa,
}) => {
  const guide = await qa.browser.context.newPage();
  await guide.goto(
    "https://docs.greengoods.app/community/steward-guide/creating-impact-certificates"
  );
  const article = guide.locator("article");
  const steps = article.locator("ol").filter({ hasText: "Create Hypercert" }).first();
  await expect(steps).toContainText("Attestations");
  await expect(article).toContainText("Distribution");
  await expect(article).toContainText("Mint Hypercert");
  const hub = await signedInReview(qa);
  await go(hub, "/hub");
  await hub.getByRole("button", { name: "Create Hypercert", exact: true }).first().click();
  const dialog = hub.getByRole("dialog").filter({ hasText: "Create Hypercert" });
  const cards = dialog.locator('[data-component="AdminSelectableCard"]');
  const empty = dialog.getByText(/no approved.*attestations.*available/i);
  await expect(cards.first().or(empty).first()).toBeVisible({ timeout: 45000 });
  for (const bundled of await cards.filter({ hasText: /\bBundled\b/ }).all())
    await expect(bundled).toBeDisabled();
  const work = cards.and(dialog.locator("button:enabled")).first();
  if (!(await work.count()))
    blocked(
      "The selected QA garden needs an approved Work item that has not already been bundled."
    );
  await work.click();
  await expect(work).toHaveAttribute("aria-pressed", "true");
  const next = dialog.getByRole("button", { name: "Next", exact: true });
  await next.click();
  const title = "QA certificate preview";
  const scope = "Community garden work";
  await dialog.locator("#hypercert-title").fill(title);
  await dialog.locator("#hypercert-work-scope").fill(scope);
  await dialog.getByRole("button", { name: "Use suggested dates" }).click();
  await next.click();
  const equal = dialog.getByRole("radio", { name: "Equal", exact: true });
  await equal.click();
  await expect(equal).toHaveAttribute("aria-checked", "true");
  await expect(dialog.getByText("100.00%", { exact: true })).toBeVisible();
  await next.click();
  await expect(dialog.getByRole("heading", { name: title })).toBeVisible();
  await expect(dialog.getByText(scope, { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Mint Hypercert", exact: true })).toBeEnabled();
  expect(qa.writes).toHaveLength(0);
});
