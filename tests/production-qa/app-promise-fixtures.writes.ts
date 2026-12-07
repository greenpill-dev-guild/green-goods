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
//   in words and sends it for confirmation, so it is ready with the steward, who asked for it, as
//   its confirmer outside its team (PWA-130 and PWA-131 confirm it).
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
  readPromise,
  SERVICE_FIXTURES,
  STATE,
  type LocalContext,
} from "./qa-app-promise";
import { passUploadTerms, UPLOADS } from "./qa-learning-reflection";
import { abi, rpc } from "./qa-local-commitment";
import { blocked, expect, identityAddress, profile, test, type QaCase } from "./qa-test";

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

/** Waits for the case's `count`th send and for every send so far to land. */
async function sent(qa: QaCase, count: number, what: string) {
  await expect
    .poll(() => qa.broadcasts.length, { message: `${what} was sent`, timeout: 180_000 })
    .toBe(count);
  await qa.confirmBroadcasts();
}

/** Adds one proof in words, crediting only the signed-in gardener, from the promise's Add Proof. */
async function addWordsProof(app: Page, qa: QaCase, ctx: LocalContext, id: bigint, words: string) {
  await app.goto(new URL(`/home/${ctx.garden}/commitments/${id}/proof`, profile.appOrigin).href);
  await expect(app.getByRole("heading", { name: "Show What Was Done" })).toBeVisible({
    timeout: 90_000,
  });
  await app.getByRole("button", { name: "Details", exact: true }).click();
  await app.locator("#proof-note").fill(words);
  const self = app
    .getByRole("listitem")
    .filter({ hasText: /^.*You$/ })
    .getByRole("checkbox", { name: /^Credit / });
  await expect(self, "the gardener is credited").toBeChecked();
  await app.getByRole("button", { name: "Review Proof", exact: true }).click();
  await expect(app.getByText(words, { exact: true }).first()).toBeVisible();
  await app.getByRole("button", { name: "Add This Proof", exact: true }).click();
  await passUploadTerms(app, qa);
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
      await addWordsProof(app, qa, ctx, id, words);
      await sent(qa, 2, "the proof");
      expect((await readPromise(id)).evidenceCount).toBe(1);
      await openPromise(app, ctx, id);
      const send = actButton(app, "sendForConfirmation");
      if (!(await appears(send, 90_000)))
        throw new Error(
          "The promise's page offers no Send for Confirmation once its proof landed."
        );
      await send.click();
      await sent(qa, 3, "the send for confirmation");
      const row = await readPromise(id);
      expect(row).toMatchObject({ state: STATE.ready, creator: ctx.creator });
      expect(row.leadProvider).toBe(ctx.gardener);
    });
  }
});
