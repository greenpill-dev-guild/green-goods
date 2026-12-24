import type { Locator, Page, Request } from "@playwright/test";
import { blocked, expect, test } from "./qa-test";

test.use({ identity: "visitor" });
const loadTime = { timeout: 45_000 };
const kinds = ["Assessment", "Submission", "Impact Certificate"];
const domains = ["Solar", "Agroforestry", "Education", "Waste"];

function impact(page: Page) {
  const ledger = page.locator("section[aria-labelledby=public-impact-ledger-title]");
  const cards = ledger.locator("button:has(h3)");
  const empty = ledger.getByText(/assessment evidence will appear here/i);
  const markers = page.locator("section[aria-labelledby=public-impact-proof-title] dl");
  const filters = ledger.getByRole("navigation", { name: /filter evidence/i });
  const pager = ledger.getByRole("navigation", { name: /ledger pagination/i });
  return { ledger, cards, empty, markers, filters, pager };
}

async function waitForLedger(page: Page) {
  const { cards, empty } = impact(page);
  await expect(cards.first().or(empty)).toBeVisible(loadTime);
}

test("PUB-006 Impact settles with readable metrics and evidence before and after refresh", async ({
  qa,
}) => {
  const page = await qa.openSite("/impact");
  async function check() {
    await waitForLedger(page);
    const { markers } = impact(page);
    for (const label of [
      /^(approved submissions|approved works)$/i,
      /^assessments$/i,
      /^garden members$/i,
    ]) {
      const term = markers.getByRole("term").filter({ hasText: label });
      await expect(term).toBeVisible();
      await expect(term.locator("+ dd")).toHaveText(
        /\d|not public yet|not available right now/i,
        loadTime
      );
    }
  }
  await check();
  await page.reload();
  await check();
});

function readCards(cards: Locator) {
  return cards.evaluateAll((nodes) =>
    nodes.map((node) => {
      const field = (selector: string) => node.querySelector(selector)?.textContent?.trim() ?? "";
      return {
        title: field("h3"),
        domain: field(":scope > p:first-of-type"),
        garden: field("h3 + p > span"),
        kind: field("span.italic"),
      };
    })
  );
}
type RecordCard = Awaited<ReturnType<typeof readCards>>[number];

test("PUB-047 Ledger filters, counts, pagination and reset agree with the public records", async ({
  qa,
}) => {
  const page = await qa.openSite("/impact");
  await waitForLedger(page);
  const { cards, pager, filters, ledger } = impact(page);
  const chip = (kind: string) =>
    filters.getByRole("button", { name: new RegExp("^" + kind + "\\s*\\d+", "i") });
  const firstPage = await readCards(cards);
  if (!firstPage.length)
    blocked("Needs public evidence in multiple kinds, domains and gardens, spanning two pages.");
  if (!(await pager.count())) {
    const shown = Number((await chip("All").textContent())?.match(/\d+/)?.[0]);
    expect(shown).toEqual(firstPage.length);
    blocked("Needs public evidence spanning at least two ledger pages.");
  }
  const previous = pager.getByRole("button", { name: /prev/i });
  const next = pager.getByRole("button", { name: /next/i });
  await expect(previous).toBeDisabled();
  const full: RecordCard[] = [...firstPage];
  const pageLabel = pager.locator("p");
  const pageCount = Number((await pageLabel.textContent())?.match(/of\s+(\d+)/i)?.[1]);
  expect(pageCount).toBeGreaterThan(1);
  for (let i = 2; i <= pageCount; i++) {
    await next.click();
    await expect(pageLabel).toHaveText(new RegExp(`page ${i} of ${pageCount}`, "i"));
    full.push(...(await readCards(cards)));
  }
  await expect(next).toBeDisabled();
  await previous.click();
  await expect(pageLabel).toHaveText(new RegExp(`page ${pageCount - 1} of ${pageCount}`, "i"));
  if (pageCount === 2) await next.click();

  const checkScope = async (scope: RecordCard[], selectedKind?: string) => {
    for (const kind of ["All", ...kinds]) {
      const count =
        kind === "All" ? scope.length : scope.filter((record) => record.kind === kind).length;
      await expect(chip(kind)).toHaveText(new RegExp("\\D" + count + "\\s*$"));
    }
    const filtered = selectedKind ? scope.filter((record) => record.kind === selectedKind) : scope;
    await expect.poll(() => readCards(cards)).toEqual(filtered.slice(0, firstPage.length));
    if (filtered.length > firstPage.length) {
      await expect(pageLabel).toHaveText(
        new RegExp(`page 1 of ${Math.ceil(filtered.length / firstPage.length)}`, "i")
      );
      await expect(previous).toBeDisabled();
    } else await expect(pager).toHaveCount(0);
  };
  const candidates = full.filter(
    (record) => kinds.includes(record.kind) && domains.includes(record.domain) && record.garden
  );
  const selected = candidates.find((row) => {
    const sameKind = full.filter((r) => r.kind === row.kind);
    const sameDomain = sameKind.filter((r) => r.domain === row.domain);
    return (
      sameKind.length < full.length &&
      sameDomain.length < sameKind.length &&
      sameDomain.some((r) => r.garden !== row.garden)
    );
  });
  if (!selected)
    blocked(
      "Needs two record kinds and a kind spanning domains with at least two gardens in one domain."
    );
  await chip(selected.kind).click();
  await checkScope(full, selected.kind);
  await filters.getByRole("button", { name: selected.domain, exact: true }).click();
  const domainRecords = full.filter((row) => row.domain === selected.domain);
  await checkScope(domainRecords, selected.kind);
  const garden = filters.getByRole("combobox", { name: "Garden" });
  await garden.click();
  const option = page.getByRole("option", { name: selected.garden, exact: true });
  await expect(option).toBeVisible();
  await option.press("Enter");
  await expect(garden).toContainText(selected.garden);
  const gardenRecords = domainRecords.filter((row) => row.garden === selected.garden);
  await checkScope(gardenRecords, selected.kind);
  const absentKind = kinds.find((kind) => !gardenRecords.some((row) => row.kind === kind));
  if (!absentKind)
    blocked("Needs an empty kind, domain and garden combination to exercise Reset Filters.");
  await chip(absentKind).click();
  await expect(cards).toHaveCount(0);
  await ledger.getByRole("button", { name: /reset filters/i }).click();
  await expect(garden).toContainText(/all gardens/i);
  await checkScope(full);
});

test("PUB-048 Evidence sources open and the confirmed citation copies the source URL", async ({
  qa,
}) => {
  const page = await qa.openSite("/impact");
  await waitForLedger(page);
  const { cards, filters } = impact(page);
  const chip = filters.getByRole("button", { name: /^(submission|assessment)\s*[1-9]/i }).first();
  if (!(await chip.count()))
    blocked("Needs an assessment or approved submission with a public attestation.");
  await chip.click();
  const card = cards.first();
  const title = await card.locator("h3").innerText();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: new URL(page.url()).origin,
  });
  await card.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: title, exact: true })).toBeVisible();
  const summary = dialog.locator("summary");
  if (await summary.count()) await summary.click();
  const link = dialog.getByRole("link", { name: /^open/i }).first();
  await expect(link).toBeVisible();
  const href = await link.getAttribute("href");
  expect(href).toMatch(/^https:\/\/[\w.-]+\.easscan\.org\/attestation\/view\/0x[\da-f]{64}$/i);
  const [popup] = await Promise.all([page.waitForEvent("popup"), link.click()]);
  await expect(popup).toHaveURL(href!, loadTime);
  await popup.close();
  await dialog.getByRole("button", { name: /cite this record/i }).click();
  await expect(dialog.getByRole("button", { name: /citation copied/i })).toBeVisible();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(href);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(card).toBeFocused();
});

test("PUB-054 Impact reports an unavailable source, unknown proof totals and a capped ledger", async ({
  qa,
}) => {
  const isAssessmentRead = (request: Request) =>
    request.method() === "POST" && /\bquery\s+Assessments\s*\(/.test(request.postData() ?? "");
  // The page's own reads that failed and the warnings it logged, so an unavailable figure names its cause.
  const problems: string[] = [];
  const readName = (request: Request) =>
    /\bquery\s+(\w+)/.exec(request.method() === "POST" ? (request.postData() ?? "") : "")?.[1];
  qa.browser.context.on("requestfailed", (request) => {
    const name = readName(request);
    if (name) problems.push(`${name}: ${request.failure()?.errorText ?? "failed"}`);
  });
  qa.browser.context.on("response", async (response) => {
    const name = readName(response.request());
    if (!name) return;
    const error = await response
      .json()
      .then((body) => body.errors?.[0]?.message as string | undefined)
      .catch(() => "unreadable body");
    if (error || !response.ok()) problems.push(`${name}: ${response.status()} ${error ?? ""}`);
  });
  qa.browser.context.on("console", (message) => {
    if (/usePublicStats|fetchListedApprovedWorks/.test(message.text()))
      problems.push(message.text().slice(0, 300));
  });
  const page = await qa.openSite("/impact");
  await waitForLedger(page);
  const { markers, ledger } = impact(page);
  const value = (label: RegExp) =>
    markers.getByRole("term").filter({ hasText: label }).locator("+ dd");
  const assessment = value(/^assessments$/i);
  const settled = () =>
    expect
      .poll(
        async () => {
          const text = await assessment.innerText();
          if (/\d|not public yet/i.test(text)) return "counted";
          const all = (await markers.locator("dd").allInnerTexts()).join(" / ");
          return `figures: ${all}; problems: ${problems.join("; ") || "none seen"}`;
        },
        { ...loadTime, message: "the assessments figure settles on a count" }
      )
      .toBe("counted");
  await expect(assessment).toHaveText(/\d|not public yet|not available right now/i, loadTime);
  // Impact does not retry a read whose connection dropped. That is not the outage this case is about,
  // so it starts again once and says so; any other cause, or a second drop, fails here.
  const dropped = problems.find((problem) => /: net::ERR_/.test(problem));
  if (dropped && /not available/i.test(await assessment.innerText())) {
    test
      .info()
      .annotations.push({ type: "dropped connection, reloaded once", description: dropped });
    await page.reload();
    await waitForLedger(page);
  }
  await settled();
  const figures = await markers.locator("dd").allTextContents();
  const total = (text: string) => Number(text.replaceAll(",", "").match(/\d+/)?.[0] ?? 0);
  // The garden count closes the strip as a sentence, and only when there is one to count.
  const across = page.getByText(/^across [\d,]+ gardens? with approved work/i);
  const gardens = (await across.count()) ? total(await across.innerText()) : 0;
  // Every figure counts public records except the people.
  const members = total(await value(/^garden members$/i).innerText());
  const recordTotal = figures.reduce((sum, figure) => sum + total(figure), 0) - members;
  const capNotice = ledger.getByText(/source limit reached/i);
  // Proof totals can establish that the notice is due even when the ledger omits it.
  // A single garden can also reach its certificate cap before the overall totals do.
  const large = gardens > 50 || recordTotal > 100 || (await capNotice.isVisible());
  if (large) {
    await expect(capNotice).toBeVisible();
    await expect(ledger.getByText(/most recent records.*deeper history/i)).toBeVisible();
  }

  let failedReads = 0;
  // Reject only the named GraphQL read in this visitor's browser. All other requests use the guard.
  await page.route("**/*", (route) => {
    const request = route.request();
    if (isAssessmentRead(request)) {
      failedReads++;
      return route.abort("failed");
    }
    return route.fallback();
  });
  await page.reload();
  await expect.poll(() => failedReads, loadTime).toBeGreaterThan(0);
  await expect(ledger.getByText(/showing the most recent evidence we could load/i)).toBeVisible(
    loadTime
  );
  await expect(assessment).toContainText(/not available right now/i, loadTime);
  await expect(assessment).not.toHaveText(/^\s*0\s*$/);
  if (!large)
    blocked(
      "Needs over 100 public evidence records, over 50 eligible gardens, or one garden with over 50 public certificates."
    );
});
