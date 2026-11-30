import type { Locator, Page, Request, Route } from "@playwright/test";
import { publicRehearsalCycles } from "../../packages/shared/src/config/public-record-visibility";
import {
  isGardenPubliclyReachable,
  UNNAMED_GARDEN_NAME,
} from "../../packages/shared/src/config/garden-visibility";
import { blocked, expect, profile, type QaCase, test } from "./qa-test";

test.use({ identity: "visitor" });

const missingGarden = "/gardens/qa-no-such-garden-record";
const waitForData = { timeout: 45_000 };

function qaGarden() {
  if (!profile.gardenAddress || !profile.gardenName || !profile.chainId) {
    blocked("The QA profile needs a garden address, name and chain.");
  }
  return {
    path: `/gardens/${profile.gardenAddress}`,
    name: profile.gardenName,
    address: profile.gardenAddress,
    chain: profile.chainId,
  };
}

function gardenQuery(request: Request) {
  return request.method() === "POST" && /\bquery\s+Gardens\b/.test(request.postData() ?? "");
}

function record(page: Page) {
  return page.locator('section[aria-labelledby="public-garden-detail-commitments"]');
}

async function openRecord(page: Page) {
  await page.goto(new URL(qaGarden().path, profile.appOrigin).href);
  await expect(
    page.getByRole("heading", { level: 1, name: qaGarden().name, exact: true })
  ).toBeVisible(waitForData);
}

// Discover the deployed indexer through the archive's ordinary read. The same browser guard
// inspects these independent GraphQL reads alongside the requests made by the page.
async function gardenReader(qa: QaCase) {
  const page = await qa.openSite("/");
  const [response] = await Promise.all([
    page.waitForResponse((r) => gardenQuery(r.request()), waitForData),
    page.goto(new URL("/gardens", profile.appOrigin).href),
  ]);
  expect(response.ok(), "the archive reached the garden indexer").toBe(true);
  return { page, endpoint: response.url(), archive: response };
}

async function readRows<T>(
  page: Page,
  endpoint: string,
  query: string,
  variables: Record<string, string | number | string[]>
): Promise<T[]> {
  return page.evaluate(
    async ({ endpoint, query, variables }) => {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query, variables }),
      });
      const result = await response.json();
      if (!response.ok || result.errors?.length || !Array.isArray(result.data?.rows)) {
        throw new Error("The indexer did not return the requested garden records.");
      }
      return result.data.rows;
    },
    { endpoint, query, variables }
  );
}

async function gardenPool(qa: QaCase) {
  const { page, endpoint } = await gardenReader(qa);
  const { address, chain } = qaGarden();
  const pools = await readRows<{ poolId: string }>(
    page,
    endpoint,
    `query QaGardenPool($chain: Int!, $garden: String!) {
      rows: CommitmentPool(where: {chainId: {_eq: $chain}, garden: {_eq: $garden}, registrationSeen: {_eq: true}}) { poolId }
    }`,
    { chain, garden: address }
  );
  if (!pools.length) blocked("The QA garden needs a registered pool.");
  expect(pools, "the garden resolves to one pool").toHaveLength(1);
  return { page, endpoint, poolId: pools[0].poolId, chain };
}

test("PUB-046 Support This Garden scrolls to and highlights that garden on Fund", async ({
  qa,
}) => {
  const page = await qa.openSite("/gardens");
  const card = page.locator('main a[href^="/gardens/"]').first();
  await expect(card).toBeVisible(waitForData);
  const name = (await card.getByRole("heading").innerText()).trim();
  const slug = (await card.getAttribute("href"))?.split("/").pop();
  expect(slug).toBeTruthy();
  await card.click();
  await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible(waitForData);
  await page.getByRole("link", { name: "Support This Garden", exact: true }).click();
  await expect(page).toHaveURL(
    (url) => url.pathname === "/fund" && url.searchParams.get("garden") === slug
  );
  const grid = page.getByTestId("public-fund-garden-grid");
  const row = grid
    .locator(":scope > div")
    .filter({ has: page.getByRole("heading", { name, exact: true }) });
  await expect(row).toHaveCount(1);
  await expect(row).toBeInViewport(waitForData);
  await expect(row).not.toHaveCSS("box-shadow", "none");
  await expect(row).toHaveClass(/\bring-2\b/);
});

test("PUB-013 An unknown garden URL shows a readable not-found page", async ({ qa }) => {
  const page = await qa.openSite(missingGarden);
  await expect(page.getByRole("heading", { name: "Garden not found", level: 1 })).toBeVisible(
    waitForData
  );
  await expect(page.getByRole("link", { name: "Browse Gardens", exact: true })).toHaveAttribute(
    "href",
    "/gardens"
  );
});

test("PUB-053 A failed garden read can be retried in place and differs from not-found", async ({
  qa,
}) => {
  const garden = qaGarden();
  const page = await qa.openSite("/");
  let interrupted = 0;
  const interrupt = async (route: Route) => {
    if (!gardenQuery(route.request())) return route.fallback();
    interrupted++;
    await route.abort("failed");
  };
  await page.route("**/*", interrupt);
  await page.goto(new URL(garden.path, profile.appOrigin).href);
  const url = page.url();
  const missing = page.getByRole("heading", { name: "Garden not found", level: 1 });
  await expect(
    page.getByRole("heading", { level: 1, name: "This garden could not be loaded" })
  ).toBeVisible(waitForData);
  expect(interrupted).toBeGreaterThan(0);
  await expect(missing).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Browse Gardens", exact: true })).toHaveAttribute(
    "href",
    "/gardens"
  );
  await page.unroute("**/*", interrupt);
  await page.getByRole("button", { name: "Try Again", exact: true }).click();
  await expect(page.getByRole("heading", { name: garden.name, level: 1, exact: true })).toBeVisible(
    waitForData
  );
  await expect(page).toHaveURL(url);
  await page.goto(new URL(missingGarden, profile.appOrigin).href);
  await expect(missing).toBeVisible(waitForData);
});

type Commitment = {
  id: string;
  direction: string;
  acceptanceSeen: boolean;
  unitLabel: string;
  targetUnits: string;
  approvedUnits: string;
  countedLifecycleStates: string[];
};

test("PUB-057 Public pool totals preserve the commitments' exact unit labels", async ({ qa }) => {
  const { page, endpoint, poolId, chain } = await gardenPool(qa);
  const commitments: Commitment[] = [];
  const excluded = new Set<string>();
  // The published record policy differs across releases. Capture the IDs this build omits
  // from this pool, then calculate each label's totals from the individual commitments.
  page.on("request", (request) => {
    if (!/\bquery\s+PublicPoolEligibleRecords\b/.test(request.postData() ?? "")) return;
    const { variables } = request.postDataJSON();
    if (String(variables.poolId) === poolId && variables.chainId === chain) {
      for (const id of variables.ids) excluded.add(id);
    }
  });
  let after = "";
  for (;;) {
    const rows = await readRows<Commitment>(
      page,
      endpoint,
      `query QaPoolUnits($chain: Int!, $pool: numeric!, $after: String!) {
      rows: Commitment(where: {chainId: {_eq: $chain}, poolId: {_eq: $pool}, creationSeen: {_eq: true}, id: {_gt: $after}},
        order_by: {id: asc}, limit: 100) {
        id direction acceptanceSeen unitLabel targetUnits approvedUnits countedLifecycleStates
      }
    }`,
      { chain, pool: poolId, after }
    );
    commitments.push(...rows);
    if (rows.length < 100) break;
    const next = rows[rows.length - 1].id;
    expect(next > after, "the commitment cursor advances").toBe(true);
    after = next;
  }
  if (new Set(commitments.map((c) => c.unitLabel)).size < 2) {
    blocked("The QA pool needs commitments with at least two different units.");
  }
  await openRecord(page);
  const section = record(page);
  await expect(
    section.getByText(/counts only for now|kept promises over|no promises have been made yet/i)
  ).toBeVisible(waitForData);
  const totals = new Map<string, { expected: bigint; fulfilled: bigint; approved: bigint }>();
  for (const c of commitments) {
    if (excluded.has(c.id)) continue;
    const sum = totals.get(c.unitLabel) ?? { expected: 0n, fulfilled: 0n, approved: 0n };
    if (c.acceptanceSeen || c.direction === "OFFER") sum.expected += BigInt(c.targetUnits);
    if (c.countedLifecycleStates.includes("FULFILLED")) sum.fulfilled += BigInt(c.targetUnits);
    sum.approved += BigInt(c.approvedUnits);
    totals.set(c.unitLabel, sum);
  }
  const required = [...totals].filter(([, s]) => s.expected || s.fulfilled || s.approved);
  if (required.length < 2)
    blocked("The QA pool needs published quantities in at least two different units.");
  // A label with no quantity may be omitted. Every displayed label must match its own records.
  const units = section.locator('dl[aria-label="Units by label"]:not(li dl)');
  await expect(units).toHaveCount(1, waitForData);
  const actual = await units.locator("dt").evaluateAll((terms) =>
    terms.map((dt) => ({
      label: dt.textContent ?? "",
      value: dt.nextElementSibling?.textContent,
    }))
  );
  const labels = actual.map((row) => row.label);
  expect(new Set(labels).size, "each unit label has a single all-time row").toBe(labels.length);
  for (const [label] of required) expect(labels).toContain(label);
  for (const row of actual) {
    const sum = totals.get(row.label);
    if (!sum) throw new Error("A unit label does not match any published commitment.");
    expect(row.value, row.label).toBe(
      `${sum.fulfilled.toLocaleString("en-US")} of ${sum.expected.toLocaleString("en-US")}`
    );
  }
});

type Cycle = { cycleId: string; state: string; metadataCID: string | null };
async function gardenCycles(qa: QaCase) {
  const { page, endpoint, poolId, chain } = await gardenPool(qa);
  const cycles: Cycle[] = [];
  let after = "0";
  for (;;) {
    const rows = await readRows<Cycle>(
      page,
      endpoint,
      `query QaGardenCycles($chain: Int!, $pool: numeric!, $after: numeric!) {
      rows: CommitmentCycle(where: {chainId: {_eq: $chain}, poolId: {_eq: $pool}, seedSeen: {_eq: true}, cycleId: {_gt: $after}},
        order_by: {cycleId: asc}, limit: 100) { cycleId state metadataCID }
    }`,
      { chain, pool: poolId, after }
    );
    cycles.push(...rows);
    if (rows.length < 100) break;
    const next = rows[rows.length - 1].cycleId;
    expect(BigInt(next)).toBeGreaterThan(BigInt(after));
    after = next;
  }
  return {
    page,
    cycles: cycles.filter(
      (c) =>
        !publicRehearsalCycles(chain, BigInt(poolId)).some((r) => String(r.cycleId) === c.cycleId)
    ),
  };
}

test("PUB-058 A canceled garden cycle stays out of open and finished records", async ({ qa }) => {
  const { page, cycles } = await gardenCycles(qa);
  const canceled = cycles.filter((c) => c.state === "CANCELLED");
  if (!canceled.length) blocked("The QA garden needs a canceled season or campaign.");
  const active = cycles.filter((c) => ["OPEN", "RECONCILED", "COMPOSTED"].includes(c.state));
  if (!active.length)
    blocked(
      "The QA garden needs a published cycle alongside its canceled cycle to verify the list loaded."
    );
  const nameOf = async (cycle: Cycle) => {
    const cid = cycle.metadataCID?.replace(/^ipfs:\/\//, "");
    if (!cid || !/^(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]+)$/i.test(cid)) return undefined;
    return page.evaluate(async (cid) => {
      const response = await fetch(`https://greengoods.mypinata.cloud/ipfs/${cid}`);
      if (!response.ok) throw new Error("The cycle name document could not be read.");
      const document = await response.json();
      return typeof document.name === "string"
        ? document.name.trim().replace(/\s+/g, " ")
        : undefined;
    }, cid);
  };
  const publicNames = new Set(await Promise.all(active.map(nameOf)));
  const names = (await Promise.all(canceled.map(nameOf))).filter(
    (name): name is string => !!name && !publicNames.has(name)
  );
  if (!names.length)
    blocked("The QA garden needs a canceled cycle with a name distinct from its published cycles.");
  await openRecord(page);
  const section = record(page);
  await expect(section.getByRole("listitem").first()).toBeVisible(waitForData);
  const more = section.getByRole("button", { name: "Show More Seasons" });
  for (;;) {
    for (const name of names) await expect(section.getByText(name, { exact: true })).toHaveCount(0);
    if (!(await more.isVisible())) break;
    const count = await section.getByRole("listitem").count();
    await more.click();
    await expect
      .poll(() => section.getByRole("listitem").count(), waitForData)
      .toBeGreaterThan(count);
  }
  await expect(section.getByRole("listitem")).toHaveCount(active.length);
});

test("PUB-059 An outage of cycle names keeps the cards and garden record readable", async ({
  qa,
}) => {
  const { page, cycles } = await gardenCycles(qa);
  const cids = cycles
    .filter((c) => ["OPEN", "RECONCILED", "COMPOSTED"].includes(c.state))
    .map((c) => c.metadataCID?.replace(/^ipfs:\/\//, ""))
    .filter((s): s is string => !!s);
  if (!cids.length) blocked("The QA garden needs a published cycle with a name document.");
  await openRecord(page);
  const section = record(page);
  const cards = section.getByRole("listitem");
  await expect(cards.first()).toBeVisible(waitForData);
  const before = await cards.count();
  const fallback = section.getByText("Name not available", { exact: true });
  const previousFallbacks = await fallback.count();
  if (previousFallbacks === before)
    blocked("The QA garden needs a published cycle whose name resolves before the outage.");
  const stats = page.locator("main dl").first();
  const beforeStats = await stats.innerText();
  const otherHeadings = await page.locator("main h2").allTextContents();
  let interrupted = 0;
  await page.route(
    (url) =>
      cids.some(
        (cid) => url.pathname.split("/").includes(cid) || url.hostname.startsWith(cid + ".ipfs.")
      ),
    async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      interrupted++;
      await route.abort("failed");
    }
  );
  await page.reload();
  await expect(
    section.getByText("Some season names could not be loaded right now.", { exact: true })
  ).toBeVisible(waitForData);
  expect(interrupted).toBeGreaterThan(0);
  await expect(cards).toHaveCount(before);
  expect(await fallback.count()).toBeGreaterThan(previousFallbacks);
  await expect(
    page.getByRole("heading", { name: qaGarden().name, level: 1, exact: true })
  ).toBeVisible();
  await expect(stats).toHaveText(beforeStats.replace(/\s+/g, " ").trim(), { useInnerText: true });
  await expect(page.locator("main h2")).toHaveText(otherHeadings);
});

test("PUB-060 An unlisted garden opens directly and stays off the public lists", async ({ qa }) => {
  const garden = qaGarden();
  const page = await qa.openSite(garden.path);
  await expect(page.getByRole("heading", { name: garden.name, level: 1, exact: true })).toBeVisible(
    waitForData
  );
  await expect(
    page.getByText("This garden is not in the public lists.", { exact: true })
  ).toBeVisible(waitForData);
  await expect(page.locator('meta[name="robots"][content~="noindex"]')).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Support This Garden", exact: true })).toHaveCount(0);
  for (const path of ["/gardens", "/fund"]) {
    await page.goto(new URL(path, profile.appOrigin).href);
    const list =
      path === "/gardens" ? page.locator("#archive") : page.getByTestId("public-fund-garden-grid");
    const headings = list.locator('a[href^="/gardens/"] h3');
    await expect(headings.first(), "the list has loaded real gardens").toBeVisible(waitForData);
    await expect(list.getByRole("heading", { name: garden.name, exact: true })).toHaveCount(0);
  }
});

function fieldNotes(page: Page) {
  return page.locator('section[aria-labelledby="public-garden-detail-notes"]');
}

async function noteTotal(page: Page) {
  const section = fieldNotes(page);
  const status = section.getByRole("status");
  const empty = section.getByText(/no approved submissions yet/i);
  await expect(status.or(empty)).toBeVisible(waitForData);
  if (await empty.isVisible()) return 0;
  const match = (await status.innerText()).match(/Showing [\d,]+ of ([\d,]+)/i);
  if (!match) throw new Error("The submissions list did not report its total.");
  return Number(match[1].replaceAll(",", ""));
}

async function openNote(page: Page, tile: Locator) {
  const title = (await tile.getByRole("heading").innerText()).trim();
  await tile.click();
  const dialog = page.getByRole("dialog", { name: title, exact: true });
  await expect(dialog).toBeVisible();
  const source = dialog.getByRole("link", { name: "View Source Record", exact: true });
  const attestation =
    /^https:\/\/(?:[a-z0-9-]+\.)?easscan\.org\/attestation\/view\/(0x[0-9a-f]{64})$/i;
  await expect(source).toHaveAttribute("href", attestation);
  const href = (await source.getAttribute("href"))!;
  return { dialog, source, href, uid: href.slice(-66).toLowerCase() };
}

async function closeNote(page: Page, dialog: Locator, tile: Locator) {
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(tile).toBeFocused();
}

type RawWork = { id: string; decodedDataJson: string };
type DecodedField = { name: string; value: { value: unknown } };

test("PUB-026 Open a field note, inspect its photos and feedback, and follow its source record", async ({
  qa,
}) => {
  test.slow();
  const page = await qa.openSite("/");
  const batches: Promise<RawWork[]>[] = [];
  page.on("response", (response) => {
    if (/\bquery\s+Attestations\b/.test(response.request().postData() ?? "") && response.ok()) {
      batches.push(response.json().then((body) => body.data?.attestations ?? []));
    }
  });
  await openRecord(page);
  const total = await noteTotal(page);
  if (!total)
    blocked("The QA garden needs approved field notes with media and with empty feedback.");
  const works = new Map(
    (await Promise.all(batches)).flat().map((row) => [row.id.toLowerCase(), row])
  );
  const notes = fieldNotes(page);
  const tiles = notes.locator("li > button");
  let photosChecked = false;
  let feedbackChecked = false;
  let sourceOpened = false;
  for (let index = 0; index < total; index++) {
    if (index === (await tiles.count()))
      await notes.getByRole("button", { name: "Show more submissions" }).click();
    const tile = tiles.nth(index);
    const { dialog, source, href, uid } = await openNote(page, tile);
    const row = works.get(uid);
    if (!row)
      throw new Error("The submission source link does not identify a work returned by EAS.");
    const fields: DecodedField[] = JSON.parse(row.decodedDataJson);
    const media = fields.find((f) => f.name === "media")?.value.value;
    if (!photosChecked && Array.isArray(media) && media.length) {
      const buttons = dialog.getByRole("button", { name: /^View photo \d+$/i });
      await expect(buttons.first(), "the submission's media opens from its mosaic").toBeVisible();
      const button = buttons.nth(Math.min(await buttons.count(), 2) - 1);
      const thumbnail = (await button.locator("img").getAttribute("src"))!;
      await button.click();
      const viewer = page.getByRole("dialog", { name: "Photo viewer", exact: true });
      await expect(viewer).toBeVisible();
      const selected = viewer.getByRole("img", { name: /^Photo \d+$/ });
      await expect(selected).toHaveAttribute("src", thumbnail);
      const position = Number((await selected.getAttribute("alt"))?.split(" ").pop());
      expect(position).toBeGreaterThan(0);
      expect(position).toBeLessThanOrEqual(media.length);
      const cid = String(media[position - 1]).replace(/^ipfs:\/\//, "");
      expect(decodeURIComponent(thumbnail)).toContain(cid);
      await page.keyboard.press("Escape");
      await expect(viewer).toBeHidden();
      await expect(dialog).toBeVisible();
      photosChecked = true;
    }
    if (!feedbackChecked && !fields.find((f) => f.name === "feedback")?.value.value) {
      const placeholder = dialog.getByText("No description was logged with this submission.", {
        exact: true,
      });
      await expect(placeholder).toBeVisible();
      await expect(placeholder).toHaveCSS("font-style", "italic");
      feedbackChecked = true;
    }
    if (!sourceOpened) {
      const [explorer] = await Promise.all([page.waitForEvent("popup"), source.click()]);
      await expect(explorer).toHaveURL(href);
      await explorer.close();
      sourceOpened = true;
    }
    await closeNote(page, dialog, tile);
    if (photosChecked && feedbackChecked) return;
  }
  const needed = [
    !photosChecked && "an approved submission with a photo",
    !feedbackChecked && "an approved submission with empty feedback",
  ].filter(Boolean);
  blocked(`The QA garden needs ${needed.join(" and ")}.`);
});

test("PUB-045 Submissions and finished seasons page by twelve without duplicate entries", async ({
  qa,
}) => {
  test.slow();
  const { page, cycles } = await gardenCycles(qa);
  await openRecord(page);
  const total = await noteTotal(page);
  const notes = fieldNotes(page);
  const tiles = notes.locator("li > button");
  const moreNotes = notes.getByRole("button", { name: "Show more submissions" });
  const seen = new Set<string>();
  if (total > 12) {
    let shown = 0;
    while (shown < total) {
      const end = Math.min(shown + 12, total);
      await expect(tiles).toHaveCount(end);
      for (let i = shown; i < end; i++) {
        const tile = tiles.nth(i);
        const { dialog, uid } = await openNote(page, tile);
        expect(seen.has(uid), "each paged submission links to distinct work").toBe(false);
        seen.add(uid);
        await closeNote(page, dialog, tile);
      }
      shown = end;
      if (shown < total) await moreNotes.click();
    }
    await expect(moreNotes).toHaveCount(0);
  }
  const finished = cycles.filter((c) => ["RECONCILED", "COMPOSTED"].includes(c.state)).length;
  if (finished > 12) {
    const history = record(page)
      .getByRole("heading", { name: "Finished seasons and campaigns" })
      .locator("..");
    const rows = history.getByRole("listitem");
    const more = history.getByRole("button", { name: "Show More Seasons" });
    let previous: string[] = [];
    for (let shown = Math.min(12, finished); ; shown = Math.min(shown + 12, finished)) {
      await expect(rows).toHaveCount(shown, waitForData);
      const entries = await rows.allInnerTexts();
      expect(entries.slice(0, previous.length)).toEqual(previous);
      expect(new Set(entries).size, "finished records have distinct names, dates and counts").toBe(
        shown
      );
      if (shown === finished) break;
      previous = entries;
      await more.click();
    }
    await expect(more).toHaveCount(0);
  }
  const missing = [
    total <= 12 && "more than twelve approved submissions",
    finished <= 12 && "more than twelve finished seasons or campaigns to expose Show More Seasons",
  ].filter(Boolean);
  if (missing.length) blocked(`The QA garden needs ${missing.join(" and ")}.`);
});

const poolSentences: Record<string, RegExp> = {
  OPEN: /neighbors can offer and take up (?:promises|commitments) in this garden right now/i,
  BETWEEN: /the next season has not opened yet/i,
  PAUSED: /paused new promises.*record stays readable/i,
  CLOSED: /pool has closed.*stays on the record/i,
  COMPOSTED: /pool has been composted.*record stays here/i,
};

test("PUB-056 Garden pages omit pre-launch pools and describe the public pool states", async ({
  qa,
}) => {
  test.slow();
  const { page, endpoint, archive } = await gardenReader(qa);
  const chain = qaGarden().chain;
  const data = (await archive.json()).data as {
    Garden: { id: string; name: string; location: string }[];
  };
  const gardens = data.Garden.filter(isGardenPubliclyReachable);
  expect(gardens.length, "at least one garden can be visited").toBeGreaterThan(0);
  const pools = await readRows<{ poolId: string; garden: string; state: string }>(
    page,
    endpoint,
    `query QaReachablePools($chain: Int!, $gardens: [String!]!) {
      rows: CommitmentPool(where: {chainId: {_eq: $chain}, registrationSeen: {_eq: true}, garden: {_in: $gardens}}) {poolId garden state}
    }`,
    { chain, gardens: gardens.map((g) => g.id.toLowerCase()) }
  );
  const periods = await readRows<{ poolId: string; state: string }>(
    page,
    endpoint,
    `query QaPublishedCycleStates($chain: Int!, $pools: [numeric!]!, $excluded: [numeric!]!) {
      rows: CommitmentCycle(distinct_on: [poolId,state], order_by: [{poolId:asc},{state:asc}],
        where: {chainId: {_eq:$chain}, poolId: {_in:$pools}, cycleId: {_nin:$excluded},
        seedSeen: {_eq:true}, state: {_in:[OPEN,RECONCILED,COMPOSTED]}}) {poolId state}
    }`,
    {
      chain,
      pools: pools.map((p) => p.poolId),
      excluded: publicRehearsalCycles(chain).map((c) => String(c.cycleId)),
    }
  );
  const visited = new Set<string>();
  for (const garden of gardens) {
    const pool = pools.find((p) => p.garden.toLowerCase() === garden.id.toLowerCase());
    let state = pool?.state ?? "NOT_READY";
    const states = periods.filter((p) => p.poolId === pool?.poolId);
    if (state === "OPEN" && states.length && !states.some((c) => c.state === "OPEN"))
      state = "BETWEEN";
    if (visited.has(state)) continue;
    const [result] = await Promise.all([
      page.waitForResponse(
        (r) =>
          /\bquery\s+PublicGardenPool\b/.test(r.request().postData() ?? "") &&
          r.request().postDataJSON().variables.garden === garden.id.toLowerCase(),
        waitForData
      ),
      page.goto(new URL(`/gardens/${garden.id}`, profile.appOrigin).href),
    ]);
    expect(result.ok()).toBe(true);
    expect((await result.json()).data.CommitmentPool).toHaveLength(pool ? 1 : 0);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      garden.name?.trim() || UNNAMED_GARDEN_NAME
    );
    const section = record(page);
    if (state === "NOT_READY" || state === "READY" || state === "UNKNOWN") {
      await expect(section).toHaveCount(0, waitForData);
    } else {
      const sentence = poolSentences[state];
      if (!sentence) throw new Error(`Unrecognized pool state: ${state}`);
      await expect(
        section.getByRole("heading", { name: "Promises between neighbors" })
      ).toBeVisible(waitForData);
      await expect(section.getByText(sentence)).toBeVisible(waitForData);
      const made = section
        .locator("dt")
        .filter({ hasText: /^Promises made$/i })
        .locator("+ dd");
      await expect(
        made
          .filter({ hasText: /^[\d,]+$/ })
          .or(section.getByText(/No promises have been made yet/i))
      ).toBeVisible();
    }
    visited.add(state);
  }
  test
    .info()
    .annotations.push({ type: "pool states checked", description: [...visited].sort().join(", ") });
});
