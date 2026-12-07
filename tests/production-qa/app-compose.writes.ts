// Lane B App cases that place a new promise from a garden's Promises tab (QA catalog PWA-081,
// PWA-108, PWA-109), as the QA gardener in the test garden. Each walks the four beats (What, How
// much, Details, Review) and checks every gate the catalog names. A read-only preview (QA-COMPOSE-*)
// stops at the enabled place button: placing uploads the promise's words before the wallet asks,
// and that upload is a write. The catalog case places it, only under Afo's approval
// (tests/production-qa/qa-test.ts): one upload of the words and one createCommitment call whose
// every field the case checks. The records are titled "SYNTHETIC QA ONLY", carry no reward, and
// lapse after seven days; the two Requests are approval-gated, so nobody takes them up unasked.
// The QA-FIXTURE-* cases place, as the QA steward, the open Requests later cases take up: one or two
// Learning Reflections for linked Work (app-linked-work.writes.ts), and one help request for each of
// the QA passkey account's take-ups (app-passkey-queue.writes.ts), and the service requests the
// dispute cases dispute (app-dispute-fixtures.writes.ts). They lapse after thirty days. The promise
// cases' own fixtures (CASE_FIXTURES in qa-app-promise.ts) are placed here too.
import type { Page } from "@playwright/test";
import { decodeFunctionData, getAddress, parseEventLogs, zeroAddress, type Hex } from "viem";
import { arbitrum } from "viem/chains";
import type { CommitmentCreationPayload } from "../../packages/shared/src/modules/commitment-pooling/job-types";
import { passUploadTerms, UPLOADS } from "./qa-learning-reflection";
import { abi, moduleAddress, type LocalContext } from "./qa-local-commitment";
import {
  appears,
  DISPUTE_FIXTURES,
  memberContext,
  NOT_YET_FIXTURE,
  PASSKEY_FIXTURES,
  readPromise,
  SERVICE_FIXTURES,
} from "./qa-app-promise";
import { metadata, syntheticTitle } from "./qa-promise-transition";
import { canonicalReceipt } from "./qa-receipt";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  signInApp,
  skipTermsNotice,
  skipTermsWhenAsked,
  test,
  type QaCase,
} from "./qa-test";

type Composed = "PWA-081" | "PWA-108" | "PWA-109";
/** The fixture requests PWA-134 and PWA-119 start from (app-linked-work.writes.ts). */
type WorkFixture = "QA-FIXTURE-LINKED-WORK" | "QA-FIXTURE-TWO-WORKS";
/** The service requests the Lane B App cases start from (qa-app-promise.ts). */
const SERVICE_FIXTURE_IDS = Object.values(SERVICE_FIXTURES);
type ServiceFixture = (typeof SERVICE_FIXTURE_IDS)[number];
/** The help requests the passkey's PWA-112, PWA-120 and PWA-121 take up (qa-app-promise.ts). */
const PASSKEY_FIXTURE_IDS = Object.values(PASSKEY_FIXTURES);
type PasskeyFixture = (typeof PASSKEY_FIXTURE_IDS)[number];
/**
/**
 * The service requests the dispute cases dispute. Kept's names a confirmer, which only the Hub's
 * seed can (app-dispute-fixtures.writes.ts).
 */
const DISPUTE_PLACEMENT_IDS = [
  DISPUTE_FIXTURES["ADM-113"].placed,
  DISPUTE_FIXTURES["ADM-115"].placed,
  DISPUTE_FIXTURES["ADM-116"].placed,
  NOT_YET_FIXTURE,
] as const;
type DisputePlacement = (typeof DISPUTE_PLACEMENT_IDS)[number];
/**
 * The promise cases' own fixtures (CASE_FIXTURES in qa-app-promise.ts) that are not service
 * requests: a request the gardener asks to take up, one the gardener places themself, and two
 * garden-work requests for one Learning Reflection.
 */
type CaseFixture =
  | "QA-FIXTURE-PENDING-CLAIM"
  | "QA-FIXTURE-OWN-REQUEST"
  | "QA-FIXTURE-WORK-REQUEST"
  | "QA-FIXTURE-PENDING-LINK";
/** The QA gardener places these themself (the rest are the steward's). */
const GARDENER_PLACES: readonly Placed[] = ["QA-FIXTURE-OWN-REQUEST"];
/** The passkey's requests, and the gardener's own, need no take-up seat of the QA gardener's. */
const needsSeat = (id: Placed) =>
  !(PASSKEY_FIXTURE_IDS as readonly string[]).includes(id) && !GARDENER_PLACES.includes(id);
type Fixture = WorkFixture | ServiceFixture | PasskeyFixture | DisputePlacement | CaseFixture;
type Placed = Composed | Fixture;

interface Spec {
  direction: "offer" | "request";
  kind: "Garden work" | "Help or a service";
  work: boolean;
  unit: string;
  place: string;
  confirmer: string;
  consequence: RegExp;
  doneBody: string;
  /** Approved Learning Reflections the request needs (garden work only). */
  rows: 1 | 2;
  /** Who may take it up; an offer is always open. */
  claim: "OPEN" | "APPROVAL_GATED";
  /** Days until it lapses. */
  days: 7 | 30;
}

const WORK_REQUEST = {
  direction: "request",
  kind: "Garden work",
  work: true,
  unit: "hours",
  place: "Ask for This Work",
  confirmer: "You confirm it once the stewards have approved the work.",
  consequence: /^A garden-work request travels the work rails/,
  doneBody: "Neighbors can see it and offer to help once it lands.",
} as const;

/** An open help-or-service request, for a fixture someone takes up at once. */
const SERVICE_REQUEST = {
  direction: "request",
  kind: "Help or a service",
  work: false,
  unit: "sessions",
  place: "Make This Request",
  confirmer: "You confirm it, because you asked.",
  consequence:
    /^Placing this puts it in your garden's pool where neighbors can offer to take it on\./,
  doneBody: "Neighbors can see it and offer to help once it lands.",
  rows: 1,
  claim: "OPEN",
  days: 30,
} as const;

/** What each case places, and the words the composer shows for it. */
const SPECS: Record<Placed, Spec> = {
  "PWA-081": {
    direction: "offer",
    kind: "Garden work",
    work: true,
    unit: "hours",
    place: "Make This Offer",
    confirmer: "Whoever takes it up confirms it.",
    consequence: /^Placing this puts it in your garden's pool where neighbors can take it up\./,
    doneBody: "Neighbors can take it up once it lands.",
    rows: 1,
    claim: "OPEN",
    days: 7,
  },
  // Approval-gated, so a synthetic Request waits for a steward instead of a stranger.
  "PWA-108": { ...WORK_REQUEST, rows: 1, claim: "APPROVAL_GATED", days: 7 },
  "PWA-109": { ...SERVICE_REQUEST, claim: "APPROVAL_GATED", days: 7 },
  // Open, so the QA gardener takes them up at once; a month, so the linked Work has time.
  "QA-FIXTURE-LINKED-WORK": { ...WORK_REQUEST, rows: 1, claim: "OPEN", days: 30 },
  "QA-FIXTURE-TWO-WORKS": { ...WORK_REQUEST, rows: 2, claim: "OPEN", days: 30 },
  // Open, with an open team and a month to run, so each case's own step can follow at once.
  ...(Object.fromEntries(SERVICE_FIXTURE_IDS.map((id) => [id, SERVICE_REQUEST])) as Record<
    ServiceFixture,
    Spec
  >),
  // The same, for the passkey account's take-ups.
  ...(Object.fromEntries(PASSKEY_FIXTURE_IDS.map((id) => [id, SERVICE_REQUEST])) as Record<
    PasskeyFixture,
    Spec
  >),
  // The same, for the dispute cases.
  ...(Object.fromEntries(DISPUTE_PLACEMENT_IDS.map((id) => [id, SERVICE_REQUEST])) as Record<
    DisputePlacement,
    Spec
  >),
  // Approval-gated, so only the gardener's ask waits on it (PWA-086).
  "QA-FIXTURE-PENDING-CLAIM": { ...SERVICE_REQUEST, claim: "APPROVAL_GATED" },
  // The gardener's own, approval-gated so nobody takes it up before PWA-156 withdraws it.
  "QA-FIXTURE-OWN-REQUEST": { ...SERVICE_REQUEST, claim: "APPROVAL_GATED" },
  // Open garden work for one Learning Reflection, which the gardener takes up (PWA-158, PWA-160).
  "QA-FIXTURE-WORK-REQUEST": { ...WORK_REQUEST, rows: 1, claim: "OPEN", days: 30 },
  "QA-FIXTURE-PENDING-LINK": { ...WORK_REQUEST, rows: 1, claim: "OPEN", days: 30 },
};

/** The synthetic details every placed promise carries (under the composer's 280 characters). */
const note = (days: number) =>
  `Synthetic record from Green Goods automated QA. Nothing is really being offered or asked for here, so please leave it as it is. It carries no reward, and it lapses on its own ${days === 7 ? "seven" : "thirty"} days after it was placed.`;

/** Opens the composer from the garden's Promises tab through Offer or Request. */
async function openComposer(app: Page, ctx: LocalContext, direction: "offer" | "request") {
  await app.goto(new URL(`/home/${ctx.garden}`, profile.appOrigin).href);
  await skipTermsNotice(app);
  await app
    .getByTestId("garden-header")
    .filter({ visible: true })
    .getByTestId("tab-pool")
    .click({ timeout: 45_000 });
  await app
    .getByRole("button", { name: "Offer or Request", exact: true })
    .click({ timeout: 45_000 });
  const chooser = app.getByRole("dialog", { name: "Offer or Request" });
  await chooser
    .getByRole("button", { name: direction === "offer" ? /^Offer(?! or)/ : /^Request/ })
    .click();
  await expect(app).toHaveURL(
    (url) =>
      url.pathname.endsWith("/commitments/new") && url.searchParams.get("direction") === direction
  );
  // A fresh QA browser has no draft; one from an earlier step of this case is never resumed.
  const draft = app.getByRole("dialog", { name: "Resume Your Draft?" });
  if (await appears(draft, 3_000))
    await draft.getByRole("button", { name: "Start Fresh", exact: true }).click();
}

/**
 * Walks the composer to Review with every gate the case names, and returns the place button
 * once the review has been read to the end, with what the call must carry.
 */
async function compose(app: Page, ctx: LocalContext, id: Placed) {
  const spec = SPECS[id];
  // One title per job and case, so a rerun never mistakes another job's record for its own.
  const title = syntheticTitle(id);
  await openComposer(app, ctx, spec.direction);
  const next = app.getByRole("button", { name: "Next", exact: true });
  const reason = app.locator("#compose-blocked");
  const step = (name: string) =>
    expect(
      app.getByRole("list", { name: "Steps" }).locator('[aria-current="step"]'),
      `the composer is on ${name}`
    ).toContainText(name);

  // What: the kind, where it runs, and a name it cannot go on without.
  await step("What");
  const kind = app.getByRole("button", { name: new RegExp("^" + spec.kind) });
  if ((await kind.getAttribute("aria-pressed")) !== "true") await kind.click();
  await expect(kind).toHaveAttribute("aria-pressed", "true");
  const own = app.getByRole("button", {
    name: "On its own, outside any season or campaign",
    exact: true,
  });
  if (await own.isVisible().catch(() => false)) await own.click();
  await expect(next, "an empty name holds Next").toBeDisabled();
  await expect(reason).toHaveText("Give it a name so neighbors know what it is.");
  await app.locator("#compose-title").fill(title);
  await expect(next).toBeEnabled();
  await next.click();

  // How much: a unit in the garden's words, a count, a due date, and for garden work its actions.
  await step("How much");
  const unit = app.locator("#compose-label");
  await unit.fill("");
  if (!spec.work)
    await expect(reason).toHaveText("Say what you are counting, in your garden's words.");
  await app.getByRole("button", { name: spec.unit, exact: true }).click();
  await expect(unit).toHaveValue(spec.unit);
  await app.locator("#compose-units").fill("1");
  await app.getByRole("button", { name: `${spec.days} days`, exact: true }).click();
  let actionUID: bigint | undefined;
  if (spec.work) {
    await expect(next, "no action row holds Next").toBeDisabled();
    await expect(reason).toHaveText("Add at least one action.");
    const rail = app.locator("section").filter({
      has: app.getByRole("heading", { name: "What has to be approved", exact: true }),
    });
    const action = rail.locator('button[data-pressable="card"]').filter({
      hasText: /^Learning Reflection/,
    });
    if (!(await action.count()))
      blocked("Needs the open Learning Reflection action in the test garden's registry.");
    await action.first().click();
    const rows = rail.getByRole("list", { name: "Chosen actions" }).getByRole("listitem");
    await expect(rows).toHaveCount(1);
    const count = rows.first().locator('input[type="number"]');
    await expect(count).toHaveValue("1");
    if (spec.rows !== 1) {
      await rows
        .first()
        .getByRole("button", { name: `× ${spec.rows}`, exact: true })
        .click();
      await expect(count).toHaveValue(String(spec.rows));
    }
    actionUID = BigInt((await count.getAttribute("id"))!.replace(/^compose-row-/, ""));
  }
  if (spec.direction === "request") await app.locator(`#compose-claim-${spec.claim}`).check();
  await expect(reason).toHaveCount(0);
  await expect(next).toBeEnabled();
  await next.click();

  // Details: who confirms, with the defaults (the team open, the Green Goods fallback on).
  await step("Details");
  await expect(app.getByText(spec.confirmer, { exact: true })).toBeVisible();
  await expect(app.locator("#compose-open-team")).toBeChecked();
  await expect(app.locator("#compose-fallback")).toBeChecked();
  // A note long enough that Review runs past the App's phone-sized window, so its gate shows.
  await app.locator("#compose-note").fill(note(spec.days));
  await next.click();

  // Review: the facts, what placing does, and the read-to-end gate on the place button.
  await step("Review");
  await expect(app.getByRole("heading", { name: "Before you place this" })).toBeVisible();
  const kindLabel = spec.work ? "Garden work" : "A service";
  await expect(app.getByText(`${title} · ${kindLabel}`, { exact: true })).toBeVisible();
  await expect(app.getByText(spec.consequence)).toBeVisible();
  await expect(app.getByText(note(spec.days), { exact: true })).toBeVisible();
  await expect(
    app.getByText(
      "Placing it asks your wallet to send the promise. If that doesn't go through, it stays on this phone to send again or discard.",
      { exact: true }
    )
  ).toBeAttached();
  if (spec.direction === "request")
    await expect(
      app.getByText(
        spec.claim === "OPEN" ? "Any neighbor in this garden" : "A neighbor your stewards choose",
        { exact: true }
      )
    ).toBeVisible();
  const place = app.getByRole("button", { name: spec.place, exact: true });
  const readToEnd = app.getByRole("button", { name: "Read to the end", exact: true });
  await expect(readToEnd, "the review asks to be read to the end").toBeVisible();
  await expect(place, "placing waits until the end of the review is on screen").toBeDisabled();
  await app
    .locator('[data-component="ComposeReviewEnd"]')
    .evaluate((end) => end.scrollIntoView({ block: "end" }));
  await expect(readToEnd).toBeHidden();
  await expect(place).toBeEnabled();

  const due = BigInt(Math.floor(Date.now() / 1000) + spec.days * 86_400);
  const acceptsCall = (data: Hex) => {
    const decoded = decodeFunctionData({ abi, data });
    if (decoded.functionName !== "createCommitment") return false;
    const p = decoded.args?.[0] as CommitmentCreationPayload;
    return (
      p.poolId === ctx.poolId &&
      p.cycleId === 0n &&
      p.commitmentSeriesId === 0n &&
      getAddress(p.onBehalfOf) === zeroAddress &&
      p.direction === (spec.direction === "offer" ? 0 : 1) &&
      p.commitmentType === (spec.work ? 0 : 1) &&
      p.claimType === 1 &&
      p.claimMode === (spec.claim === "OPEN" ? 0 : 1) &&
      p.contributorPolicy === 0 &&
      p.unitLabel === spec.unit &&
      p.targetUnits === 1n &&
      !p.requiresAssessment &&
      p.counterCommitmentId === 0n &&
      p.consideration.amount === 0n &&
      p.consideration.rail === 0 &&
      p.declaredUnitValue === 0n &&
      p.confirmers.length === 0 &&
      p.confirmationThreshold === 1 &&
      p.dueDate > due - 3_600n &&
      p.dueDate < due + 3_600n &&
      /^(?:ipfs:\/\/)?(?:b[a-z2-7]{30,100}|Qm[1-9A-HJ-NP-Za-km-z]{44})$/.test(p.metadataCID) &&
      (spec.work
        ? p.requirements.length === 1 &&
          p.requirements[0].actionUID === actionUID &&
          p.requirements[0].requiredCount === spec.rows
        : p.requirements.length === 0)
    );
  };
  return { title, place, acceptsCall };
}

async function preview(qa: QaCase, id: Placed) {
  const ctx = await memberContext({ seat: needsSeat(id) });
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  await compose(app, ctx, id);
  expect(qa.broadcasts).toEqual([]);
}

async function place(qa: QaCase, id: Placed) {
  // The passkey's requests need no seat of the QA gardener's.
  const ctx = await memberContext({ seat: needsSeat(id) });
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  const { title, place, acceptsCall } = await compose(app, ctx, id);
  await qa.authorizeWrite(app, ctx.garden, {
    requests: UPLOADS,
    contracts: [moduleAddress],
    acceptsCall,
  });
  await place.click();
  await passUploadTerms(app, qa);
  await expect
    .poll(() => qa.broadcasts.length, { message: "the promise was sent", timeout: 180_000 })
    .toBe(1);
  await qa.confirmBroadcasts();
  const receipt = await canonicalReceipt(arbitrum, qa.broadcasts[0] as Hex);
  const [created] = parseEventLogs({
    abi,
    eventName: "CommitmentCreated",
    logs: receipt.logs.filter((log) => getAddress(log.address) === moduleAddress),
    strict: true,
  });
  const commitmentId = (created.args as { commitmentId: bigint }).commitmentId;
  const row = await readPromise(commitmentId);
  const placer = identityAddress(qa.identity);
  if (!placer) throw new Error(`The private QA settings name no ${qa.identity} address`);
  expect(row).toMatchObject({
    poolId: ctx.poolId,
    creator: getAddress(placer),
    claimMode: SPECS[id].claim === "OPEN" ? 0 : 1,
    consideration: { amount: 0n },
  });
  expect((await metadata(app, row.metadataCID)).title).toBe(title);
  // The done screen names the promise and who acts next.
  await expect(
    app.getByRole("heading", { name: `“${title}” is on its way`, exact: true })
  ).toBeVisible({ timeout: 90_000 });
  await expect(app.getByText(SPECS[id].doneBody, { exact: true })).toBeVisible();
  await app.getByRole("button", { name: "Back to Promises", exact: true }).click();
  const card = app.locator('button[data-pressable="card"]').filter({ hasText: title });
  await expect(card.first(), "the new promise is in the pool").toBeVisible({ timeout: 90_000 });
}

test.describe("Composer previews", () => {
  test.use({ identity: "gardener" });
  test("QA-COMPOSE-OFFER Walk the offer composer's gates to an enabled Make This Offer", async ({
    qa,
  }) => preview(qa, "PWA-081"));
  test("QA-COMPOSE-WORK Walk the garden-work request composer's gates to an enabled Ask for This Work", async ({
    qa,
  }) => preview(qa, "PWA-108"));
  test("QA-COMPOSE-HELP Walk the help request composer's gates to an enabled Make This Request", async ({
    qa,
  }) => preview(qa, "PWA-109"));
});

test.describe("Placing promises", () => {
  test.use({ identity: "gardener", writes: true });
  test("PWA-081 Compose and place an offer through the four beats with the read-to-end gate", async ({
    qa,
  }) => place(qa, "PWA-081"));
  test("PWA-108 Place a garden-work request with action rows", async ({ qa }) =>
    place(qa, "PWA-108"));
  test("PWA-109 Place a help-or-service request", async ({ qa }) => place(qa, "PWA-109"));
});

// The longest fixture ID leaves the least room for the title's job token.
const LONGEST_SERVICE_FIXTURE = [...SERVICE_FIXTURE_IDS, ...DISPUTE_PLACEMENT_IDS].reduce(
  (longest, id) => (id.length > longest.length ? id : longest)
);

test.describe("Fixture title preview", () => {
  test.use({ identity: "steward" });
  test("QA-FIXTURE-SERVICE-TITLE Walk the service request with the longest fixture title to an enabled Make This Request", async ({
    qa,
  }) => preview(qa, LONGEST_SERVICE_FIXTURE));
});

test.describe("Fixture request preview", () => {
  test.use({ identity: "steward" });
  test("QA-FIXTURE-REQUEST-FORM Walk the steward's open two-Work garden request to an enabled Ask for This Work", async ({
    qa,
  }) => preview(qa, "QA-FIXTURE-TWO-WORKS"));
  test("QA-FIXTURE-SERVICE-FORM Walk the steward's open service request to an enabled Make This Request", async ({
    qa,
  }) => preview(qa, "QA-FIXTURE-PROOF"));
  test("QA-FIXTURE-PASSKEY-FORM Walk the steward's open help request for a passkey take-up to an enabled Make This Request", async ({
    qa,
  }) => preview(qa, PASSKEY_FIXTURES["PWA-112"]));
});

test.describe("Fixture requests for linked Work", () => {
  test.use({ identity: "steward", writes: true });
  test("QA-FIXTURE-LINKED-WORK Place an open garden-work request for one Learning Reflection as the steward", async ({
    qa,
  }) => place(qa, "QA-FIXTURE-LINKED-WORK"));
  test("QA-FIXTURE-TWO-WORKS Place an open garden-work request for two Learning Reflections as the steward", async ({
    qa,
  }) => place(qa, "QA-FIXTURE-TWO-WORKS"));
});

test.describe("Fixture service requests for the Lane B App cases", () => {
  test.use({ identity: "steward", writes: true });
  for (const id of SERVICE_FIXTURE_IDS)
    test(`${id} Place an open zero-reward service request as the steward`, async ({ qa }) =>
      place(qa, id));
});

test.describe("Fixture service requests for the dispute cases", () => {
  test.use({ identity: "steward", writes: true });
  for (const id of DISPUTE_PLACEMENT_IDS)
    test(`${id} Place an open zero-reward service request as the steward`, async ({ qa }) =>
      place(qa, id));
});

test.describe("Promise case fixture previews", () => {
  test.use({ identity: "steward" });
  test("QA-FIXTURE-GATED-FORM Walk the steward's approval-gated service request to an enabled Make This Request", async ({
    qa,
  }) => preview(qa, "QA-FIXTURE-PENDING-CLAIM"));
  test("QA-FIXTURE-WORK-FORM Walk the steward's open one-Work garden request to an enabled Ask for This Work", async ({
    qa,
  }) => preview(qa, "QA-FIXTURE-WORK-REQUEST"));
});

test.describe("Promise case fixture preview, the gardener's own", () => {
  test.use({ identity: "gardener" });
  test("QA-FIXTURE-OWN-FORM Walk the gardener's own approval-gated service request to an enabled Make This Request", async ({
    qa,
  }) => preview(qa, "QA-FIXTURE-OWN-REQUEST"));
});

test.describe("Fixture requests for the promise cases", () => {
  test.use({ identity: "steward", writes: true });
  test("QA-FIXTURE-PENDING-CLAIM Place an approval-gated service request the gardener will ask to take up, as the steward", async ({
    qa,
  }) => place(qa, "QA-FIXTURE-PENDING-CLAIM"));
  test("QA-FIXTURE-WORK-REQUEST Place an open garden-work request for one Learning Reflection, for PWA-158, as the steward", async ({
    qa,
  }) => place(qa, "QA-FIXTURE-WORK-REQUEST"));
  test("QA-FIXTURE-PENDING-LINK Place an open garden-work request for one Learning Reflection, for PWA-160, as the steward", async ({
    qa,
  }) => place(qa, "QA-FIXTURE-PENDING-LINK"));
});

test.describe("Fixture request of the gardener's own", () => {
  test.use({ identity: "gardener", writes: true });
  test("QA-FIXTURE-OWN-REQUEST Place an approval-gated service request of the gardener's own, for PWA-156 to withdraw", async ({
    qa,
  }) => place(qa, "QA-FIXTURE-OWN-REQUEST"));
});

test.describe("Fixture requests for the passkey's take-ups", () => {
  test.use({ identity: "steward", writes: true });
  for (const id of PASSKEY_FIXTURE_IDS)
    test(`${id} Place an open help request for a passkey take-up as the steward`, async ({ qa }) =>
      place(qa, id));
});
