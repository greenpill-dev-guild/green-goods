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
//   up to that press and stops there. The steps they share are in qa-promise-ready.ts.
// PWA-125 and PWA-126 take up their own requests themselves. Each fixture holds one of its taker's
// open-promise slots until it is kept or lapses, after thirty days.
import { getAddress, parseAbi, type Address } from "viem";
import {
  call,
  jobFixture,
  memberContext,
  pendingClaim,
  moduleAddress,
  openWatchedApp,
  readPromise,
  SERVICE_FIXTURES,
  STATE,
} from "./qa-app-promise";
import { passUploadTerms, UPLOADS } from "./qa-learning-reflection";
import { abi, context, preview as seedPreview, rpc } from "./qa-local-commitment";
import {
  attachesProofOf,
  placedRequest,
  proofWords,
  reviewProofAndSend,
  reviewProofOnly,
  sent,
  takenUpWithoutProof,
  takeUpAndSend,
  takeUpInApp,
} from "./qa-promise-ready";
import { blocked, expect, identityAddress, test } from "./qa-test";
import { promptedSends } from "./qa-wallet-prompt";

/** The identity's address, checksummed, from the private settings. */
function addressOf(identity: "gardener" | "evaluator"): Address {
  const address = identityAddress(identity);
  if (!address) throw new Error(`The private QA settings name no ${identity} address.`);
  return getAddress(address);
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

test.describe("Fixture seeded in the Hub", () => {
  test.use({ identity: "steward", writes: true });

  test("QA-FIXTURE-TWO-CONFIRMERS Seed a service request in the Hub naming the steward and the evaluator, two to confirm", async ({
    qa,
  }) => {
    const ctx = await context();
    const evaluator = addressOf("evaluator");
    const { hub, form, acceptsCall } = await seedPreview(qa, "QA-FIXTURE-TWO-CONFIRMERS", ctx);
    await qa.authorizeWrite(hub, ctx.garden, {
      requests: UPLOADS,
      contracts: [moduleAddress],
      acceptsCall,
    });
    await form.getByRole("button", { name: "Create Promise", exact: true }).click();
    // The first upload of a session asks for the Terms of Use, before the wallet is asked.
    await passUploadTerms(hub, qa);
    await sent(qa, 1, "the seeded promise");
    const id = await jobFixture("QA-FIXTURE-TWO-CONFIRMERS", ctx);
    expect(await readPromise(id)).toMatchObject({
      creator: ctx.creator,
      state: STATE.requested,
      confirmationThreshold: 2,
      consideration: { amount: 0n },
    });
    const named = (await rpc.readContract({
      address: moduleAddress,
      abi,
      functionName: "getConfirmers",
      args: [id],
    })) as Address[];
    expect(new Set(named.map((who) => getAddress(who)))).toEqual(new Set([ctx.creator, evaluator]));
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

  test("QA-FIXTURE-PENDING-CLAIM Ask to take up this job's approval-gated request as the gardener", async ({
    qa,
  }) => {
    const ctx = await memberContext();
    const id = await jobFixture("QA-FIXTURE-PENDING-CLAIM", ctx);
    expect(await readPromise(id)).toMatchObject({
      creator: ctx.creator,
      state: STATE.requested,
      claimType: 1,
      claimMode: 1,
      consideration: { amount: 0n },
    });
    const app = await openWatchedApp(qa, ["pass"]);
    const expected = call("claimCommitment", [id, 1, ctx.garden]);
    await qa.authorizeWrite(app, ctx.garden, {
      requests: [],
      contracts: [moduleAddress],
      acceptsCall: (data) => data === expected,
    });
    await takeUpInApp(app, ctx, id, "askToTakeUp");
    await sent(qa, 1, "the ask");
    expect(await pendingClaim(id, ctx.gardener), "the gardener's ask waits for a steward").toBe(
      true
    );
    expect((await readPromise(id)).state).toBe(STATE.requested);
  });

  test("QA-FIXTURE-PROOF-UNSENT Take up this job's request as the gardener and add one proof without sending it", async ({
    qa,
  }) => {
    test.setTimeout(15 * 60_000);
    const ctx = await memberContext();
    const fixture = SERVICE_FIXTURES["PWA-088"];
    const id = await placedRequest(ctx, fixture);
    const app = await openWatchedApp(qa, ["pass", "pass"]);
    const takeUp = call("claimCommitment", [id, 1, ctx.garden]);
    const attachesProof = attachesProofOf(id, ctx.gardener);
    await qa.authorizeWrite(app, ctx.garden, {
      requests: UPLOADS,
      contracts: [moduleAddress],
      acceptsCall: (data) =>
        qa.broadcasts.length === 0
          ? data === takeUp
          : qa.broadcasts.length === 1 && attachesProof(data),
    });
    await takeUpInApp(app, ctx, id);
    await sent(qa, 1, "the take-up");
    await (await reviewProofOnly(app, ctx, id, proofWords(fixture))).click();
    await passUploadTerms(app, qa);
    await sent(qa, 2, "the proof");
    expect(qa.broadcasts).toHaveLength(2);
    expect(await readPromise(id)).toMatchObject({
      state: STATE.accepted,
      leadProvider: ctx.gardener,
      evidenceCount: 1,
    });
  });

  for (const fixture of [
    SERVICE_FIXTURES["PWA-130"],
    SERVICE_FIXTURES["PWA-131"],
    SERVICE_FIXTURES["PWA-159"],
    // Seeded in the Hub above, naming the steward and the evaluator (PWA-118).
    "QA-FIXTURE-TWO-CONFIRMERS",
  ]) {
    test(`${fixture} Take up this job's request as the gardener, add proof and send it for confirmation`, async ({
      qa,
    }) => {
      test.setTimeout(15 * 60_000);
      await takeUpAndSend(qa, fixture);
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

  test("QA-PROOF-ONLY-PREVIEW Walk Add Proof with Send for confirmation too switched off to Add This Proof", async ({
    qa,
  }) => {
    const ctx = await memberContext({ seat: false });
    const app = await openWatchedApp(qa);
    const id = await takenUpWithoutProof(app, ctx);
    await reviewProofOnly(app, ctx, id, "SYNTHETIC QA ONLY - QA-PROOF-ONLY-PREVIEW, never added");
    expect(await promptedSends(app)).toEqual([]);
    expect(qa.broadcasts).toEqual([]);
  });
});

test.describe("Fixture seed preview", () => {
  test.use({ identity: "steward" });

  test("QA-TWO-CONFIRMERS-PREVIEW Name the steward and the evaluator in the Hub's seed form and read that two must confirm", async ({
    qa,
  }) => {
    const ctx = await context();
    const { form } = await seedPreview(qa, "QA-FIXTURE-TWO-CONFIRMERS", ctx);
    await expect(form.getByRole("button", { name: "Create Promise", exact: true })).toBeEnabled();
    expect(qa.broadcasts).toEqual([]);
  });
});
