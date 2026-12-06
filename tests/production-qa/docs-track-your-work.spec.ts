// DOCS-017: the Track Your Work guide walked in the App as the gardener it addresses
// (docs/docs/community/gardener-guide/track-status-and-attestations.mdx). docs.spec.ts checks
// that the page's labels ship and its images load; this file follows its steps on the QA
// gardener's own work: a submission in review, one approved and one rejected with the steward's
// feedback, the certificate, the garden's cookie jar, and approved work counted toward a promise.
// Each step is Blocked when the gardener's records lack what it reads. The guide's writes (a jar
// claim, a promise's confirmation, resubmitting rejected work) stay Blocked on write approval as
// named steps below.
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

/**
 * The gardener's works in the QA garden, as Your Work reads them: works the gardener attested,
 * and the latest decision on each among those the garden received.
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
  const { decisions } = await easInPage<{ decisions: Attestation[] }>(
    app,
    `query QaGardenDecisions($where: AttestationWhereInput) { decisions: attestations(where: $where, orderBy: [{ timeCreated: desc }], take: 500) { ${RECORD} } }`,
    {
      where: {
        schemaId: { equals: schemas.workApprovalSchemaUID },
        recipient: { equals: getAddress(garden) },
        revoked: { equals: false },
      },
    }
  );
  const latest = (work: Attestation) =>
    decisions.find((d) => String(field(d, "workUID")).toLowerCase() === work.id.toLowerCase());
  const outcome = (work: Attestation, decision?: Attestation): Outcome => ({
    id: work.id,
    title: String(field(work, "title") ?? "").trim(),
    feedback: decision ? String(field(decision, "feedback") ?? "").trim() : undefined,
  });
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
    // The guide reads each decision's feedback, so the walk takes decisions that have some.
    const decided = outcome(work, decision);
    if (field(decision, "approved") === true) {
      approvedIds.push(work.id);
      if (decided.feedback) approved ??= decided;
    } else if (decided.feedback) rejected ??= decided;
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

  test(`DOCS-017 Track Your Work guide steps walk true in the App: statuses, decisions, feedback, the certificate and the jar`, async ({
    qa,
  }) => {
    test.setTimeout(300_000);
    const { app, gardener, garden, gardenName } = await signedInGardener(qa);
    const { inReview, approved, rejected } = await ownWork(app, gardener, garden);
    const missing = [
      !inReview && "in review",
      !approved && "approved with the steward's feedback",
      !rejected && "rejected with the steward's feedback",
    ].filter(Boolean);
    if (missing.length)
      blocked(`Needs the QA gardener's own work in the QA garden that is ${missing.join(", ")}.`);
    const steps: string[] = [];

    // 1. Open Your Work: Home names the garden, and the button opens Pending and Completed.
    await app.goto(new URL("/home", app.url()).href);
    await expect(
      app.locator('[data-component="GardenChip"]').first(),
      `${GUIDE}: Home names the garden at the top`
    ).toContainText(gardenName, { timeout: 45_000 });
    const pending = await yourWork(app, "Pending");
    steps.push("Your Work opens on Pending and Completed");

    // 2. Read the status: the submission with the steward reads In review.
    const reviewRow = pending
      .getByTestId("pending-list")
      .getByRole("listitem")
      .filter({ hasText: inReview!.title });
    await expect(reviewRow.first(), `${GUIDE}: the submission in review is on Pending`).toBeVisible(
      {
        timeout: 30_000,
      }
    );
    await expect(reviewRow.first(), `${GUIDE}: it carries the In review label`).toContainText(
      "In review"
    );
    steps.push("Pending labels the submission In review");

    // 3. See the decision: Completed marks each outcome; each page shows the steward's feedback.
    const completed = await yourWork(app, "Completed");
    const decided = (outcome: Outcome, label: "Approved" | "Rejected") =>
      completed.getByRole("listitem").filter({ hasText: outcome.title }).filter({ hasText: label });
    await expect(
      decided(approved!, "Approved").first(),
      `${GUIDE}: Completed marks the approved work Approved`
    ).toBeVisible({ timeout: 30_000 });
    await expect(
      decided(rejected!, "Rejected").first(),
      `${GUIDE}: Completed marks the rejected work Rejected`
    ).toBeVisible();
    await expect(
      completed
        .getByRole("button", { name: "Year", exact: true })
        .or(completed.getByRole("option", { name: "Year", exact: true })),
      `${GUIDE}: Completed offers the Year time filter`
    ).toHaveCount(1);
    steps.push("Completed marks Approved and Rejected and offers Year");

    await decided(approved!, "Approved").first().click();
    await expect(app, "the approved item opens its page").toHaveURL(
      new RegExp(`/work/${approved!.id}$`, "i")
    );
    await expect(
      app.getByRole("heading", { name: "Your submission has been approved", exact: true }),
      `${GUIDE}: the approved page says Your submission has been approved`
    ).toBeVisible({ timeout: 30_000 });
    await expect(app.getByText("Review feedback", { exact: true }).first()).toBeVisible();
    await expect(
      app.getByText(approved!.feedback!, { exact: true }).first(),
      `${GUIDE}: Review feedback is what the steward wrote`
    ).toBeVisible();
    const certificate = app.getByRole("button", { name: "View Certificate", exact: true });
    await expect(certificate, `${GUIDE}: Actions offers View Certificate`).toBeVisible();
    const opened = app.context().waitForEvent("page", { timeout: 15_000 });
    await certificate.click();
    const record = await opened;
    await expect
      .poll(() => record.url(), { message: "View Certificate opens the work's public record" })
      .toMatch(new RegExp(approved!.id, "i"));
    await record.close();
    steps.push("the approved page shows its feedback and opens its certificate");

    await (await yourWork(app, "Completed"))
      .getByRole("listitem")
      .filter({ hasText: rejected!.title })
      .filter({ hasText: "Rejected" })
      .first()
      .click();
    await expect(app, "the rejected item opens its page").toHaveURL(
      new RegExp(`/work/${rejected!.id}$`, "i")
    );
    await expect(
      app.getByText("Not yet approved", { exact: true }).first(),
      `${GUIDE}: the rejected page says Not yet approved`
    ).toBeVisible({ timeout: 30_000 });
    await expect(
      app.getByText(rejected!.feedback!, { exact: true }).first(),
      `${GUIDE}: Review feedback gives the steward's reason`
    ).toBeVisible();
    steps.push("the rejected page says Not yet approved with the steward's reason");

    // The garden's shared fund: Your Wallet, Cookies, the garden's jar and its claim form.
    await app.goto(new URL("/home", app.url()).href);
    await app.getByRole("button", { name: "Your Wallet", exact: true }).click();
    const wallet = app.getByRole("dialog");
    await wallet.getByText("Cookies", { exact: true }).click();
    const jars = wallet.getByRole("button", { name: /a claim/i });
    await expect(
      jars.first(),
      `${GUIDE}: Cookies lists the garden's jar with its limit per claim`
    ).toBeVisible({ timeout: 45_000 });
    await expect(wallet.getByText(gardenName, { exact: true }).first()).toBeVisible();
    await jars.first().click();
    await expect(
      wallet.getByText(/per claim,/).first(),
      `${GUIDE}: the claim form says the limit per claim and how often`
    ).toBeVisible();
    await expect(wallet.getByText("Purpose", { exact: false }).first()).toBeVisible();
    await expect(wallet.getByRole("button", { name: "Claim", exact: true })).toBeVisible();
    steps.push("Cookies opens the garden's jar with its limit, cadence, Purpose and Claim");

    test.info().annotations.push({ type: "walked", description: steps.join("; ") });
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
    await app.goto(new URL(`/home/${garden}/commitments/${links[0].commitmentId}`, app.url()).href);
    const linked = app.getByRole("list", { name: "Linked work" });
    await expect(linked, `${GUIDE}: the promise lists its linked work`).toBeVisible({
      timeout: 30_000,
    });
    await expect(linked, `${GUIDE}: the work is Approved`).toContainText("Approved");
    await expect(linked, `${GUIDE}: the work is Counted toward this promise`).toContainText(
      "Counted toward this promise"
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
