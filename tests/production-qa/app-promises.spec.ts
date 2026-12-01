import type { Locator, Page } from "@playwright/test";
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

test.use({ identity: "gardener" });

interface Pool {
  garden: string;
  poolId: string;
  state: string;
}
interface PromiseRecord {
  commitmentId: string;
  poolId: string;
  cycleId: string;
  direction: string;
  state: string;
  creator: string;
  leadProvider: string | null;
  confirmers: string[];
  workUIDs: string[];
  evidenceCount: number;
  requirementCount: number;
  metadataCID: string | null;
}

async function records<T>(
  page: Page,
  endpoint: string,
  query: string,
  variables: Record<string, unknown>
): Promise<T> {
  return page.evaluate(
    async (input) => {
      const response = await fetch(input.endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: input.query, variables: input.variables }),
      });
      const result = await response.json();
      if (!response.ok || result.errors?.length || !result.data)
        throw new Error("The pool indexer could not answer the QA read.");
      return result.data;
    },
    { endpoint, query, variables }
  );
}

async function poolVisit(qa: QaCase) {
  if (!profile.gardenAddress || !profile.chainId)
    throw new Error("The private profile must identify the QA garden and chain.");
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  const archive = await qa.openSite("/");
  const [response] = await Promise.all([
    archive.waitForResponse(
      (reply) => /\bquery\s+Gardens\b/.test(reply.request().postData() ?? ""),
      { timeout: 30000 }
    ),
    archive.goto(new URL("/gardens", profile.appOrigin).href),
  ]);
  expect(response.ok()).toBe(true);
  const endpoint = response.url();
  const { CommitmentPool: pools } = await records<{ CommitmentPool: Pool[] }>(
    app,
    endpoint,
    `query QaPools($chain:Int!){
    CommitmentPool(where:{chainId:{_eq:$chain},registrationSeen:{_eq:true}},order_by:{poolId:asc}){garden poolId state}
  }`,
    { chain: profile.chainId }
  );
  const pool = pools.find((p) => p.garden.toLowerCase() === profile.gardenAddress);
  if (!pool) blocked("The gardener needs a QA garden with a registered pool.");
  const visit = async (garden: string) => {
    await app.goto(new URL("/home/" + garden, app.url()).href);
    const header = app.getByTestId("garden-header").filter({ visible: true });
    await header.getByTestId("tab-pool").click({ timeout: 30000 });
    await expect(header.getByTestId("tab-pool")).toHaveAttribute("aria-current", "true");
  };
  await visit(pool.garden);
  return { app, endpoint, pool, pools, visit };
}

async function openOffer(app: Page) {
  const choice = app.getByRole("button", { name: "Offer or Request", exact: true });
  // Older releases draw the two choices directly in the pool.
  const offer = app.getByRole("button", { name: /^Offer(?:$| Something you can)/ });
  await expect(choice.or(offer).first()).toBeVisible({ timeout: 30000 });
  if (await choice.isVisible()) await choice.click();
  await offer.click();
  await expect(app.getByLabel("Name it", { exact: true })).toBeVisible();
}

async function abandonedOffer(qa: QaCase) {
  const { app, pool, visit } = await poolVisit(qa);
  if (pool.state !== "OPEN") blocked("Needs an open pool in the gardener's QA garden.");
  await openOffer(app);
  const title = "SYNTHETIC QA ONLY local draft";
  const name = app.getByLabel("Name it", { exact: true });
  const units = app.locator("#compose-units");
  const next = app.getByRole("button", { name: "Next", exact: true });
  await name.fill(title);
  await next.click();
  await units.fill("7");
  const back = app.getByRole("button", { name: "Go back" });
  await back.click();
  await expect(name).toHaveValue(title);
  await back.click();
  await expect(app.getByTestId("garden-header").filter({ visible: true })).toBeVisible();
  await visit(pool.garden);
  // Open the same door again. The dialog covers the composer until a choice is made.
  const door = app.getByRole("button", { name: "Offer or Request", exact: true });
  const offer = app.getByRole("button", { name: /^Offer(?:$| Something you can)/ });
  await expect(door.or(offer).first()).toBeVisible({ timeout: 30000 });
  if (await door.isVisible()) await door.click();
  await offer.click();
  const dialog = app.getByRole("dialog", { name: "Resume Your Draft?" });
  await expect(dialog).toContainText(title);
  await expect(dialog).toContainText(/Saved on this device\s+\S+/);
  return { app, name, units, next, title, dialog, back, visit, pool };
}

test("PWA-110 Resume Draft restores the abandoned offer and its later answer", async ({ qa }) => {
  const { name, units, next, title, dialog } = await abandonedOffer(qa);
  await dialog.getByRole("button", { name: "Resume Draft" }).click();
  await expect(name).toHaveValue(title);
  await next.click();
  await expect(units).toHaveValue("7");
});

test("PWA-111 Start Fresh discards the abandoned offer across another visit", async ({ qa }) => {
  const { app, name, dialog, back, visit, pool } = await abandonedOffer(qa);
  await dialog.getByRole("button", { name: "Start Fresh" }).click();
  await expect(name).toHaveValue("");
  await back.click();
  await expect(app.getByTestId("garden-header").filter({ visible: true })).toBeVisible();
  await visit(pool.garden);
  await openOffer(app);
  await expect(dialog).toHaveCount(0);
  await expect(name).toHaveValue("");
});

test("PWA-122 The offer composer accepts the length limit at all three fields", async ({ qa }) => {
  const { app, pool } = await poolVisit(qa);
  if (pool.state !== "OPEN") blocked("Needs an open pool in the gardener's QA garden.");
  await openOffer(app);
  await app.getByRole("button", { name: /^A service/i }).click();
  const passage = "garden notes ".repeat(30).trim();
  await app
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"], { origin: profile.appOrigin });
  await app.evaluate((value) => navigator.clipboard.writeText(value), passage);
  const paste = async (field: Locator, limit: number) => {
    await field.fill("");
    await field.focus();
    await field.press("ControlOrMeta+v");
    await expect(field).toHaveValue(passage.slice(0, limit));
    await app.getByRole("button", { name: "Next", exact: true }).click();
  };
  await paste(app.locator("#compose-title"), 60);
  await paste(app.locator("#compose-label"), 24);
  await paste(app.locator("#compose-note"), 280);
  await expect(app.getByRole("heading", { name: "Before you place this" })).toBeVisible();
});

async function poolRecords(page: Page, endpoint: string, pool: Pool) {
  return records<{
    Commitment: PromiseRecord[];
    CommitmentCycle: { cycleId: string; state: string; startTime: string; endTime: string }[];
  }>(
    page,
    endpoint,
    `query QaPoolRecords($chain:Int!,$pool:numeric!){
    Commitment(where:{chainId:{_eq:$chain},poolId:{_eq:$pool},creationSeen:{_eq:true}}){commitmentId poolId cycleId direction state creator leadProvider confirmers workUIDs evidenceCount requirementCount metadataCID}
    CommitmentCycle(where:{chainId:{_eq:$chain},poolId:{_eq:$pool},seedSeen:{_eq:true}}){cycleId state startTime endTime}
  }`,
    { chain: profile.chainId, pool: pool.poolId }
  );
}

test("PWA-100 The pool filters its cycles, offers and requests and explains its closed or paused state", async ({
  qa,
}) => {
  const { app, pool, pools, endpoint, visit } = await poolVisit(qa);
  const data = await poolRecords(app, endpoint, pool);
  if (
    pool.state !== "OPEN" ||
    !data.CommitmentCycle.length ||
    !["OFFER", "REQUEST"].every((d) => data.Commitment.some((c) => c.direction === d))
  )
    blocked("Needs an open member pool with a dated cycle and existing offers and requests.");
  const charter = app.getByRole("button", { name: "What this pool is for" });
  await charter.click();
  const sheet = app.getByRole("dialog");
  await expect(sheet.getByRole("heading", { name: "What this pool is for" })).toBeVisible();
  await expect(sheet.locator("p").last()).toHaveText(/\S/);
  await sheet.getByRole("button", { name: /close/i }).click();
  const status = app.getByLabel("Status", { exact: true });
  await status.selectOption("all");
  const cycles = app
    .locator('button[aria-pressed][data-pressable="card"]')
    .filter({ hasText: /Season|Campaign/ });
  await expect(cycles).toHaveCount(data.CommitmentCycle.length);
  for (const card of await cycles.all()) {
    await expect(
      card.getByText(/^(?:Open|Ended|Canceled|Composted|Not open yet|Being set up)$/)
    ).toBeVisible();
    await expect(
      card.getByText(/(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d/)
    ).toBeVisible();
    await expect(card.locator("[title]")).toHaveText(/\S/);
  }
  const cycle = cycles.first();
  await cycle.click();
  await expect(cycle).toHaveAttribute("aria-pressed", "true");
  const row = app.locator("button[data-direction]");
  const empty = app.getByText("Nothing of this kind is live right now.", { exact: true });
  await expect(row.first().or(empty)).toBeVisible();
  const filtered = await row.allInnerTexts();
  await cycle.click();
  await expect(cycle).toHaveAttribute("aria-pressed", "false");
  const all = await row.allInnerTexts();
  expect(filtered.every((label) => all.includes(label))).toBe(true);
  const kind = app.getByLabel("Kind", { exact: true });
  for (const direction of ["OFFER", "REQUEST"]) {
    await kind.selectOption(direction);
    await expect(row.first()).toBeVisible();
    expect(
      await row.evaluateAll((rows) => rows.map((r) => r.getAttribute("data-direction")))
    ).toEqual(Array(await row.count()).fill(direction));
  }
  const single = row.and(app.locator('[data-component="CommitmentRow"]')).first();
  if (!(await single.isVisible())) blocked("Needs an individual request row in the member pool.");
  await single.click();
  await expect(app).toHaveURL(/\/commitments\/\d+$/);
  const id = new URL(app.url()).pathname.split("/").pop();
  expect(
    data.Commitment.some((c) => String(c.commitmentId) === id && c.direction === "REQUEST")
  ).toBe(true);
  await app.getByRole("button", { name: "Go back" }).click();
  await expect(app.getByTestId("garden-header").filter({ visible: true })).toBeVisible();
  await app.getByRole("button", { name: "Offer or Request", exact: true }).click();
  await expect(app.getByRole("dialog").getByRole("button", { name: /^Offer / })).toBeVisible();
  await expect(app.getByRole("dialog").getByRole("button", { name: /^Request / })).toBeVisible();
  await app.getByRole("dialog").getByRole("button", { name: /close/i }).click();
  const inactive = pools.find((p) => p.state === "PAUSED" || p.state === "CLOSED");
  if (!inactive) blocked("Needs a listed garden whose registered pool is paused or closed.");
  await visit(inactive.garden);
  await expect(
    app.getByText(
      inactive.state === "CLOSED" ? "This pool has closed" : /Your stewards have paused this pool/
    )
  ).toBeVisible();
  await expect(app.getByRole("button", { name: "Offer or Request" })).toHaveCount(0);
});

interface Requirement {
  commitmentId: string;
  requirementIndex: number;
  requiredCount: number;
  approvedCount: number;
}
interface Attribution {
  commitmentId: string;
  workUID: string;
  linked: boolean;
}
const finalStates = new Map([
  ["FULFILLED", "Kept"],
  ["RECONCILED", "Kept"],
  ["CANCELLED", "Withdrawn"],
  ["EXPIRED", "Lapsed"],
]);

test("PWA-101 Two commitment details show their recorded progress, people, evidence and work", async ({
  qa,
}) => {
  test.setTimeout(180000);
  const { app, pool, endpoint } = await poolVisit(qa);
  const { Commitment: items } = await poolRecords(app, endpoint, pool);
  const ids = items.map((c) => c.commitmentId);
  const data = await records<{
    CommitmentRequirement: Requirement[];
    CommitmentWorkAttribution: Attribution[];
  }>(
    app,
    endpoint,
    `query QaPoolProgress($chain:Int!,$ids:[numeric!]!){
      CommitmentRequirement(where:{chainId:{_eq:$chain},commitmentId:{_in:$ids},creationSeen:{_eq:true}},order_by:{requirementIndex:asc}){commitmentId requirementIndex requiredCount approvedCount}
      CommitmentWorkAttribution(where:{chainId:{_eq:$chain},commitmentId:{_in:$ids},linkSeen:{_eq:true},linked:{_eq:true}}){commitmentId workUID linked}
    }`,
    { chain: profile.chainId, ids }
  );
  const links = (item: PromiseRecord) =>
    data.CommitmentWorkAttribution.filter((l) => l.commitmentId === item.commitmentId);
  const rich = items.find((c) => Number(c.evidenceCount) > 0 && links(c).length);
  if (!rich)
    blocked("Needs a commitment in the member pool with both recorded evidence and linked work.");
  const viewer = identityAddress("gardener")!;
  const other = items.find(
    (c) => c.state !== rich.state && finalStates.has(c.state) && c.creator.toLowerCase() !== viewer
  );
  if (!other)
    blocked(
      "Needs a second commitment in another state on which the gardener has no act, such as another member's settled commitment."
    );
  const status = app.getByLabel("Status", { exact: true });
  await status.selectOption("all");
  const first = app.locator('button[data-component="CommitmentRow"]').first();
  await first.click();
  await expect(app).toHaveURL(/\/commitments\/\d+$/);
  await app.getByRole("button", { name: "Go back" }).click();
  await expect(app.getByTestId("tab-pool").filter({ visible: true })).toHaveAttribute(
    "aria-current",
    "true"
  );
  for (const c of [rich, other]) {
    const path = "/home/" + pool.garden + "/commitments/" + c.commitmentId;
    await app.goto(new URL(path, profile.appOrigin).href);
    const band = app.locator('[data-component="CommitmentStatusBand"]');
    const heading = app.getByRole("heading", { level: 1 }).filter({ visible: true });
    await expect(heading).toHaveText(/\S/);
    await expect(band).toBeVisible();
    const final = finalStates.get(c.state);
    if (final) {
      await expect(band.getByText(final, { exact: true })).toBeVisible();
      await expect(band).toHaveAttribute("data-tone", final === "Kept" ? "kept" : "neutral");
    } else {
      const expected: Record<string, RegExp> = {
        ACTIVE: /In progress|Partly approved|Proof added/,
        ACCEPTED: /In progress|Partly approved|Proof added/,
        READY_FOR_CONFIRMATION: /Waiting to be confirmed/,
        DISPUTED: /Under review by stewards/,
        OFFERED: /Offered|Past due/,
        REQUESTED: /Request|Past due/,
      };
      expect(expected[c.state], "the recorded state is understood").toBeDefined();
      await expect(band).toContainText(expected[c.state]);
      await expect(band).toHaveAttribute("data-tone", /^(attention|waiting|neutral)$/);
    }
    const requirements = data.CommitmentRequirement.filter(
      (r) => r.commitmentId === c.commitmentId
    );
    const progress = app.locator('[data-component="CommitmentProgress"]');
    for (const [i, r] of requirements.entries()) {
      const bar = progress.getByRole("progressbar").nth(i);
      await expect(bar).toHaveAttribute("aria-valuemax", String(r.requiredCount));
      await expect(bar).toHaveAttribute(
        "aria-valuenow",
        String(Math.min(r.approvedCount, r.requiredCount))
      );
    }
    const people = app
      .locator("section")
      .filter({ has: app.getByRole("heading", { name: "What was promised", exact: true }) })
      .last();
    for (const address of new Set(
      [c.creator, c.leadProvider, ...(c.confirmers ?? [])].filter(
        (a): a is string => !!a && !/^0x0+$/i.test(a)
      )
    )) {
      await expect
        .poll(async () =>
          people.evaluate(
            (section, account) =>
              Array.from(section.querySelectorAll("[popover], [title]")).some(
                (el) =>
                  (el.getAttribute("title") ?? "").toLowerCase().includes(account) ||
                  (el.textContent ?? "").toLowerCase().includes(account)
              ),
            address.toLowerCase()
          )
        )
        .toBe(true);
      if (address.toLowerCase() === viewer)
        await expect(people.getByText("You", { exact: true }).first()).toBeVisible();
    }
    if (Number(c.evidenceCount) > 0)
      await expect(
        app.locator('[data-component="CommitmentEvidence"] [data-component="EvidenceStrip"]')
      ).toHaveCount(Number(c.evidenceCount));
    const linked = app.getByRole("list", { name: "Linked work" }).getByRole("button");
    if (links(c).length) {
      await expect(linked).toHaveCount(links(c).length);
      await linked.first().click();
      await expect(app).toHaveURL(/\/work\/0x[0-9a-f]{64}$/i);
      expect(
        links(c).some(
          (l) =>
            l.workUID.toLowerCase() === new URL(app.url()).pathname.split("/").pop()?.toLowerCase()
        )
      ).toBe(true);
      await app.getByRole("button", { name: "Go back" }).click();
      await expect(band).toBeVisible();
    }
    if (c === other)
      await expect(app.locator('[data-component="CommitmentActionBar"]')).toHaveCount(0);
  }
});

interface Attestation {
  id: string;
  recipient: string;
  timeCreated: string | number;
  decodedDataJson: string;
}
function workField<T>(a: Attestation, name: string): T | undefined {
  const fields: { name: string; value: { value: T } }[] = JSON.parse(a.decodedDataJson);
  return fields.find((f) => f.name === name)?.value.value;
}

test("PWA-105 A reviewed submission shows its media and feedback, and linked work opens its commitment", async ({
  qa,
}) => {
  test.setTimeout(180000);
  if (!profile.gardenAddress) throw new Error("The configured garden is missing.");
  const garden = profile.gardenAddress;
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  const workReplies: import("@playwright/test").Response[] = [];
  const decisionReplies: import("@playwright/test").Response[] = [];
  app.on("response", (response) => {
    const request = response.request();
    const data = request.postData();
    if (
      data?.includes("WorkListPage") &&
      request.postDataJSON()?.variables?.where?.recipient?.equals?.toLowerCase() === garden
    )
      workReplies.push(response);
    if (data?.includes("WorkApprovalsForWorks")) decisionReplies.push(response);
  });
  await app.goto(new URL("/home/" + garden, profile.appOrigin).href);
  const header = app.getByTestId("garden-header").filter({ visible: true });
  await header.getByTestId("tab-work").click();
  const cards = app.locator('button[data-component="WorkCard"]:visible');
  const empty = app.getByText("No work yet, get started by submitting new work.", { exact: true });
  await expect(cards.first().or(empty)).toBeVisible({ timeout: 30000 });
  if (await empty.isVisible())
    blocked(
      "Needs reviewed work with media and feedback, and a work linked to a commitment in the gardener's garden."
    );
  const older = app.getByRole("button", { name: "Show older work" });
  while (await older.isVisible()) {
    const before = await cards.count();
    await older.click();
    await expect
      .poll(async () => !(await older.isVisible()) || (await cards.count()) > before)
      .toBe(true);
  }
  const attestations = async (replies: import("@playwright/test").Response[]) => {
    const rows = new Map<string, Attestation>();
    for (const reply of replies) {
      const payload = await reply.json();
      expect(reply.ok()).toBe(true);
      expect(payload.errors ?? []).toEqual([]);
      expect(Array.isArray(payload.data?.attestations)).toBe(true);
      for (const a of payload.data.attestations as Attestation[]) rows.set(a.id.toLowerCase(), a);
    }
    return [...rows.values()];
  };
  await expect.poll(() => workReplies.length).toBeGreaterThan(0);
  await expect.poll(() => decisionReplies.length).toBeGreaterThan(0);
  const works = await attestations(workReplies);
  const decisions = await attestations(decisionReplies);
  const reviewed = works.find(
    (w) =>
      workField<string[]>(w, "media")?.length &&
      decisions.some(
        (d) =>
          workField<string>(d, "workUID")?.toLowerCase() === w.id.toLowerCase() &&
          !!workField<string>(d, "feedback")?.trim()
      )
  );
  if (!reviewed)
    blocked(
      "Needs a reviewed submission with original media and a steward's feedback in the gardener's garden."
    );
  const decision = decisions
    .filter((d) => workField<string>(d, "workUID")?.toLowerCase() === reviewed.id.toLowerCase())
    .sort((a, b) => Number(b.timeCreated) - Number(a.timeCreated))[0];
  const openWork = async (w: Attestation) => {
    const stamp = new Date(Number(w.timeCreated) * 1000).toISOString();
    const matches = cards.filter({ has: app.locator('time[datetime="' + stamp + '"]') });
    const count = await matches.count();
    expect(count, "the Work tab lists the indexed submission").toBeGreaterThan(0);
    for (let i = 0; i < count; i++) {
      const card = matches.nth(i);
      await card.click();
      await expect(app).toHaveURL(/\/work\/0x[\da-f]{64}$/i);
      if (new URL(app.url()).pathname.toLowerCase().endsWith("/" + w.id.toLowerCase())) return;
      await app.getByRole("button", { name: "Go back" }).click();
      await expect(header).toBeVisible();
    }
    throw new Error("No work card opened the expected record.");
  };
  await openWork(reviewed);
  await expect(app.getByRole("heading", { name: "Details", exact: true })).toBeVisible();
  await expect(app.getByRole("heading", { name: "Media", exact: true })).toBeVisible();
  const approval = workField<boolean | string | number>(decision, "approved");
  const approved = [true, "true", "1", 1].includes(approval ?? false);
  await expect(
    app
      .getByText(approved ? /^Approved(?: by steward)?$/ : /^(Rejected|Not yet approved)$/i)
      .filter({ visible: true })
      .first()
  ).toBeVisible();
  await expect(
    app
      .getByText(workField<string>(decision, "feedback")!, { exact: true })
      .filter({ visible: true })
      .first()
  ).toBeVisible();
  const description = workField<string>(reviewed, "feedback");
  if (description?.trim())
    await expect(
      app.getByText(description, { exact: true }).filter({ visible: true }).first()
    ).toBeVisible();
  const media = workField<string[]>(reviewed, "media")!;
  const displayed = app.locator("img:visible,video:visible");
  await expect
    .poll(() =>
      displayed.evaluateAll(
        (els, cids) =>
          els.some((el) => {
            const src =
              el instanceof HTMLVideoElement ? el.currentSrc : (el as HTMLImageElement).currentSrc;
            return (
              cids.some((cid) => src.includes(cid.replace(/^ipfs:\/\//, ""))) &&
              (el instanceof HTMLVideoElement
                ? el.readyState > 0
                : (el as HTMLImageElement).naturalWidth > 0)
            );
          }),
        media
      )
    )
    .toBe(true);
  const [download] = await Promise.all([
    app.waitForEvent("download", { timeout: 20000 }),
    app.getByRole("button", { name: "Download Media" }).click(),
  ]);
  expect(await download.failure()).toBeNull();
  const stream = await download.createReadStream();
  let bytes = 0;
  for await (const chunk of stream) bytes += chunk.length;
  expect(bytes).toBeGreaterThan(0);
  await app.getByRole("button", { name: "Go back" }).click();
  await expect(header).toBeVisible();
  const archive = await qa.openSite("/");
  const [indexer] = await Promise.all([
    archive.waitForResponse((r) => /\bquery\s+Gardens\b/.test(r.request().postData() ?? "")),
    archive.goto(new URL("/gardens", profile.appOrigin).href),
  ]);
  const { CommitmentWorkAttribution: links } = await records<{
    CommitmentWorkAttribution: Attribution[];
  }>(
    app,
    indexer.url(),
    `query QaLinkedGardenWork($chain:Int!,$ids:[String!]!){
    CommitmentWorkAttribution(where:{chainId:{_eq:$chain},workUID:{_in:$ids},linkSeen:{_eq:true},linked:{_eq:true}},order_by:{updatedAt:desc}){workUID commitmentId linked}
  }`,
    { chain: profile.chainId, ids: works.map((w) => w.id.toLowerCase()) }
  );
  const link = links[0];
  if (!link) blocked("Needs a submission in the gardener's garden linked to a commitment.");
  const linkedWork = works.find((w) => w.id.toLowerCase() === link.workUID.toLowerCase())!;
  await openWork(linkedWork);
  const fulfills = app.locator('[data-component="WorkFulfillsRow"]').getByRole("button");
  await expect(fulfills).toContainText(/Fulfills\s+\S+/);
  await fulfills.click();
  await expect(app).toHaveURL(new RegExp("/commitments/" + link.commitmentId + "$"));
  await app.getByRole("button", { name: "Go back" }).click();
  await expect(fulfills).toBeVisible();
  await app.getByRole("button", { name: "Go back" }).click();
  await expect(header.getByRole("heading", { name: profile.gardenName })).toBeVisible();
});

for (const identity of ["gardener", "steward"] as const) {
  test.describe(identity + " reads withdrawal eligibility", () => {
    test.use({ identity });
    test(`PWA-133 Only the creator can withdraw an untaken offer with a separate confirmer (${identity})`, async ({
      qa,
    }) => {
      const { app, pool, endpoint } = await poolVisit(qa);
      const { Commitment: items } = await poolRecords(app, endpoint, pool);
      const gardener = identityAddress("gardener")!;
      const steward = identityAddress("steward")!;
      const offer = items.find((item) => {
        const creator = item.creator.toLowerCase();
        const counterpart = creator === steward ? gardener : creator === gardener ? steward : null;
        return (
          item.state === "OFFERED" &&
          item.direction === "OFFER" &&
          counterpart &&
          item.confirmers?.some((a) => a.toLowerCase() === counterpart)
        );
      });
      if (!offer)
        blocked(
          "Needs an untaken offer made by the QA gardener or steward that explicitly names the other as confirmer."
        );
      await app.goto(
        new URL("/home/" + pool.garden + "/commitments/" + offer.commitmentId, profile.appOrigin)
          .href
      );
      await expect(app.locator('[data-component="CommitmentStatusBand"]')).toContainText(
        /Offered|Past due/
      );
      const withdraw = app.getByRole("button", { name: "Withdraw This", exact: true });
      if (offer.creator.toLowerCase() === identityAddress(identity))
        await expect(withdraw).toBeEnabled({ timeout: 30000 });
      else {
        await expect(app.getByText("Confirms it", { exact: true })).toBeVisible();
        await expect(app.getByText("You", { exact: true }).first()).toBeVisible();
        await expect(withdraw).toHaveCount(0);
      }
    });
  });
}
