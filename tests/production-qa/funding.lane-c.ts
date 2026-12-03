import type { Page } from "@playwright/test";
import { QA_WALLET_NAME, qaWalletConfig, qaWalletInit } from "../fixtures/qa-wallet";
import { blocked, expect, identityAddress, profile, signInApp, test } from "./qa-test";

test.beforeEach(() => {
  if (!identityAddress("gardener") || !profile.chainId)
    blocked("The private QA wallet and chain are required");
});

async function donationRow(page: Page) {
  const row = page.getByRole("group", {
    name: `${profile.gardenName} funding options`,
    exact: true,
  });
  const firstDonation = page.getByRole("button", { name: "Donate", exact: true }).first();
  const empty = page.getByText(/gardens will appear here after their first approved submission/i);
  await expect(firstDonation.or(empty).first()).toBeVisible({ timeout: 45_000 });
  if (!(await row.count()))
    blocked("The private test garden is absent from the deployed funding list");
  return row;
}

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
    const row = await donationRow(page);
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

test.describe("Public funding previews", () => {
  test.use({ identity: "gardener" });

  test("PUB-035 Review the donation asset, denomination and required signatures", async ({
    qa,
  }) => {
    if (!profile.gardenName || !profile.gardenAddress)
      blocked("The QA profile needs a named test garden");
    const page = await qa.openSite("/fund");
    const row = await donationRow(page);
    await signInApp(await qa.openApp());
    await page.reload();
    await row.getByRole("button", { name: "Donate", exact: true }).click();
    const card = page.getByRole("dialog");
    const weth = card.getByRole("button", { name: /WETH.*Wrapped Ether/i });
    if (!(await weth.count())) blocked("No wrapped Ether donation jar on the test garden row");
    await weth.click();
    const units = card.getByRole("group", { name: "Enter amount in" });
    await units.getByRole("button", { name: "WETH" }).click();
    const amount = card.getByLabel("Amount", { exact: true });
    await amount.fill("0.000001");
    await expect(
      card.getByTestId("usd-estimate").or(card.getByTestId("weth-unavailable")).first()
    ).toBeVisible();
    await units.getByRole("button", { name: "USD" }).click();
    await amount.fill("1.00");
    await expect(
      card.getByTestId("weth-estimate").or(card.getByTestId("weth-unavailable")).first()
    ).toBeVisible();
    await units.getByRole("button", { name: "WETH" }).click();
    await expect(amount).toHaveValue("0.000001");
    const dai = card.getByRole("button", { name: /DAI.*Stablecoin/i });
    if (!(await dai.count())) blocked("No DAI donation jar for the stablecoin approval path");
    await dai.click();
    await amount.fill("0.01");
    await expect(card.getByRole("button", { name: /^donate .* in DAI$/i })).toBeVisible();
    await expect(card.getByText(/\b[12] signatures?\b/i)).toBeVisible();
    blocked(
      "Donation preview verified. The DAI approval, deposit, retry and receipt need the supervised funder"
    );
  });

  for (const id of ["PUB-019", "PUB-039"] as const) {
    test(`${id} ${id === "PUB-019" ? "Check claim eligibility" : "Review a deposit"} on a public campaign jar`, async ({
      qa,
    }) => {
      const page = await qa.openSite("/cookies");
      const cards = page
        .getByRole("article")
        .filter({ has: page.getByRole("button", { name: /^check claim access$/i }) });
      const empty = page.getByText(/no seasonal campaign jars/i);
      await expect(cards.first().or(empty).first()).toBeVisible({ timeout: 45_000 });
      if (await empty.isVisible()) blocked("No public campaign jar is listed");
      await expect(
        cards.first().getByRole("button", { name: /^check claim access$/i })
      ).toBeEnabled();
      await signInApp(await qa.openApp());
      await page.reload();
      const account = identityAddress("gardener")!;
      await expect(
        page.getByText(`Connected as ${account.slice(0, 6)}...${account.slice(-4)}`)
      ).toBeVisible();
      const claim = page.getByRole("button", { name: /^claim cookie$/i });
      await expect(claim.first()).toBeVisible({ timeout: 30_000 });
      const active = page.getByRole("article").filter({ has: claim });
      const summaries = [];
      for (const card of await active.all()) {
        const restriction = card
          .getByText(
            /not on the list|not eligible|claims are paused|needs funds|next claim window opens|already claimed/i
          )
          .first();
        const restricted = await restriction.isVisible();
        if (restricted)
          await expect(card.getByRole("button", { name: /^claim cookie$/i })).toBeDisabled();
        summaries.push({ restricted, note: restricted ? await restriction.innerText() : null });
      }
      await test.info().attach("Connected campaign cards", {
        contentType: "application/json",
        body: JSON.stringify(summaries),
      });
      for (const width of [375, 1280]) {
        await page.setViewportSize({ width, height: 850 });
        await test.info().attach(`Campaign controls at ${width}px`, {
          contentType: "image/png",
          body: await active.first().screenshot(),
        });
      }
      if (!profile.gardenName) blocked("The campaign source garden is missing from the profile");
      const gardenCard = active
        .filter({
          has: page.getByTitle(profile.gardenName, { exact: true }).and(page.locator("p")),
        })
        .first();
      if (!(await gardenCard.count()))
        blocked("The connected campaign cards show no named source matching the test garden");
      if (id === "PUB-019") {
        const amount = gardenCard.getByLabel("Amount to claim");
        if (await amount.count()) await amount.fill("0.000001");
        if (!(await gardenCard.getByRole("button", { name: /^claim cookie$/i }).isEnabled()))
          blocked(
            "The QA wallet cannot claim from the test garden campaign at this amount or time"
          );
        blocked(
          "Claim preview reached. A supervised claim is required to verify the toast and balance update"
        );
      }
      const deposit = gardenCard.getByRole("button", { name: "Deposit", exact: true });
      const input = gardenCard.getByLabel("Deposit amount");
      await expect(deposit).toBeDisabled();
      await input.fill("0.000001");
      await expect(gardenCard.getByText(/\b[12] signatures?\b/i)).toBeVisible();
      blocked(
        "Deposit preview verified. Approval, deposit, DAI retry and receipt need the supervised funder"
      );
    });
  }
});
