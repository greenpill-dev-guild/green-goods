// Lane A website cases (QA catalog tab "Green Goods Website"), signed out, read-only. Each title starts with
// its catalog Test ID; the steps and expected results are the catalog's.
import { parseHeroTitle } from "../../packages/app/vite/boot-hero-copy";
import en from "../../packages/shared/src/i18n/en.json";
import es from "../../packages/shared/src/i18n/es.json";
import pt from "../../packages/shared/src/i18n/pt.json";
import { blocked, expect, profile, test } from "./qa-test";

test.use({ identity: "visitor" });

const PUBLIC_ROUTES = ["/", "/gardens", "/fund", "/impact", "/actions", "/cookies", "/vaults"];
const DIRECT_LINK_ONLY = ["/cookies", "/vaults"];

test("PUB-001 Public routes use website shell, not PWA shell", async ({ qa }) => {
  const page = await qa.openSite("/");
  for (const path of PUBLIC_ROUTES) {
    await page.goto(new URL(path, page.url()).toString());
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    await expect(nav, `${path} shows the website header`).toBeVisible({ timeout: 30_000 });
    await expect(
      page.getByRole("heading", { level: 1 }).first(),
      `${path} has its page heading`
    ).toBeVisible();
    await expect(
      page.getByTestId("authenticated-nav"),
      `${path} has no App bottom bar`
    ).toHaveCount(0);
    if (DIRECT_LINK_ONLY.includes(path)) {
      await expect(
        nav.locator(`a[href="${path}"], a[href^="${path}?"]`),
        `${path} is reachable only by direct link, not from the main navigation`
      ).toHaveCount(0);
    }
  }
});

test("PUB-002 Mobile public navigation opens Gardens and Fund and returns through browser history", async ({
  qa,
}, info) => {
  const page = await qa.openSite("/");
  const origin = new URL(page.url()).origin;
  const viewport = { width: 375, height: 812 };
  await page.setViewportSize(viewport);
  const mobile = await page.context().newCDPSession(page);
  await mobile.send("Emulation.setDeviceMetricsOverride", {
    ...viewport,
    deviceScaleFactor: 2,
    mobile: true,
  });
  await mobile.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await page.reload();
  const menu = page.getByRole("button", { name: /^open menu$/i });
  const drawer = page.getByRole("navigation", { name: "Mobile navigation" });
  async function expectPublicPage(path: string) {
    await expect(page).toHaveURL(new URL(path, origin).href);
    await expect(page.getByRole("main").getByRole("heading", { level: 1 }).first()).toBeVisible();
    await expect(menu).toBeVisible();
    await expect(page.getByTestId("authenticated-nav")).toHaveCount(0);
  }
  await expectPublicPage("/");
  for (const [name, path] of [
    ["Gardens", "/gardens"],
    ["Fund", "/fund"],
  ] as const) {
    await menu.click();
    const link = drawer.getByRole("link", { name, exact: true });
    await expect(link).toHaveAttribute("href", path);
    if (path === "/gardens") {
      await info.attach("mobile-public-menu", {
        body: await page.screenshot(),
        contentType: "image/png",
      });
    }
    await link.click();
    await expect(drawer).toBeHidden();
    await expectPublicPage(path);
  }
  for (const path of ["/gardens", "/"]) {
    await page.goBack();
    await expectPublicPage(path);
  }
});

// Does not use the footer's Language control yet; a person walks that step of PUB-065.
for (const language of ["pt", "es"] as const) {
  test(`PUB-065 The editorial site follows the browser's ${language} locale and a saved App preference`, async ({
    qa,
  }) => {
    const page = await qa.browser.context.newPage();
    await page.setViewportSize({ width: 1280, height: 800 });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.setUserAgentOverride", {
      userAgent: await page.evaluate(() => navigator.userAgent),
      acceptLanguage: language,
    });
    const copy = { es, pt };
    const main = page.getByRole("main");
    async function checkPage(locale: keyof typeof copy, ...messages: (keyof typeof en)[]) {
      const words = copy[locale];
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      const nav = page.getByRole("navigation", { name: "Main navigation" });
      for (const path of ["gardens", "impact", "fund", "actions"] as const)
        await expect(nav.locator(`a[href="/${path}"]`)).toHaveText(words[`public.nav.${path}`]);
      await expect(page.locator("header").getByRole("combobox")).toHaveCount(0);
      await expect(page.getByRole("button", { name: /language|idioma|língua/i })).toHaveCount(0);
      const candidates = messages.map((key) => main.getByText(words[key], { exact: true }));
      await expect(candidates.reduce((a, b) => a.or(b)).first()).toBeVisible({ timeout: 30_000 });
      if (messages.includes("public.home.hero.lede")) {
        const hero = main.locator('[aria-labelledby="public-home-hero-title"]');
        await expect(hero.locator("#public-home-hero-title")).toHaveText(
          parseHeroTitle(words["public.home.hero.title"])
            .map((line) => line.map((run) => run.text).join(""))
            .join(" ")
        );
        await expect(
          hero.getByRole("link", { name: words["public.home.hero.exploreGardens"], exact: true })
        ).toBeVisible();
        await expect(
          hero.getByRole("link", { name: words["public.home.hero.support"], exact: true })
        ).toBeVisible();
        const evidence = main.getByTestId("home-evidence");
        await evidence.scrollIntoViewIfNeeded();
        await expect(
          evidence.getByText(words["public.home.proof.title"], { exact: true })
        ).toBeVisible({ timeout: 30_000 });
      }
      // Compare editorial copy only. Community names and work records can be in any language.
      const visible = (await main.innerText()).replace(/\s+/g, " ");
      const fallback = Object.entries(en).filter(
        ([key, text]) =>
          key.startsWith("public.") &&
          text.length >= 24 &&
          !/[<{]/.test(text) &&
          text !== words[key as keyof typeof en] &&
          visible.includes(text)
      );
      expect(
        fallback.map(([key]) => key),
        "English editorial copy on " + page.url()
      ).toEqual([]);
    }
    await page.goto(profile.appOrigin);
    expect(await page.evaluate(() => navigator.languages[0])).toBe(language);
    await checkPage(language, "public.home.hero.lede");
    await page.goto(new URL("/gardens", profile.appOrigin).href);
    await checkPage(language, "public.gardens.heroLede");
    const garden = main.locator('a[href^="/gardens/"]').first();
    await expect(garden).toBeVisible({ timeout: 30_000 });
    await garden.click();
    await checkPage(language, "public.gardenDetail.notes.heading");
    const deepLink = page.url();
    await page.goto(new URL("/fund", profile.appOrigin).href);
    await checkPage(language, "public.fund.heroLede", "public.fund.heroDonationLede");
    await page.goto(new URL("/impact", profile.appOrigin).href);
    await checkPage(language, "public.impact.heroLede");
    await page.reload();
    await checkPage(language, "public.impact.heroLede");
    await page.goto(deepLink);
    await checkPage(language, "public.gardenDetail.notes.heading");
    const saved = language === "pt" ? "es" : "pt";
    await page.evaluate((value) => localStorage.setItem("gg-language", value), saved);
    await page.reload();
    await checkPage(saved, "public.gardenDetail.notes.heading");
    await page.goto(profile.appOrigin);
    await checkPage(saved, "public.home.hero.lede");
  });
}

test("PUB-003 Gardens listing renders real data at volume with search", async ({ qa }) => {
  const page = await qa.openSite("/gardens");
  const cards = page.locator('main a[href^="/gardens/"]');
  await expect(cards.first(), "the listing shows gardens from the live record").toBeVisible({
    timeout: 30_000,
  });
  const all = await cards.count();
  if (all < 2) blocked("Needs two public gardens so the search can narrow the listing.");
  const count = page.locator('#archive p[role="status"][aria-live="polite"]');
  await expect(count).toHaveText(all + " gardens");
  const covers = cards.locator("img");
  if (!(await covers.count()))
    blocked("Needs a public garden card with a cover image for the lazy-loading check.");
  await expect(covers.first()).toHaveAttribute("loading", "lazy");
  await expect(cards.locator('img:not([loading="lazy"])')).toHaveCount(0);

  // Scroll the whole listing and add up layout shifts the page did not cause by input.
  const shift = await page.evaluate(async () => {
    let total = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & {
        value: number;
        hadRecentInput: boolean;
      })[]) {
        if (!entry.hadRecentInput) total += entry.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
    for (let y = 0; y < document.body.scrollHeight; y += Math.round(window.innerHeight * 0.8)) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 250));
    }
    await new Promise((r) => setTimeout(r, 1000));
    return total;
  });
  test.info().annotations.push({ type: "layout shift", description: shift.toFixed(3) });
  // 0.25 is where layout shift counts as poor (Core Web Vitals); above it the listing visibly jumps.
  expect(shift, "the listing does not jump while it loads and scrolls").toBeLessThan(0.25);

  await expect
    .poll(
      () =>
        covers.evaluateAll((images) =>
          images.some(
            (image) => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0
          )
        ),
      { message: "a garden cover loads as the listing scrolls" }
    )
    .toBe(true);
  const search = page.getByPlaceholder(/search gardens/i);
  await page.evaluate(() => window.scrollTo(0, 0));
  const firstName = (
    (await cards.first().innerText()).split("\n").find((l) => l.trim().length > 3) ?? ""
  ).trim();
  if (!firstName) blocked("the first garden card has no readable name to search for");
  const firstHref = await cards.first().getAttribute("href");
  await search.fill(firstName);
  await expect
    .poll(() => cards.count(), { message: "the matching cards narrow", timeout: 15_000 })
    .toBeLessThan(all);
  const matches = await cards.count();
  await expect(count).toHaveText(
    matches + (matches === 1 ? " match" : " matches") + ' for "' + firstName + '"'
  );
  await expect(
    page.locator(`main a[href="${firstHref}"]`).first(),
    `searching "${firstName}" keeps that garden in the listing`
  ).toBeVisible();

  await test
    .info()
    .attach("gardens-listing", { body: await page.screenshot(), contentType: "image/png" });
  await search.fill("zzqxqzzqxqzz");
  await expect(count).toHaveText('No matches for "zzqxqzzqxqzz"');
  await expect
    .poll(async () => cards.count(), { message: "nonsense finds no garden", timeout: 15_000 })
    .toBe(0);
  await expect(
    page
      .locator("main")
      .getByText(/no gardens|nothing (here|found|matches)|no results|no matches|try another/i)
      .first(),
    "the empty state says so"
  ).toBeVisible();

  await search.fill("");
  await expect(cards).toHaveCount(all);
  await expect(count).toHaveText(all + " gardens");
  const href = await cards.first().getAttribute("href");
  await cards.first().click();
  await expect(page, "a card opens its garden").toHaveURL(new RegExp(`${href}$`));
  await expect(
    page.getByRole("heading", { level: 1 }).first(),
    "the garden page has its heading"
  ).toBeVisible({
    timeout: 30_000,
  });
  await test
    .info()
    .attach("garden-detail", { body: await page.screenshot(), contentType: "image/png" });
});
