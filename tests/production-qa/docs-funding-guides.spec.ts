import type { Locator } from "@playwright/test";
import { blocked, expect, type QaCase, test } from "./qa-test";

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
  const gardenLink = cards.first().getByRole("link").filter({ has: liveTitle });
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
  await expect(page.getByLabel(/amount to endow/i)).toBeVisible();
  await expect(page.getByRole("button", { name: "Connect Wallet", exact: true })).toBeVisible();
});

test("DOCS-026 The removal guide matches the signed-out management entry points", async ({
  qa,
}) => {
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
  await page.getByRole("button", { name: "Manage Endowments", exact: true }).click();
  const panel = page.getByRole("dialog");
  await expect(panel.getByText(/connect to see your endowments/i)).toBeVisible();
  await expect(panel.getByRole("button", { name: "Connect Wallet", exact: true })).toBeVisible();
  await page.goto(new URL("/vaults", page.url()).href);
  const vaults = page.getByTestId("vault-manage-positions-entry");
  const browse = page.getByRole("button", { name: "View Campaign Vaults", exact: true });
  await expect(browse.or(vaults).first()).toBeVisible(catalogWait);
  if ((await browse.isVisible()) && !(await vaults.isVisible())) await browse.click();
  await vaults.click();
  const positions = page.getByTestId("vault-manage-positions-panel");
  await expect(positions.getByText(/connect to see your endowments/i)).toBeVisible();
  await expect(
    positions.getByRole("button", { name: "Connect Wallet", exact: true })
  ).toBeVisible();
  blocked(
    "Needs a read-authorized funder identity with an existing, withdrawable position in both a garden and a campaign vault to compare the withdrawal controls."
  );
});
