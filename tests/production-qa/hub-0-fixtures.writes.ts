// Lane B Hub fixtures: the records five Hub cases need, placed by guarded cases of their own in the
// designated QA garden only. Each fixture step makes one kind of record, with its exact calls
// checked before signing, under Afo's approval for that step:
// - ADM-159 needs an approval-gated promise with a gardener's ask: the steward seeds an
//   approval-gated offer (QA-FIXTURE-GATED-OFFER), and the gardener asks to take it up
//   (QA-FIXTURE-GATED-ASK).
// - ADM-165 needs an accepted proof-only promise with proof, the steward its provider: the steward
//   seeds an open offer (QA-FIXTURE-PROOF-OFFER), the gardener takes it up
//   (QA-FIXTURE-PROOF-TAKEUP), and the steward adds proof (QA-FIXTURE-PROOF-ADD).
// - ADM-082 needs approved linked Work not yet counted. Approval is counted only for Work already
//   linked (WorkApproval.onWorkDecision); linking an approved Work later leaves it uncounted
//   (ProofLib.linkWork). So the gardener submits a Learning Reflection (QA-FIXTURE-COUNT-WORK), the
//   steward approves it (QA-FIXTURE-COUNT-APPROVE), the steward seeds an open garden-work request
//   (QA-FIXTURE-COUNT-REQUEST), the gardener takes it up (QA-FIXTURE-COUNT-TAKEUP) and links the
//   approved Work to it (QA-FIXTURE-COUNT-LINK).
// - ADM-177 and ADM-198 need pending Work from the job: the gardener submits one
//   (QA-FIXTURE-PENDING-WORK) and three (QA-FIXTURE-PENDING-WORKS) Learning Reflections carrying the
//   job's marker.
// Later steps find what earlier ones made through this job's ledger receipts, never by guessing.
// Every record is titled or noted SYNTHETIC QA ONLY, carries no reward and is cycle-less.
// The "0" in this file's name is deliberate. The writes config runs one worker over the files in
// name order, so these fixtures run before the Hub cases that use them in the same job
// (hub-commitment-acts, hub-pool-lifecycle and hub-review-writes). A case that runs before its
// fixture anyway stops Blocked: it finds no receipt for this job.
import { createHash } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { decodeFunctionData, getAddress, type Address, type Hex } from "viem";
import type { CommitmentCreationPayload } from "../../packages/shared/src/modules/commitment-pooling/job-types";
import { getJsonByHash } from "../../packages/shared/src/modules/data/ipfs/resolve";
import {
  actButton,
  appears,
  call,
  isContributor,
  memberContext,
  poolPromises,
  readPromise as chainPromise,
  watchIndexer,
} from "./qa-app-promise";
import {
  designatedPool,
  jobPromise,
  jobWork,
  poolConsole,
  rpc,
  UPLOAD_REQUESTS,
} from "./qa-hub-acts";
import { passUploadTerms, prepareLearningReflection, UPLOADS } from "./qa-learning-reflection";
import { grantQaRole, revokeQaRole } from "./qa-membership";
import { abi, eas, pooling } from "./qa-request-journey";
import {
  blocked,
  expect,
  identityAddress,
  profile,
  signInApp,
  signInHub,
  skipTermsNotice,
  skipTermsWhenAsked,
  test,
  type QaCase,
} from "./qa-test";

const job = process.env.GREEN_GOODS_QA_JOB ?? "preview";
const tag = createHash("sha256").update(job).digest("hex").slice(0, 12);
/** The marker ADM-012, ADM-177 and ADM-198 look for in this job's pending Work. */
const MARKER = `SYNTHETIC QA ONLY: Jarvis automated QA, job ${job}`;
const titleFor = (caseId: string) => `SYNTHETIC QA ONLY - ${caseId} ${tag}`;
/**
 * The title a target case's own promise carries, as `fixture()` (qa-promise-transition.ts) expects
 * it: the case and the first 16 hex characters of sha256(job).
 */
const promiseTitle = (target: string) =>
  `SYNTHETIC QA ONLY - ${target} ${createHash("sha256").update(job).digest("hex").slice(0, 16)}`;
const CID = /^(?:ipfs:\/\/)?(?:b[a-z2-7]{30,100}|Qm[1-9A-HJ-NP-Za-km-z]{44})$/;

function role(identity: "steward" | "gardener" | "evaluator") {
  const address = identityAddress(identity);
  if (!address) return blocked(`The private QA settings name no ${identity} address.`);
  return getAddress(address);
}

const readPromise = (id: bigint) =>
  rpc.readContract({
    address: pooling,
    abi,
    functionName: "getCommitment",
    args: [id],
  }) as Promise<{
    poolId: bigint;
    state: number;
    claimMode: number;
    commitmentType: number;
    evidenceCount: number;
    leadProvider: Address;
  }>;

/** Waits until the case's `count`-th send was made, then until every send landed. */
async function landed(qa: QaCase, count: number, what: string) {
  await expect
    .poll(() => qa.broadcasts.length, { message: `${what} was sent`, timeout: 180_000 })
    .toBe(count);
  await qa.confirmBroadcasts();
}

// Seeding from the Hub ------------------------------------------------------------------------

interface SeedSpec {
  caseId: string;
  kind: "Support" | "Garden work";
  direction: "offer" | "request";
  claim: "open" | "gated";
  /** The case this promise is made for, when `fixture()` finds it: its title names that case. */
  target?: string;
  /** A confirmer the promise names, instead of the ordinary default. */
  confirmer?: "evaluator" | "gardener" | "steward";
  /**
   * An open team, so a garden member can join it, and the Green Goods team fallback on, which lets
   * the team take in its own named confirmer (AcceptanceLib.addContributor).
   */
  openTeam?: true;
}

const specTitle = (spec: SeedSpec) =>
  spec.target ? promiseTitle(spec.target) : titleFor(spec.caseId);

const next = (dialog: Locator) => dialog.getByRole("button", { name: "Next", exact: true }).click();

/** Composes one cycle-less promise in the Seed Promises wizard and returns its Create button. */
async function seedReview(hub: Page, spec: SeedSpec) {
  await hub
    .getByTestId("pool-commitments")
    .getByRole("button", { name: "Seed Promises", exact: true })
    .click();
  const dialog = hub.getByRole("dialog", { name: "Seed Promises" });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  await dialog
    .getByLabel("What does this promise tie to?")
    .selectOption({ label: "No cycle (runs on its own)" });
  await dialog
    .getByRole("radiogroup", { name: "What type of work is it?" })
    .getByRole("radio", { name: new RegExp(`^${spec.kind}`) })
    .click();
  await dialog
    .getByRole("radiogroup", { name: "What is the pool doing?" })
    .getByRole("radio", {
      name: spec.direction === "offer" ? /^The pool offers/ : /^The pool asks/,
    })
    .click();
  await dialog.getByRole("textbox", { name: "Title", exact: true }).fill(specTitle(spec));
  await next(dialog);
  const unit = dialog.getByRole("textbox", { name: "Unit", exact: true });
  if ((await unit.count()) && !(await unit.inputValue())) await unit.fill("hours");
  if (spec.kind === "Garden work") {
    await dialog.getByRole("button", { name: "Add Action", exact: true }).click();
    const action = dialog.getByLabel("Action", { exact: true }).last();
    const value = await action.evaluate(
      (select) =>
        Array.from((select as HTMLSelectElement).options).find((o) =>
          /Learning Reflection/.test(o.text)
        )?.value
    );
    if (!value) return blocked("The test garden offers no Learning Reflection action to require.");
    await action.selectOption(value);
  }
  await next(dialog);
  await dialog
    .getByRole("radiogroup", { name: "Claim mode" })
    .getByRole("radio", { name: spec.claim === "open" ? /^Open/ : /^Steward-reviewed/ })
    .click();
  if (spec.confirmer) {
    await dialog.getByLabel(/^add a confirmer/i).fill(role(spec.confirmer));
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await expect(dialog.getByRole("button", { name: /^remove /i })).toHaveCount(1);
  }
  await next(dialog);
  const review = dialog.getByTestId("seed-review");
  await expect(review).toContainText(specTitle(spec));
  await expect(dialog.getByTestId("seed-prompt-count")).toHaveText(
    "Your wallet will ask you once.",
    {
      timeout: 30_000,
    }
  );
  const create = dialog.getByRole("button", { name: "Create Promise", exact: true });
  await expect(create).toBeEnabled();
  return { dialog, create };
}

async function seed(qa: QaCase, spec: SeedSpec, mode: "preview" | "write") {
  const { garden, poolId, pool } = await designatedPool();
  if (pool.state !== 3) blocked("Needs the QA pool open, so promises can be seeded into it.");
  const { hub } = await poolConsole(qa, garden);
  const { dialog, create } = await seedReview(hub, spec);
  if (mode === "preview") return;
  const title = specTitle(spec);
  const confirmers = spec.confirmer ? [role(spec.confirmer)] : [];
  await qa.authorizeWrite(hub, garden, {
    contracts: [pooling],
    requests: UPLOAD_REQUESTS,
    acceptsCall: async (data) => {
      const decoded = decodeFunctionData({ abi, data });
      if (decoded.functionName !== "createCommitment" || qa.broadcasts.length) return false;
      const p = decoded.args?.[0] as CommitmentCreationPayload;
      if (
        p.poolId !== poolId ||
        p.cycleId !== 0n ||
        p.direction !== (spec.direction === "offer" ? 0 : 1) ||
        p.commitmentType !== (spec.kind === "Garden work" ? 0 : 1) ||
        p.claimMode !== (spec.claim === "open" ? 0 : 1) ||
        p.consideration.amount !== 0n ||
        (spec.openTeam && (p.contributorPolicy !== 0 || !p.protocolFallbackEnabled)) ||
        p.confirmers.length !== confirmers.length ||
        p.confirmers.some((who, i) => getAddress(who) !== confirmers[i]) ||
        !CID.test(p.metadataCID)
      )
        return false;
      const words = await getJsonByHash<{ title?: string }>(
        p.metadataCID.replace(/^ipfs:\/\//, "")
      );
      return words.title === title;
    },
  });
  await create.click();
  await passUploadTerms(hub, qa);
  await landed(qa, 1, "the promise");
  await expect(dialog.getByText("The promise is created", { exact: true })).toBeVisible({
    timeout: 120_000,
  });
  const id = await jobPromise(spec.caseId, role("steward"));
  expect(await readPromise(id)).toMatchObject({
    poolId,
    claimMode: spec.claim === "open" ? 0 : 1,
    commitmentType: spec.kind === "Garden work" ? 0 : 1,
  });
}

// The gardener in the App ---------------------------------------------------------------------

async function app(qa: QaCase) {
  const page = await qa.openApp();
  await skipTermsWhenAsked(page);
  await signInApp(page);
  return page;
}

async function openPromise(page: Page, garden: Address, id: bigint) {
  await page.goto(new URL(`/home/${garden}/commitments/${id}`, profile.appOrigin).href);
  await expect(page.locator('[data-component="CommitmentStatusBand"]')).toBeVisible({
    timeout: 90_000,
  });
}

/** Takes up (open) or asks to take up (approval-gated) this job's seeded offer as the gardener. */
async function takeUp(qa: QaCase, seededBy: string, act: "takeUp" | "askToTakeUp") {
  const { garden } = await designatedPool();
  const id = await jobPromise(seededBy, role("steward"));
  const page = await app(qa);
  await openPromise(page, garden, id);
  const button = actButton(page, act);
  await expect(button).toBeEnabled({ timeout: 45_000 });
  await qa.authorizeWrite(page, garden, {
    contracts: [pooling],
    requests: [],
    acceptsCall: (data) =>
      qa.broadcasts.length === 0 && data === call("claimCommitment", [id, 1, garden]),
  });
  await button.click();
  const review = page.getByRole("dialog", { name: "Review This Promise" });
  await review.getByRole("button", { name: "Confirm", exact: true }).click({ timeout: 30_000 });
  await landed(qa, 1, "the take-up");
  return { id, page, garden };
}

/**
 * A Learning Reflection logged on its own. When the gardener keeps promises, the App's work flow
 * first asks which promise the work is for; these fixtures choose "Log Work on Its Own", so the
 * Work is attached to no promise (ADM-082's link comes later, on purpose).
 */
async function prepareUnattachedWork(page: Page, notes: string) {
  await prepareLearningReflection(page, notes, {
    beforeAction: async () => {
      const own = page.getByRole("button", { name: /^Log Work on Its Own/ });
      if (await appears(own, 5_000)) await own.click();
    },
  });
}

/** Submits Learning Reflections with `notes` as the gardener, and returns how many landed. */
async function submitWork(qa: QaCase, notes: (n: number) => string, count: number) {
  const { garden } = await designatedPool();
  const page = await app(qa);
  await qa.authorizeWrite(page, garden, {
    requests: UPLOADS,
    contracts: [eas],
    calldata: [garden.slice(2).toLowerCase()],
  });
  for (let n = 1; n <= count; n++) {
    await prepareUnattachedWork(page, notes(n));
    await page.getByRole("button", { name: /^upload work$/i }).click();
    await passUploadTerms(page, qa);
    await landed(qa, n, `Work ${n}`);
    await expect(page.getByRole("button", { name: /^upload work$/i })).toBeHidden({
      timeout: 60_000,
    });
  }
}

/** The read-only half of submitting Work: the App's four steps to an enabled Upload Work. */
async function workPreview(qa: QaCase) {
  await designatedPool();
  const page = await app(qa);
  await prepareUnattachedWork(page, MARKER);
  await expect(page.getByRole("button", { name: /^upload work$/i })).toBeEnabled();
}

// The steward's Hub acts ----------------------------------------------------------------------

/** Approves one Work, by its id, in the Hub's review. */
async function approveWork(qa: QaCase, work: Hex) {
  const { garden } = await designatedPool();
  const hub = await qa.openHub("/");
  await skipTermsWhenAsked(hub);
  await signInHub(hub);
  await hub.goto(new URL(`/review/work/${work}?gardenId=${garden}`, profile.hubOrigin).href);
  await skipTermsNotice(hub);
  const detail = hub.getByRole("dialog").filter({ hasText: "Steward Review" });
  await expect(detail).toBeVisible({ timeout: 60_000 });
  await detail.getByRole("radio", { name: /^medium confidence$/i }).click();
  await detail
    .locator("textarea")
    .first()
    .fill(`${titleFor("QA-FIXTURE-COUNT-APPROVE")}: approved`);
  await qa.authorizeWrite(hub, garden, {
    requests: [],
    contracts: [eas],
    calldata: [work.slice(2).toLowerCase()],
  });
  await detail.getByRole("button", { name: /^approve$/i }).click();
  await landed(qa, 1, "the approval");
}

/**
 * Adds one item of proof, words only, to this job's taken-up promise as its lead, in the App's proof
 * flow. A lead keeping the promise alone is offered "Send for confirmation too", on by default,
 * which turns the press into Add and Send; it is switched off, since sending is its own step. The
 * offer waits on the pool's and cycle's reads (selectSendTooOffered), so Review can show Add This
 * Proof alone first and the switch, already on, a moment later: it is waited for.
 */
async function addProof(
  qa: QaCase,
  seededBy: string,
  caseId: string,
  author: "steward" | "gardener",
  /** Who else the proof may credit beside its author: the team it is added for. */
  team: Address[] = []
) {
  const { garden } = await designatedPool();
  const id = await jobPromise(seededBy, role("steward"));
  const before = await readPromise(id);
  expect(before.state, "the promise has been taken up").toBe(3);
  const page = await app(qa);
  const { add, sendToo, offered } = await reviewProof(
    page,
    garden,
    id,
    `${titleFor(caseId)}: proof`
  );
  const credited = role(author);
  const allowed = new Set([credited, ...team]);
  await qa.authorizeWrite(page, garden, {
    requests: UPLOADS,
    contracts: [pooling],
    acceptsCall: (data) => {
      const { functionName, args } = decodeFunctionData({ abi, data });
      return (
        qa.broadcasts.length === 0 &&
        functionName === "attachEvidence" &&
        args?.[0] === id &&
        CID.test(String(args[1])) &&
        Array.isArray(args[2]) &&
        args[2].length >= 1 &&
        args[2].some((who) => getAddress(String(who)) === credited) &&
        args[2].every((who) => allowed.has(getAddress(String(who))))
      );
    },
  });
  if (offered) await expect(sendToo).not.toBeChecked();
  await add.click();
  await passUploadTerms(page, qa);
  await landed(qa, 1, "the proof");
  expect((await readPromise(id)).evidenceCount).toBe(before.evidenceCount + 1);
}

/** Walks the App's proof flow for one promise, words only, to an enabled Add This Proof. */
async function reviewProof(page: Page, garden: Address, id: bigint, words: string) {
  await page.goto(new URL(`/home/${garden}/commitments/${id}/proof`, profile.appOrigin).href);
  await expect(page.getByRole("heading", { name: "Show What Was Done" })).toBeVisible({
    timeout: 90_000,
  });
  await page.getByRole("button", { name: "Details", exact: true }).click();
  await page.locator("#proof-note").fill(words);
  await page.getByRole("button", { name: "Review Proof", exact: true }).click();
  await expect(page.getByText(words, { exact: true }).first()).toBeVisible();
  const add = page.getByRole("button", { name: "Add This Proof", exact: true });
  const sendToo = page.getByRole("switch", { name: "Send for confirmation too" });
  const offered = await appears(sendToo, 30_000);
  if (offered) await sendToo.uncheck();
  await expect(add).toBeEnabled();
  return { add, sendToo, offered };
}

/**
 * The read-only half of a gardener's proof: a support promise in the QA pool that the gardener
 * leads with no proof yet, walked to an enabled Add This Proof with send-too off. Nothing is added.
 */
async function proofPreview(qa: QaCase) {
  const ctx = await memberContext({ seat: false });
  // poolPromises reads the indexer the App itself queries, noted from the page's own requests.
  watchIndexer(qa.browser.context);
  const page = await app(qa);
  const gardener = role("gardener");
  for (const id of await poolPromises(page, ctx, "state:{_eq:ACCEPTED}")) {
    const row = await chainPromise(id);
    if (row.state !== 3 || row.commitmentType !== 1 || row.evidenceCount !== 0) continue;
    if (getAddress(row.leadProvider) !== gardener) continue;
    const { sendToo, offered } = await reviewProof(
      page,
      ctx.garden,
      id,
      `${titleFor("QA-PREVIEW-GARDENER-PROOF")}: never added`
    );
    if (offered) await expect(sendToo).not.toBeChecked();
    return;
  }
  return blocked(
    "Needs a support promise in the QA pool that the QA gardener leads, with no proof yet."
  );
}

/**
 * Sends this job's promise, with its proof in, for confirmation as its lead gardener, from the
 * promise's page in the App. The App offers Send for Confirmation once its reads show the proof,
 * so the page is opened again until it does.
 */
async function sendInApp(qa: QaCase, seededBy: string) {
  const { garden } = await designatedPool();
  const id = await jobPromise(seededBy, role("steward"));
  expect((await readPromise(id)).evidenceCount, "the promise has its proof").toBeGreaterThan(0);
  const page = await app(qa);
  const send = page.getByRole("button", { name: "Send for Confirmation", exact: true });
  await expect(async () => {
    await openPromise(page, garden, id);
    await expect(send).toBeEnabled({ timeout: 20_000 });
  }).toPass({ timeout: 180_000, intervals: [10_000] });
  await qa.authorizeWrite(page, garden, {
    contracts: [pooling],
    requests: [],
    acceptsCall: (data) =>
      qa.broadcasts.length === 0 && data === call("submitForConfirmation", [id]),
  });
  await send.click();
  // Sending settles the team and its credit; with a team the App may ask to confirm that first.
  const settle = page.getByRole("dialog").getByRole("button", { name: /^Send/ });
  if (await appears(settle, 5_000)) await settle.click();
  await landed(qa, 1, "the send for confirmation");
  expect((await readPromise(id)).state, "the promise waits for confirmation").toBe(4);
}

/**
 * Joins this job's accepted promise's open team as `who`, from its page in the App. The App offers
 * Join the Team to garden members once its reads show the membership, which can lag a new role, so
 * the page is opened again until it does.
 */
async function joinTeam(qa: QaCase, seededBy: string, who: "gardener" | "evaluator" | "steward") {
  const { garden } = await designatedPool();
  const id = await jobPromise(seededBy, role("steward"));
  const member = role(who);
  expect(await isContributor(id, member), "not on the team yet").toBe(false);
  const page = await app(qa);
  const join = page.getByRole("button", { name: "Join the Team", exact: true });
  await expect(async () => {
    await openPromise(page, garden, id);
    await expect(join).toBeEnabled({ timeout: 20_000 });
  }).toPass({ timeout: 240_000, intervals: [10_000] });
  await qa.authorizeWrite(page, garden, {
    contracts: [pooling],
    requests: [],
    acceptsCall: (data) => qa.broadcasts.length === 0 && data === call("joinCommitment", [id]),
  });
  await join.click();
  await landed(qa, 1, "the join");
  expect(await isContributor(id, member), "on the team").toBe(true);
}

// The fixture cases ---------------------------------------------------------------------------

const GATED_OFFER: SeedSpec = {
  caseId: "QA-FIXTURE-GATED-OFFER",
  kind: "Support",
  direction: "offer",
  claim: "gated",
};
const PROOF_OFFER: SeedSpec = {
  caseId: "QA-FIXTURE-PROOF-OFFER",
  kind: "Support",
  direction: "offer",
  claim: "open",
};
const COUNT_REQUEST: SeedSpec = {
  caseId: "QA-FIXTURE-COUNT-REQUEST",
  kind: "Garden work",
  direction: "request",
  claim: "open",
};

// P0 1a: each target case's own promise, which `fixture()` finds through this job's
// QA-FIXTURE-<case> receipt and its title.
/** ADM-065 declines the gardener's ask on an approval-gated request. */
const ADM_065: SeedSpec = {
  caseId: "QA-FIXTURE-ADM-065",
  target: "ADM-065",
  kind: "Support",
  direction: "request",
  claim: "gated",
};
/** ADM-075 sends, as its lead steward, an offer naming the evaluator as its confirmer. */
const ADM_075: SeedSpec = {
  caseId: "QA-FIXTURE-ADM-075",
  target: "ADM-075",
  kind: "Support",
  direction: "offer",
  claim: "open",
  confirmer: "evaluator",
};
/**
 * ADM-213 confirms as the garden's fallback a ready request nobody on the ordinary path can confirm.
 * It names the evaluator as its one confirmer; the gardener takes it up as lead (the contract drops
 * only the lead from the named confirmers, AcceptanceLib). The evaluator, given the QA garden's
 * Gardener role for the moment (QA-FIXTURE-ADM-213-GRANT, removed again by -REVOKE), joins the open
 * team, so its one named confirmer is on the team (CreditLib.isOrdinaryConfirmer,
 * assertConfirmationReachable). The gardener adds proof and sends it. The steward, who asked for it,
 * stays outside the team. Every act is a QA wallet's own send.
 */
const ADM_213: SeedSpec = {
  caseId: "QA-FIXTURE-ADM-213",
  target: "ADM-213",
  kind: "Support",
  direction: "request",
  claim: "open",
  confirmer: "evaluator",
  openTeam: true,
};
/**
 * ADM-214 confirms for the Green Goods team, as a protocol steward outside the QA garden, a ready
 * request nobody on the ordinary path can confirm. Its signer is the QA evaluator, holding a
 * temporary Steward role in the protocol (root) garden and no QA-garden role, so the QA garden's
 * own fallback is out of its reach. The steward asks for it with the Green Goods team fallback on
 * and names itself its one confirmer; the gardener takes it up as lead and the steward, a gardener
 * of the QA garden, joins the open team, so its one named confirmer is on the team. The gardener
 * adds proof and sends it. The evaluator stays off the team.
 */
const ADM_214: SeedSpec = {
  caseId: "QA-FIXTURE-ADM-214",
  target: "ADM-214",
  kind: "Support",
  direction: "request",
  claim: "open",
  confirmer: "steward",
  openTeam: true,
};
/**
 * ADM-145 and ADM-200 confirm, and ADM-077 disputes, a request the gardener delivered: the steward
 * asked for it, so the steward is its ordinary confirmer and outside its team.
 */
const DELIVERED = ["ADM-145", "ADM-200", "ADM-077"].map(
  (target): SeedSpec => ({
    caseId: `QA-FIXTURE-${target}`,
    target,
    kind: "Support",
    direction: "request",
    claim: "open",
  })
);

test.describe("Fixture previews", () => {
  test.use({ identity: "steward" });
  test("QA-PREVIEW-GATED-OFFER Seed an approval-gated offer to Review and send nothing", async ({
    qa,
  }) => seed(qa, GATED_OFFER, "preview"));
  test("QA-PREVIEW-PROOF-OFFER Seed an open offer to Review and send nothing", async ({ qa }) =>
    seed(qa, PROOF_OFFER, "preview"));
  test("QA-PREVIEW-COUNT-REQUEST Seed an open Learning Reflection request to Review and send nothing", async ({
    qa,
  }) => seed(qa, COUNT_REQUEST, "preview"));
  test("QA-PREVIEW-ADM-065 Seed ADM-065's approval-gated request to Review and send nothing", async ({
    qa,
  }) => seed(qa, ADM_065, "preview"));
  test("QA-PREVIEW-ADM-075 Seed ADM-075's offer naming the evaluator to Review and send nothing", async ({
    qa,
  }) => seed(qa, ADM_075, "preview"));
  test("QA-PREVIEW-DELIVERED Seed an open request for ADM-145, ADM-200 or ADM-077 to Review and send nothing", async ({
    qa,
  }) => seed(qa, DELIVERED[0], "preview"));
  test("QA-PREVIEW-ADM-213 Seed ADM-213's request naming the evaluator to Review and send nothing", async ({
    qa,
  }) => seed(qa, ADM_213, "preview"));
  test("QA-PREVIEW-ADM-214 Seed ADM-214's request naming the steward to Review and send nothing", async ({
    qa,
  }) => seed(qa, ADM_214, "preview"));
  test("QA-PREVIEW-ADM-213-GRANT Stage the evaluator's Gardener role to Add 1 Gardener and send nothing", async ({
    qa,
  }) => grantQaRole(qa, role("evaluator"), "gardener", "preview"));
});

test.describe("Fixture Work preview", () => {
  test.use({ identity: "gardener" });
  test("QA-PREVIEW-PENDING-WORK Walk a Learning Reflection to an enabled Upload Work", async ({
    qa,
  }) => workPreview(qa));
  test("QA-PREVIEW-GARDENER-PROOF Walk a promise the gardener leads to an enabled Add This Proof", async ({
    qa,
  }) => proofPreview(qa));
});

test.describe("Steward fixture seeds", () => {
  test.use({ identity: "steward", writes: true });
  test("QA-FIXTURE-GATED-OFFER Seed an approval-gated support offer for ADM-159", async ({ qa }) =>
    seed(qa, GATED_OFFER, "write"));
  test("QA-FIXTURE-PROOF-OFFER Seed an open support offer for ADM-165", async ({ qa }) =>
    seed(qa, PROOF_OFFER, "write"));
  test("QA-FIXTURE-COUNT-REQUEST Seed an open Learning Reflection request for ADM-082", async ({
    qa,
  }) => seed(qa, COUNT_REQUEST, "write"));
  test("QA-FIXTURE-ADM-065 Seed ADM-065's approval-gated support request", async ({ qa }) =>
    seed(qa, ADM_065, "write"));
  test("QA-FIXTURE-ADM-075 Seed ADM-075's open support offer naming the evaluator as confirmer", async ({
    qa,
  }) => seed(qa, ADM_075, "write"));
  for (const spec of DELIVERED)
    test(`${spec.caseId} Seed ${spec.target}'s open support request`, async ({ qa }) =>
      seed(qa, spec, "write"));
  test("QA-FIXTURE-ADM-213 Seed ADM-213's open-team request naming the evaluator as confirmer", async ({
    qa,
  }) => seed(qa, ADM_213, "write"));
  test("QA-FIXTURE-ADM-214 Seed ADM-214's open-team request naming the steward as confirmer", async ({
    qa,
  }) => seed(qa, ADM_214, "write"));
  test("QA-FIXTURE-ADM-213-GRANT Give the evaluator the QA garden's Gardener role, so it can join ADM-213's team", async ({
    qa,
  }) => grantQaRole(qa, role("evaluator"), "gardener", "write"));
});

test.describe("Gardener fixture acts", () => {
  test.use({ identity: "gardener", writes: true });
  test("QA-FIXTURE-GATED-ASK Ask to take up the gated offer, leaving the ask for ADM-159", async ({
    qa,
  }) => {
    const { id } = await takeUp(qa, GATED_OFFER.caseId, "askToTakeUp");
    const pending = (await rpc.readContract({
      address: pooling,
      abi,
      functionName: "getPendingClaim",
      args: [id, role("gardener")],
    })) as { active: boolean };
    expect(pending.active, "the ask waits for a steward").toBe(true);
    expect((await readPromise(id)).state).toBe(1);
  });
  test("QA-FIXTURE-PROOF-TAKEUP Take up the open offer, so its provider can add proof for ADM-165", async ({
    qa,
  }) => {
    const { id } = await takeUp(qa, PROOF_OFFER.caseId, "takeUp");
    expect((await readPromise(id)).state).toBe(3);
  });
  test("QA-FIXTURE-COUNT-WORK Submit a Learning Reflection for ADM-082 to approve before it is linked", async ({
    qa,
  }) => submitWork(qa, () => `SYNTHETIC QA ONLY: QA-FIXTURE-COUNT-WORK, job ${job}`, 1));
  test("QA-FIXTURE-COUNT-TAKEUP Take up the Learning Reflection request for ADM-082", async ({
    qa,
  }) => {
    const { id } = await takeUp(qa, COUNT_REQUEST.caseId, "takeUp");
    expect((await readPromise(id)).state).toBe(3);
  });
  test("QA-FIXTURE-PENDING-WORK Submit one Learning Reflection with the job's marker for ADM-177", async ({
    qa,
  }) => submitWork(qa, () => MARKER, 1));
  test("QA-FIXTURE-PENDING-WORKS Submit three Learning Reflections with the job's marker for ADM-198", async ({
    qa,
  }) => submitWork(qa, () => MARKER, 3));
  test("QA-FIXTURE-ADM-065-ASK Ask to take up ADM-065's gated request, leaving the ask pending", async ({
    qa,
  }) => {
    const { id } = await takeUp(qa, ADM_065.caseId, "askToTakeUp");
    const pending = (await rpc.readContract({
      address: pooling,
      abi,
      functionName: "getPendingClaim",
      args: [id, role("gardener")],
    })) as { active: boolean };
    expect(pending.active, "the ask waits for a steward").toBe(true);
    expect((await readPromise(id)).state, "the request is still untaken").toBe(2);
  });
  test("QA-FIXTURE-ADM-075-TAKEUP Take up ADM-075's offer, so its lead steward can add proof", async ({
    qa,
  }) => {
    const { id } = await takeUp(qa, ADM_075.caseId, "takeUp");
    expect(await readPromise(id)).toMatchObject({ state: 3, leadProvider: role("steward") });
  });
  test("QA-FIXTURE-ADM-213-TAKEUP Take up ADM-213's request as its lead", async ({ qa }) => {
    const { id } = await takeUp(qa, ADM_213.caseId, "takeUp");
    expect(await readPromise(id)).toMatchObject({ state: 3, leadProvider: role("gardener") });
  });
  test("QA-FIXTURE-ADM-214-TAKEUP Take up ADM-214's request as its lead", async ({ qa }) => {
    const { id } = await takeUp(qa, ADM_214.caseId, "takeUp");
    expect(await readPromise(id)).toMatchObject({ state: 3, leadProvider: role("gardener") });
  });
  for (const spec of DELIVERED)
    test(`${spec.caseId}-TAKEUP Take up ${spec.target}'s request as its lead`, async ({ qa }) => {
      const { id } = await takeUp(qa, spec.caseId, "takeUp");
      expect(await readPromise(id)).toMatchObject({ state: 3, leadProvider: role("gardener") });
    });
});

test.describe("Evaluator fixture joins", () => {
  test.use({ identity: "evaluator", writes: true });
  test("QA-FIXTURE-ADM-213-JOIN Join ADM-213's open team, so its one named confirmer is on it", async ({
    qa,
  }) => joinTeam(qa, ADM_213.caseId, "evaluator"));
});

test.describe("Steward fixture joins", () => {
  test.use({ identity: "steward", writes: true });
  test("QA-FIXTURE-ADM-214-JOIN Join ADM-214's open team as the steward, so its one named confirmer is on it", async ({
    qa,
  }) => joinTeam(qa, ADM_214.caseId, "steward"));
});

test.describe("Steward fixture restores", () => {
  test.use({ identity: "steward", writes: true });
  test("QA-FIXTURE-ADM-213-REVOKE Remove the Gardener role QA-FIXTURE-ADM-213-GRANT gave the evaluator", async ({
    qa,
  }) => revokeQaRole(qa, role("evaluator"), "gardener", "QA-FIXTURE-ADM-213-GRANT"));
});

test.describe("Steward fixture follow-ups", () => {
  test.use({ identity: "steward", writes: true });
  test("QA-FIXTURE-COUNT-APPROVE Approve the unlinked Learning Reflection for ADM-082", async ({
    qa,
  }) => approveWork(qa, await jobWork("QA-FIXTURE-COUNT-WORK", role("gardener"))));
  test("QA-FIXTURE-PROOF-ADD Add proof to the taken-up offer as its provider for ADM-165", async ({
    qa,
  }) => addProof(qa, PROOF_OFFER.caseId, "QA-FIXTURE-PROOF-ADD", "steward"));
  test("QA-FIXTURE-ADM-075-PROOF Add proof to ADM-075's taken-up offer as its lead steward", async ({
    qa,
  }) => addProof(qa, ADM_075.caseId, "QA-FIXTURE-ADM-075-PROOF", "steward"));
});

test.describe("Gardener fixture deliveries", () => {
  test.use({ identity: "gardener", writes: true });
  test("QA-FIXTURE-ADM-213-PROOF Add proof to ADM-213's request as its lead", async ({ qa }) =>
    addProof(qa, ADM_213.caseId, "QA-FIXTURE-ADM-213-PROOF", "gardener", [role("evaluator")]));
  test("QA-FIXTURE-ADM-213-SEND Send ADM-213's request for confirmation as its lead", async ({
    qa,
  }) => sendInApp(qa, ADM_213.caseId));
  test("QA-FIXTURE-ADM-214-PROOF Add proof to ADM-214's request as its lead", async ({ qa }) =>
    addProof(qa, ADM_214.caseId, "QA-FIXTURE-ADM-214-PROOF", "gardener", [role("steward")]));
  test("QA-FIXTURE-ADM-214-SEND Send ADM-214's request for confirmation as its lead", async ({
    qa,
  }) => sendInApp(qa, ADM_214.caseId));
  for (const spec of DELIVERED) {
    test(`${spec.caseId}-PROOF Add proof to ${spec.target}'s request as its lead`, async ({ qa }) =>
      addProof(qa, spec.caseId, `${spec.caseId}-PROOF`, "gardener"));
    test(`${spec.caseId}-SEND Send ${spec.target}'s request for confirmation`, async ({ qa }) =>
      sendInApp(qa, spec.caseId));
  }
});

test.describe("Gardener fixture link", () => {
  test.use({ identity: "gardener", writes: true });
  test("QA-FIXTURE-COUNT-LINK Link the already-approved Learning Reflection to the taken-up request for ADM-082", async ({
    qa,
  }) => {
    const { garden } = await designatedPool();
    const work = await jobWork("QA-FIXTURE-COUNT-WORK", role("gardener"));
    const id = await jobPromise(COUNT_REQUEST.caseId, role("steward"));
    expect((await readPromise(id)).state, "the request has been taken up").toBe(3);
    const page = await app(qa);
    await openPromise(page, garden, id);
    await actButton(page, "linkWork").click({ timeout: 45_000 });
    const sheet = page.getByRole("dialog", { name: "Link Work to This Promise" });
    await expect(sheet).toBeVisible();
    await sheet.locator(`#link-work-${work.toLowerCase()}`).check({ timeout: 90_000 });
    await qa.authorizeWrite(page, garden, {
      contracts: [pooling],
      requests: [],
      acceptsCall: (data) => {
        const { functionName, args } = decodeFunctionData({ abi, data });
        return (
          qa.broadcasts.length === 0 &&
          functionName === "linkWork" &&
          args?.[0] === id &&
          args[1] === work &&
          args[2] === 0
        );
      },
    });
    await sheet.getByRole("button", { name: "Link This Work", exact: true }).click();
    await landed(qa, 1, "the link");
    expect(
      await rpc.readContract({
        address: pooling,
        abi,
        functionName: "workCommitmentOf",
        args: [work],
      })
    ).toBe(id);
  });
});
