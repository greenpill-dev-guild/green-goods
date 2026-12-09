import type { Page } from "@playwright/test";
import {
  isGardenMembersOnly,
  UNNAMED_GARDEN_NAME,
  withoutHiddenGardens,
} from "../../packages/shared/src/config/garden-visibility";
import type { Address } from "../../packages/shared/src/types/domain";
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

interface Garden {
  location: string;
  bannerImage?: string;
  openJoining: boolean;
  funders: string[];
  communities: string[];
  id: string;
  name: string;
  description: string;
  createdAt: number | string;
  gardeners: string[];
  operators: string[];
  owners: string[];
  evaluators: string[];
}

async function signedApp(qa: QaCase) {
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  return app;
}

function qaGarden() {
  if (!profile.gardenAddress || !profile.gardenName)
    throw new Error("The profile needs a QA garden");
  return { id: profile.gardenAddress, name: profile.gardenName };
}

async function directory(qa: QaCase) {
  const archive = await qa.openSite("/");
  const [response] = await Promise.all([
    archive.waitForResponse(
      (reply) => /\bquery\s+Gardens\b/.test(reply.request().postData() ?? ""),
      { timeout: 30000 }
    ),
    archive.goto(new URL("/gardens", profile.appOrigin).href),
  ]);
  expect(response.ok(), "the deployed garden directory answered").toBe(true);
  const payload = await response.json();
  expect(payload.errors ?? []).toEqual([]);
  expect(Array.isArray(payload.data?.Garden)).toBe(true);
  return { gardens: payload.data.Garden as Garden[], endpoint: response.url() };
}

async function explore(app: Page, qa: QaCase) {
  const { gardens } = await directory(qa);
  await app.goto(new URL("/home/explore", app.url()).href);
  await expect(app.getByRole("heading", { name: "Explore Gardens", exact: true })).toBeVisible();
  const cards = app.getByTestId("garden-card").filter({ visible: true });
  await expect(cards.first()).toBeVisible({ timeout: 30000 });
  return { cards, gardens };
}

async function openGarden(app: Page, garden: { id: string; name: string }) {
  await app.goto(new URL("/home/" + garden.id, app.url()).href);
  const header = app.getByTestId("garden-header").filter({ visible: true });
  await expect(header.getByRole("heading", { name: garden.name, exact: true })).toBeVisible({
    timeout: 30000,
  });
  return header;
}

interface AssessmentRecord {
  id: string;
  recipient: string;
  attester: string;
  timeCreated: number | string;
  decodedDataJson: string;
}
interface AssessmentField {
  name: string;
  value: { value: unknown };
}
function assessmentField(record: AssessmentRecord, name: string) {
  return (JSON.parse(record.decodedDataJson) as AssessmentField[]).find((f) => f.name === name)
    ?.value.value;
}

// Keep the immutable assessment files which the app reads. A cache hit and a network hit
// both describe the same CID. Record only JSON requests from the assessment view.
function assessmentFiles(app: Page) {
  const replies = new Map<string, import("@playwright/test").Response>();
  app.on("response", (r) => {
    if (!r.ok() || !["fetch", "xhr"].includes(r.request().resourceType())) return;
    const url = new URL(r.url());
    const cid =
      url.pathname.match(/\/ipfs\/([^/]+)/)?.[1] ?? url.hostname.match(/^([^.]+)\.ipfs\./)?.[1];
    if (cid) replies.set(cid, r);
  });
  return async <T>(cid: string): Promise<T> => {
    await expect
      .poll(() => replies.has(cid), {
        message: "the assessment's content-addressed file was read",
        timeout: 30000,
      })
      .toBe(true);
    return replies.get(cid)!.json();
  };
}

async function assessmentRecords(
  app: Page,
  header: import("@playwright/test").Locator,
  garden: string
) {
  const [reply] = await Promise.all([
    app.waitForResponse(
      (r) => {
        const req = r.request();
        return (
          /\bquery\s+Assessments\b/.test(req.postData() ?? "") &&
          req.postDataJSON()?.variables?.where?.recipient?.equals?.toLowerCase() ===
            garden.toLowerCase()
        );
      },
      { timeout: 30000 }
    ),
    header.getByTestId("tab-insights").click(),
  ]);
  const result = await reply.json();
  expect(reply.ok()).toBe(true);
  expect(result.errors ?? []).toEqual([]);
  expect(Array.isArray(result.data?.attestations)).toBe(true);
  return result.data.attestations as AssessmentRecord[];
}

test.describe("garden member", () => {
  test.use({ identity: "gardener" });

  test("PWA-150 Explore filters by membership, sorts by name or creation date, and resets", async ({
    qa,
  }) => {
    const app = await signedApp(qa);
    const { cards, gardens } = await explore(app, qa);
    const viewer = identityAddress("gardener")!;
    const mine = (g: Garden) =>
      [g.gardeners, g.operators, g.owners, g.evaluators].some((list) =>
        list?.some((a) => a.toLowerCase() === viewer)
      );
    const listed = withoutHiddenGardens(gardens).filter(
      (garden) => mine(garden) || !isGardenMembersOnly(garden.id as Address)
    );
    const members = listed.filter(mine);
    if (!members.length) blocked("The gardener needs membership in a listed garden.");
    if (members.length === listed.length)
      blocked(
        "Needs a listed garden outside the gardener's memberships to distinguish the scopes."
      );
    const byDate = (a: Garden, b: Garden) => Number(b.createdAt) - Number(a.createdAt);
    const byName = (a: Garden, b: Garden) =>
      (a.name || UNNAMED_GARDEN_NAME).localeCompare(b.name || UNNAMED_GARDEN_NAME, "en", {
        sensitivity: "base",
      });
    const ordered = (rows: Garden[], sort: typeof byDate) =>
      [...rows]
        .sort((a, b) => Number(mine(b)) - Number(mine(a)) || sort(a, b))
        .map((g) => g.name || UNNAMED_GARDEN_NAME);
    const titles = cards.getByRole("heading");
    await expect(cards, "Explore renders every eligible garden from the directory").toHaveCount(
      listed.length
    );
    await expect(titles).toHaveText(ordered(listed, byDate));
    const filters = app.getByRole("button", { name: "Filters", exact: true });
    const sheet = app.getByRole("dialog", { name: "Filter Gardens" });
    const close = async () => {
      await sheet.getByRole("button", { name: /close/i }).click();
      await expect(sheet).toBeHidden();
    };
    const option = (name: string) => sheet.getByRole("button", { name, exact: true });
    await filters.click();
    await expect(option("Newest first")).toHaveAttribute("aria-pressed", "true");
    await option(`My gardens (${members.length})`).click();
    await close();
    await expect(filters).toHaveText("1");
    await expect(titles).toHaveText(ordered(members, byDate));
    await filters.click();
    await option("Name (A-Z)").click();
    await close();
    await expect(filters).toHaveText("2");
    await expect(titles).toHaveText(ordered(members, byName));
    await filters.click();
    await option("All gardens").click();
    await close();
    await expect(titles).toHaveText(ordered(listed, byName));
    await filters.click();
    await option("Reset Filters").click();
    await expect(option("All gardens")).toHaveAttribute("aria-pressed", "true");
    await expect(option("Newest first")).toHaveAttribute("aria-pressed", "true");
    await close();
    await expect(filters).toHaveText("");
    await expect(titles).toHaveText(ordered(listed, byDate));
  });

  test("PWA-046 A garden member can read this QA cycle's starting assessment", async ({ qa }) => {
    // Scout passes the open QA run's openedAt for this invocation alongside the saved handoff.
    const cycleStart = Date.parse(process.env.GREEN_GOODS_QA_CYCLE_STARTED_AT ?? "");
    if (!Number.isFinite(cycleStart) || cycleStart > Date.now())
      blocked("Needs the current QA cycle start in GREEN_GOODS_QA_CYCLE_STARTED_AT.");
    const handoff = profile.startingAssessment;
    if (!handoff)
      blocked(
        "Needs Tester A's ADM-037 assessment UID and title in startingAssessment for this chain."
      );
    expect(handoff.uid).toMatch(/^0x[\da-f]{64}$/i);
    expect(handoff.title.trim()).not.toBe("");

    const app = await signedApp(qa);
    const garden = qaGarden();
    const header = await openGarden(app, garden);
    const assessments = await assessmentRecords(app, header, garden.id);
    const record = assessments.find((item) => item.id.toLowerCase() === handoff.uid.toLowerCase());
    if (!record) blocked("Needs the current-cycle ADM-037 assessment indexed for the QA garden.");
    const recordedAt = Number(record.timeCreated) * 1000;
    expect(
      Number.isSafeInteger(recordedAt) && recordedAt > 0,
      "the assessment has a valid attestation timestamp"
    ).toBe(true);
    if (recordedAt < cycleStart)
      blocked(
        "The configured ADM-037 assessment predates the current QA cycle. Refresh the handoff."
      );
    expect(record.recipient.toLowerCase()).toBe(garden.id.toLowerCase());
    expect(assessmentField(record, "title")).toBe(handoff.title);

    await expect(app.getByRole("heading", { name: "Assessments", exact: true })).toBeVisible();
    const row = app
      .getByRole("listitem")
      .filter({ has: app.getByText(handoff.title, { exact: true }) });
    await row.getByRole("button").click();
    await expect(app).toHaveURL(
      (url) =>
        url.pathname.toLowerCase() === `/home/${garden.id}/assessments/${handoff.uid.toLowerCase()}`
    );
    const detail = app
      .locator("article header")
      .filter({ has: app.getByRole("heading", { name: handoff.title, exact: true }) });
    await expect(detail.getByText(garden.name, { exact: true })).toBeVisible();
    await expect(detail.locator("p.whitespace-pre-line")).toHaveText(/\S/);
    await expect(
      app.getByText(/assessment required to open (?:a )?(?:season|campaign)/i)
    ).toHaveCount(0);
  });

  test("PWA-152 Insights opens the listed assessment and distinguishes a garden without assessments", async ({
    qa,
  }) => {
    test.setTimeout(360000);
    const app = await signedApp(qa);
    const { gardens } = await directory(qa);
    const readFile = assessmentFiles(app);
    const listed = gardens
      .filter((g) => !!g.name)
      .sort(
        (a, b) =>
          Number(b.id.toLowerCase() === profile.gardenAddress) -
          Number(a.id.toLowerCase() === profile.gardenAddress)
      );
    let sawDetail = false;
    let sawEmpty = false;
    for (const garden of listed) {
      if (sawDetail && sawEmpty) break;
      const header = await openGarden(app, garden);
      const summaries = await assessmentRecords(app, header, garden.id);
      const section = app
        .locator("section")
        .filter({ has: app.getByRole("heading", { name: "Assessments", exact: true }) })
        .last();
      const rows = section.getByRole("listitem").getByRole("button");
      const empty = section.getByText("No assessments yet for this garden.", { exact: true });
      await expect(rows.first().or(empty)).toBeVisible({ timeout: 30000 });
      if (!summaries.length) {
        await expect(empty).toBeVisible();
        sawEmpty = true;
        continue;
      }
      if (sawDetail || !garden.description?.trim()) continue;
      await expect(
        app.getByText(garden.description.trim(), { exact: true }).filter({ visible: true }).first()
      ).toBeVisible();
      const row = rows.first();
      const title = await row.locator(".gg-item-row-title").innerText();
      const record = summaries.find((r) => assessmentField(r, "title") === title);
      expect(record, "the title belongs to a recorded assessment in this garden").toBeDefined();
      const domain = Number(assessmentField(record!, "domain"));
      const domainName = ["Solar", "Agroforestry", "Education", "Waste"][domain];
      if (domainName) await expect(row.getByText(domainName, { exact: true })).toBeVisible();
      const reporting = await row.locator(".gg-item-row-detail").first().innerText();
      await expect(row.locator(".gg-item-row-detail").first()).toHaveText(/\S/);
      await row.click();
      await expect(app).toHaveURL(
        new RegExp("/home/" + garden.id + "/assessments/" + record!.id + "$", "i")
      );
      await expect(app.getByRole("heading", { name: title, exact: true })).toBeVisible();
      for (const name of ["SMART outcomes", "SDG alignment", "Evidence media"]) {
        await expect(app.getByRole("heading", { name, exact: true })).toBeVisible({
          timeout: 30000,
        });
      }
      const detailHeader = app
        .locator("article header")
        .filter({ has: app.getByRole("heading", { name: title, exact: true }) });
      await expect(detailHeader).toContainText(reporting);
      if (domainName)
        await expect(detailHeader.getByText(domainName, { exact: true })).toBeVisible();
      const cid = assessmentField(record!, "assessmentConfigCID");
      const config =
        typeof cid === "string" && cid
          ? await readFile<{ metricsCid: string; evidenceMediaCids?: string[] }>(cid)
          : undefined;
      const metrics = config
        ? await readFile<{
            diagnosis?: string;
            cynefinPhase?: number;
            smartOutcomes?: { description: string }[];
            sdgTargets?: number[];
          }>(config.metricsCid)
        : {};
      if (metrics.diagnosis?.trim())
        await expect(app.getByText(metrics.diagnosis, { exact: true })).toBeVisible();
      const phase = ["Clear", "Complicated", "Complex", "Chaotic"][metrics.cynefinPhase ?? -1];
      if (phase) await expect(detailHeader.getByText(phase, { exact: true })).toBeVisible();
      for (const outcome of metrics.smartOutcomes ?? [])
        if (outcome.description.trim())
          await expect(app.getByText(outcome.description, { exact: true }).first()).toBeVisible();
      if (!metrics.smartOutcomes?.length)
        await expect(app.getByText("No outcome targets recorded.")).toBeVisible();
      for (const goal of new Set(metrics.sdgTargets ?? []))
        await expect(app.getByText(new RegExp("^SDG " + goal + "\\b"))).toBeVisible();
      if (!metrics.sdgTargets?.length)
        await expect(app.getByText("No SDG alignment recorded.")).toBeVisible();
      const links = app.getByRole("link", { name: /^Open evidence / });
      await expect(links).toHaveCount(config?.evidenceMediaCids?.length ?? 0);
      for (const [index, file] of (config?.evidenceMediaCids ?? []).entries())
        expect(await links.nth(index).getAttribute("href")).toContain(file);
      if (!config?.evidenceMediaCids?.length)
        await expect(app.getByText("No evidence media attached.")).toBeVisible();
      await app.getByRole("button", { name: "Go back" }).click();
      await expect(header).toBeVisible();
      sawDetail = true;
    }
    if (!sawDetail) blocked("Needs a listed garden with a description and a recorded assessment.");
    if (!sawEmpty) blocked("Needs a listed garden without any assessments.");
  });
});

for (const identity of ["steward", "gardener"] as const) {
  test.describe(identity + " on Home", () => {
    test.use({ identity });
    test(`PWA-151 Home opens pending work for review (${identity})`, async ({ qa }) => {
      const app = await signedApp(qa);
      const garden = qaGarden();
      const chip = app.locator('[data-component="GardenChip"]').filter({ visible: true });
      const chooser = app
        .getByRole("region", { name: "Your Gardens" })
        .getByRole("button")
        .filter({ hasText: garden.name });
      await expect(chip.or(chooser).first()).toBeVisible({ timeout: 30000 });
      if (await chooser.isVisible()) await chooser.click();
      else if (!(await chip.innerText()).includes(garden.name)) {
        await chip.click();
        await app.getByRole("dialog").getByRole("button").filter({ hasText: garden.name }).click();
      }
      await expect(chip).toContainText(garden.name);
      const duty = app
        .locator('[data-component="HomeNeedsYourAttention"]')
        .getByRole("button", { name: /submissions? to review/i });
      if (identity === "gardener") {
        await app.getByTestId("work-dashboard-button").click();
        await expect(app.getByRole("dialog").getByTestId("tab-pending")).toBeVisible();
        await expect(app.getByTestId("tab-toReview")).toHaveCount(0);
        await app.keyboard.press("Escape");
        await expect(app.getByRole("dialog")).toBeHidden();
        await expect(duty).toHaveCount(0);
        return;
      }
      if (!(await duty.isVisible())) {
        await app.getByTestId("work-dashboard-button").click();
        const dashboard = app.getByRole("dialog");
        await dashboard.getByTestId("tab-toReview").click();
        const noWork = dashboard.getByText("Nothing to review", { exact: true });
        const row = dashboard.getByRole("button").filter({ hasText: /to review/i });
        await expect(
          noWork.or(row.filter({ has: app.locator(".gg-item-row-title") })).first()
        ).toBeVisible({ timeout: 30000 });
        if (await noWork.isVisible())
          blocked("Needs another gardener's pending submission for the steward in the QA garden.");
        await app.keyboard.press("Escape");
      }
      await expect(duty).toBeVisible({ timeout: 30000 });
      await duty.click();
      const sheet = app.getByRole("dialog", { name: "Work", exact: true });
      const pending = sheet
        .locator('[data-component="WorkCard"]')
        .filter({ has: app.getByText("Pending", { exact: true }) });
      await expect(pending.first()).toBeVisible();
      const title = await pending.first().locator(".gg-item-row-title").innerText();
      await pending.first().click();
      await expect(app).toHaveURL(new RegExp("/home/" + garden.id + "/work/0x[0-9a-f]{64}$", "i"));
      await expect(
        app.getByText(title, { exact: true }).filter({ visible: true }).first()
      ).toBeVisible();
    });
  });
}

interface PoolRow {
  garden: string;
  state: string;
  poolId: string;
}

async function registeredPools(app: Page, endpoint: string): Promise<PoolRow[]> {
  return app.evaluate(
    async ({ endpoint, chainId }) => {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query:
            "query QaGardenPools($chainId:Int!){CommitmentPool(where:{chainId:{_eq:$chainId},registrationSeen:{_eq:true}},order_by:{poolId:asc}){garden state poolId}}",
          variables: { chainId },
        }),
      });
      const payload = await response.json();
      if (!response.ok || payload.errors?.length || !Array.isArray(payload.data?.CommitmentPool))
        throw new Error("The indexer did not return registered pools.");
      return payload.data.CommitmentPool;
    },
    { endpoint, chainId: profile.chainId }
  );
}

test.describe("garden Work", () => {
  test.use({ identity: "gardener" });
  test("PWA-153 Garden header, conditional Promises tab and Work states", async ({ qa }) => {
    test.setTimeout(240000);
    const app = await signedApp(qa);
    const { gardens, endpoint } = await directory(qa);
    const pools = await registeredPools(app, endpoint);
    const garden = gardens.find((g) => g.id.toLowerCase() === qaGarden().id);
    if (!garden) blocked("The gardener needs a listed QA garden with work.");
    const header = await openGarden(app, garden);
    await expect(header.getByText(garden.location, { exact: true })).toBeVisible();
    const founded = await app.evaluate(
      (timestamp) =>
        new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(
          new Date(Number(timestamp) * 1000)
        ),
      garden.createdAt
    );
    await expect(header.getByText("Founded " + founded, { exact: true })).toBeVisible();
    await expect(header.getByRole("button", { name: /join garden|ask to join/i })).toHaveCount(0);
    const banner = header
      .getByAltText(garden.name + " banner")
      .or(header.locator('[style*="gradient"]'))
      .first();
    await expect(banner).toBeVisible();
    const hasPool = pools.some((p) => p.garden.toLowerCase() === garden.id.toLowerCase());
    await expect(header.locator('[data-pressable="tab"]')).toHaveText(
      hasPool ? ["Work", "Promises", "Insights", "Gardeners"] : ["Work", "Insights", "Gardeners"]
    );
    const cards = app.locator('[data-component="WorkCard"]:visible');
    const empty = app.getByText("No work yet, get started by submitting new work.", {
      exact: true,
    });
    await expect(cards.first().or(empty)).toBeVisible({ timeout: 30000 });
    if (await empty.isVisible()) blocked("The QA garden needs an existing work submission.");
    const labels = await cards.locator(".gg-item-row-body").allInnerTexts();
    const pending = labels.map((label) => label.split("\n").includes("Pending"));
    expect(pending).toEqual([...pending].sort((a, b) => Number(b) - Number(a)));
    await cards.first().click();
    await expect(app).toHaveURL(new RegExp("/home/" + garden.id + "/work/0x[0-9a-f]{64}$", "i"));
    // A gardener reads their own submission under its own title, and anyone else's as View Work.
    await expect(
      app.getByRole("heading", {
        name: /^(?:View Work|Your work submission|Your submission has been approved)$/,
      })
    ).toBeVisible();
    await expect(
      app.getByRole("definition").filter({ hasText: garden.name }).first()
    ).toBeVisible();
    await app.getByRole("button", { name: "Go back" }).click();
    await expect(header.getByRole("heading", { name: garden.name })).toBeVisible();
    await expect(cards.first()).toBeVisible();
    const pooled = new Set(pools.map((p) => p.garden.toLowerCase()));
    const target = gardens.find(
      (g) =>
        g.name && !pooled.has(g.id.toLowerCase()) && g.id.toLowerCase() !== garden.id.toLowerCase()
    );
    if (!target) blocked("Needs a second listed garden without a registered pool.");
    let refused = 0;
    const failWork = async (route: import("@playwright/test").Route) => {
      const body = route.request().postData() ?? "";
      if (body.includes("WorkListPage") && body.toLowerCase().includes(target.id.toLowerCase())) {
        refused++;
        return route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ errors: [{ message: "QA temporary read failure" }] }),
        });
      }
      return route.fallback();
    };
    await app.route("**/*", failWork);
    try {
      await openGarden(app, target);
      await expect(app.getByRole("button", { name: "Try Again", exact: true })).toBeVisible({
        timeout: 45000,
      });
      expect(refused).toBeGreaterThan(0);
    } finally {
      await app.unroute("**/*", failWork);
    }
    await app.getByRole("button", { name: "Try Again", exact: true }).click();
    await expect(cards.first().or(empty)).toBeVisible({ timeout: 30000 });
    const otherHeader = app.getByTestId("garden-header").filter({ visible: true });
    await expect(otherHeader.locator('[data-pressable="tab"]')).toHaveText([
      "Work",
      "Insights",
      "Gardeners",
    ]);
    const viewer = identityAddress("gardener")!;
    const isMember = [target.owners, target.operators, target.gardeners].some((list) =>
      list?.some((a) => a.toLowerCase() === viewer)
    );
    if (!isMember)
      await expect(
        otherHeader.getByRole("button", {
          name: target.openJoining ? /join garden/i : /ask to join|request to join/i,
        })
      ).toBeVisible();
    let foundEmpty = await empty.isVisible();
    for (const candidate of gardens.filter(
      (g) => g.name && g.id !== target.id && g.id !== garden.id
    )) {
      if (foundEmpty) break;
      await openGarden(app, candidate);
      await expect(cards.first().or(empty)).toBeVisible({ timeout: 30000 });
      foundEmpty = await empty.isVisible();
    }
    if (!foundEmpty)
      blocked("Needs a listed garden without any work submissions for the empty Work tab.");
    // Reopen the already visited garden offline, after checking Back from a work online.
    await app.context().setOffline(true);
    try {
      await openGarden(app, garden);
      await expect(
        cards.first().or(app.getByRole("button", { name: "Try Again", exact: true }))
      ).toBeVisible({ timeout: 30000 });
    } finally {
      await app.context().setOffline(false);
    }
  });
});

const rosterRoles = [
  ["Owner", "owners"],
  ["Steward", "operators"],
  ["Evaluator", "evaluators"],
  ["Gardener", "gardeners"],
  ["Funder", "funders"],
  ["Community member", "communities"],
] as const;
for (const identity of ["gardener", "steward"] as const) {
  test.describe(identity + " roster", () => {
    test.use({ identity });
    test(`PWA-154 Gardeners lists members by role and opens their detail (${identity})`, async ({
      qa,
    }) => {
      const app = await signedApp(qa);
      const { gardens } = await directory(qa);
      const garden = gardens.find((g) => g.id.toLowerCase() === qaGarden().id);
      if (!garden) blocked("Needs a listed QA garden with a steward and a plain gardener.");
      const address = identityAddress(identity)!;
      const holds = (field: (typeof rosterRoles)[number][1], account: string) =>
        garden[field]?.some((a) => a.toLowerCase() === account);
      const manages = holds("owners", address) || holds("operators", address);
      if (manages !== (identity === "steward") || (!manages && !holds("gardeners", address)))
        blocked("Needs a steward and a plain gardener in the same QA garden.");
      const header = await openGarden(app, garden);
      await header.getByTestId("tab-gardeners").click();
      const rows = app.locator("button.cv-member");
      await expect(rows.first()).toBeVisible({ timeout: 30000 });
      const checkQueue = app.getByRole("button", { name: /check who.s asking/i });
      if (manages) await expect(checkQueue).toBeVisible();
      else await expect(checkQueue).toHaveCount(0);
      const roles = await rows.locator(".gg-item-row-subtitle").allTextContents();
      expect(roles).toHaveLength(await rows.count());
      const ranks = roles.map((label) =>
        rosterRoles.findIndex(([role]) => label.toLowerCase().includes(role.toLowerCase()))
      );
      expect(ranks.every((rank) => rank >= 0)).toBe(true);
      expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
      const named = rows
        .filter({ has: app.locator(".gg-item-row-title").filter({ hasNotText: /^0x/i }) })
        .first();
      // The roster renders addresses while its independent name lookups settle.
      try {
        await named.waitFor({ state: "visible", timeout: 30_000 });
      } catch (error) {
        if (!(error instanceof Error) || error.name !== "TimeoutError") throw error;
        blocked("Needs a member whose Green Goods or ENS name resolves in this garden.");
      }
      const name = await named.locator(".gg-item-row-title").innerText();
      const roleText = await named.locator(".gg-item-row-subtitle").innerText();
      await named.click();
      const dialog = app.getByRole("dialog");
      await expect(dialog.getByRole("heading", { name, exact: true })).toBeVisible();
      await expect(dialog.getByTestId("member-photo")).toBeVisible();
      await expect(dialog.getByText(roleText, { exact: true })).toBeVisible();
      const fullAddress = await dialog
        .locator('[title^="0x"]')
        .evaluateAll((elements) =>
          elements
            .map((el) => el.getAttribute("title") ?? "")
            .find((t) => /^0x[\da-f]{40}$/i.test(t))
        );
      expect(fullAddress).toBeTruthy();
      for (const [role, field] of rosterRoles) {
        if (holds(field, fullAddress!.toLowerCase()))
          expect(roleText.toLowerCase()).toContain(role.toLowerCase());
      }
      await app
        .context()
        .grantPermissions(["clipboard-read", "clipboard-write"], { origin: profile.appOrigin });
      await dialog.getByRole("button", { name: "Copy Address" }).click();
      await expect.poll(() => app.evaluate(() => navigator.clipboard.readText())).toBe(fullAddress);
    });
  });
}
