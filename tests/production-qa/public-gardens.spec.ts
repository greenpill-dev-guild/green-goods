import type { Locator, Page, Request, Response, Route } from "@playwright/test";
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
  // The deployed archive's public reporting read names the rehearsal cycles it excludes.
  const excludedCycles = new Set<string>();
  page.on("request", (request) => {
    if (!request.postData()?.includes("PublicCommitmentExclusions")) return;
    const { query, variables } = request.postDataJSON();
    if (variables.chainId !== qaGarden().chain) return;
    for (const [, pool, cycle] of query.matchAll(
      /poolId\s*:\s*\{\s*_eq\s*:\s*(\d+)\s*\}\s*,\s*cycleId\s*:\s*\{\s*_eq\s*:\s*(\d+)/g
    )) {
      excludedCycles.add(pool + "/" + cycle);
    }
  });
  const [response] = await Promise.all([
    page.waitForResponse((r) => gardenQuery(r.request()), waitForData),
    page.goto(new URL("/gardens", profile.appOrigin).href),
  ]);
  expect(response.ok(), "the archive reached the garden indexer").toBe(true);
  await expect(page.locator('#archive a[href^="/gardens/"]').first()).toBeVisible(waitForData);
  return { page, endpoint: response.url(), archive: response, excludedCycles };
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
  const { page, endpoint, excludedCycles } = await gardenReader(qa);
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
  return { page, endpoint, poolId: pools[0].poolId, chain, excludedCycles };
}

test("PUB-046 Support This Garden scrolls to and highlights that garden on Fund", async ({
  qa,
}) => {
  const page = await qa.openSite("/gardens");
  const archive = page.locator("#archive");
  const cards = archive.locator('a[href^="/gardens/"]').filter({ has: page.getByRole("heading") });
  const empty = archive.getByText("Gardens will appear here as they come online.", { exact: true });
  await expect(cards.first().or(empty)).toBeVisible(waitForData);
  const routes = await cards.evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute("href")!)
  );
  const route = routes.find((href) => routes.indexOf(href) === routes.lastIndexOf(href));
  if (!route) blocked("Needs a listed garden with a unique public slug for the Fund handoff.");
  const gardenLink = page.locator(`a[href=${JSON.stringify(route)}]`);
  const card = cards.and(gardenLink);
  const name = (await card.getByRole("heading").innerText()).trim();
  const slug = decodeURIComponent(route.slice("/gardens/".length));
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
    .filter({ has: gardenLink.filter({ has: page.getByRole("heading", { name, exact: true }) }) });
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
  const { page, endpoint, poolId, chain, excludedCycles } = await gardenPool(qa);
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
    cycles: cycles.filter((c) => !excludedCycles.has(poolId + "/" + c.cycleId)),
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
    const shownNames = await section.locator("li h4, li p[title]").allTextContents();
    for (const name of names)
      expect(shownNames.map((text) => text.trim().replace(/\s+/g, " "))).not.toContain(name);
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
  const settledStats = async () => {
    const values = stats.locator("dd");
    await expect(values).toHaveCount(4, waitForData);
    await expect(values).toHaveText([/\S/, /\S/, /\S/, /\S/], waitForData);
    return values.allTextContents();
  };
  const beforeStats = await settledStats();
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
  expect(await settledStats()).toEqual(beforeStats);
  await expect(page.locator("main h2")).toHaveText(otherHeadings);
});

test("PUB-060 An unlisted garden opens directly and stays off the public lists", async ({ qa }) => {
  test.slow();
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
    const links = list.locator('a[href^="/gardens/"]').filter({ has: page.locator("h3") });
    await expect(links.first(), "the list has loaded real gardens").toBeVisible(waitForData);
    const entries = await links.evaluateAll((nodes) =>
      nodes.map((node) => ({
        address: node.getAttribute("data-garden-id"),
        href: (node as HTMLAnchorElement).href,
      }))
    );
    if (entries.some((row) => row.address !== null)) {
      for (const row of entries) {
        expect(row.address).toMatch(/^0x[0-9a-f]{40}$/i);
        expect(row.address!.toLowerCase()).not.toBe(garden.address.toLowerCase());
      }
      continue;
    }
    // Older releases expose only the route. If cards share a slug, their row identities
    // cannot be distinguished there. Otherwise resolve the address through the detail read.
    const destinations = entries.map((row) => row.href);
    if (new Set(destinations).size !== destinations.length)
      blocked("Needs the deployed garden ID on listing cards to distinguish duplicate routes.");
    for (const href of destinations) {
      const [pool] = await Promise.all([
        page.waitForResponse(
          (r) => /\bquery\s+PublicGardenPool\b/.test(r.request().postData() ?? ""),
          waitForData
        ),
        page.goto(href),
      ]);
      expect(pool.ok()).toBe(true);
      const address = pool.request().postDataJSON().variables.garden;
      expect(address).toMatch(/^0x[0-9a-f]{40}$/i);
      expect(address.toLowerCase()).not.toBe(garden.address.toLowerCase());
    }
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
  const batches: Promise<(RawWork & { origin: string })[]>[] = [];
  page.on("response", (response) => {
    if (/\bquery\s+Attestations\b/.test(response.request().postData() ?? "") && response.ok()) {
      const origin = new URL(response.url()).origin;
      batches.push(
        response
          .json()
          .then((body) =>
            (body.data?.attestations ?? []).map((work: RawWork) => ({ ...work, origin }))
          )
      );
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
    expect(href, "the source is on the explorer serving this work").toBe(
      new URL("/attestation/view/" + uid, row.origin).href
    );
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
  const finishedIds = new Set(
    cycles.filter((c) => ["RECONCILED", "COMPOSTED"].includes(c.state)).map((c) => c.cycleId)
  );
  const finished = finishedIds.size;
  if (finished > 12) {
    const history = record(page)
      .getByRole("heading", { name: "Finished seasons and campaigns" })
      .locator("..");
    const rows = history.getByRole("listitem");
    const more = history.getByRole("button", { name: "Show More Seasons" });
    let previous: string[] = [];
    for (let shown = Math.min(12, finished); ; shown = Math.min(shown + 12, finished)) {
      await expect(rows).toHaveCount(shown, waitForData);
      const entries = await rows.evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute("data-cycle-id") ?? "")
      );
      expect(entries.slice(0, previous.length)).toEqual(previous);
      expect(new Set(entries).size, "finished cycle IDs are unique").toBe(shown);
      for (const id of entries)
        expect(finishedIds.has(id), "each row identifies a finished cycle in this pool").toBe(true);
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

test("PUB-062 Garden pages omit pre-launch pools and describe the public pool states", async ({
  qa,
}) => {
  test.slow();
  const { page, endpoint, archive, excludedCycles } = await gardenReader(qa);
  const chain = qaGarden().chain;
  const gardens: { id: string }[] = (await archive.json()).data.Garden;
  const pools = await readRows<{ garden: string }>(
    page,
    endpoint,
    `query QaRegisteredGardens($chain:Int!) {
    rows: CommitmentPool(where:{chainId:{_eq:$chain},registrationSeen:{_eq:true}}){garden}
  }`,
    { chain }
  );
  const registered = new Set(pools.map((p) => p.garden.toLowerCase()));
  const visited = new Set<string>();
  const reads: Response[] = [];
  page.on("response", (r) => {
    if (/\bquery\s+PublicGardenPool(?:Details)?\b/.test(r.request().postData() ?? ""))
      reads.push(r);
  });
  const read = async (name: string, variable: string, value: string) => {
    const find = () =>
      reads.find(
        (r) =>
          new RegExp("\\bquery\\s+" + name + "\\b").test(r.request().postData() ?? "") &&
          String(r.request().postDataJSON().variables[variable]) === value
      );
    await expect.poll(() => Boolean(find()), waitForData).toBe(true);
    const response = find()!;
    expect(response.ok()).toBe(true);
    const body = await response.json();
    expect(body.errors).toBeUndefined();
    return body.data;
  };
  for (const garden of gardens) {
    const id = garden.id.toLowerCase();
    if (!registered.has(id) && visited.has("NOT_READY")) continue;
    reads.length = 0;
    await page.goto(new URL("/gardens/" + id, profile.appOrigin).href);
    const heading = page.getByRole("heading", { level: 1 });
    const missing = page.getByRole("heading", { name: "Garden not found", level: 1 });
    await expect
      .poll(
        async () =>
          (await missing.isVisible()) ||
          reads.some(
            (r) =>
              /\bquery\s+PublicGardenPool\b/.test(r.request().postData() ?? "") &&
              r.request().postDataJSON().variables.garden === id
          ),
        waitForData
      )
      .toBe(true);
    if (await missing.isVisible()) continue;
    await expect(heading).toHaveText(/\S/);
    const pool = (await read("PublicGardenPool", "garden", id)).CommitmentPool[0];
    let state = pool?.state ?? "NOT_READY";
    if (state === "OPEN") {
      const details = await read("PublicGardenPoolDetails", "poolId", String(pool.poolId));
      const cycles: Cycle[] = details.CommitmentCycle.filter(
        (c: Cycle) => !excludedCycles.has(pool.poolId + "/" + c.cycleId)
      );
      if (cycles.length && !cycles.some((c) => c.state === "OPEN")) state = "BETWEEN";
    }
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
  expect(visited.size, "at least one reachable pool state was checked").toBeGreaterThan(0);
  test
    .info()
    .annotations.push({ type: "pool states checked", description: [...visited].sort().join(", ") });
});
