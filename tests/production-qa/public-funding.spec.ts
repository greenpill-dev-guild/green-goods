import type { Page } from "@playwright/test";
import { blocked, expect, profile, test } from "./qa-test";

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
  await connect.click();
  await page.keyboard.press("Escape");
  await expect(checkout).toBeVisible();
  const opened = Date.now();
  await expect
    .poll(() => Date.now() - opened, { timeout: 18_000, intervals: [1000] })
    .toBeGreaterThanOrEqual(15_000);
  await expect(checkout).toBeVisible();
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
  const supplied = process.env.GREEN_GOODS_QA_RECEIPT_URL;
  let receipt: URL | undefined;
  if (supplied) {
    try {
      receipt = new URL(supplied);
    } catch {
      throw new Error("The configured receipt URL is invalid.");
    }
    if (
      receipt.origin !== new URL(profile.appOrigin).origin ||
      receipt.pathname !== "/fund" ||
      !receipt.searchParams.get("intent") ||
      !new URLSearchParams(receipt.hash.slice(1)).get("receiptToken")
    )
      throw new Error("The receipt fixture must be a tokenized Fund link for this environment.");
  }
  const tokenless = new URL("/fund", profile.appOrigin);
  tokenless.searchParams.set(
    "intent",
    receipt?.searchParams.get("intent") ?? "qa-missing-receipt-token"
  );
  tokenless.searchParams.set("garden", "qa-no-such-funding-garden");
  await navigate(page, tokenless.href);
  await expect(page.getByText(/couldn.t find your receipt token/i)).toBeVisible(waitForData);
  const banner = page.getByText(/couldn.t find a garden matching|couldn.t tell which garden/i);
  await expect(banner).toHaveCount(0);
  const back = page.getByRole("link", { name: "Back to Fund", exact: true });
  await back.click();
  await expect(page).toHaveURL(new URL("/fund", profile.appOrigin).href);
  await expect(gardenLinks(page).first()).toBeVisible(waitForData);
  if (!receipt)
    blocked(
      "Needs an existing checkout-issued endowment receipt with a token, transaction and receiver for this environment."
    );
  // Keep the private fragment out of Playwright navigation errors and assertion messages.
  receipt.searchParams.set("garden", "qa-no-such-funding-garden");
  await page.evaluate((href) => window.location.assign(href), receipt.href);
  const record = page.locator('section[aria-labelledby="public-fund-receipt-title"]');
  await expect(record).toBeVisible(waitForData);
  await expect(
    record
      .locator("dt")
      .filter({ hasText: /^intent$/i })
      .locator("+ dd")
  ).toHaveText(/endow/i);
  await expect(
    record
      .locator("dt")
      .filter({ hasText: /^amount$/i })
      .locator("+ dd")
  ).toHaveText(/\d.*USD/i);
  await expect(
    record
      .locator("dt")
      .filter({ hasText: /^status$/i })
      .locator("+ dd")
  ).toHaveText(/\S/);
  await record.locator("summary").click();
  await expect(
    record
      .locator("dt")
      .filter({ hasText: /^transaction$/i })
      .locator("+ dd")
  ).toHaveText(/^0x[0-9a-f]{64}$/i);
  await expect(
    record
      .locator("dt")
      .filter({ hasText: /receiver/i })
      .locator("+ dd")
  ).toHaveText(/^0x[0-9a-f]{40}$/i);
  await expect(banner).toHaveCount(0);
  await back.click();
  await expect(gardenLinks(page).first()).toBeVisible(waitForData);
});
