import {
  formatTokenAmount,
  getVaultAssetDecimals,
  getVaultAssetSymbol,
} from "../../packages/shared/src/utils/blockchain/vaults";
import { go, observeGardenRead, signedInReview } from "./hub-review";
import { blocked, expect, profile, signInHub, skipTermsWhenAsked, test } from "./qa-test";

test.use({ identity: "steward" });

test("ADM-180 Health, Community and the vault show each held asset separately", async ({ qa }) => {
  if (!profile.gardenAddress || !profile.chainId) blocked("Needs a designated garden and chain.");
  const read = observeGardenRead<{
    id: string;
    garden: string;
    asset: string;
    totalDeposited: string;
    totalWithdrawn: string;
  }>(qa, "GardenVaultsByGarden", "GardenVault");
  const hub = await signedInReview(qa);
  await go(hub, "/garden/health");
  const vaults = await read(profile.gardenAddress);
  // Reconcile the visible amounts with each vault's own deposits and withdrawals.
  const net = new Map<string, bigint>();
  for (const vault of vaults) {
    if (vault.garden.toLowerCase() !== profile.gardenAddress.toLowerCase()) continue;
    const asset = vault.asset.toLowerCase();
    const balance = BigInt(vault.totalDeposited) - BigInt(vault.totalWithdrawn);
    if (balance > 0n) net.set(asset, (net.get(asset) ?? 0n) + balance);
  }
  if (net.size < 2) blocked("Needs positive net deposits in two assets in the selected garden.");
  const amounts = Array.from(net, ([asset, value]) => {
    const decimals = getVaultAssetDecimals(asset, profile.chainId);
    return (
      formatTokenAmount(value, decimals, 4, "en") +
      " " +
      getVaultAssetSymbol(asset, profile.chainId)
    );
  });
  const health = hub
    .locator('[data-component="FactRow"]')
    .filter({
      has: hub.getByText("Endowments", { exact: true }),
    })
    .locator("dd");
  await expect(health).toHaveText(amounts.join(" · "));
  await go(hub, "/community/members");
  const header = hub
    .locator('[data-component="MetaStrip"]')
    .getByText("endowment", { exact: true });
  await expect(header.locator("..").locator("span").first()).toHaveText(amounts.join(" · "));
  for (const path of ["/community/endowment", "/community/endowment/vault"]) {
    await go(hub, path);
    const locked = hub
      .locator('[data-component="StatTile"]')
      .filter({ hasText: "Total value locked" });
    await expect(locked.locator(":scope > span > span > span")).toHaveText(amounts);
  }
  expect(qa.writes).toHaveLength(0);
});

test("ADM-051 Garden domains, wallet confirmation count and dirty-close decisions", async ({
  qa,
}) => {
  const hub = await qa.openHub("/");
  await hub.setViewportSize({ width: 1280, height: 900 });
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  if (!profile.gardenAddress) blocked("Needs the QA garden selected for the steward.");
  const health = new URL("/garden/health", hub.url());
  health.searchParams.set("gardenId", profile.gardenAddress);
  await hub.goto(health.href);
  const open = hub.getByRole("button", { name: "Edit Garden", exact: true });
  await open.click();
  const editor = hub.getByRole("dialog", { name: "Edit Garden", exact: true });
  const domains = editor.getByRole("group", { name: "Domains", exact: true });
  const chosen = domains.getByRole("button", { pressed: true });
  const save = editor.getByRole("button", { name: "Save Changes", exact: true });
  await expect(domains.getByRole("button").first()).toBeVisible();
  if ((await chosen.count()) !== 1)
    blocked("Needs a QA garden with exactly one domain and a steward who can edit it.");
  if (await chosen.isDisabled())
    blocked("Needs a QA steward permitted to edit the selected garden's domains.");
  const baseline = await chosen.innerText();
  const original = domains.getByRole("button", { name: baseline, exact: true });
  const otherName = await domains.getByRole("button", { pressed: false }).first().innerText();
  const other = domains.getByRole("button", { name: otherName, exact: true });
  const pending = editor.locator('[data-slot="dirty-state"]');
  await original.click();
  await expect(editor.getByText("Select at least one domain", { exact: true })).toBeVisible();
  await expect(save).toBeDisabled();
  await original.click();
  await expect(save).toBeDisabled();
  await other.click();
  await expect(save).toBeEnabled();
  await expect(pending).toHaveText("1 change · 1 wallet confirmation");
  const location = editor.locator("#garden-settings-location");
  const savedLocation = await location.inputValue();
  await location.fill(savedLocation + " QA");
  await expect(pending).toHaveText("2 changes · 2 wallet confirmations");
  await location.fill(savedLocation);
  await expect(pending).toHaveText("1 change · 1 wallet confirmation");

  const title = hub.getByRole("heading", { name: "Discard Changes?", exact: true });
  const scrim = hub.locator('[data-component="AdminDialog"][data-slot="overlay"]:visible');
  const attempts = [
    () => editor.getByRole("button", { name: "Close", exact: true }).click(),
    () => scrim.click({ position: { x: 3, y: 3 } }),
    () => hub.keyboard.press("Escape"),
    () => hub.evaluate(() => history.back()),
  ];
  for (const attempt of attempts) {
    await attempt();
    await expect(title).toHaveCount(1);
    await expect(title).toBeVisible();
    await hub.getByRole("button", { name: "Keep Editing", exact: true }).click();
    await expect(title).toBeHidden();
    await expect(other).toHaveAttribute("aria-pressed", "true");
    await expect(pending).toHaveText("1 change · 1 wallet confirmation");
  }
  await hub.keyboard.press("Escape");
  await hub.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(editor).toBeHidden();
  await open.click();
  await expect(original).toHaveAttribute("aria-pressed", "true");
  await expect(other).toHaveAttribute("aria-pressed", "false");
  await expect(location).toHaveValue(savedLocation);
  await expect(save).toBeDisabled();
});
