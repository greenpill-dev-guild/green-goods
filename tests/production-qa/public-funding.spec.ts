import type { Page } from "@playwright/test";
import { activeInjection } from "../fixtures/qa-injection";
import { INJECTED_RECEIPT } from "./qa-scenarios-funds";
import { blocked, expect, profile, test, walletModal } from "./qa-test";

test.use({ identity: "visitor" });
const waitForData = { timeout: 45_000 };
const fundGrid = (page: Page) => page.getByTestId("public-fund-garden-grid");
const gardenLinks = (page: Page) =>
  fundGrid(page)
    .locator('a[href^="/gardens/"]')
    .filter({ has: page.locator("h3") });
const navigate = (page: Page, path: string) => page.goto(new URL(path, profile.appOrigin).href);

async function cookieList(page: Page) {
  const section = page.locator("section[aria-labelledby=public-cookies-grid-title]");
  const cards = section.locator("article");
  const empty = section.getByText(/no seasonal campaign jars have been published/i);
  await expect(cards.first().or(empty)).toBeVisible(waitForData);
  return cards;
}

// Only the no-extension branch. Exercising a chain switch during a payment
// needs a separate wallet fixture and must never continue to a send here.
test("QA-PREVIEW-PUB-012 Fund offers wallet choices and preserves the donation after dismissal", async ({
  qa,
}, info) => {
  const page = await qa.openSite("/fund");
  const donate = fundGrid(page).getByRole("button", { name: "Donate", exact: true }).first();
  await expect(donate).toBeVisible(waitForData);
  await donate.click();
  const form = page.getByRole("dialog", { name: /^Donate to/i });
  const amount = form.locator("#public-fund-amount");
  await expect(amount).toBeVisible(waitForData);
  await amount.fill("10");
  const connect = form.getByRole("button", { name: "Connect Wallet", exact: true });
  await expect(connect).toBeEnabled();
  await connect.click();
  const chooser = walletModal(page);
  await expect(
    chooser.getByRole("button", { name: /walletconnect|rabby|metamask|rainbow|coinbase/i }).first()
  ).toBeVisible(waitForData);
  await info.attach("no-wallet-options", {
    body: await page.screenshot(),
    contentType: "image/png",
  });
  await page.getByTestId("w3m-header-close").click();
  await expect(chooser).toBeHidden();
  await expect(amount).toHaveValue("10");
  await expect(connect).toBeEnabled(waitForData);
  await expect(form.getByRole("button", { name: /^Donate \$/ })).toHaveCount(0);
  expect(qa.broadcasts).toEqual([]);
});

test("PUB-008 Cookies loads and reports when the sample jar cannot be read", async ({ qa }) => {
  const page = await qa.openSite("/cookies");
  await cookieList(page);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // The catalog's non-contract sample, constructed without committing an address.
  const sample = "0x" + "1".repeat(40);
  await navigate(page, "/cookies?jar=" + sample);
  const direct = page.locator("#cookie-jar-jar-" + sample);
  await expect(direct).toBeVisible(waitForData);
  await expect(direct).toContainText(
    /needs link check|some details unavailable|balance unavailable/i,
    waitForData
  );
});

test("PUB-040 Cookie jar deep links focus their card and explain invalid links", async ({ qa }) => {
  const page = await qa.openSite("/cookies?jar=notanaddress");
  await expect(
    page.getByText('"notanaddress" is not a valid jar address.', { exact: true })
  ).toBeVisible(waitForData);
  const absent = "qa-no-such-campaign";
  await navigate(page, "/cookies?campaign=" + absent);
  await expect(page.getByText(new RegExp(absent + ".*not configured yet", "i"))).toBeVisible(
    waitForData
  );
  // Read the indexer the visitor uses to distinguish a real, unlisted jar from a
  // made-up address. Its creator is outside the public directory's creator list.
  const [directory] = await Promise.all([
    page.waitForResponse(
      (r) => /\bquery\s+Gardens\b/.test(r.request().postData() ?? ""),
      waitForData
    ),
    navigate(page, "/gardens"),
  ]);
  expect(directory.ok()).toBe(true);
  let creators: string[] = [];
  page.on("request", (r) => {
    if (/\bquery\s+CampaignCookieJarsByCreators\b/.test(r.postData() ?? ""))
      creators = r.postDataJSON().variables.creators.map((s: string) => s.toLowerCase());
  });
  await navigate(page, "/cookies");
  const list = await cookieList(page);
  const before = await list.evaluateAll((nodes) => nodes.map((el) => el.id).sort());
  if (before.length)
    expect(creators.length, "the list's trusted creators were read").toBeGreaterThan(0);
  const address = await page.evaluate(
    async ({ endpoint, chain, creators }) => {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          query: `query QaUnlistedJar($chain:Int!, $listed:[String!]!) {
        CampaignCookieJar(where:{chainId:{_eq:$chain},creator:{_nin:$listed}},order_by:{createdAt:desc},limit:1){jarAddress}
      }`,
          variables: { chain, listed: creators },
        }),
      });
      const result = await response.json();
      if (!response.ok || result.errors || !Array.isArray(result.data?.CampaignCookieJar))
        throw new Error("The public jar index could not be read.");
      return result.data.CampaignCookieJar[0]?.jarAddress as string | undefined;
    },
    { endpoint: directory.url(), chain: profile.chainId, creators }
  );
  if (!address) blocked("Needs a deployed campaign jar outside the public jar directory.");
  expect(address).toMatch(/^0x[0-9a-f]{40}$/i);
  await navigate(page, "/cookies?jar=" + address);
  const card = page.locator("#cookie-jar-jar-" + address.toLowerCase());
  await expect(card).toBeInViewport(waitForData);
  await expect(card).toBeFocused();
  await expect(card).toHaveClass(/\bring-2\b/);
  await expect(card).not.toHaveCSS("box-shadow", "none");
  await expect(card.getByRole("heading", { name: "Direct jar", exact: true })).toBeVisible();
  await expect
    .poll(() => list.evaluateAll((nodes) => nodes.map((el) => el.id).sort()), waitForData)
    .toEqual([...before, "cookie-jar-jar-" + address.toLowerCase()].sort());
});

async function openVaults(page: Page) {
  const cards = page.locator('[data-testid^="vault-campaign-card-"]');
  const browse = page.getByRole("button", { name: "View Campaign Vaults", exact: true });
  await expect(cards.first().or(browse)).toBeVisible(waitForData);
  if (await browse.isVisible()) await browse.click();
  await expect(cards.first()).toBeVisible(waitForData);
  return cards;
}

test("PUB-030 Vault and Fund browsing show public metrics and signed-out management views", async ({
  qa,
}) => {
  const page = await qa.openSite("/vaults");
  const cards = await openVaults(page);
  for (const card of await cards.all()) {
    await expect(card.getByRole("heading").first()).toHaveText(/\S/);
    const yieldFigures = card.locator('[data-testid^="vault-campaign-yield-row"] dd');
    await expect(yieldFigures).toHaveText(
      [/\d|no yield yet|not available/i, /\d|not available|unavailable/i],
      waitForData
    );
  }
  const backed = cards.locator('[data-testid^="vault-campaign-stats-"]');
  await expect(backed.first()).toBeVisible(waitForData);
  for (const metrics of await backed.all()) {
    await expect(metrics).toContainText(/backed so far/i);
    await expect(metrics).toContainText(/\d|just launched/i, waitForData);
  }
  await page.getByTestId("vault-manage-positions-entry").click();
  const positions = page.getByTestId("vault-manage-positions-panel");
  await expect(positions.getByText(/connect to see your endowments/i)).toBeVisible(waitForData);
  await expect(
    positions.getByRole("button", { name: "Connect Wallet", exact: true })
  ).toBeVisible();
  await navigate(page, "/fund");
  await expect(gardenLinks(page).first()).toBeVisible(waitForData);
  await page.getByRole("button", { name: "Manage Endowments", exact: true }).click();
  const panel = page.getByRole("dialog");
  await expect(panel.getByText(/connect to see your endowments/i)).toBeVisible(waitForData);
  await expect(panel.getByRole("button", { name: "Connect Wallet", exact: true })).toBeVisible();
});

test("PUB-038 Escape waits for the vault checkout's fifteen-second wallet connection guard", async ({
  qa,
}) => {
  const page = await qa.openSite("/vaults");
  await page.setViewportSize({ width: 1280, height: 900 });
  const cards = await openVaults(page);
  const entry = cards.getByRole("button", { name: /^endow to /i }).first();
  const pause = page.getByText("New deposits paused", { exact: true });
  await expect(entry.or(pause)).toBeVisible(waitForData);
  if (await pause.isVisible())
    blocked(
      "Needs a deployment with a vault checkout open for connections. New deposits are paused."
    );
  await entry.click();
  const checkout = page
    .getByTestId("vault-checkout-screen")
    .or(page.getByTestId("vault-wallet-endow-path"))
    .first();
  await expect(checkout).toBeVisible();
  const amount = page.getByLabel(/amount to endow/i);
  await amount.fill("10");
  // This isolated visitor has no wallet. Only the sign-in control is exercised.
  const connect = page.getByRole("button", { name: "Connect Wallet", exact: true });
  await expect(connect).toBeEnabled(waitForData);
  const close = page
    .getByRole("dialog")
    .filter({ has: checkout })
    .getByRole("button", { name: /^close( dialog)?$/i });
  // The close control returns when the connection guard expires.
  await expect(close).toBeVisible();
  // Start at the browser click. Time spent waiting for an actionable button is outside the guard.
  const clickMark = "qa-vault-connect-click";
  await connect.evaluate((button, mark) => {
    button.addEventListener("click", () => performance.mark(mark), { capture: true, once: true });
  }, clickMark);
  await connect.click();
  const elapsedSinceClick = () =>
    page.evaluate((mark) => {
      const [click] = performance.getEntriesByName(mark, "mark");
      if (!click) throw new Error("The checkout did not receive the Connect Wallet click.");
      return performance.now() - click.startTime;
    }, clickMark);
  await expect(close).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(checkout).toBeVisible();
  // Exercise Escape again near expiry so a guard that releases after only a few seconds fails.
  await expect
    .poll(elapsedSinceClick, { timeout: 15_000, intervals: [200] })
    .toBeGreaterThanOrEqual(13_500);
  await expect(close).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(checkout).toBeVisible();
  await expect(close).toBeVisible({ timeout: 4_000 });
  expect(await elapsedSinceClick()).toBeGreaterThanOrEqual(15_000);
  await page.keyboard.press("Escape");
  await expect(checkout).toBeHidden();
});

test("PUB-052 Unknown and ambiguous garden links preserve the Fund grid", async ({ qa }) => {
  const page = await qa.openSite("/fund");
  const links = gardenLinks(page);
  await expect(links.first()).toBeVisible(waitForData);
  const hrefs = () =>
    links.evaluateAll((nodes) => nodes.map((el) => el.getAttribute("href")!).sort());
  const full = await hrefs();
  const stale = "qa-no-such-funding-garden";
  expect(full).not.toContain("/gardens/" + stale);
  const verify = async (query: string, text: RegExp) => {
    await navigate(page, "/fund?garden=" + encodeURIComponent(query));
    await expect(page.getByText(text)).toContainText(query, waitForData);
    await expect.poll(hrefs, waitForData).toEqual(full);
    await expect(fundGrid(page).locator(":scope > .ring-2")).toHaveCount(0);
  };
  await verify(stale, /couldn.t find a garden matching/i);
  const duplicate = full.find((href, i) => i > 0 && full[i - 1] === href);
  if (!duplicate) blocked("Needs two listed gardens with the same public slug.");
  await verify(
    decodeURIComponent(duplicate.split("/").pop()!),
    /couldn.t tell which garden you meant/i
  );
});

test("PUB-051 A private receipt shows its record and a tokenless link explains recovery", async ({
  qa,
}) => {
  const page = await qa.openSite("/fund");
  // With injected state the agent answers the scenario's receipt (qa-scenarios-funds.ts).
  const supplied = activeInjection()
    ? `${new URL("/fund", profile.appOrigin).href}?intent=${INJECTED_RECEIPT.intentId}#receiptToken=${INJECTED_RECEIPT.token}`
    : process.env.GREEN_GOODS_QA_RECEIPT_URL;
  const absentGarden = "qa-no-such-funding-garden";
  const banner = (tab: Page) =>
    tab.getByText(/couldn.t find a garden matching|couldn.t tell which garden/i);
  let intent = "qa-missing-receipt-token";
  if (supplied) {
    let receipt: URL;
    try {
      receipt = new URL(supplied);
    } catch {
      throw new Error("The configured receipt URL is invalid.");
    }
    const id = receipt.searchParams.get("intent");
    if (
      receipt.origin !== new URL(profile.appOrigin).origin ||
      receipt.username ||
      receipt.password ||
      receipt.pathname !== "/fund" ||
      !id ||
      !new URLSearchParams(receipt.hash.slice(1)).get("receiptToken")
    ) {
      throw new Error("The receipt fixture must be a tokenized Fund link for this environment.");
    }
    intent = id;
    receipt.searchParams.set("garden", absentGarden);
    // The application scrubs the private fragment. Keep it out of Playwright navigation messages.
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.request().method() === "GET" &&
          new URL(r.url()).pathname.endsWith("/public/funding-intents/" + encodeURIComponent(id)),
        waitForData
      ),
      page.evaluate((href) => window.location.assign(href), receipt.href),
    ]);
    expect(response.ok(), "the private receipt is readable").toBe(true);
    const data = (await response.json()).publicReceipt;
    const record = page.locator('section[aria-labelledby="public-fund-receipt-title"]');
    await expect(record).toBeVisible(waitForData);
    await expect(record.getByRole("heading")).toHaveText(data.garden.name);
    const value = (name: RegExp) => record.locator("dt").filter({ hasText: name }).locator("+ dd");
    expect(data.fundingIntent).toBe("endow");
    await expect(value(/^intent$/i)).toHaveText(/endow/i);
    await expect(value(/^amount$/i)).toContainText(String(data.amount.amountUsd) + " USD");
    const statusLabels: Record<string, string> = {
      funded: "Funded",
      funded_late: "Funded (late confirmation)",
      refunded: "Refunded",
    };
    expect(
      statusLabels[data.status],
      "a settled receipt has a funded or refunded status"
    ).toBeTruthy();
    await expect(value(/^status$/i)).toHaveText(statusLabels[data.status]);
    expect(data.fundingTxHash).toMatch(/^0x[0-9a-f]{64}$/i);
    expect(data.receiverAddress).toMatch(/^0x[0-9a-f]{40}$/i);
    await record.locator("summary").click();
    await expect(value(/^transaction$/i)).toHaveText(data.fundingTxHash);
    await expect(value(/receiver/i)).toHaveText(data.receiverAddress);
    await expect(banner(page)).toHaveCount(0);
  }
  // A new tab has no receipt token in session storage.
  const tokenless = new URL("/fund", profile.appOrigin);
  tokenless.searchParams.set("intent", intent);
  tokenless.searchParams.set("garden", absentGarden);
  const clean = await qa.openSite(tokenless.pathname + tokenless.search);
  await expect(clean.getByText(/couldn.t find your receipt token/i)).toBeVisible(waitForData);
  await expect(banner(clean)).toHaveCount(0);
  await clean.getByRole("link", { name: "Back to Fund", exact: true }).click();
  await expect(clean).toHaveURL(new URL("/fund", profile.appOrigin).href);
  await expect(gardenLinks(clean).first()).toBeVisible(waitForData);
  if (!supplied)
    blocked(
      "Needs an existing checkout-issued endowment receipt with a token, transaction and receiver for this environment."
    );
});
