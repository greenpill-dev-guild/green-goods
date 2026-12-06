// DOCS-017: the Track Your Work guide walked in the App as the gardener it addresses
// (docs/docs/community/gardener-guide/track-status-and-attestations.mdx). docs.spec.ts checks
// that the page's labels ship and its images load; this file follows its steps on the QA
// gardener's own work: a submission in review, one approved and one rejected with the steward's
// feedback, the certificate, the garden's cookie jar, and approved work counted toward a promise.
// Each step is its own test, Blocked when the gardener's records lack what that step reads, so the
// other steps still run. The guide's writes (a jar claim, a promise's confirmation, resubmitting
// rejected work) stay Blocked on write approval as named steps below.
import type { Locator, Page } from "@playwright/test";
import { getAddress } from "viem";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import { query } from "./qa-indexer";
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

const GUIDE = "/community/gardener-guide/track-status-and-attestations";
const EAS = "https://arbitrum.easscan.org/graphql";
const RECORD = "id attester recipient timeCreated decodedDataJson";

interface Attestation {
  id: string;
  attester: string;
  recipient: string;
  timeCreated: number;
  decodedDataJson: string;
}

function field(record: Attestation, name: string): unknown {
  const fields = JSON.parse(record.decodedDataJson) as {
    name: string;
    value: { value: unknown };
  }[];
  return fields.find((f) => f.name === name)?.value.value;
}

/** Reads EAS from inside the App, so the read answers as the page's own reads do. */
async function easInPage<T>(app: Page, document: string, variables: Record<string, unknown>) {
  return app.evaluate(
    async ({ url, document, variables }) => {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: document, variables }),
      });
      const body = (await response.json()) as { data?: unknown; errors?: unknown[] };
      if (!response.ok || body.errors?.length || !body.data)
        throw new Error(`EAS read failed: ${JSON.stringify(body.errors ?? response.status)}`);
      return body.data;
    },
    { url: EAS, document, variables }
  ) as Promise<T>;
}

interface Outcome {
  id: string;
  title: string;
  feedback?: string;
}

/** Completed's longest period: a decided example older than this cannot be listed. */
const YEAR_SECONDS = 365 * 24 * 60 * 60;

/**
 * The gardener's works in the QA garden, as Your Work reads them: works the gardener attested, and
 * the latest decision on each among those Your Work finds (sent to the garden, or, for older ones,
 * to the gardener). Decisions are read for those works by UID, so a busy garden's newer decisions
 * never hide an older work's. Decided examples come from the last year and carry feedback, which
 * the guide reads.
 */
async function ownWork(app: Page, gardener: string, garden: string) {
  const { schemas } = deployment as unknown as {
    schemas: { workSchemaUID: string; workApprovalSchemaUID: string };
  };
  const { works } = await easInPage<{ works: Attestation[] }>(
    app,
    `query QaOwnWork($where: AttestationWhereInput) { works: attestations(where: $where, orderBy: [{ timeCreated: desc }], take: 200) { ${RECORD} } }`,
    {
      where: {
        schemaId: { equals: schemas.workSchemaUID },
        attester: { equals: getAddress(gardener) },
        recipient: { equals: getAddress(garden) },
        revoked: { equals: false },
      },
    }
  );
  const decisions: Attestation[] = [];
  for (let start = 0; start < works.length; start += 20) {
    const batch = works.slice(start, start + 20);
    const { rows } = await easInPage<{ rows: Attestation[] }>(
      app,
      `query QaWorkDecisions($where: AttestationWhereInput) { rows: attestations(where: $where, orderBy: [{ timeCreated: desc }], take: 500) { ${RECORD} } }`,
      {
        where: {
          schemaId: { equals: schemas.workApprovalSchemaUID },
          recipient: { in: [getAddress(garden), getAddress(gardener)] },
          revoked: { equals: false },
          OR: batch.map((work) => ({ decodedDataJson: { contains: work.id } })),
        },
      }
    );
    decisions.push(...rows);
  }
  decisions.sort((a, b) => b.timeCreated - a.timeCreated);
  const latest = (work: Attestation) =>
    decisions.find((d) => String(field(d, "workUID")).toLowerCase() === work.id.toLowerCase());
  const outcome = (work: Attestation, decision?: Attestation): Outcome => ({
    id: work.id,
    title: String(field(work, "title") ?? "").trim(),
    feedback: decision ? String(field(decision, "feedback") ?? "").trim() : undefined,
  });
  const yearAgo = Date.now() / 1000 - YEAR_SECONDS;
  let inReview: Outcome | undefined;
  let approved: Outcome | undefined;
  let rejected: Outcome | undefined;
  const approvedIds: string[] = [];
  for (const work of works) {
    const decision = latest(work);
    if (!decision) {
      inReview ??= outcome(work);
      continue;
    }
    const isApproved = field(decision, "approved") === true;
    if (isApproved) approvedIds.push(work.id);
    const decided = outcome(work, decision);
    if (Number(work.timeCreated) < yearAgo || !decided.feedback) continue;
    if (isApproved) approved ??= decided;
    else rejected ??= decided;
  }
  return { inReview, approved, rejected, approvedIds };
}

/** Your Work, opened from Home's button, on the named tab. */
async function yourWork(app: Page, tab: "Pending" | "Completed"): Promise<Locator> {
  const sheet = app.getByRole("dialog", { name: "Your Work" });
  if (!(await sheet.isVisible())) {
    await app.goto(new URL("/home", app.url()).href);
    const button = app.getByTestId("work-dashboard-button");
    await expect(button, "Home's Your Work button").toBeEnabled({ timeout: 30_000 });
    await button.click();
  }
  await expect(sheet, "Your Work opens").toBeVisible({ timeout: 30_000 });
  const sections = sheet.getByRole("group", { name: "Work sections" });
  await sections.getByRole("button", { name: tab, exact: true }).click();
  await expect(sections.getByRole("button", { name: tab, exact: true })).toHaveAttribute(
    "aria-current",
    "true"
  );
  return sheet;
}

/** Completed with its time filter on Year, as the guide says to look for older decisions. */
async function completedThisYear(app: Page): Promise<Locator> {
  const completed = await yourWork(app, "Completed");
  const period = completed.getByRole("combobox", { name: "Time period", exact: true });
  await period.selectOption("year");
  await expect(period, `${GUIDE}: Completed's time filter is on Year`).toHaveValue("year");
  return completed;
}

/** The App signed in as the QA gardener, with the indexer endpoint it queries. */
async function signedInGardener(qa: QaCase) {
  const gardener = identityAddress("gardener");
  const garden = profile.gardenAddress;
  const gardenName = profile.gardenName;
  if (profile.chainId !== 42161 || !gardener || !garden || !gardenName)
    blocked("Needs the Arbitrum QA garden and the QA gardener.");
  const app = await qa.openApp();
  const indexers: string[] = [];
  app.on("request", (request) => {
    if (/\/v1\/graphql(?:\?|$)/.test(request.url())) indexers.push(request.url());
  });
  await skipTermsWhenAsked(app);
  await signInApp(app);
  return { app, indexers, gardener, garden, gardenName };
}

test.describe("Track Your Work, walked as the gardener", () => {
  test.use({ identity: "gardener" });

  test("DOCS-017 Track Your Work guide step: Home names the garden and Your Work opens on Pending and Completed", async ({
    qa,
  }) => {
    const { app, gardenName } = await signedInGardener(qa);
    await app.goto(new URL("/home", app.url()).href);
    await expect(
      app.locator('[data-component="GardenChip"]').first(),
      `${GUIDE}: Home names the garden at the top`
    ).toContainText(gardenName, { timeout: 45_000 });
    await yourWork(app, "Pending");
    await yourWork(app, "Completed");
  });

  test("DOCS-017 Track Your Work guide step: Pending labels the submission with the steward In review", async ({
    qa,
  }) => {
    const { app, gardener, garden } = await signedInGardener(qa);
    const { inReview } = await ownWork(app, gardener, garden);
    if (!inReview) blocked("Needs the QA gardener's own work in the QA garden that is in review.");
    const row = (await yourWork(app, "Pending"))
      .getByTestId("pending-list")
      .getByRole("listitem")
      .filter({ hasText: inReview.title });
    await expect(row.first(), `${GUIDE}: the submission in review is on Pending`).toBeVisible({
      timeout: 30_000,
    });
    await expect(row.first(), `${GUIDE}: it carries the In review label`).toContainText(
      "In review"
    );
  });

  test("DOCS-017 Track Your Work guide step: Completed marks approved work, its page shows the feedback and opens the certificate", async ({
    qa,
  }) => {
    const { app, gardener, garden } = await signedInGardener(qa);
    const { approved } = await ownWork(app, gardener, garden);
    if (!approved)
      blocked(
        "Needs the QA gardener's own work in the QA garden approved in the last year with the steward's feedback."
      );
    const row = (await completedThisYear(app))
      .getByRole("listitem")
      .filter({ hasText: approved.title })
      .filter({ hasText: "Approved" });
    await expect(row.first(), `${GUIDE}: Completed marks the approved work Approved`).toBeVisible({
      timeout: 30_000,
    });
    await row.first().click();
    await expect(app, "the approved item opens its own page").toHaveURL(
      new RegExp(`/work/${approved.id}$`, "i")
    );
    await expect(
      app.getByRole("heading", { name: "Your submission has been approved", exact: true }),
      `${GUIDE}: the approved page says Your submission has been approved`
    ).toBeVisible({ timeout: 30_000 });
    await expect(app.getByText("Review feedback", { exact: true }).first()).toBeVisible();
    await expect(
      app.getByText(approved.feedback!, { exact: true }).first(),
      `${GUIDE}: Review feedback is what the steward wrote`
    ).toBeVisible();
    const certificate = app.getByRole("button", { name: "View Certificate", exact: true });
    await expect(certificate, `${GUIDE}: Actions offers View Certificate`).toBeVisible();
    const opened = app.context().waitForEvent("page", { timeout: 15_000 });
    await certificate.click();
    const record = await opened;
    await expect
      .poll(() => record.url(), { message: "View Certificate opens the work's public record" })
      .toMatch(new RegExp(approved.id, "i"));
    await record.close();
  });

  test("DOCS-017 Track Your Work guide step: Completed marks rejected work, and its page says Not yet approved with the reason", async ({
    qa,
  }) => {
    const { app, gardener, garden } = await signedInGardener(qa);
    const { rejected } = await ownWork(app, gardener, garden);
    if (!rejected)
      blocked(
        "Needs the QA gardener's own work in the QA garden rejected in the last year with the steward's feedback."
      );
    const row = (await completedThisYear(app))
      .getByRole("listitem")
      .filter({ hasText: rejected.title })
      .filter({ hasText: "Rejected" });
    await expect(row.first(), `${GUIDE}: Completed marks the rejected work Rejected`).toBeVisible({
      timeout: 30_000,
    });
    await row.first().click();
    await expect(app, "the rejected item opens its own page").toHaveURL(
      new RegExp(`/work/${rejected.id}$`, "i")
    );
    await expect(
      app.getByText("Not yet approved", { exact: true }).first(),
      `${GUIDE}: the rejected page says Not yet approved`
    ).toBeVisible({ timeout: 30_000 });
    await expect(
      app.getByText(rejected.feedback!, { exact: true }).first(),
      `${GUIDE}: Review feedback gives the steward's reason`
    ).toBeVisible();
  });

  test("DOCS-017 Track Your Work guide step: Cookies opens the garden's jar with its limit, cadence, Purpose and Claim", async ({
    qa,
  }) => {
    const { app, gardenName } = await signedInGardener(qa);
    await app.goto(new URL("/home", app.url()).href);
    // The garden the guide means is the one Home names.
    await expect(app.locator('[data-component="GardenChip"]').first()).toContainText(gardenName, {
      timeout: 45_000,
    });
    await app.getByRole("button", { name: "Your Wallet", exact: true }).click();
    const wallet = app.getByRole("dialog");
    await wallet.getByText("Cookies", { exact: true }).click();
    // Each garden's jars sit under a heading with its name; only this garden's are read.
    const heading = wallet.getByRole("heading", { name: gardenName, exact: true, level: 4 });
    await expect(heading, `${GUIDE}: Cookies has a heading for the garden on Home`).toBeVisible({
      timeout: 45_000,
    });
    const section = heading.locator("xpath=..");
    const jar = section.getByRole("button", { name: /a claim/i }).first();
    await expect(jar, `${GUIDE}: the garden's jar row says its limit per claim`).toBeVisible();
    await jar.click();
    await expect(jar).toHaveAttribute("aria-expanded", "true");
    // The form the row opens, by the id the row names, found within this garden's section.
    const panel = await jar.getAttribute("aria-controls");
    if (!panel) throw new Error("The jar row names no claim form.");
    const form = section.locator(`[id="${panel}"]`);
    await expect(form, "the claim form opens under the same garden").toHaveCount(1);
    await expect(
      form.getByText(/per claim,/),
      `${GUIDE}: the claim form says the limit per claim and how often`
    ).toBeVisible();
    await expect(form.getByText("Purpose", { exact: false }).first()).toBeVisible();
    await expect(form.getByRole("button", { name: "Claim", exact: true })).toBeVisible();
  });

  test("DOCS-017 Track Your Work guide step: work for a promise reads Linked, Approved and Counted toward this promise", async ({
    qa,
  }) => {
    test.setTimeout(180_000);
    const { app, indexers, gardener, garden } = await signedInGardener(qa);
    const { approvedIds } = await ownWork(app, gardener, garden);
    await expect.poll(() => indexers.length, { message: "the App's indexer" }).toBeGreaterThan(0);
    // A credit record's id is the chain and the work's lowercase UID.
    const { CommitmentWorkAttribution: links } = await query<{
      CommitmentWorkAttribution: { workUID: string; commitmentId: string }[];
    }>(
      app,
      indexers[0],
      `query QaDocsCounted($ids: [String!]!) { CommitmentWorkAttribution(where: {id: {_in: $ids}, linked: {_eq: true}, creditActive: {_eq: true}}) { workUID commitmentId } }`,
      { ids: approvedIds.map((id) => `42161-${id.toLowerCase()}`) }
    );
    if (!links.length)
      blocked(
        "Needs the QA gardener's approved work counted toward a promise; none of their approved work is linked to one."
      );
    const link = links[0];
    await app.goto(new URL(`/home/${garden}/commitments/${link.commitmentId}`, app.url()).href);
    const linked = app.getByRole("list", { name: "Linked work" });
    await expect(linked, `${GUIDE}: the promise lists its linked work`).toBeVisible({
      timeout: 30_000,
    });
    // The work's row: its status line's id ends with the work UID's first eight hex digits.
    const prefix = link.workUID.toLowerCase().replace(/^0x/, "").slice(0, 8);
    const status = `[role="status"][id$="-${prefix}" i]`;
    const row = linked.getByRole("listitem").filter({ has: app.locator(status) });
    await expect(row, "the promise lists the gardener's counted work once").toHaveCount(1);
    await expect(row.getByRole("button").first(), `${GUIDE}: the work is Approved`).toContainText(
      "Approved"
    );
    await expect(
      row.locator(status),
      `${GUIDE}: the work is Counted toward this promise`
    ).toContainText("Counted toward this promise");
    await row.getByRole("button").first().click();
    await expect(app, "the row opens that work").toHaveURL(
      new RegExp(`/work/${link.workUID}$`, "i")
    );
  });

  const writes: Record<string, string> = {
    "jar claim":
      "Claiming from the garden's cookie jar sends a withdrawal, so it needs Afo's scoped write approval for one claim by the QA gardener.",
    "promise confirmation":
      "Confirming a kept promise sends a confirmation, so it needs Afo's scoped write approval for one confirmation on a QA promise.",
    "resubmitting rejected work":
      "Submitting the rejected work again uploads media and sends a new work attestation, so it needs Afo's scoped write approval for one submission by the QA gardener.",
  };
  for (const [step, reason] of Object.entries(writes)) {
    test(`DOCS-017 Track Your Work guide step: ${step}`, async () => {
      blocked(reason);
    });
  }
});
