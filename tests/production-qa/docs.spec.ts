// Lane A Docs cases (QA catalog tab "Docs", tag guide-truth), read-only and signed out. Each guide page on the
// public docs site is read beside the product the run targets:
// - every label the page names in bold (its buttons, tabs, fields and messages) must ship in the deployed App or
//   Hub, with the same capitals; a label that is missing, or ships only in other capitals, is drift and is listed
//   with the page path;
// - every image on the page must load.
// What it does not judge: whether each screenshot still shows the current screen (its pixels are not compared), and
// the order of the steps. The docs site follows production, so production runs are the ones the catalog asks for
// (requiresProduction); a beta run shows the drift the next release will bring.
//
// A guide whose steps need state on a signed-in device also walks those steps in the installed App as the QA
// gardener (DOCS-016: work still on the phone, one upload that failed). That state lives only on a device, so the
// walk runs on injected device rows (tests/fixtures/qa-injection-device.ts, GREEN_GOODS_QA_INJECT=1); without them
// the labels and images are still judged, and the case is Blocked on the steps it could not follow.
import type { Page } from "@playwright/test";
import { activeInjection } from "../fixtures/qa-injection";
import {
  failedWork,
  onDevice,
  queuedWork,
  rememberActiveGarden,
  seedDevice,
} from "../fixtures/qa-injection-device";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  type QaCase,
  signInApp,
  skipTermsWhenAsked,
  test,
} from "./qa-test";

const DOCS = "https://docs.greengoods.app";

interface Guide {
  id: string;
  name: string;
  path: string;
  /** Labels the page names that no web surface shows, with the reason; they are listed, not judged. */
  elsewhere?: Record<string, string>;
  /** Follows the guide's steps on a signed-in device and lists the drift it finds. */
  walk?: (qa: QaCase, guide: Guide) => Promise<Walk>;
}

/** What following a guide's steps found, or why they could not be followed. */
type Walk = { drift: string[] } | { notWalked: string };

const GUIDES: Guide[] = [
  { id: "DOCS-014", name: "Join a Garden", path: "/community/gardener-guide/joining-a-garden" },
  { id: "DOCS-015", name: "Submit Work", path: "/community/gardener-guide/uploading-your-work" },
  {
    id: "DOCS-016",
    name: "Recover Unsent Work",
    path: "/community/gardener-guide/recovery-and-sync",
    walk: walkUnsentWork,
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

/** Reads a guide page beside the live product and lists its drift: labels that do not ship, images that do not load. */
async function guideDrift(qa: QaCase, guide: Guide): Promise<string[]> {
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
      nodes.map((node) => (node as HTMLImageElement).currentSrc || (node as HTMLImageElement).src)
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
  await page.close();
  return drift;
}

function reportDrift(guide: Guide, drift: string[]): void {
  if (drift.length) test.info().annotations.push({ type: "drift", description: drift.join("; ") });
  expect(drift, `drift on ${guide.path}`).toEqual([]);
}

const WAITING_TITLE = "SYNTHETIC QA ONLY - DOCS-016 saved work";
const FAILED_TITLE = "SYNTHETIC QA ONLY - DOCS-016 failed upload";

/** The labels the guide says an item in Your Work → Pending can carry. */
const PENDING_LABELS = [
  "Draft",
  "To upload",
  "Checking",
  "Can't upload",
  "Didn't upload",
  "In review",
];

/**
 * DOCS-016's steps on a device that holds unsent Work: work saved and not uploaded, and one upload
 * that failed after its five tries. Step 1 reads Your Work → Pending and each item's label; step 3
 * opens the failed item, reads its notice and its bar, and takes Discard as far as Keep, then
 * through. Nothing here sends: Upload all, Upload now and Try Again are read, never pressed, and
 * Discard only removes the item from this device.
 *
 * The device is offline from before the rows are written to the end, as the guide allows ("Looking
 * at what is waiting works offline"). Online, the App prepares saved work in the background, and a
 * production build asks the agent to sign an upload for it, which this read-only run must refuse.
 */
async function walkUnsentWork(qa: QaCase, guide: Guide): Promise<Walk> {
  const garden = profile.gardenAddress;
  const chainId = profile.chainId;
  const gardener = identityAddress("gardener");
  if (!garden || !chainId || !gardener)
    throw new Error("The private profile must name the QA gardener, garden and chain.");
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  if (!activeInjection())
    return {
      notWalked:
        "Following the steps needs unsent Work on this device, including a failed upload; a fresh browser holds none (run with injected state).",
    };
  const drift: string[] = [];
  const off = (step: string, what: string) => drift.push(`${guide.path}: ${step}: ${what}`);

  const home = new URL("/home", app.url()).href;
  // Offline, the App's code comes from its service worker's precache, which is complete once the
  // worker is active and controls the page. Going offline sooner leaves screens it cannot load.
  const controlled = () => app.evaluate(() => Boolean(navigator.serviceWorker.controller));
  await app.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  if (!(await controlled())) await app.reload();
  await expect
    .poll(controlled, { message: "the App's service worker controls the page", timeout: 60_000 })
    .toBe(true);
  await app.context().setOffline(true);
  await rememberActiveGarden(app, {
    chainId,
    account: gardener,
    garden,
    description: "the QA garden remembered as the gardener's active garden",
  });
  const waiting = queuedWork({ account: gardener, chainId, garden, title: WAITING_TITLE });
  const failed = failedWork({ account: gardener, chainId, garden, title: FAILED_TITLE });
  await seedDevice(
    app,
    [waiting, failed],
    "work saved and not uploaded, and work whose upload failed after five tries"
  );
  // Home as a fresh tab opens it, offline, so the App reads the queue it now holds.
  await app.evaluate(() => sessionStorage.clear());
  await app.goto(home);

  // Step 1: Your Work shows a number, and Pending gives each item a label the guide names.
  const button = app.getByTestId("work-dashboard-button");
  await expect(button, "Home offers Your Work").toBeEnabled({ timeout: 45_000 });
  const badge = button.getByTestId("notification-badge");
  await expect(badge, "Your Work shows a number while work is on the phone").toBeVisible({
    timeout: 30_000,
  });
  if (Number((await badge.innerText()).trim()) < 2)
    off("step 1", `Your Work shows ${(await badge.innerText()).trim()} for two items on the phone`);
  await button.click();
  const sheet = app.getByRole("dialog", { name: "Your Work" });
  await expect(sheet, "Your Work opens").toBeVisible({ timeout: 30_000 });
  const pendingTab = sheet
    .getByRole("group", { name: "Work sections" })
    .getByRole("button", { name: "Pending" });
  await pendingTab.click();
  await expect(pendingTab).toHaveAttribute("aria-current", "true");
  const list = sheet.getByTestId("pending-list");
  await expect(list, "Pending lists the items on the phone").toBeVisible({ timeout: 30_000 });
  const row = (title: string) => list.locator("li").filter({ hasText: title });
  for (const title of [WAITING_TITLE, FAILED_TITLE])
    await expect(row(title), `Pending lists "${title}"`).toBeVisible({ timeout: 30_000 });
  for (const [title, item] of [
    [WAITING_TITLE, "the saved item"],
    [FAILED_TITLE, "the failed upload"],
  ] as const) {
    const text = await row(title).innerText();
    const label = PENDING_LABELS.find((candidate) => text.includes(candidate));
    test.info().annotations.push({
      type: `Pending, ${item}`,
      description: text.replace(/\s+/g, " ").replace(title, "").trim(),
    });
    // The guide names the failed upload's label itself, so that item is held to it below.
    if (title === FAILED_TITLE) continue;
    if (!label) off("step 1", `${item} carries none of the labels the guide lists`);
  }
  const failedText = (await row(FAILED_TITLE).innerText()).replace(/\s+/g, " ");
  if (!failedText.includes("Didn't upload"))
    off(
      "step 1",
      `a failed upload is not labeled "Didn't upload" (its row reads "${failedText.replace(FAILED_TITLE, "").trim()}")`
    );
  // Upload all needs a connection and an item ready to send, so offline it is read, not required.
  const sendAll = sheet.getByTestId("upload-all").or(sheet.getByTestId("prepare-uploads"));
  test.info().annotations.push({
    type: "Pending, send control (offline)",
    description: (await sendAll.count()) ? (await sendAll.first().innerText()).trim() : "none",
  });
  await test
    .info()
    .attach("DOCS-016 step 1, Your Work Pending (guide: client-work-recovery-rich.png)", {
      body: await app.screenshot(),
      contentType: "image/png",
    });

  // Step 3: the failed item's page says what happened, and its bar offers the guide's choices.
  await row(FAILED_TITLE).click();
  await expect(app, "the failed item opens its page").toHaveURL(/\/work\//, { timeout: 30_000 });
  const bar = app.getByTestId("work-upload-footer");
  await expect(bar, "the failed item's page has its bar").toBeVisible({ timeout: 30_000 });
  const discard = bar.getByTestId("work-discard");
  const uploadNow = bar.getByTestId("work-send-now");
  if (!(await uploadNow.isVisible())) off("step 3", "the failed item's bar offers no Upload now");
  else if ((await uploadNow.innerText()).trim() !== "Upload now")
    off(
      "step 3",
      `the failed item's bar offers "${(await uploadNow.innerText()).trim()}", not Upload now`
    );
  await expect(discard, "the failed item's bar offers Discard").toBeVisible();
  await expect(discard).toHaveText("Discard");
  test.info().annotations.push({
    type: "failed item, page",
    description: (await app.locator("main").innerText()).replace(/\s+/g, " ").slice(0, 400),
  });
  await test.info().attach("DOCS-016 step 3, the failed item", {
    body: await app.screenshot(),
    contentType: "image/png",
  });

  // Discard asks first: Keep leaves the item, Discard removes it from this device.
  await discard.click();
  // A destructive confirmation is announced as an alertdialog (ConfirmDialog).
  const confirm = app.getByRole("alertdialog").filter({ hasText: "Discard this work?" });
  await expect(confirm, 'Discard asks "Discard this work?"').toBeVisible({ timeout: 15_000 });
  await test.info().attach("DOCS-016 step 3, Discard this work? (guide: client-work-discard.png)", {
    body: await app.screenshot(),
    contentType: "image/png",
  });
  await confirm.getByRole("button", { name: "Keep", exact: true }).click();
  await expect(confirm, "Keep closes the question").toBeHidden();
  expect(await onDevice(app, failed), "Keep leaves the saved item on the phone").toBe(true);
  await discard.click();
  await expect(confirm).toBeVisible({ timeout: 15_000 });
  await confirm.getByRole("button", { name: "Discard", exact: true }).click();
  await expect
    .poll(() => onDevice(app, failed), { message: "Discard removes the item from the phone" })
    .toBe(false);
  expect(await onDevice(app, waiting), "the other saved item stays").toBe(true);
  return { drift };
}

test.describe("guide truth", () => {
  test.use({ identity: "visitor" });

  for (const guide of GUIDES.filter((candidate) => !candidate.walk)) {
    test(`${guide.id} ${guide.name} guide page walks true against the live product: its labels ship and its images load`, async ({
      qa,
    }) => {
      test.setTimeout(300_000);
      reportDrift(guide, await guideDrift(qa, guide));
    });
  }
});

test.describe("guide truth on a device", () => {
  test.use({ identity: "gardener" });

  for (const guide of GUIDES.filter((candidate) => candidate.walk)) {
    test(`${guide.id} ${guide.name} guide page walks true against the live product: its labels ship, its images load and its steps hold on a device`, async ({
      qa,
    }) => {
      test.setTimeout(360_000);
      const drift = await guideDrift(qa, guide);
      const walk = await guide.walk!(qa, guide);
      if ("notWalked" in walk) {
        // Drift found without the walk is still drift; otherwise the steps were not judged.
        if (!drift.length) blocked(walk.notWalked);
        test.info().annotations.push({ type: "steps not followed", description: walk.notWalked });
      } else drift.push(...walk.drift);
      reportDrift(guide, drift);
    });
  }
});
