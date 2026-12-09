import type { Locator } from "@playwright/test";
import sharp from "sharp";
import { blocked, expect, profile, test } from "./qa-test";

test.use({ identity: "visitor" });

const archiveCards = '#archive a[href^="/gardens/"]';

function luminance(rgb: number[]) {
  const [r, g, b] = rgb.map((c) => {
    const n = c / 255;
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  });
  return r * 0.2126 + g * 0.7152 + b * 0.0722;
}

// Sample the rendered background beneath the actual lettering, including a hero photograph or gradient.
async function checkLabelContrast(link: Locator) {
  const paint = await link.evaluate((el) => {
    const style = getComputedStyle(el);
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = style.color;
    ctx.fillRect(0, 0, 1, 1);
    return {
      rgb: Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3),
      size: parseFloat(style.fontSize),
      weight: parseInt(style.fontWeight, 10),
    };
  });
  const actual = await sharp(await link.screenshot({ animations: "disabled" }))
    .removeAlpha()
    .raw()
    .toBuffer();
  const previous = await link.evaluate((el) => {
    const style = (el as HTMLElement).style;
    const saved = style.webkitTextFillColor;
    style.webkitTextFillColor = "transparent";
    return saved;
  });
  let background: Buffer;
  try {
    background = await sharp(await link.screenshot({ animations: "disabled" }))
      .removeAlpha()
      .raw()
      .toBuffer();
  } finally {
    await link.evaluate((el, value) => {
      (el as HTMLElement).style.webkitTextFillColor = value;
    }, previous);
  }
  expect(background.length).toBe(actual.length);
  let samples = 0;
  let worst = Infinity;
  const foreground = luminance(paint.rgb);
  for (let i = 0; i < actual.length; i += 3) {
    const distance = Math.max(...paint.rgb.map((v, ch) => Math.abs(v - actual[i + ch])));
    const difference = Math.max(
      ...paint.rgb.map((_, ch) => Math.abs(background[i + ch] - actual[i + ch]))
    );
    if (distance > 5 || difference < 10) continue;
    const below = luminance([background[i], background[i + 1], background[i + 2]]);
    worst = Math.min(
      worst,
      (Math.max(foreground, below) + 0.05) / (Math.min(foreground, below) + 0.05)
    );
    samples++;
  }
  expect(samples, "solid pixels in the CTA lettering").toBeGreaterThan(5);
  expect(worst, "contrast beneath the rendered CTA text").toBeGreaterThanOrEqual(
    paint.size >= 24 || (paint.size >= 18.66 && paint.weight >= 700) ? 3 : 4.5
  );
}

test("PUB-025 A broken garden cover falls back and the hero links remain legible in both themes", async ({
  qa,
}) => {
  test.setTimeout(120000);
  const page = await qa.openSite("/gardens");
  const cards = page.locator(archiveCards).filter({ has: page.getByRole("heading") });
  await expect(cards.first()).toBeVisible({ timeout: 45000 });
  let image: { href: string; src: string; name: string } | undefined;
  for (const card of await cards.all()) {
    await card.scrollIntoViewIfNeeded();
    const img = card.locator("img").first();
    if (!(await img.count())) continue;
    const loaded = await img.evaluate((n: HTMLImageElement) =>
      n.complete && n.naturalWidth > 0 ? n.currentSrc : null
    );
    if (!loaded) continue;
    const name = await card.getByRole("heading").innerText();
    const href = await card.getAttribute("href");
    if (href) {
      image = { href, src: loaded, name };
      break;
    }
  }
  if (!image) blocked("Needs a listed garden with an existing, loadable cover image.");
  let failed = 0;
  await page.route(image.src, (route) => {
    failed++;
    return route.abort("failed");
  });
  await page.reload();
  const card = page
    .locator(archiveCards)
    .filter({ has: page.getByRole("heading", { name: image.name, exact: true }) })
    .first();
  await card.scrollIntoViewIfNeeded();
  const fallback = card.locator('[data-component="GardenCoverFallbackInitial"]');
  await expect(fallback).toBeVisible({ timeout: 30000 });
  expect(failed, "the loaded garden image actually failed on the reload").toBeGreaterThan(0);
  const parts = image.name.trim().split(/\s+/);
  await expect(fallback).toHaveText(
    (parts.length > 1 ? parts[0][0] + parts[1][0] : parts[0].slice(0, 2)).toUpperCase()
  );
  await expect(card).toHaveAttribute("href", image.href);
  await page.unroute(image.src);
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.goto(new URL("/", profile.appOrigin).href);
    await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
    const hero = page.locator('section[aria-labelledby="public-home-hero-title"]');
    for (const path of ["/gardens", "/fund"]) {
      const link = hero.locator('a[href="' + path + '"]');
      await expect(link).toBeVisible();
      await checkLabelContrast(link);
    }
  }
});

test("PUB-028 Open and finished cycle counts fit the pool totals and its certificate link lands", async ({
  qa,
}) => {
  test.setTimeout(240000);
  const page = await qa.openSite("/gardens");
  const cards = page.locator(archiveCards).filter({ has: page.getByRole("heading") });
  await expect(cards.first()).toBeVisible({ timeout: 45000 });
  const routes = await cards.evaluateAll((nodes) => [
    ...new Set(nodes.map((n) => (n as HTMLAnchorElement).href)),
  ]);
  let compared = false,
    sawLink = false,
    sawAbsent = false;
  for (const url of routes) {
    if (compared && sawLink && sawAbsent) break;
    await page.goto(url);
    const cert = page.locator('section[aria-labelledby="public-garden-detail-certificates"]');
    const records = cert.getByRole("listitem");
    const noCert = cert.getByText(
      /^No impact certificates yet\. They appear when approved submissions are bundled\.$/i
    );
    await expect(records.first().or(noCert)).toBeVisible({ timeout: 45000 });
    const pool = page.locator('section[aria-labelledby="public-garden-detail-commitments"]');
    const tie = pool.locator('a[href="#public-garden-detail-certificates"]');
    const total = pool.getByRole("heading", { name: "Garden totals · all time", exact: true });
    await expect(pool.locator(".animate-pulse").first()).toBeHidden({ timeout: 45000 });
    await expect(pool.getByRole("button", { name: "Try Again", exact: true })).toHaveCount(0);
    if (await noCert.isVisible()) {
      await expect(tie).toHaveCount(0);
      sawAbsent = true;
    }
    // The published season rail names a pool with records even when the total is missing.
    // Require the garden total when cycle counts are displayed.
    const showsCycleCounts = await pool
      .getByText(/^[\d,]+ (?:of [\d,]+ kept|made · [\d,]+ kept so far)$/)
      .first()
      .isVisible();
    if (showsCycleCounts) await expect(total).toBeVisible();
    // An empty or pre-launch pool has no cycle record to compare.
    if (!(await total.isVisible())) continue;
    const readTotal = async (label: string) => {
      const value = pool
        .getByText(label, { exact: true })
        .filter({ visible: true })
        .and(pool.locator("dt"))
        .locator("xpath=following-sibling::dd[1]");
      await expect(value).toHaveText(/^[\d,]+$/);
      return Number((await value.innerText()).replace(/,/g, ""));
    };
    const madeCell = pool.locator("dt").filter({ hasText: /^Promises made$/i });
    if (await madeCell.count()) {
      const made = await readTotal("Promises made"),
        kept = await readTotal("Kept");
      expect(kept).toBeLessThanOrEqual(made);
      const more = pool.getByRole("button", { name: "Show More Seasons", exact: true });
      while (await more.isVisible()) {
        const before = await pool.getByText(/^[\d,]+ of [\d,]+ kept$/).count();
        await more.click();
        await expect
          .poll(
            async () =>
              !(await more.isVisible()) ||
              (await pool.getByText(/^[\d,]+ of [\d,]+ kept$/).count()) > before
          )
          .toBe(true);
      }
      const closed = await pool.getByText(/^[\d,]+ of [\d,]+ kept$/).allTextContents();
      const active = await pool.getByText(/^[\d,]+ made · [\d,]+ kept so far$/).allTextContents();
      const whole = await pool
        .getByText(
          /^(?:The only promise made so far is part of this|All [\d,]+ promises so far are part of this) (?:campaign|season)\.$/i
        )
        .allTextContents();
      let cycleMade = 0,
        cycleKept = 0;
      for (const [lines, isClosed] of [
        [closed, true],
        [active, false],
      ] as const) {
        for (const line of lines) {
          const [first, second] = line.replace(/,/g, "").match(/\d+/g)!.map(Number);
          const m = isClosed ? second : first,
            k = isClosed ? first : second;
          expect(k).toBeLessThanOrEqual(m);
          cycleMade += m;
          cycleKept += k;
        }
      }
      expect(cycleMade).toBeLessThanOrEqual(made);
      expect(cycleKept).toBeLessThanOrEqual(kept);
      if (whole.length) {
        expect(cycleMade).toBe(0);
        expect(cycleKept).toBe(0);
        for (const line of whole) {
          const count = line.replace(/,/g, "").match(/\d+/)?.[0];
          expect(count ? Number(count) : 1).toBe(made);
        }
      }
      compared ||= closed.length > 0 && (active.length > 0 || whole.length > 0);
    }
    if (await tie.isVisible()) {
      expect(await records.count()).toBeGreaterThan(0);
      await tie.click();
      await expect(page).toHaveURL(/#public-garden-detail-certificates$/);
      await expect(
        page.getByRole("heading", { name: "Impact Certificates", exact: true })
      ).toBeInViewport();
      sawLink = true;
    }
  }
  const needs = [
    !compared && "a listed pool with count-bearing open and finished cycles",
    !sawLink && "a garden with a kept promise bundled in a published certificate",
    !sawAbsent && "a listed garden without certificates",
  ].filter(Boolean);
  if (needs.length) blocked("Needs " + needs.join(" and ") + ".");
});
