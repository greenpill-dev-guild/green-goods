// Taking a fixture request to ready in the App, as the QA gardener: take it up, add one proof in
// words and send it for confirmation. The READY fixtures (app-promise-fixtures.writes.ts) and the
// dispute fixtures (app-dispute-fixtures.writes.ts) share it.
import type { Page } from "@playwright/test";
import { decodeFunctionData, getAddress, type Address, type Hex } from "viem";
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
  STATE,
  type LocalContext,
} from "./qa-app-promise";
import { passUploadTerms, UPLOADS } from "./qa-learning-reflection";
import { abi } from "./qa-local-commitment";
import { blocked, expect, type QaCase } from "./qa-test";

const CID = /^(?:ipfs:\/\/)?(?:b[a-z2-7]{30,100}|Qm[1-9A-HJ-NP-Za-km-z]{44})$/;

/**
 * This job's fixture request for `fixture`, checked on chain as the steward placed it: open,
 * untaken, for one person, with an open team and no reward.
 */
export async function placedRequest(ctx: LocalContext, fixture: string): Promise<bigint> {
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

/**
 * Takes up the request from its page, in the App, as the signed-in member: at once, or, on an
 * approval-gated request, as an ask that waits for a steward.
 */
export async function takeUpInApp(
  app: Page,
  ctx: LocalContext,
  id: bigint,
  act: "takeUp" | "askToTakeUp" = "takeUp"
) {
  await openPromise(app, ctx, id);
  await actButton(app, act).click({ timeout: 45_000 });
  const review = app.getByRole("dialog", { name: "Review This Promise" });
  await review.getByRole("button", { name: "Confirm", exact: true }).click({ timeout: 30_000 });
}

/**
 * Waits for the case's `count`th send and for every send so far to land. Add and Send's second send
 * follows its first on its own, so the count may already be past `count`.
 */
export async function sent(qa: QaCase, count: number, what: string) {
  await expect
    .poll(() => qa.broadcasts.length, { message: `${what} was sent`, timeout: 180_000 })
    .toBeGreaterThanOrEqual(count);
  await qa.confirmBroadcasts();
}

/**
 * The promise page's `kind` act, once the App offers it. The App reads a promise from its indexer
 * once per page load, so just after a send lands on chain the page can still show the promise as it
 * was. Each look reloads the page until the indexer has caught up.
 */
export async function untilOffered(app: Page, ctx: LocalContext, id: bigint, kind: string) {
  const act = actButton(app, kind);
  const deadline = Date.now() + 180_000;
  for (;;) {
    await openPromise(app, ctx, id);
    if (await appears(act, 15_000)) return act;
    if (Date.now() > deadline)
      throw new Error(`The promise's page never offered its ${kind} act to this member.`);
  }
}

/**
 * Walks Add Proof to its Review with one proof in words, crediting only the signed-in gardener. A
 * lead keeping the promise alone, whose confirmer is outside the team, is offered "Send for
 * confirmation too", on by default: one press adds the proof and then sends the promise for
 * confirmation, each with its own wallet prompt. Returns that press, Add and Send.
 */
export async function reviewProofAndSend(app: Page, ctx: LocalContext, id: bigint, words: string) {
  await (await untilOffered(app, ctx, id, "addProof")).click();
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
  await expect(
    app.getByRole("switch", { name: "Send for confirmation too" }),
    "the send for confirmation rides with the proof"
  ).toBeChecked();
  const addAndSend = app.getByRole("button", { name: "Add and Send", exact: true });
  await expect(addAndSend).toBeEnabled();
  return addAndSend;
}

/** The same review with "Send for confirmation too" switched off: Add This Proof adds it alone. */
export async function reviewProofOnly(app: Page, ctx: LocalContext, id: bigint, words: string) {
  await reviewProofAndSend(app, ctx, id, words);
  const sendToo = app.getByRole("switch", { name: "Send for confirmation too" });
  await sendToo.click();
  await expect(sendToo).not.toBeChecked();
  const add = app.getByRole("button", { name: "Add This Proof", exact: true });
  await expect(add).toBeEnabled();
  return add;
}

/** The proof's words, naming the fixture and this job. */
export function proofWords(fixture: string): string {
  const job = process.env.GREEN_GOODS_QA_JOB;
  if (!job) blocked("Needs the private QA job identifier for the proof's words.");
  return `SYNTHETIC QA ONLY - ${fixture} proof, Jarvis automated QA job ${job}`;
}

/** Whether a call adds one proof to promise `id`, crediting `gardener` alone. */
export const attachesProofOf = (id: bigint, gardener: Address) => (data: Hex) => {
  const { functionName, args } = decodeFunctionData({ abi, data });
  return (
    functionName === "attachEvidence" &&
    args?.[0] === id &&
    typeof args[1] === "string" &&
    CID.test(args[1]) &&
    Array.isArray(args[2]) &&
    args[2].length === 1 &&
    getAddress(String(args[2][0])) === gardener
  );
};

/**
 * The oldest promise in the test garden as a READY fixture leaves it before its proof: a service
 * request from the QA steward that the QA gardener has taken up, with no proof yet.
 */
export async function takenUpWithoutProof(app: Page, ctx: LocalContext): Promise<bigint> {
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

/**
 * As the QA gardener, takes this job's `fixture` request up, adds one proof in words crediting only
 * the gardener, and sends it for confirmation with the same press: three sends, each checked in
 * order before it is signed. Leaves it ready with the steward who asked for it, or its named
 * confirmer, outside the team. Returns its ID.
 */
export async function takeUpAndSend(qa: QaCase, fixture: string): Promise<bigint> {
  const ctx = await memberContext();
  const id = await placedRequest(ctx, fixture);
  const app = await openWatchedApp(qa, ["pass", "pass", "pass"]);
  const words = proofWords(fixture);
  const takeUp = call("claimCommitment", [id, 1, ctx.garden]);
  const submit = call("submitForConfirmation", [id]);
  // The calls in order: the take-up, one proof crediting the gardener alone, then the send.
  const attachesProof = attachesProofOf(id, ctx.gardener);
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
  return id;
}
