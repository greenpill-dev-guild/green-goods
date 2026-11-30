// Lane A Docs cases (QA catalog tab "Docs", tag guide-truth), read-only and signed out. Each guide page on the
// public docs site is read beside the product the run targets:
// - every label the page names in bold (its buttons, tabs, fields and messages) must ship in the deployed App or
//   Hub, with the same capitals; a label that is missing, or ships only in other capitals, is drift and is listed
//   with the page path;
// - every image on the page must load.
// What it does not judge: whether each screenshot still shows the current screen (its pixels are not compared), and
// the order of the steps. The docs site follows production, so production runs are the ones the catalog asks for
// (requiresProduction); a beta run shows the drift the next release will bring.
import type { Page } from "@playwright/test";
import { expect, type QaCase, test } from "./qa-test";

const DOCS = "https://docs.greengoods.app";

interface Guide {
  id: string;
  name: string;
  path: string;
  /** Labels the page names that no web surface shows, with the reason; they are listed, not judged. */
  elsewhere?: Record<string, string>;
}

const GUIDES: Guide[] = [
  { id: "DOCS-014", name: "Join a Garden", path: "/community/gardener-guide/joining-a-garden" },
  { id: "DOCS-015", name: "Submit Work", path: "/community/gardener-guide/uploading-your-work" },
  {
    id: "DOCS-016",
    name: "Recover Unsent Work",
    path: "/community/gardener-guide/recovery-and-sync",
  },
  {
    id: "DOCS-017",
    name: "Track Your Work",
    path: "/community/gardener-guide/track-status-and-attestations",
  },
  { id: "DOCS-018", name: "Create a Garden", path: "/community/steward-guide/creating-a-garden" },
  { id: "DOCS-019", name: "Manage Actions", path: "/community/steward-guide/managing-actions" },
  {
    id: "DOCS-020",
    name: "Make an Assessment",
    path: "/community/evaluator-guide/making-an-assessment",
  },
  {
    id: "DOCS-021",
    name: "Review Work",
    path: "/community/steward-guide/reviewing-work",
    elsewhere: {
      "Check and sign": "the Telegram bot's words",
      "Your review is recorded ✅": "the Telegram bot's words",
    },
  },
  {
    id: "DOCS-022",
    name: "Mint Impact Certificate",
    path: "/community/steward-guide/creating-impact-certificates",
  },
  {
    id: "DOCS-023",
    name: "Funding and Governance",
    path: "/community/steward-guide/funding-and-governance",
  },
];

/** Curly quotes and the ellipsis as one form, in page text and in script source alike. */
function normalize(text: string): string {
  return text
    .replace(/\\u201[89]|[‘’]/gi, "'")
    .replace(/\\u201[cd]|[“”]/gi, '"')
    .replace(/\\u2026|…/gi, "...")
    .replace(/\\'/g, "'");
}

/**
 * The labels a guide names: its bold text, less lead-ins. A bold phrase that opens a list item ("- **Name the
 * thing:** ...") is a lead-in; so is any bold sentence (ending in a full stop, question or exclamation mark) or one
 * longer than eight words. Where a lead-in repeats a label, the guide names that label inline too. A path such as
 * "Your Work → Pending" is two labels, and a trailing colon, comma or ellipsis is not part of a label. In a table
 * whose first header cell is blank, the first column holds row headings, not labels.
 */
function namedLabels(markdown: string): string[] {
  const labels = new Set<string>();
  let rowHeadings = false;
  let previous = "";
  for (const line of markdown.split("\n")) {
    const row = line.trimStart().startsWith("|");
    if (row && !previous.trimStart().startsWith("|")) rowHeadings = /^\s*\|\s*\|/.test(line);
    previous = line;
    const text = (row && rowHeadings ? line.replace(/^\s*\|[^|]*/, "") : line).replace(
      /^\s*(?:[-*+]|\d+\.)\s+\*\*[^*\n]+?\*\*/,
      ""
    );
    for (const [, raw] of text.matchAll(/\*\*([^*\n]+?)\*\*/g)) {
      for (const part of normalize(raw).split(/\s*→\s*/)) {
        const label = part
          .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
          .replace(/`/g, "")
          .trim()
          .replace(/\s*(:|,|\.\.\.)$/, "")
          .trim();
        if (!label || /[.!?]$/.test(label) || label.split(/\s+/).length > 8) continue;
        labels.add(label);
      }
    }
  }
  return [...labels];
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Whether a label ships: as written, only in other capitals, or not at all. A number may be a placeholder. */
function shipsAs(
  product: { text: string; lower: string },
  label: string
): "same" | "case" | "missing" {
  if (/\d/.test(label)) {
    const source = escapeRegExp(label).replace(/\d+/g, "(?:\\d+|#|\\{[^{}]*\\})");
    if (new RegExp(source).test(product.text)) return "same";
    return new RegExp(source, "i").test(product.text) ? "case" : "missing";
  }
  if (product.text.includes(label)) return "same";
  return product.lower.includes(label.toLowerCase()) ? "case" : "missing";
}

/**
 * Every script the deployed surface at `page`'s origin can load: its entry scripts, then each chunk they name, read
 * in the page itself (same origin, read-only GETs through the run's guard).
 */
async function shippedScripts(page: Page): Promise<{ files: number; text: string }> {
  return page.evaluate(async () => {
    const seen = new Map<string, string>();
    const queue: string[] = [];
    const add = (path: string) => {
      if (!seen.has(path) && !queue.includes(path)) queue.push(path);
    };
    const html = await (await fetch("/", { cache: "no-store" })).text();
    for (const [path] of html.matchAll(/\/assets\/[^"'\s]+\.js/g)) add(path);
    const chunk = /["'`](?:\.\/|\/assets\/|assets\/)([A-Za-z0-9_.@-]+\.js)["'`]/g;
    while (queue.length) {
      const batch = queue.splice(0, 12);
      for (const path of batch) seen.set(path, "");
      const bodies = await Promise.all(
        batch.map((path) =>
          fetch(path)
            .then((r) => (r.ok ? r.text() : ""))
            .catch(() => "")
        )
      );
      batch.forEach((path, i) => {
        seen.set(path, bodies[i]);
        for (const [, name] of bodies[i].matchAll(chunk)) add(`/assets/${name}`);
      });
    }
    return { files: seen.size, text: [...seen.values()].join("\n") };
  });
}

/** The strings the run's App and Hub ship, read once per run. */
let shipped: Promise<{ text: string; lower: string; note: string }> | undefined;

function productStrings(qa: QaCase): Promise<{ text: string; lower: string; note: string }> {
  shipped ??= (async () => {
    const site = await qa.openSite("/");
    const app = await shippedScripts(site);
    const hubPage = await qa.openHub("/");
    const hub = await shippedScripts(hubPage);
    expect(app.files, "the App's scripts could be read").toBeGreaterThan(10);
    expect(hub.files, "the Hub's scripts could be read").toBeGreaterThan(10);
    const text = normalize(`${app.text}\n${hub.text}`);
    return { text, lower: text.toLowerCase(), note: `App ${app.files} scripts, Hub ${hub.files}` };
  })().catch((error) => {
    shipped = undefined;
    throw error;
  });
  return shipped;
}

test.describe("guide truth", () => {
  test.use({ identity: "visitor" });

  for (const guide of GUIDES) {
    test(`${guide.id} ${guide.name} guide page walks true against the live product: its labels ship and its images load`, async ({
      qa,
    }) => {
      test.setTimeout(300_000);
      const product = await productStrings(qa);
      const page = await qa.browser.context.newPage();
      await page.goto(`${DOCS}${guide.path}`);
      await expect(page.getByText("Page Not Found"), `${guide.path} exists`).toHaveCount(0);
      await expect(page.locator("article h1").first(), `${guide.path} has its title`).toBeVisible({
        timeout: 30_000,
      });

      const markdown = await page.evaluate(async (path) => {
        const response = await fetch(`${path}.md`);
        return response.ok ? response.text() : "";
      }, guide.path);
      expect(markdown, `${guide.path}.md, the page's text, can be read`).not.toBe("");
      const labels = namedLabels(markdown);
      expect(labels.length, `${guide.path} names labels in bold`).toBeGreaterThan(0);

      const drift: string[] = [];
      const notJudged: string[] = [];
      for (const label of labels) {
        if (guide.elsewhere?.[label]) {
          notJudged.push(`${label} (${guide.elsewhere[label]})`);
          continue;
        }
        const found = shipsAs(product, label);
        if (found === "missing") drift.push(`${guide.path}: "${label}" is not in the live product`);
        if (found === "case") drift.push(`${guide.path}: "${label}" ships only in other capitals`);
      }

      const images = await page
        .locator("article img")
        .evaluateAll((nodes) =>
          nodes.map(
            (node) => (node as HTMLImageElement).currentSrc || (node as HTMLImageElement).src
          )
        );
      const broken = await page.evaluate(async (sources) => {
        const failed: string[] = [];
        for (const src of sources) {
          const response = await fetch(src).catch(() => null);
          const type = response?.headers.get("content-type") ?? "";
          if (!response?.ok || !type.startsWith("image/")) failed.push(new URL(src).pathname);
        }
        return failed;
      }, images);
      for (const src of broken) drift.push(`${guide.path}: image ${src} does not load`);

      test.info().annotations.push(
        { type: "product", description: product.note },
        { type: "labels checked", description: String(labels.length - notJudged.length) },
        {
          type: "images loaded",
          description: `${images.length - broken.length} of ${images.length}`,
        }
      );
      if (notJudged.length) {
        test.info().annotations.push({ type: "not judged", description: notJudged.join("; ") });
      }
      if (drift.length)
        test.info().annotations.push({ type: "drift", description: drift.join("; ") });
      expect(drift, `drift on ${guide.path}`).toEqual([]);
    });
  }
});
