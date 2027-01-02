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
// DOCS-040's steps need state on a signed-in device (work still on the phone, one upload that failed). That state
// lives only on a device, so its walk runs on injected device rows (tests/fixtures/qa-injection-device.ts,
// GREEN_GOODS_QA_INJECT=1); without them its labels and images are still judged, and its steps are Blocked.
// The walk stays offline, so it is a supporting check with its own name, QA-GUIDE-UNSENT-WORK: its receipt is
// never a DOCS-040 verdict, which needs a person to reconnect and upload.
import type { Locator, Page } from "@playwright/test";
import { activeInjection } from "../fixtures/qa-injection";
import {
  failedWork,
  onDevice,
  queuedWork,
  rememberActiveGarden,
  seedDevice,
} from "../fixtures/qa-injection-device";
import { qaAttestationUid } from "../fixtures/qa-injection-eas";
import { INJECTED_ASSESSMENT } from "./qa-scenarios-docs-membership";
import {
  blocked,
  expect,
  type Identity,
  identityAddress,
  profile,
  type QaCase,
  signInApp,
  signInHub,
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
  /** A guide whose steps are also followed in the product, signed in as this identity. */
  walk?: Identity;
}

const GUIDES: Guide[] = [
  {
    id: "DOCS-014",
    name: "Join a Garden",
    path: "/community/gardener-guide/joining-a-garden",
    elsewhere: { "Leave a garden": "the guide's own section heading" },
    walk: "gardener",
  },
  { id: "DOCS-015", name: "Submit Work", path: "/community/gardener-guide/uploading-your-work" },
  {
    id: "DOCS-040",
    name: "Recover Unsent Work",
    path: "/community/gardener-guide/recovery-and-sync",
    walk: "gardener",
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
    walk: "steward",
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
    id: "DOCS-036",
    name: "Manage Garden Funding",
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

/** A number in a label may ship as a digit, a placeholder, or the "#" of any branch of a plural message. */
const SHIPPED_NUMBER =
  "(?:\\d+|#|\\{[^{}]*\\}|\\{\\w+, plural, (?:[^{}]*\\{[^{}]*\\})*?[^{}]*\\{#)";

/** Whether a label ships: as written, only in other capitals, or not at all. */
function shipsAs(
  product: { text: string; lower: string },
  label: string
): "same" | "case" | "missing" {
  if (/\d/.test(label)) {
    const source = escapeRegExp(label).replace(/\d+/g, () => SHIPPED_NUMBER);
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

/**
 * The guide's drift against the live product: labels it names in bold that do not ship (or ship only in
 * other capitals), and images that do not load. Records what was checked on the test.
 */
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
  await page.close();

  test
    .info()
    .annotations.push(
      { type: "product", description: product.note },
      { type: "labels checked", description: String(labels.length - notJudged.length) },
      { type: "images loaded", description: `${images.length - broken.length} of ${images.length}` }
    );
  if (notJudged.length) {
    test.info().annotations.push({ type: "not judged", description: notJudged.join("; ") });
  }
  return drift;
}

/** Lists the drift on the test and fails the case when there is any. */
function judge(path: string, drift: string[]): void {
  if (drift.length) test.info().annotations.push({ type: "drift", description: drift.join("; ") });
  expect(drift, `drift on ${path}`).toEqual([]);
}

/** A step the walk leaves out because it would write, recorded by name instead of judged. */
function notRun(step: string, reason: string): void {
  test.info().annotations.push({ type: "blocked step", description: `${step}: ${reason}` });
}

test.describe("guide truth", () => {
  test.use({ identity: "visitor" });

  for (const guide of GUIDES.filter((entry) => !entry.walk)) {
    test(`${guide.id} ${guide.name} guide page walks true against the live product: its labels ship and its images load`, async ({
      qa,
    }) => {
      test.setTimeout(300_000);
      judge(guide.path, await guideDrift(qa, guide));
    });
  }
});

/** Today in the page's own calendar, as the date picker names its days. */
const pageToday = (page: Page) =>
  page.evaluate(() => {
    const d = new Date();
    return [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, "0"),
      String(d.getDate()).padStart(2, "0"),
    ].join("-");
  });

/**
 * DOCS-020's steps in the Hub: Review, Create Assessment, the four steps of the form up to Submit
 * Assessment (not pressed), then the recorded assessment on Review's Assessments tab.
 */
async function walkAssessment(qa: QaCase, path: string, drift: string[]): Promise<void> {
  if (!profile.gardenAddress) blocked("Needs the designated QA garden.");
  const garden = profile.gardenAddress;
  const hub = await qa.openHub("/");
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  hub.on("dialog", (dialog) => void dialog.accept().catch(() => undefined));

  // 1. Open the form.
  const review = new URL("/review", profile.hubOrigin);
  review.searchParams.set("gardenId", garden);
  await hub.goto(review.href);
  const create = hub.getByRole("button", { name: "Create Assessment", exact: true });
  const createLink = hub.getByRole("link", { name: "Create Assessment", exact: true });
  await expect(
    create.or(createLink).first(),
    `${path} step 1: Review offers Create Assessment`
  ).toBeVisible({ timeout: 45_000 });
  await create.or(createLink).first().click();
  const form = hub.getByRole("dialog", { name: "Create Assessment", exact: true });
  await expect(form).toBeVisible({ timeout: 30_000 });
  for (const step of [
    "Domain & Context",
    "Challenge & Goals",
    "Actions & Reporting Period",
    "Review",
  ])
    if (!(await form.getByText(step, { exact: true }).count()))
      drift.push(`${path}: the form names no "${step}" step`);

  // 2. Domain & Context: only the garden's areas, none chosen for the person.
  const domains = form.getByRole("radiogroup", { name: "Domain", exact: true });
  const denied = form.getByText("You don't have permission to access this area.", { exact: true });
  await expect(denied.or(domains).first()).toBeVisible({ timeout: 30_000 });
  if (await denied.isVisible()) blocked("The QA steward needs assessment rights in the QA garden.");
  const choices = domains.getByRole("radio").filter({ visible: true });
  if (!(await choices.count())) blocked("Needs an assessable domain on the QA garden.");
  if (await domains.getByRole("radio", { checked: true }).count())
    drift.push(`${path} step 2: an area of work is chosen before the person picks one`);
  await choices.first().click();
  await expect(form.getByText("Assessment Context", { exact: true })).toBeVisible();
  await form.getByRole("textbox", { name: /^Title\b/i }).fill("QA guide walk, not submitted");
  await form.getByRole("textbox", { name: /^Location\b/i }).fill("QA garden");
  await form
    .getByRole("textbox", { name: /^Description\b/i })
    .fill("A read-only walk of the Make an Assessment guide.");
  const next = form.getByRole("button", { name: "Next", exact: true });
  await next.click();

  // 3. Challenge & Goals: the challenge, one outcome with metric and target, the four choices.
  await form.getByRole("textbox", { name: /^The challenge\b/i }).fill("Dry soil in the east beds.");
  await expect(form.getByText("What You'll Measure", { exact: true })).toBeVisible();
  await form.getByRole("textbox", { name: /^Outcome\b/i }).fill("Soil moisture");
  const metric = form.getByRole("combobox", { name: /^Metric\b/i });
  const option = metric.locator('option:not([disabled]):not([value=""])').first();
  await expect(option).toBeAttached();
  await metric.selectOption({ value: (await option.getAttribute("value"))! });
  await form.getByRole("spinbutton", { name: /^Target\b/i }).fill("2");
  await expect(form.getByRole("button", { name: "Add Outcome", exact: true })).toBeVisible();
  const predictability = form.getByRole("radiogroup", {
    name: "How Predictable Is This Work?",
    exact: true,
  });
  for (const choice of ["Clear", "Complicated", "Complex", "Chaotic"])
    if (!(await predictability.getByRole("radio", { name: `Cynefin phase: ${choice}` }).count()))
      drift.push(`${path} step 3: "${choice}" is not offered under How Predictable Is This Work?`);
  const predictabilityLeftEmpty = !(await predictability
    .getByRole("radio", { checked: true })
    .count());
  await next.click();

  // 4. Actions & Reporting Period: the chosen area's actions, then the period.
  await expect(form.getByText("Which Actions Count", { exact: true })).toBeVisible();
  if (await form.getByText(/^No actions registered for /).isVisible())
    blocked("Needs an assessable domain with actions on the QA garden.");
  await expect(form.getByText(/^0 of [1-9]\d* actions selected$/)).toBeVisible();
  await expect(form.getByText("Reporting Period", { exact: true })).toBeVisible();
  const today = await pageToday(hub);
  for (const field of ["reportingPeriodStart", "reportingPeriodEnd"]) {
    await form.locator("#" + field).click();
    const calendar = hub.locator('[data-component="DatePickerPopover"]');
    await calendar.locator('[data-day="' + today + '"] button').click();
    await expect(calendar).toBeHidden();
  }
  await next.click();

  // 5. Review: empty answers read Not provided, each section can be edited, Submit is offered.
  const reviewStep = form.getByTestId("assessment-review");
  await expect(reviewStep).toBeVisible();
  if (predictabilityLeftEmpty && !(await reviewStep.getByText("Not provided").count()))
    drift.push(`${path} step 5: an answer left empty does not read "Not provided"`);
  if ((await reviewStep.getByRole("button", { name: /^Edit / }).count()) < 3)
    drift.push(`${path} step 5: not every section offers Edit`);
  await expect(form.getByRole("button", { name: "Submit Assessment", exact: true })).toBeEnabled();
  notRun("Submit Assessment", "recording an assessment is a write, outside the read-only run");

  // How you know it worked: the assessment on Review's Assessments tab, with its record.
  const assessments = new URL("/review/assess", profile.hubOrigin);
  assessments.searchParams.set("gardenId", garden);
  await hub.goto(assessments.href);
  const rows = hub.locator("ul.review-workbench-grid > li");
  const empty = hub.getByText("No assessments yet", { exact: true });
  await expect(rows.first().or(empty).first()).toBeVisible({ timeout: 45_000 });
  if (await empty.isVisible()) blocked("Needs a recorded assessment in the QA garden to compare.");
  const injected = Boolean(activeInjection());
  const row: Locator = injected
    ? rows.filter({ hasText: INJECTED_ASSESSMENT.title })
    : rows.first();
  await expect(row, `${path}: the recorded assessment is listed`).toBeVisible({ timeout: 45_000 });
  const listed = await row.innerText();
  if (!/Solar|Agroforestry|Education|Waste/.test(listed))
    drift.push(`${path}: the Assessments tab row names no area of work`);
  if (injected && !(/Agroforestry/.test(listed) && /2026/.test(listed)))
    drift.push(`${path}: the row does not show the assessment's area and reporting period`);
  await row.getByRole("button").first().click();
  const recorded = hub.getByText("Recorded", { exact: true });
  await expect(recorded, `${path}: the record shows the date it was recorded`).toBeVisible();
  const explorer = hub.getByRole("link", { name: "View Assessment on EAS Explorer" });
  await expect(explorer).toBeVisible();
  if (injected)
    expect((await explorer.getAttribute("href"))?.toLowerCase()).toContain(
      qaAttestationUid("DOCS-020 documented assessment").toLowerCase()
    );
}

/** Each Explore card's text, which starts with its tag: Member, Open, Waiting…, or none. */
const cardTexts = (cards: Locator) =>
  cards.evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).innerText.trim()));
const TAGGED = /^(Member|Open|Waiting)/;

/**
 * DOCS-014's steps in the App, as the QA gardener: Your Gardens and Explore Gardens, an
 * invitation-only garden's Ask to Join sheet, the Open gardens filter and an open garden's Join
 * Garden sheet (each closed, never sent), a garden they belong to, then Profile's Account ID and
 * My gardens.
 */
async function walkJoin(qa: QaCase, path: string, drift: string[]): Promise<void> {
  const own = profile.gardenName;
  if (!own || !profile.gardenAddress) blocked("Needs the designated QA garden.");
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);

  // 1. Find the garden: Home names the QA garden; its name opens Your Gardens, then Explore.
  const chip = app.locator('[data-component="GardenChip"]').first();
  await expect(chip, `${path} step 1: Home names the gardener's garden`).toBeVisible({
    timeout: 45_000,
  });
  await chip.click();
  const switcher = app.getByRole("dialog").filter({ hasText: "Your Gardens" });
  await expect(switcher).toBeVisible({ timeout: 15_000 });
  if (!(await switcher.getByText(own, { exact: true }).count()))
    drift.push(`${path}: a garden the gardener belongs to is not under Your Gardens`);
  await switcher.getByRole("button", { name: /Explore Gardens/ }).click();
  await expect(app.getByRole("heading", { name: "Explore Gardens", exact: true })).toBeVisible({
    timeout: 30_000,
  });
  const cards = app.getByTestId("garden-card");
  await expect(cards.first()).toBeVisible({ timeout: 30_000 });

  // 2b. Ask to Join: an invitation-only garden the gardener is not in.
  const invitationOnly = (await cardTexts(cards)).findIndex((text) => !TAGGED.test(text));
  if (invitationOnly < 0) blocked("Needs an invitation-only garden the QA gardener is not in.");
  await cards.nth(invitationOnly).click();
  await expect(app).toHaveURL(/\/home\/0x[0-9a-fA-F]{40}/, { timeout: 30_000 });
  const header = app.getByTestId("garden-header").filter({ visible: true });
  const ask = header.getByRole("button", { name: "Ask to Join", exact: true });
  const join = header.getByRole("button", { name: "Join Garden", exact: true });
  await expect(ask, `${path} step 2: an invitation-only garden offers Ask to Join`).toBeVisible({
    timeout: 45_000,
  });
  await ask.click();
  const request = app.getByRole("dialog").filter({ hasText: "Ask to Join" });
  await expect(request).toBeVisible();
  await expect(request.getByRole("textbox", { name: /^Note/ })).toBeVisible();
  if (await request.getByRole("textbox", { name: /^Display name/ }).count())
    drift.push(
      `${path} step 2: Ask to Join asks for a Display name, which the guide does not mention`
    );
  await expect(request.getByRole("button", { name: "Ask to Join", exact: true })).toBeVisible();
  await expect(request.getByRole("button", { name: "Check Status", exact: true })).toBeVisible();
  await app.keyboard.press("Escape");
  await expect(request).toBeHidden();
  notRun("Ask to Join, sent", "a request is a signed write to the join-request service");
  notRun(
    "Check Status, Waiting for a steward and Withdraw",
    "reading a request's status needs a signature and a request already sent"
  );
  notRun("Welcome to the garden", "a steward's welcome is another account's write");

  // 1b and 2a. Open gardens, then Join Garden on one the gardener is not in.
  await app.goto(new URL("/home/explore", profile.appOrigin).href);
  await expect(cards.first()).toBeVisible({ timeout: 30_000 });
  await app.getByRole("button", { name: "Filters", exact: true }).click();
  const filters = app.getByRole("dialog", { name: "Filter Gardens" });
  await expect(filters).toBeVisible();
  await filters.getByRole("button", { name: /^Open gardens \(\d+\)/ }).click();
  await filters.getByRole("button", { name: /close/i }).click();
  await expect(filters).toBeHidden();
  await expect
    .poll(async () => (await cardTexts(cards)).every((text) => /^(Member|Open)/.test(text)), {
      message: `${path} step 1: Open gardens lists only gardens anyone can join`,
    })
    .toBe(true);
  const open = (await cardTexts(cards)).findIndex((text) => text.startsWith("Open"));
  if (open < 0) blocked("Needs an open garden the QA gardener is not in.");
  await cards.nth(open).click();
  await expect(app).toHaveURL(/\/home\/0x[0-9a-fA-F]{40}/, { timeout: 30_000 });
  const name = (await header.getByRole("heading", { level: 1 }).innerText()).trim();
  await expect(join, `${path} step 2: an open garden offers Join Garden`).toBeVisible({
    timeout: 45_000,
  });
  await join.click();
  const sheet = app.getByRole("dialog", { name: "Join Garden", exact: true });
  await expect(sheet).toContainText(
    `You'll join ${name} as a gardener and can submit work right away.`
  );
  await expect(sheet.getByRole("button", { name: "Join", exact: true })).toBeVisible();
  await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(sheet).toBeHidden();
  notRun("Join, and Successfully joined garden", "joining is a transaction");

  // 2c. Neither: a garden the gardener already belongs to offers no way in.
  await app.goto(new URL("/home/" + profile.gardenAddress, profile.appOrigin).href);
  await expect(header.getByRole("heading", { name: own, exact: true })).toBeVisible({
    timeout: 45_000,
  });
  await expect(ask.or(join)).toHaveCount(0);

  // The Account ID to send a steward, and My gardens.
  await app.goto(new URL("/home/profile", profile.appOrigin).href);
  const accountId = app.getByText("Account ID", { exact: true });
  await expect(accountId, `${path}: Profile's Account tab shows the Account ID`).toBeVisible({
    timeout: 30_000,
  });
  // The copy button reads the address, then Copy.
  await expect(app.getByRole("button", { name: /\bCopy$/ }).first()).toBeVisible();
  await expect(app.getByText("My gardens", { exact: true }).first()).toBeVisible();
  if (!(await app.getByText(own, { exact: true }).count()))
    drift.push(`${path}: a garden the gardener belongs to is not in My gardens`);
}

const WAITING_TITLE = "SYNTHETIC QA ONLY - DOCS-040 saved work";
const FAILED_TITLE = "SYNTHETIC QA ONLY - DOCS-040 failed upload";

/** The labels the guide says an item in Your Work → Pending can carry. */
const PENDING_LABELS = [
  "Draft",
  "To upload",
  "Checking",
  "Can't upload",
  "Didn't send",
  "In review",
];

/**
 * DOCS-040's steps on a device that holds unsent Work: work saved and not uploaded, and one upload
 * that failed after its five tries. Step 1 reads Your Work → Pending and each item's label; step 3
 * opens the failed item, reads its notice and its bar, and takes Discard as far as Keep, then
 * through. Nothing here sends: Upload all, Upload now and Try Again are read, never pressed, and
 * Discard only removes the item from this device. A person walks the rest of DOCS-040: reconnecting,
 * reading that the saved Work still waits, and sending it. The run lists that as a step not run.
 *
 * The device is offline from before the rows are written to the end, as the guide allows ("Looking
 * at what is waiting works offline"). Online, the App prepares saved work in the background, and a
 * production build asks the agent to sign an upload for it, which this read-only run must refuse.
 */
async function walkUnsentWork(qa: QaCase, path: string, drift: string[]): Promise<void> {
  const garden = profile.gardenAddress;
  const chainId = profile.chainId;
  const gardener = identityAddress("gardener");
  if (!garden || !chainId || !gardener)
    throw new Error("The private profile must name the QA gardener, garden and chain.");
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  if (!activeInjection()) {
    const reason =
      "Following the steps needs unsent Work on this device, including a failed upload; a fresh browser holds none (run with injected state).";
    // Drift found without the walk is still drift; otherwise the steps were not judged.
    if (!drift.length) blocked(reason);
    notRun("steps 1 and 3", reason);
    return;
  }
  notRun(
    "DOCS-040's reconnect and manual upload",
    "this walk stays offline and sends nothing, so a person must check that saved Work still waits after reconnecting and goes only with Upload all or Upload now"
  );
  const off = (step: string, what: string) => drift.push(`${path}: ${step}: ${what}`);

  const home = new URL("/home", app.url()).href;
  // Offline, the App's code comes from its service worker's precache, which is complete once the
  // worker is active and controls the page. Going offline sooner leaves screens it cannot load.
  const controlled = () => app.evaluate(() => Boolean(navigator.serviceWorker.controller));
  // Bounded, so a worker that never activates fails here by name instead of using the case's time.
  await expect
    .poll(
      () =>
        app.evaluate(() =>
          navigator.serviceWorker.getRegistration().then((found) => Boolean(found?.active))
        ),
      { message: "the App's service worker activates", timeout: 90_000 }
    )
    .toBe(true);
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
  if (!failedText.includes("Didn't send"))
    off(
      "step 1",
      `a failed upload is not labeled "Didn't send" (its row reads "${failedText.replace(FAILED_TITLE, "").trim()}")`
    );
  // Upload all needs a connection and an item ready to send, so offline it is read, not required.
  const sendAll = sheet.getByTestId("upload-all").or(sheet.getByTestId("prepare-uploads"));
  test.info().annotations.push({
    type: "Pending, send control (offline)",
    description: (await sendAll.count()) ? (await sendAll.first().innerText()).trim() : "none",
  });
  await test
    .info()
    .attach("DOCS-040 step 1, Your Work Pending (guide: client-work-recovery-rich.png)", {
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
  await test.info().attach("DOCS-040 step 3, the failed item", {
    body: await app.screenshot(),
    contentType: "image/png",
  });

  // Discard asks first: Keep leaves the item, Discard removes it from this device.
  await discard.click();
  // A destructive confirmation is announced as an alertdialog (ConfirmDialog).
  const confirm = app.getByRole("alertdialog").filter({ hasText: "Discard this work?" });
  await expect(confirm, 'Discard asks "Discard this work?"').toBeVisible({ timeout: 15_000 });
  await test.info().attach("DOCS-040 step 3, Discard this work? (guide: client-work-discard.png)", {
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
}

test.describe("guide walks", () => {
  const joining = GUIDES.find((guide) => guide.id === "DOCS-014")!;
  const unsent = GUIDES.find((guide) => guide.id === "DOCS-040")!;
  const assessment = GUIDES.find((guide) => guide.id === "DOCS-020")!;
  test.describe("as a gardener", () => {
    test.use({ identity: "gardener" });
    test(`${joining.id} ${joining.name} guide walks true: its labels ship, its images load and its steps follow the App`, async ({
      qa,
    }) => {
      test.setTimeout(300_000);
      const drift = await guideDrift(qa, joining);
      await walkJoin(qa, joining.path, drift);
      judge(joining.path, drift);
    });
    // Named as a supporting check, like those in docs-work-dashboard.spec.ts: a pass is not DOCS-040's.
    test(`QA-GUIDE-UNSENT-WORK DOCS-040 ${unsent.name} guide offline: its labels ship, its images load and its offline steps hold on a device with unsent work`, async ({
      qa,
    }) => {
      test.setTimeout(360_000);
      const drift = await guideDrift(qa, unsent);
      await walkUnsentWork(qa, unsent.path, drift);
      judge(unsent.path, drift);
    });
  });
  test.describe("as a steward", () => {
    test.use({ identity: "steward" });
    test(`${assessment.id} ${assessment.name} guide walks true: its labels ship, its images load and its steps follow the Hub`, async ({
      qa,
    }) => {
      test.setTimeout(300_000);
      const drift = await guideDrift(qa, assessment);
      await walkAssessment(qa, assessment.path, drift);
      judge(assessment.path, drift);
    });
  });
});
