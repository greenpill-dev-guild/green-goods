// Fixtures for the dispute cases (QA catalog ADM-113, ADM-114, ADM-115, ADM-116 and PWA-157): one
// disputed request per Hub resolution case, and one ready request PWA-157 disputes itself. Each is
// built by guarded steps of its own, in the designated QA garden only, zero value, under Afo's
// approval for that step (tests/production-qa/qa-test.ts):
// 1. The QA steward places the open service request: in the App (app-compose.writes.ts), or, for
//    Kept, in the Hub's Seed Promises wizard naming the QA evaluator as its confirmer
//    (QA-FIXTURE-DISPUTE-KEPT here). Only the Hub's seed names a confirmer.
// 2. The QA gardener takes it up, adds one proof in words and sends it for confirmation
//    (qa-promise-ready.ts), so it is ready.
// 3. Its raise step (QA-FIXTURE-RAISE-*) says Not Yet in the App, which disputes it with a reason:
//    the QA steward, who asked for it, for Restore Previous State, Canceled and Expired; the QA
//    evaluator, its named confirmer, for Kept, which the contract never lets the raiser resolve.
// Each later step finds the request through this job's ledger receipts, never by guessing. The
// read-only previews (QA-PREVIEW-*) walk the seed and Not Yet to their last press and send nothing.
// This file's name sorts after app-compose.writes.ts, so in one run its steps follow the placements.
import type { Page } from "@playwright/test";
import {
  decodeFunctionData,
  encodeFunctionData,
  getAddress,
  zeroAddress,
  type Address,
} from "viem";
import type { CommitmentCreationPayload } from "../../packages/shared/src/modules/commitment-pooling/job-types";
import {
  DISPUTE_FIXTURES,
  jobFixture,
  memberContext,
  moduleAddress,
  NOT_YET_FIXTURE,
  openWatchedApp,
  readPromise,
  readyForSteward,
  STATE,
  type LocalContext,
} from "./qa-app-promise";
import { poolConsole } from "./qa-hub-acts";
import { passUploadTerms, UPLOADS } from "./qa-learning-reflection";
import { abi } from "./qa-local-commitment";
import { metadata, syntheticTitle } from "./qa-promise-transition";
import { sent, takeUpAndSend, untilOffered } from "./qa-promise-ready";
import { event, read } from "./qa-request-journey";
import { blocked, expect, identityAddress, test, type QaCase } from "./qa-test";
import { promptedSends } from "./qa-wallet-prompt";

type Disputed = keyof typeof DISPUTE_FIXTURES;
const KEPT = DISPUTE_FIXTURES["ADM-114"];
const CID = /^(?:ipfs:\/\/)?(?:b[a-z2-7]{30,100}|Qm[1-9A-HJ-NP-Za-km-z]{44})$/;

/** The identity's address, checksummed, from the private settings. */
function addressOf(identity: "steward" | "evaluator"): Address {
  const address = identityAddress(identity);
  if (!address) return blocked(`The private QA settings name no ${identity} address.`);
  return getAddress(address);
}

// Kept's request, seeded in the Hub ----------------------------------------------------------------

/**
 * Walks the Hub's Seed Promises wizard to an enabled Create Promise for Kept's request: an open,
 * cycle-less, zero-reward service request for one person, with the QA evaluator as its one named
 * confirmer. Returns the button and the exact call it must make.
 */
async function seedKept(qa: QaCase, ctx: LocalContext) {
  if (!ctx.canSeed) blocked("Needs the QA steward to steward the test garden.");
  const evaluator = addressOf("evaluator");
  const title = syntheticTitle(KEPT.placed);
  const { hub } = await poolConsole(qa, ctx.garden);
  await hub
    .getByTestId("pool-commitments")
    .getByRole("button", { name: "Seed Promises", exact: true })
    .click();
  const dialog = hub.getByRole("dialog", { name: "Seed Promises" });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  const next = () => dialog.getByRole("button", { name: "Next", exact: true }).click();
  await dialog
    .getByLabel("What does this promise tie to?")
    .selectOption({ label: "No cycle (runs on its own)" });
  await dialog
    .getByRole("radiogroup", { name: "What type of work is it?" })
    .getByRole("radio", { name: /^Support/ })
    .click();
  await dialog
    .getByRole("radiogroup", { name: "What is the pool doing?" })
    .getByRole("radio", { name: /^The pool asks/ })
    .click();
  await dialog.getByRole("textbox", { name: "Title", exact: true }).fill(title);
  await next();
  const unit = dialog.getByRole("textbox", { name: "Unit", exact: true });
  if ((await unit.count()) && !(await unit.inputValue())) await unit.fill("sessions");
  await next();
  await dialog
    .getByRole("radiogroup", { name: "Claim mode" })
    .getByRole("radio", { name: /^Open/ })
    .click();
  await dialog.getByLabel(/^add a confirmer/i).fill(evaluator);
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(
    dialog.getByRole("button", { name: /^remove /i }),
    "the evaluator is the one named confirmer"
  ).toHaveCount(1);
  await next();
  const review = dialog.getByTestId("seed-review");
  await expect(review).toContainText(title);
  await expect(review).toContainText(/1 must confirm/i);
  await expect(dialog.getByTestId("seed-prompt-count")).toHaveText(
    "Your wallet will ask you once.",
    { timeout: 30_000 }
  );
  const create = dialog.getByRole("button", { name: "Create Promise", exact: true });
  await expect(create).toBeEnabled();
  const acceptsCall = async (data: `0x${string}`) => {
    const decoded = decodeFunctionData({ abi, data });
    if (decoded.functionName !== "createCommitment" || qa.broadcasts.length) return false;
    const p = decoded.args?.[0] as CommitmentCreationPayload;
    if (
      p.poolId !== ctx.poolId ||
      p.cycleId !== 0n ||
      p.commitmentSeriesId !== 0n ||
      getAddress(p.onBehalfOf) !== zeroAddress ||
      p.direction !== 1 ||
      p.commitmentType !== 1 ||
      p.claimType !== 1 ||
      p.claimMode !== 0 ||
      p.contributorPolicy !== 0 ||
      p.targetUnits !== 1n ||
      p.requiresAssessment ||
      p.counterCommitmentId !== 0n ||
      p.consideration.amount !== 0n ||
      p.declaredUnitValue !== 0n ||
      p.requirements.length !== 0 ||
      p.confirmers.length !== 1 ||
      getAddress(p.confirmers[0]) !== evaluator ||
      p.confirmationThreshold !== 1 ||
      !CID.test(p.metadataCID)
    )
      return false;
    return (await metadata(hub, p.metadataCID)).title === title;
  };
  return { hub, dialog, create, acceptsCall, evaluator };
}

// Not Yet, in the App -------------------------------------------------------------------------------

/**
 * Opens the ready promise's confirm sheet once the App offers it and walks Not Yet to an enabled
 * Send to the Stewards with `reason`. Returns that button.
 */
async function notYet(app: Page, ctx: LocalContext, id: bigint, reason: string) {
  await (await untilOffered(app, ctx, id, "confirm")).click();
  const sheet = app.getByRole("dialog");
  await sheet.getByRole("button", { name: "Not Yet", exact: true }).click();
  const send = sheet.getByRole("button", { name: "Send to the Stewards", exact: true });
  const note = sheet.getByRole("textbox");
  await expect(note).toHaveValue("");
  await expect(send, "an empty reason holds the send").toBeDisabled();
  await note.fill(reason);
  await expect(send).toBeEnabled();
  return send;
}

/**
 * The raise step for `caseId`: on this job's ready request, its raiser says Not Yet with a reason in
 * the App, which disputes it in one send. Checks the event, the recorded reason and the state.
 */
async function raise(qa: QaCase, caseId: Disputed) {
  const { placed, raised, raiser } = DISPUTE_FIXTURES[caseId];
  const ctx = await memberContext({ seat: false });
  const id = await jobFixture(placed, ctx);
  const who = addressOf(raiser);
  const row = await readPromise(id);
  if (row.state !== STATE.ready)
    blocked(
      `Needs this job's ${placed} request ready for confirmation; its take-up step sends it.`
    );
  // Who may dispute: the person who asked, or a named confirmer.
  if (raiser === "steward") expect(row.creator).toBe(who);
  else expect((await read("getConfirmers", id)).map((a) => getAddress(a))).toEqual([who]);
  const app = await openWatchedApp(qa, ["pass"]);
  const reason = `${syntheticTitle(raised)}: not yet, for ${caseId}`;
  const send = await notYet(app, ctx, id, reason);
  await qa.authorizeWrite(app, ctx.garden, {
    requests: UPLOADS,
    contracts: [moduleAddress],
    acceptsCall: async (data) => {
      const { functionName, args } = decodeFunctionData({ abi, data });
      if (functionName !== "raiseDispute" || args?.[0] !== id || typeof args[1] !== "string")
        return false;
      if (encodeFunctionData({ abi, functionName, args: [id, args[1]] }) !== data) return false;
      const doc = (await metadata(app, args[1])) as { version?: number; reason?: string };
      return doc.version === 1 && doc.reason === reason;
    },
  });
  await send.click();
  await passUploadTerms(app, qa);
  await sent(qa, 1, "the dispute");
  expect(qa.broadcasts).toHaveLength(1);
  const disputed = await event(
    qa.broadcasts[0] as `0x${string}`,
    moduleAddress,
    who,
    "CommitmentDisputed"
  );
  expect(disputed).toMatchObject({ commitmentId: id, raiser: who, previousState: STATE.ready });
  expect((await metadata(app, String(disputed.reasonCID))).reason).toBe(reason);
  expect((await readPromise(id)).state).toBe(STATE.disputed);
}

test.describe("Dispute fixture previews", () => {
  test.use({ identity: "steward" });

  test("QA-PREVIEW-DISPUTE-SEED Seed Kept's request naming the evaluator as its confirmer to Review and send nothing", async ({
    qa,
  }) => {
    const ctx = await memberContext({ seat: false });
    await seedKept(qa, ctx);
    expect(qa.broadcasts).toEqual([]);
  });

  test("QA-PREVIEW-NOT-YET Walk Not Yet to an enabled Send to the Stewards on a ready promise and send nothing", async ({
    qa,
  }) => {
    const ctx = await memberContext({ seat: false });
    const app = await openWatchedApp(qa);
    const id = await readyForSteward(app, ctx);
    await notYet(app, ctx, id, "SYNTHETIC QA ONLY - QA-PREVIEW-NOT-YET, never sent");
    expect(await promptedSends(app)).toEqual([]);
    expect(qa.broadcasts).toEqual([]);
  });
});

test.describe("Kept's request, seeded by the steward", () => {
  test.use({ identity: "steward", writes: true });

  test(`${KEPT.placed} Seed an open zero-reward service request in the Hub naming the evaluator as its confirmer`, async ({
    qa,
  }) => {
    const ctx = await memberContext({ seat: false });
    const { hub, dialog, create, acceptsCall, evaluator } = await seedKept(qa, ctx);
    await qa.authorizeWrite(hub, ctx.garden, {
      contracts: [moduleAddress],
      requests: UPLOADS,
      acceptsCall,
    });
    await create.click();
    await passUploadTerms(hub, qa);
    await sent(qa, 1, "the promise");
    await expect(dialog.getByText("The promise is created", { exact: true })).toBeVisible({
      timeout: 120_000,
    });
    const id = await jobFixture(KEPT.placed, ctx);
    expect(await readPromise(id)).toMatchObject({
      poolId: ctx.poolId,
      creator: ctx.creator,
      state: STATE.requested,
      consideration: { amount: 0n },
    });
    expect((await read("getConfirmers", id)).map((a) => getAddress(a))).toEqual([evaluator]);
  });
});

test.describe("Dispute fixture take-ups by the gardener", () => {
  test.use({ identity: "gardener", writes: true });

  for (const fixture of [
    ...Object.values(DISPUTE_FIXTURES).map(({ placed }) => placed),
    NOT_YET_FIXTURE,
  ])
    test(`${fixture} Take up this job's request as the gardener, add proof and send it for confirmation`, async ({
      qa,
    }) => {
      test.setTimeout(15 * 60_000);
      await takeUpAndSend(qa, fixture);
    });
});

test.describe("Disputes raised by the steward", () => {
  test.use({ identity: "steward", writes: true });

  for (const caseId of ["ADM-113", "ADM-115", "ADM-116"] as const)
    test(`${DISPUTE_FIXTURES[caseId].raised} Say Not Yet with a reason on this job's ready request for ${caseId}`, async ({
      qa,
    }) => {
      test.setTimeout(10 * 60_000);
      await raise(qa, caseId);
    });
});

test.describe("Kept's dispute, raised by its named confirmer", () => {
  test.use({ identity: "evaluator", writes: true });

  test(`${KEPT.raised} Say Not Yet with a reason on this job's ready request for ADM-114`, async ({
    qa,
  }) => {
    test.setTimeout(10 * 60_000);
    await raise(qa, "ADM-114");
  });
});
