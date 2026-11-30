import type { Page } from "@playwright/test";
import { QA_WALLET_NAME, qaWalletConfig, qaWalletInit } from "../fixtures/qa-wallet";
import { blocked, expect, identityAddress, profile, signInApp, test } from "./qa-test";

test.beforeEach(() => {
  if (!identityAddress("gardener") || !profile.chainId)
    blocked("The private QA wallet and chain are required");
});

test.describe("Campaign connection", () => {
  test.use({ identity: "gardener" });

  test("PUB-041 Disconnect the wallet and check claim access again", async ({ qa }) => {
    // The catalog starts with a connected wallet. The installed App establishes that
    // session on the same origin through the QA wallet's normal sign-in.
    await signInApp(await qa.openApp());
    const page = await qa.openSite("/cookies");
    const account = identityAddress("gardener")!;
    const line = page.getByText(`Connected as ${account.slice(0, 6)}...${account.slice(-4)}`);
    const gate = page.getByRole("button", { name: /^check claim access$/i }).first();
    const empty = page.getByText(/no seasonal campaign jars|jar list could not be loaded/i);
    await expect(line.or(empty).or(gate).first()).toBeVisible({ timeout: 45_000 });
    if (!(await line.isVisible())) blocked("The campaign page has no connected QA wallet session");
    const claim = page.getByRole("button", { name: /^claim cookie$/i }).first();
    await expect(claim.or(empty).first()).toBeVisible({ timeout: 30_000 });
    if (await empty.isVisible()) blocked("No campaign jar is available to check claim access");
    const disconnect = page.getByRole("button", { name: /^disconnect$/i });
    await disconnect.click();
    await expect(line).toHaveCount(0);
    await expect(disconnect).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^claim cookie$/i })).toHaveCount(0);
    await expect(gate).toBeEnabled();
    await gate.click();
    // A remembered wallet reconnects immediately. A chooser asks the visitor to reconnect.
    const chooser = page.getByRole("button").filter({ hasText: QA_WALLET_NAME }).first();
    await expect(chooser.or(line).first()).toBeVisible({ timeout: 30_000 });
    expect(qa.broadcasts).toEqual([]);
  });
});

test.describe("Donation wallet rejection", () => {
  // Install one provider without a signer so the case can hold a real wallet request open.
  test.use({ identity: "visitor" });

  test("PUB-036 Reject a donation and attempt to close the card while sending", async ({ qa }) => {
    const account = identityAddress("gardener");
    if (!profile.gardenName || !profile.gardenAddress || !account || !profile.chainId) {
      blocked("The private profile needs the garden identity and the QA wallet");
    }
    const context = qa.browser.context;
    const config = qaWalletConfig(account, profile.chainId);
    let donationPage: Page | undefined;
    const binding = "__greenGoodsQaDeclineDonation";
    config.signing = { methods: ["eth_sendtransaction"], binding };
    let attempts = 0;
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await context.exposeBinding(config.binding, (_, method: string) => {
      qa.writes.push(`wallet refused ${method}`);
    });
    await context.exposeBinding(binding, async ({ frame }, method: string) => {
      if (
        frame !== donationPage?.mainFrame() ||
        new URL(frame.url()).origin !== profile.appOrigin ||
        method.toLowerCase() !== "eth_sendtransaction"
      ) {
        qa.writes.push("Unexpected wallet request during donation rejection");
      } else {
        attempts++;
        if (attempts === 2) await held;
      }
      return { ok: false, code: 4001, message: "User rejected the request" };
    });
    await context.addInitScript(qaWalletInit, config);
    const page = await qa.openSite("/fund");
    const row = page.getByRole("group", {
      name: `${profile.gardenName} funding options`,
      exact: true,
    });
    const firstDonation = page.getByRole("button", { name: "Donate", exact: true }).first();
    const empty = page.getByText(/gardens will appear here after their first approved submission/i);
    await expect(firstDonation.or(empty).first()).toBeVisible({ timeout: 45_000 });
    if (!(await row.count()))
      blocked("The private test garden is absent from the deployed funding list");
    await signInApp(await qa.openApp());
    await page.reload();
    await row.getByRole("button", { name: "Donate", exact: true }).click();
    const card = page.getByRole("dialog");
    const amount = card.getByLabel("Amount", { exact: true });
    const idle = card.locator('[data-component="PublicFundingCard"]');
    await expect(card.getByRole("button", { name: /^manage$/i })).toBeVisible();
    donationPage = page;
    const dai = card.getByRole("button", { name: /DAI.*Stablecoin/i });
    if (!(await dai.count())) blocked("The test garden has no selectable DAI donation jar");
    await dai.click();
    await amount.fill("0.01");
    const send = card.getByRole("button", { name: /^donate .* in DAI$/i });
    if (!(await send.isEnabled()))
      blocked("The test wallet cannot start a DAI donation at this amount");
    await send.click();
    const insufficient = card.getByText(/insufficient|not enough|balance too low/i).first();
    await expect.poll(async () => attempts > 0 || (await insufficient.isVisible())).toBe(true);
    if (attempts === 0) blocked("The wallet balance check stopped the donation before a prompt");
    await expect(idle).toHaveAttribute("data-status", "idle");
    await expect(card.getByText(/reject|declin|cancel/i).first()).toBeVisible();
    await expect(amount).toHaveValue("0.01");
    try {
      await send.click();
      await expect.poll(() => attempts).toBe(2);
      await expect(idle).toHaveAttribute("data-status", "submitting");
      await expect(card.getByRole("button", { name: "Close", exact: true }).last()).toBeDisabled();
      await page.keyboard.press("Escape");
      await expect(card).toBeVisible();
    } finally {
      release();
    }
    await expect(idle).toHaveAttribute("data-status", "idle");
    await card.getByRole("button", { name: "Close", exact: true }).last().click();
    await expect(card).toHaveCount(0);
    expect(attempts).toBe(2);
    expect(qa.broadcasts).toEqual([]);
  });
});
