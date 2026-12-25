import { blocked, expect, profile, signInApp, test } from "./qa-test";

test.use({ identity: "gardener" });

test("PUB-015 Review the DAI vault signature count and the garden without a vault", async ({
  qa,
}) => {
  const page = await qa.openSite("/fund");
  const rows = page.getByRole("group", { name: / funding options$/i });
  const paused = page.getByText("New endowment deposits are paused", { exact: true });
  const empty = page.getByText(/gardens will appear here after their first approved submission/i);
  await expect(rows.first().or(paused).or(empty).first()).toBeVisible({ timeout: 45_000 });
  if (await paused.isVisible()) {
    await expect(rows.getByRole("button", { name: "Endow", exact: true })).toHaveCount(0);
    blocked("The deployed Fund page pauses new vault deposits.");
  }
  if (!profile.gardenName) blocked("The QA garden name is missing from this environment.");
  const target = page.getByRole("group", {
    name: profile.gardenName + " funding options",
    exact: true,
  });
  if (!(await target.count())) blocked("The designated QA garden must be listed on the Fund page.");
  await signInApp(await qa.openApp());
  await page.reload();
  await target.getByRole("button", { name: "Endow", exact: true }).click();
  const card = page.getByRole("dialog");
  const noVault = card.getByText(/no endowment fund configured/i);
  const dai = card.getByRole("button", { name: /DAI.*Stablecoin/i });
  await expect(dai.or(noVault)).toBeVisible({ timeout: 30_000 });
  if (await noVault.isVisible()) blocked("The designated QA garden needs a DAI vault.");
  await dai.click();
  await card.getByLabel("Amount", { exact: true }).fill("0.01");
  await expect(card.getByText(/^[123] signatures?$/)).toBeVisible({ timeout: 30_000 });
  await expect(card.getByRole("button", { name: /endow .* in DAI/i })).toBeVisible();
  await card.getByRole("button", { name: "Close", exact: true }).last().click();
  const noVaultName = process.env.GREEN_GOODS_QA_NO_VAULT_GARDEN;
  if (!noVaultName) blocked("Needs a second listed QA garden without an endowment vault.");
  expect(noVaultName).not.toBe(profile.gardenName);
  const other = page.getByRole("group", { name: noVaultName + " funding options", exact: true });
  await other.getByRole("button", { name: "Endow", exact: true }).click();
  await expect(noVault).toBeVisible();
  await expect(card.getByRole("button", { name: /endow .* in DAI/i })).toHaveCount(0);
  expect(qa.broadcasts).toEqual([]);
  blocked(
    "The remaining deposit steps need an active vault pilot, a resettable DAI allowance and confirmed position evidence."
  );
});

test("PUB-037 Review the campaign wallet's ETH shortfall and three-step wrap plan", async ({
  qa,
}) => {
  const page = await qa.openSite("/vaults");
  const cards = page.locator('[data-testid^="vault-campaign-card-"]');
  const browse = page.getByRole("button", { name: "View Campaign Vaults", exact: true });
  await expect(browse.or(cards.first()).first()).toBeVisible({ timeout: 45_000 });
  if (await browse.isVisible()) await browse.click();
  const endow = cards.getByRole("button", { name: /^endow to /i }).first();
  const paused = page.getByText("New deposits paused", { exact: true }).first();
  await expect(endow.or(paused).first()).toBeVisible({ timeout: 30_000 });
  if (!(await endow.isVisible())) {
    await expect(paused).toBeVisible();
    blocked("Campaign vault deposits are paused on this deployment.");
  }
  await endow.click();
  const amount = page.getByLabel(/amount to endow/i);
  await amount.fill("0.01");
  await expect(page.getByRole("button", { name: "Connect Wallet", exact: true })).toBeEnabled();
  await signInApp(await qa.openApp());
  await page.reload();
  await expect(browse.or(cards.first()).first()).toBeVisible({ timeout: 45_000 });
  if (await browse.isVisible()) await browse.click();
  await expect(endow).toBeVisible({ timeout: 30_000 });
  await endow.click();
  await amount.fill("0.01");
  const wrap = page.getByRole("button", { name: /^Wrap ETH \(1\/3\)$/i });
  const shortfall = page
    .getByText(/not enough|insufficient|short by|need .*more|balance too low/i)
    .first();
  const approved = page.getByRole("button", {
    name: /^(Approve vault access|Confirm endowment) \(/i,
  });
  const connect = page.getByRole("button", { name: "Connect Wallet", exact: true });
  await expect(wrap.or(shortfall).or(approved).or(connect).first()).toBeVisible({
    timeout: 30_000,
  });
  if (!(await wrap.isVisible()) || !(await wrap.isEnabled()))
    blocked(
      "Needs a connected Ethereum QA wallet with less WETH than the endowment, enough ETH for the shortfall and fees, and an outstanding approval."
    );
  await expect(page.getByText(/wrap .*ETH into WETH/i)).toBeVisible();
  expect(qa.broadcasts).toEqual([]);
  blocked(
    "The remaining checkout needs approved wrap, approval and deposit receipts and the matching position in Manage Endowments."
  );
});
