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

// How you know it worked: the certificate appears on the Hub's Hypercerts tab. Reads the tab as
// it stands: the garden's minted certificates, or, with none, its own way to Create Hypercert.
test("DOCS-022 Mint Impact Certificate guide step: the Hub's Hypercerts tab lists the garden's certificates, or starts one when it has none", async ({
  qa,
}) => {
  const hub = await signedInReview(qa);
  await go(hub, "/review/certify");
  const stages = hub.getByRole("tablist", { name: "Review pipeline stages" });
  await expect(stages.getByRole("tab", { name: /^Hypercerts\b/ })).toHaveAttribute(
    "aria-selected",
    "true",
    { timeout: 30_000 }
  );
  const region = hub.getByRole("region", { name: "Hypercerts" });
  const listed = region.getByRole("listitem");
  const empty = region.getByRole("heading", { name: "No hypercerts yet" });
  await expect(listed.first().or(empty).first()).toBeVisible({ timeout: 45_000 });
  if (await empty.isVisible()) {
    await expect(
      hub.getByRole("button", { name: "Create Hypercert", exact: true }).first(),
      "an empty Hypercerts tab starts a certificate"
    ).toBeVisible();
    test.info().annotations.push({ type: "hypercerts", description: "none minted in this garden" });
  } else {
    const first = listed.first();
    await expect(first, "a certificate names its work").toContainText(/\d+ (?:work|item)/i);
    test.info().annotations.push({
      type: "hypercerts",
      description: `${await listed.count()} listed`,
    });
  }
  expect(qa.writes).toHaveLength(0);
});

const mintSteps: Record<string, string> = {
  "Mint Hypercert and its confirmations":
    "Minting is a transaction that bundles approved work for good, so it needs an approved signer and Afo's scope for one certificate.",
  "Hypercert minted, Done and the record":
    "These follow only a minted certificate, so they wait on the same scope.",
};
for (const [step, reason] of Object.entries(mintSteps)) {
  test(`DOCS-022 Mint Impact Certificate guide step: ${step}`, async () => {
    blocked(reason);
  });
}
