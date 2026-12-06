import type { Locator } from "@playwright/test";
import { blocked, expect, type QaCase, signInApp, test } from "./qa-test";

test.use({ identity: "visitor" });
const base = "https://docs.greengoods.app/community/funder-guide/";
const catalogWait = { timeout: 45_000 };

async function guide(qa: QaCase, slug: string, title: string) {
  const page = await qa.browser.context.newPage();
  await page.goto(base + slug);
  const article = page.locator("article");
  await expect(article.getByRole("heading", { name: title, exact: true })).toBeVisible(catalogWait);
  return { page, article };
}

async function namesInOrder(article: Locator, parts: string[]) {
  const text = (await article.innerText()).replace(/\s+/g, " ");
  let at = 0;
  for (const part of parts) {
    const index = text.indexOf(part, at);
    expect(index, "guide step or label in order: " + part).toBeGreaterThanOrEqual(at);
    at = index + part.length;
  }
}

async function fund(qa: QaCase) {
  const page = await qa.openSite("/fund");
  await expect(page.getByRole("heading", { name: /^Find a Garden to support\.?$/i })).toBeVisible();
  const cards = page.locator('[data-component="PublicGardenRow"]');
  await expect(cards.first()).toBeVisible(catalogWait);
  return { page, cards };
}

test("DOCS-024 The donation guide follows Fund and the garden's Support handoff", async ({
  qa,
}) => {
  const slug = "donating-to-a-garden";
  const { article } = await guide(qa, slug, "Donate to a Garden");
  await namesInOrder(article, [
    "Find a Garden to support",
    "Donate",
    "Donate to",
    "Amount",
    "Payment currency",
    "Connect Wallet",
    "Support This Garden",
  ]);
  const { page, cards } = await fund(qa);
  const liveTitle = cards.first().getByRole("heading", { level: 3 });
  const name = await liveTitle.innerText();
  const gardenLink = cards.first().getByRole("link", { name, exact: true });
  const href = await gardenLink.getAttribute("href");
  expect(href, base + slug + " refers to a funded listing with a garden page").toBeTruthy();
  await cards.first().getByRole("button", { name: "Donate", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /^Donate to/i });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(name);
  const amount = dialog.locator("#public-fund-amount");
  await expect(amount).toBeVisible();
  await expect(dialog.getByText("Payment currency", { exact: true })).toBeVisible();
  await amount.fill("10");
  await expect(dialog.getByRole("button", { name: "Connect Wallet", exact: true })).toBeVisible();
  await page.goto(new URL(href!, page.url()).href);
  const support = page.getByRole("link", { name: "Support This Garden", exact: true });
  await expect(support).toBeVisible(catalogWait);
  await support.click();
  await expect(page).toHaveURL(
    (url) => url.pathname === "/fund" && Boolean(url.searchParams.get("garden"))
  );
  await expect(page.getByRole("heading", { name, exact: true }).first()).toBeVisible(catalogWait);
});

test("DOCS-025 The endowment guide matches entry and review on Fund and Vaults", async ({ qa }) => {
  const slug = "funding-a-garden";
  const { article } = await guide(qa, slug, "Endow a Garden");
  await namesInOrder(article, [
    "Choose the garden",
    "Find a Garden to support",
    "Endow to",
    "Set the amount and currency",
    "Amount",
    "Payment currency",
    "Connect Wallet",
    "Confirm the deposit",
    "Manage Endowments",
  ]);
  const { page, cards } = await fund(qa);
  // An environment can pause new deposits (beta does while its vaults are updated); Fund then
  // offers Donate only, so the Endow entry the guide walks through is not there to compare.
  if (await page.getByText("New endowment deposits are paused", { exact: true }).isVisible())
    blocked("New endowment deposits are paused here, so Fund offers no Endow entry to compare.");
  const endow = cards.getByRole("button", { name: "Endow", exact: true }).first();
  await expect(endow, base + slug + " describes the Endow action on Fund").toBeVisible();
  await endow.click();
  const dialog = page.getByRole("dialog", { name: /^Endow to/i });
  await expect(dialog.locator("#public-fund-amount")).toBeVisible();
  await expect(dialog.getByText("Payment currency", { exact: true })).toBeVisible();
  await dialog.locator("#public-fund-amount").fill("10");
  await expect(dialog.getByRole("button", { name: "Connect Wallet", exact: true })).toBeVisible();
  await page.goto(new URL("/vaults", page.url()).href);
  const browse = page.getByRole("button", { name: "View Campaign Vaults", exact: true });
  const campaign = page.getByRole("button", { name: /^endow to /i }).first();
  await expect(browse.or(campaign).first()).toBeVisible(catalogWait);
  if (await browse.isVisible()) await browse.click();
  await campaign.click();
  const campaignAmount = page.getByLabel(/amount to endow/i);
  await expect(campaignAmount).toBeVisible();
  // As the guide orders it, the amount comes first: until one is entered (and priced, for an ETH
  // campaign), the campaign's button reads "Enter an amount" rather than Connect Wallet.
  await campaignAmount.fill("10");
  await expect(page.getByRole("button", { name: "Connect Wallet", exact: true })).toBeVisible(
    catalogWait
  );
});

const removalReason =
  "Needs a read-authorized funder identity with an existing, withdrawable position in both a garden and a campaign vault to compare the withdrawal controls.";

/** The first amount in a label such as "25 DAI" or "0.05 shares", as a number. */
const amountIn = (text: string) => Number(text.replace(/,/g, "").match(/\d+(?:\.\d+)?/)?.[0] ?? 0);

test.describe("signed in as a funder", () => {
  // A wallet identity, so the panels can be read signed in after the signed-out entry points.
  test.use({ identity: "steward" });

  test("DOCS-026 The removal guide matches the management entry points and withdrawal controls", async ({
    qa,
  }) => {
    test.setTimeout(180_000);
    const slug = "withdraw-from-a-vault";
    const { article } = await guide(qa, slug, "Remove an Endowment");
    await namesInOrder(article, [
      "Manage Endowments",
      "Your Endowments",
      "Connect Wallet",
      "What you've supported",
      "Withdraw",
      "Withdrawal amount",
      "Max",
      "1% loss during processing",
    ]);
    const { page } = await fund(qa);
    const manage = page.getByRole("button", { name: "Manage Endowments", exact: true });
    await manage.click();
    const panel = page.getByRole("dialog");
    await expect(panel.getByText(/connect to see your endowments/i)).toBeVisible();
    await expect(panel.getByRole("button", { name: "Connect Wallet", exact: true })).toBeVisible();
    const vaultsPath = new URL("/vaults", page.url()).href;
    const openVaultPositions = async () => {
      await page.goto(vaultsPath);
      const vaults = page.getByTestId("vault-manage-positions-entry");
      const browse = page.getByRole("button", { name: "View Campaign Vaults", exact: true });
      await expect(browse.or(vaults).first()).toBeVisible(catalogWait);
      if ((await browse.isVisible()) && !(await vaults.isVisible())) await browse.click();
      await vaults.click();
      return page.getByTestId("vault-manage-positions-panel");
    };
    let positions = await openVaultPositions();
    await expect(positions.getByText(/connect to see your endowments/i)).toBeVisible();
    await expect(
      positions.getByRole("button", { name: "Connect Wallet", exact: true })
    ).toBeVisible();

    // The website reads the wallet the installed App connected, as a funder's browser would.
    await signInApp(await qa.openApp());
    const drift: string[] = [];
    const path = base + slug;

    await page.goto(new URL("/fund", page.url()).href);
    await manage.click();
    await expect(
      panel.getByRole("heading", { name: "Your Endowments", exact: true })
    ).toBeVisible();
    const summary = panel.getByText("What you've supported", { exact: true });
    const none = panel.getByText(/no endowments for this wallet yet/i);
    await expect(summary.or(none).first()).toBeVisible(catalogWait);
    if (await none.isVisible()) blocked(removalReason);
    // The garden position with something to withdraw now.
    const rows = panel.locator("article");
    const available = (row: Locator) =>
      row
        .locator("dt")
        .filter({ hasText: /^Available if needed/ })
        .locator("+ dd");
    await expect(available(rows.first())).not.toHaveText(/refreshing/i, catalogWait);
    let row: Locator | undefined;
    for (const candidate of await rows.all())
      if (amountIn(await available(candidate).innerText()) > 0) {
        row = candidate;
        break;
      }
    if (!row) blocked(removalReason);
    await row.getByRole("button", { name: "Withdraw", exact: true }).click();
    const amount = row.getByLabel("Withdrawal amount", { exact: true });
    await expect(amount, path + " step 6 names Withdrawal amount").toBeVisible();
    await expect(row.getByText(/^Available now: /)).toBeVisible();
    const max = row.getByRole("button", { name: "Max", exact: true });
    await expect(max).toBeEnabled(catalogWait);
    await max.click();
    await expect(amount).not.toHaveValue("");
    const send = row.getByRole("button", { name: /^Withdraw \d/ });
    await expect(send, path + " step 8: the button reads Withdraw and the amount").toBeEnabled(
      catalogWait
    );
    if (!/1% loss/i.test(await row.innerText()))
      drift.push(
        `${path} step 7: "1% loss during processing" is not shown with the Fund page's withdrawal`
      );

    positions = await openVaultPositions();
    const campaignRows = positions.locator('[data-testid^="vault-manage-position-"]');
    const noCampaign = positions.getByText(/no endowments for this wallet yet/i);
    await expect(campaignRows.first().or(noCampaign).first()).toBeVisible(catalogWait);
    if (await noCampaign.isVisible()) blocked(removalReason);
    const campaign = campaignRows.first();
    const campaignWithdraw = campaign.getByRole("button", { name: "Withdraw", exact: true });
    if (!(await campaignWithdraw.isVisible())) blocked(removalReason);
    await campaignWithdraw.click();
    const campaignAmount = campaign.getByRole("textbox");
    await expect(campaignAmount).toBeVisible();
    const campaignMax = campaign.getByRole("button", { name: "Max", exact: true });
    await expect(campaignMax).toBeEnabled();
    await campaignMax.click();
    await expect(campaignAmount).not.toHaveValue("");
    await expect(campaign.getByRole("button", { name: /^Withdraw \d/ })).toBeEnabled();
    const campaignLabel = (await campaign.locator("label").first().innerText()).trim();
    test.info().annotations.push({
      type: "withdrawal controls",
      description: `Fund: Withdraw, Withdrawal amount, Max, Withdraw <amount>; Vaults: Withdraw, ${campaignLabel}, Max, Withdraw <amount>`,
    });
    expect(drift, "drift between " + path + " and the product").toEqual([]);
  });
});
