// Fixtures for the Lane B App cases that act on a promise someone already holds (QA catalog PWA-092,
// PWA-130, PWA-131 and PWA-137). The QA steward first places one open, zero-reward service request
// per case in the test garden (app-compose.writes.ts, SERVICE_FIXTURES in qa-app-promise.ts); each
// step here finds this job's request from the steward's creation receipt and takes it as far as
// its case needs, in the App, under Afo's approval (tests/production-qa/qa-test.ts):
// - QA-FIXTURE-OPEN-TEAM: the QA evaluator takes it up, so it is in progress with an open team the
//   QA gardener is not on (PWA-092 joins it). The evaluator must be a member of the test garden.
// - QA-FIXTURE-PROOF: the QA gardener takes it up, so it is in progress and theirs (PWA-137 adds
//   proof to it).
// - QA-FIXTURE-READY-SENT and QA-FIXTURE-READY-REJECTED: the QA gardener takes it up, adds one proof
//   in words and sends it for confirmation in the same press (Add and Send), so it is ready with
//   the steward, who asked for it, as its confirmer outside its team (PWA-130 and PWA-131 confirm
//   it). Their read-only preview (QA-READY-PROOF-PREVIEW) walks a promise the gardener has taken
//   up to that press and stops there.
// PWA-125 and PWA-126 take up their own requests themselves. Each fixture holds one of its taker's
// open-promise slots until it is kept or lapses, after thirty days.
import type { Page } from "@playwright/test";
import { decodeFunctionData, getAddress, parseAbi, type Address, type Hex } from "viem";
import {
  actButton,
  appears,
  call,
  jobFixture,
  memberContext,
  moduleAddress,
  openPromise,
  openWatchedApp,
  poolPromises,
  readPromise,
  SERVICE_FIXTURES,
  STATE,
  type LocalContext,
} from "./qa-app-promise";
import { passUploadTerms, UPLOADS } from "./qa-learning-reflection";
import { abi, rpc } from "./qa-local-commitment";
import { blocked, expect, identityAddress, test, type QaCase } from "./qa-test";
import { promptedSends } from "./qa-wallet-prompt";

const CID = /^(?:ipfs:\/\/)?(?:b[a-z2-7]{30,100}|Qm[1-9A-HJ-NP-Za-km-z]{44})$/;

/** The identity's address, checksummed, from the private settings. */
function addressOf(identity: "gardener" | "evaluator"): Address {
  const address = identityAddress(identity);
  if (!address) throw new Error(`The private QA settings name no ${identity} address.`);
  return getAddress(address);
}

/**
 * This job's fixture request for `fixture`, checked on chain as the steward placed it: open,
 * untaken, for one person, with an open team and no reward.
 */
async function placedRequest(ctx: LocalContext, fixture: string): Promise<bigint> {
  const id = await jobFixture(fixture, ctx);
  expect(await readPromise(id)).toMatchObject({
    poolId: ctx.poolId,
    creator: ctx.creator,
    state: STATE.requested,
    direction: 1,
    commitmentType: 1,
    claimType: 1,
    claimMode: 0,
    contributorPolicy: 0,
    consideration: { amount: 0n },
  });
  return id;
}

/** Takes up the request from its page, in the App, as the signed-in member. */
async function takeUpInApp(app: Page, ctx: LocalContext, id: bigint) {
  await openPromise(app, ctx, id);
  await actButton(app, "takeUp").click({ timeout: 45_000 });
  const review = app.getByRole("dialog", { name: "Review This Promise" });
  await review.getByRole("button", { name: "Confirm", exact: true }).click({ timeout: 30_000 });
}

/**
 * Waits for the case's `count`th send and for every send so far to land. Add and Send's second send
 * follows its first on its own, so the count may already be past `count`.
 */
async function sent(qa: QaCase, count: number, what: string) {
  await expect
    .poll(() => qa.broadcasts.length, { message: `${what} was sent`, timeout: 180_000 })
    .toBeGreaterThanOrEqual(count);
  await qa.confirmBroadcasts();
}

/**
 * Presses Add Proof on the promise's page once the App offers it. The App reads a promise from its
 * indexer once per page load, so just after a take-up lands on chain the page can still show it
 * untaken, and Add Proof's own page then says only the people keeping it can add proof. Each look
 * reloads the page until the indexer has caught up.
 */
async function openAddProof(app: Page, ctx: LocalContext, id: bigint) {
  const addProof = actButton(app, "addProof");
  const deadline = Date.now() + 180_000;
  for (;;) {
    await openPromise(app, ctx, id);
    if (await appears(addProof, 15_000)) break;
    if (Date.now() > deadline)
      throw new Error("The promise's page never offered Add Proof to the gardener keeping it.");
  }
  await addProof.click();
  await expect(app.getByRole("heading", { name: "Show What Was Done" })).toBeVisible({
    timeout: 90_000,
  });
}

/**
 * Walks Add Proof to its Review with one proof in words, crediting only the signed-in gardener. A
 * lead keeping the promise alone, whose confirmer is outside the team, is offered "Send for
 * confirmation too", on by default: one press adds the proof and then sends the promise for
 * confirmation, each with its own wallet prompt. Returns that press, Add and Send.
 */
async function reviewProofAndSend(app: Page, ctx: LocalContext, id: bigint, words: string) {
  await openAddProof(app, ctx, id);
  await app.getByRole("button", { name: "Details", exact: true }).click();
  await app.locator("#proof-note").fill(words);
  const self = app
    .getByRole("listitem")
    .filter({ hasText: /^.*You$/ })
    .getByRole("checkbox", { name: /^Credit / });
  await expect(self, "the gardener is credited").toBeChecked();
  await app.getByRole("button", { name: "Review Proof", exact: true }).click();
  await expect(app.getByText(words, { exact: true }).first()).toBeVisible();
  await expect(
    app.getByRole("switch", { name: "Send for confirmation too" }),
    "the send for confirmation rides with the proof"
  ).toBeChecked();
  const addAndSend = app.getByRole("button", { name: "Add and Send", exact: true });
  await expect(addAndSend).toBeEnabled();
  return addAndSend;
}

/**
 * The oldest promise in the test garden as a READY fixture leaves it before its proof: a service
 * request from the QA steward that the QA gardener has taken up, with no proof yet.
 */
async function takenUpWithoutProof(app: Page, ctx: LocalContext): Promise<bigint> {
  for (const id of await poolPromises(app, ctx, "state:{_eq:ACCEPTED}")) {
    const row = await readPromise(id);
    if (
      row.state === STATE.accepted &&
      row.creator === ctx.creator &&
      row.leadProvider === ctx.gardener &&
      row.commitmentType === 1 &&
      row.evidenceCount === 0 &&
      !row.contributorsFrozen
    )
      return id;
  }
  return blocked(
    "Needs a service request from the QA steward that the QA gardener has taken up and added no proof to (a QA-FIXTURE-PROOF or QA-FIXTURE-READY take-up leaves one)."
  );
}

test.describe("Fixture take-up by another member", () => {
  test.use({ identity: "evaluator", writes: true });

  test("QA-FIXTURE-OPEN-TEAM Take up this job's request as the evaluator, leaving its team open", async ({
    qa,
  }) => {
    const ctx = await memberContext({ seat: false });
    const evaluator = addressOf("evaluator");
    const member = await rpc.readContract({
      address: ctx.garden,
      abi: parseAbi(["function isGardener(address) view returns (bool)"]),
      functionName: "isGardener",
      args: [evaluator],
    });
    if (!member)
      blocked(
        "Needs the QA evaluator's membership in the test garden, which PWA-123's join makes, before it can take up a promise."
      );
    const id = await placedRequest(ctx, SERVICE_FIXTURES["PWA-092"]);
    const app = await openWatchedApp(qa, ["pass"]);
    const expected = call("claimCommitment", [id, 1, ctx.garden]);
    await qa.authorizeWrite(app, ctx.garden, {
      requests: [],
      contracts: [moduleAddress],
      acceptsCall: (data) => data === expected,
    });
    await takeUpInApp(app, ctx, id);
    await sent(qa, 1, "the take-up");
    expect(await readPromise(id)).toMatchObject({
      state: STATE.accepted,
      leadProvider: evaluator,
      contributorPolicy: 0,
      contributorsFrozen: false,
    });
  });
});

test.describe("Fixture take-ups by the gardener", () => {
  test.use({ identity: "gardener", writes: true });

  test("QA-FIXTURE-PROOF Take up this job's request as the gardener", async ({ qa }) => {
    const ctx = await memberContext();
    const id = await placedRequest(ctx, SERVICE_FIXTURES["PWA-137"]);
    const app = await openWatchedApp(qa, ["pass"]);
    const expected = call("claimCommitment", [id, 1, ctx.garden]);
    await qa.authorizeWrite(app, ctx.garden, {
      requests: [],
      contracts: [moduleAddress],
      acceptsCall: (data) => data === expected,
    });
    await takeUpInApp(app, ctx, id);
    await sent(qa, 1, "the take-up");
    expect(await readPromise(id)).toMatchObject({
      state: STATE.accepted,
      leadProvider: ctx.gardener,
    });
  });

  for (const consumer of ["PWA-130", "PWA-131"] as const) {
    const fixture = SERVICE_FIXTURES[consumer];
    test(`${fixture} Take up this job's request as the gardener, add proof and send it for confirmation`, async ({
      qa,
    }) => {
      test.setTimeout(15 * 60_000);
      const ctx = await memberContext();
      const id = await placedRequest(ctx, fixture);
      const app = await openWatchedApp(qa, ["pass", "pass", "pass"]);
      const job = process.env.GREEN_GOODS_QA_JOB;
      if (!job) blocked("Needs the private QA job identifier for the proof's words.");
      const words = `SYNTHETIC QA ONLY - ${fixture} proof, Jarvis automated QA job ${job}`;
      const takeUp = call("claimCommitment", [id, 1, ctx.garden]);
      const submit = call("submitForConfirmation", [id]);
      // The calls in order: the take-up, one proof crediting the gardener alone, then the send.
      const attachesProof = (data: Hex) => {
        const { functionName, args } = decodeFunctionData({ abi, data });
        return (
          functionName === "attachEvidence" &&
          args?.[0] === id &&
          typeof args[1] === "string" &&
          CID.test(args[1]) &&
          Array.isArray(args[2]) &&
          args[2].length === 1 &&
          getAddress(String(args[2][0])) === ctx.gardener
        );
      };
      await qa.authorizeWrite(app, ctx.garden, {
        requests: UPLOADS,
        contracts: [moduleAddress],
        acceptsCall: (data) =>
          qa.broadcasts.length === 0
            ? data === takeUp
            : qa.broadcasts.length === 1
              ? attachesProof(data)
              : qa.broadcasts.length === 2 && data === submit,
      });
      await takeUpInApp(app, ctx, id);
      await sent(qa, 1, "the take-up");
      expect(await readPromise(id)).toMatchObject({
        state: STATE.accepted,
        leadProvider: ctx.gardener,
      });
      await (await reviewProofAndSend(app, ctx, id, words)).click();
      await passUploadTerms(app, qa);
      await sent(qa, 2, "the proof");
      expect((await readPromise(id)).evidenceCount).toBe(1);
      await sent(qa, 3, "the send for confirmation");
      expect(qa.broadcasts).toHaveLength(3);
      const row = await readPromise(id);
      expect(row).toMatchObject({ state: STATE.ready, creator: ctx.creator });
      expect(row.leadProvider).toBe(ctx.gardener);
    });
  }
});

test.describe("Fixture previews", () => {
  test.use({ identity: "gardener" });

  test("QA-READY-PROOF-PREVIEW Walk Add Proof to Add and Send on a request the gardener has taken up", async ({
    qa,
  }) => {
    const ctx = await memberContext({ seat: false });
    const app = await openWatchedApp(qa);
    const id = await takenUpWithoutProof(app, ctx);
    await reviewProofAndSend(
      app,
      ctx,
      id,
      "SYNTHETIC QA ONLY - QA-READY-PROOF-PREVIEW, never added"
    );
    expect(await promptedSends(app)).toEqual([]);
    expect(qa.broadcasts).toEqual([]);
  });
});
