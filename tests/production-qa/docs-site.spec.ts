import type { Page } from "@playwright/test";
import { expect, type QaCase, test } from "./qa-test";

test.use({ identity: "visitor" });
const docs = "https://docs.greengoods.app";
const loaded = { timeout: 30_000 };

async function openDocs(qa: QaCase, path: string) {
  const page = await qa.browser.context.newPage();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(docs + path);
  await expect(page.locator("article h1").first()).toBeVisible(loaded);
  return page;
}

test("DOCS-001 The top navigation, sidebars and direct routes lead to the same docs", async ({
  qa,
}) => {
  const page = await openDocs(qa, "/");
  const navbar = page.locator("nav.navbar");
  const sidebar = page.locator("aside");
  const check = async (path: string, title: RegExp) => {
    await expect(page).toHaveURL(docs + path);
    await expect(page.locator("article h1").first()).toHaveText(title);
    await expect(sidebar.locator('a[aria-current="page"]')).toHaveAttribute("href", path);
  };
  await navbar.getByRole("link", { name: "Builders", exact: true }).click();
  await check("/builders/getting-started", /getting started/i);
  await sidebar.locator('a[href="/builders/architecture"]').first().click();
  await check("/builders/architecture", /architecture/i);
  await navbar.getByRole("link", { name: "Community", exact: true }).click();
  await sidebar.getByRole("link", { name: "How It Works", exact: true }).click();
  await check("/community/how-it-works", /how it works/i);
  await sidebar.getByRole("link", { name: "Glossary", exact: true }).click();
  await check("/glossary", /glossary/i);
  await page.goto(docs + "/community/gardener-guide/joining-a-garden");
  await check("/community/gardener-guide/joining-a-garden", /join.*garden/i);
  const missing = await page.goto(docs + "/qa-no-such-document");
  expect(missing?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: /page not found/i })).toBeVisible();
});

test("DOCS-002 Search arrows select a relevant result and Enter moves focus to its content", async ({
  qa,
}) => {
  const page = await openDocs(qa, "/");
  const input = page.locator("nav.navbar").getByLabel("Search", { exact: true });
  await input.focus();
  await input.fill("garden");
  const options = page.getByRole("listbox").getByRole("option");
  await expect(options.nth(1)).toBeVisible(loaded);
  const selected = options.and(page.locator('[aria-selected="true"]'));
  await expect(selected).toBeVisible();
  const initial = await selected.getAttribute("id");
  await input.press("ArrowDown");
  await expect(selected).not.toHaveAttribute("id", initial!);
  await expect(selected).toContainText(/garden/i);
  const title = (await selected.locator('[class*="hitTitle"]').innerText()).trim();
  await input.press("ArrowUp");
  await expect(selected).toHaveAttribute("id", initial!);
  await input.press("ArrowDown");
  await expect(selected.locator('[class*="hitTitle"]')).toHaveText(title);
  await input.press("Enter");
  await expect(page).toHaveURL(/_highlight=garden/i);
  const article = page.locator("main article");
  const hash = decodeURIComponent(new URL(page.url()).hash.slice(1));
  if (hash) {
    const heading = article.locator(`[id=${JSON.stringify(hash)}]`);
    await expect(heading).toContainText(title);
  } else {
    const heading = article.getByRole("heading", { level: 1 });
    await expect(heading).toHaveText(title);
  }
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const active = document.activeElement;
          return active?.closest("main") ? "content" : active?.tagName;
        }),
      { message: "keyboard focus moves into the opened content" }
    )
    .toBe("content");
});

test("DOCS-003 Public glossary links scroll to their terms and a cross-link returns to its term", async ({
  qa,
}) => {
  const site = await qa.openSite("/glossary");
  const page = await qa.browser.context.newPage();
  for (const [name, id] of [
    ["Action", "action"],
    ["Assessment", "assessment"],
    ["Garden", "garden"],
  ]) {
    const term = site.locator("dl > div").filter({ has: site.getByText(name, { exact: true }) });
    const url = docs + "/glossary#" + id;
    await expect(term.getByRole("link")).toHaveAttribute("href", url, loaded);
    await page.goto(url);
    const heading = page.locator("article h3#" + id);
    await expect(heading).toContainText(name);
    await expect(heading).toBeInViewport(loaded);
  }
  const link = page
    .locator("article #garden ~ ul")
    .first()
    .getByRole("link", { name: "How It Works" });
  await link.click();
  await expect(page).toHaveURL(docs + "/community/how-it-works");
  await expect(page.locator("article h1").first()).toHaveText(/how it works/i);
  await page.goBack();
  await expect(page).toHaveURL(docs + "/glossary#garden");
  await expect(page.locator("article #garden")).toBeInViewport();
});

test("DOCS-004 The docs shell contains tables, code and diagrams at mobile and desktop widths", async ({
  qa,
}, testInfo) => {
  const page = await openDocs(qa, "/builders/testing");
  for (const width of [375, 1440]) {
    await test.step(`Check the shell at ${width}px`, async () => {
      await page.setViewportSize({ width, height: 900 });
      const article = page.locator("main article");
      const diagram = article.locator("svg.flowchart");
      await expect(diagram.first()).toBeVisible(loaded);
      await expect(article.locator("table").first()).toBeVisible();
      await expect(article.locator("pre code").first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await testInfo.attach(`docs-shell-${width}`, {
        body: await page.screenshot(),
        contentType: "image/png",
      });

      if (width === 375) {
        const drawer = page.locator(".navbar-sidebar");
        await page.getByRole("button", { name: /toggle navigation bar/i }).click();
        const close = drawer.getByRole("button", { name: /close navigation bar/i });
        await expect(close).toBeInViewport();
        await expect(drawer.getByRole("link").first()).toBeInViewport();
        await close.click();
        await expect(drawer).not.toBeInViewport();
        await expect(article.getByRole("heading", { level: 1 })).toBeInViewport();
      }

      const pageOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect
        .soft(pageOverflow, `horizontal page overflow in pixels at ${width}px`)
        .toBeLessThanOrEqual(1);
      const problems = await article.locator("table, pre, svg.flowchart").evaluateAll((blocks) => {
        const errors: string[] = [];
        for (const block of blocks) {
          const bounds = block.getBoundingClientRect();
          let left = bounds.left;
          let right = Math.max(bounds.right, left + block.scrollWidth);
          for (let el: Element | null = block; el; el = el.parentElement) {
            const rect = el.getBoundingClientRect();
            const start = rect.left + el.clientLeft;
            const end = start + el.clientWidth;
            const overflow = getComputedStyle(el).overflowX;
            if (left < start - 1 || right > end + 1) {
              if (/^(auto|scroll)$/.test(overflow) && el.scrollWidth > el.clientWidth) {
                // A left-to-right scroller reaches nothing before its start edge, so a block that
                // starts there is cut off whichever way the reader scrolls. Measured from the
                // scroll origin, since the wrapper may already be scrolled.
                if (left + el.scrollLeft < start - 1) {
                  errors.push(block.tagName + " starts before the left edge of " + el.tagName);
                  break;
                }
                const previous = el.scrollLeft;
                el.scrollLeft = el.scrollWidth;
                if (el.scrollLeft < 1)
                  errors.push(block.tagName + " cannot scroll inside " + el.tagName);
                el.scrollLeft = previous;
                left = start;
                right = end;
              } else if (/^(clip|hidden)$/.test(overflow) || el.matches("article")) {
                errors.push(block.tagName + " exceeds " + el.tagName + " without local scrolling");
                break;
              }
            }
            if (el.matches("article")) break;
          }
        }
        return errors;
      });
      expect.soft(problems, `local scrolling at ${width}px`).toEqual([]);
    });
  }
});

test("DOCS-005 A keyboard reader sees focus through the header, sidebar and article and can skip navigation", async ({
  qa,
}) => {
  const page = await openDocs(qa, "/community/how-it-works");
  const sections: string[] = [];
  const visited = new Set<number>();
  await page.keyboard.press("Tab");
  while (!sections.includes("article")) {
    const focused = await page.evaluateHandle(() => document.activeElement as HTMLElement);
    const stop = await focused.evaluate((el) => {
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return {
        index: Array.from(document.querySelectorAll("*")).indexOf(el),
        name: (el.getAttribute("aria-label") ?? el.textContent ?? el.tagName).trim().slice(0, 80),
        section: el.closest("nav.navbar")
          ? "header"
          : el.closest("aside")
            ? "sidebar"
            : el.closest("article")
              ? "article"
              : "",
        visible:
          rect.width > 0 &&
          rect.height > 0 &&
          rect.top < innerHeight &&
          rect.bottom > 0 &&
          rect.right > 0 &&
          rect.left < innerWidth &&
          el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }),
        outline: style.outline,
        hasOutline:
          style.outlineStyle !== "none" &&
          parseFloat(style.outlineWidth) > 0 &&
          style.outlineColor !== "rgba(0, 0, 0, 0)",
        shadow: style.boxShadow,
      };
    });
    expect(visited.has(stop.index), "Tab reaches the article before revisiting a control").toBe(
      false
    );
    visited.add(stop.index);
    // Tab normally, then read the same control after focus has left it.
    await page.keyboard.press("Tab");
    const resting = await focused.evaluate((el) => {
      const style = getComputedStyle(el);
      return { outline: style.outline, shadow: style.boxShadow };
    });
    await focused.dispose();
    const focusRing =
      (stop.hasOutline && stop.outline !== resting.outline) ||
      (stop.shadow !== "none" && stop.shadow !== resting.shadow);
    expect(stop.visible && focusRing, "visible keyboard focus on " + stop.name).toBe(true);
    if (stop.section && !sections.includes(stop.section)) sections.push(stop.section);
  }
  expect(sections).toEqual(["header", "sidebar", "article"]);
  const fresh = await openDocs(qa, "/community/how-it-works");
  const skip = fresh.getByRole("link", { name: /skip to (main )?content/i });
  // How It Works uses the classic docs layout, which provides the catalog's optional skip link.
  await expect(skip).toBeAttached();
  await fresh.keyboard.press("Tab");
  await expect(skip).toBeFocused();
  await fresh.keyboard.press("Enter");
  const contentFocus = fresh.locator("main:focus, main :focus");
  if (!(await contentFocus.count())) await fresh.keyboard.press("Tab");
  await expect(contentFocus).toHaveCount(1);
});

async function textContrasts(page: Page, kind: "diagram" | "code") {
  return page.evaluate((kind) => {
    const root = document.querySelector(
      kind === "diagram" ? "article svg.flowchart" : "article pre"
    );
    if (!root) throw new Error("The rendered diagram or code block is missing.");
    function luminance(color: string) {
      const rgb = /^rgb\(\s*(\d+),\s*(\d+),\s*(\d+)\s*\)$/.exec(color);
      if (!rgb) throw new Error("Cannot measure the rendered color " + color);
      const [r, g, b] = rgb.slice(1).map((value) => {
        const channel = Number(value) / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    return Array.from(
      root.querySelectorAll(kind === "diagram" ? "g.node .nodeLabel p" : "code .token")
    )
      .filter((el) => el.textContent?.trim())
      .map((el) => {
        const style = getComputedStyle(el);
        const box = el.getBoundingClientRect();
        const background =
          kind === "diagram"
            ? getComputedStyle(el.closest("g.node")!.querySelector(".label-container")!).fill
            : getComputedStyle(root).backgroundColor;
        const levels = [luminance(style.color), luminance(background)].sort((a, b) => a - b);
        return {
          text: el.textContent!.trim().slice(0, 45),
          foreground: style.color,
          background,
          visible:
            box.width > 0 &&
            box.height > 0 &&
            el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }),
          ratio: (levels[1] + 0.05) / (levels[0] + 0.05),
        };
      });
  }, kind);
}

test("DOCS-006 Mermaid labels and highlighted code are legible in light and dark mode", async ({
  qa,
}) => {
  const page = await openDocs(qa, "/community/how-it-works");
  const backgrounds = new Map<string, string>();
  for (const theme of ["light", "dark"]) {
    const toggle = page.getByRole("button", { name: /switch between dark and light mode/i });
    for (
      let i = 0;
      i < 3 && !(await toggle.getAttribute("aria-label"))?.includes("currently " + theme + " mode");
      i++
    )
      await toggle.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    for (const kind of ["diagram", "code"] as const) {
      await page.goto(
        docs + (kind === "diagram" ? "/community/how-it-works" : "/builders/getting-started")
      );
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      const content = page
        .locator(
          kind === "diagram" ? "article svg.flowchart .nodeLabel p" : "article pre code .token"
        )
        .first();
      await content.scrollIntoViewIfNeeded();
      await expect(content).toBeVisible(loaded);
      if (backgrounds.has(kind))
        await expect
          .poll(async () => (await textContrasts(page, kind))[0]?.background)
          .not.toBe(backgrounds.get(kind));
      const samples = await textContrasts(page, kind);
      expect(samples.length).toBeGreaterThan(0);
      for (const sample of samples) {
        expect(sample.visible, theme + " " + kind + ": " + sample.text).toBe(true);
        expect(
          sample.ratio,
          theme +
            " " +
            kind +
            " contrast for " +
            sample.text +
            " (" +
            sample.foreground +
            " on " +
            sample.background +
            ")"
        ).toBeGreaterThanOrEqual(4.5);
      }
      backgrounds.set(kind, samples[0].background);
    }
  }
});
