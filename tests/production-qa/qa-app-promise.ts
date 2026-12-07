// What the App's Lane B write cases share about a promise in the test garden: picking one from
// live data that fits the case, reading it from chain, and opening its page in the installed App.
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { encodeFunctionData, getAddress, type Address, type Hex } from "viem";
import { query } from "./qa-indexer";
import { event, hashes, read } from "./qa-request-journey";
import { abi, context, moduleAddress, rpc, type LocalContext } from "./qa-local-commitment";
import { blocked, expect, profile, signInApp, skipTermsWhenAsked, type QaCase } from "./qa-test";
import { promptedSends, type PromptAnswer, watchWalletPrompts } from "./qa-wallet-prompt";

export { moduleAddress, type LocalContext };

/** A promise as the pooling module returns it, with the fields these cases read. */
interface PromiseRow {
  poolId: bigint;
  creator: Address;
  counterparty: Address;
  leadProvider: Address;
  direction: number;
  commitmentType: number;
  state: number;
  claimType: number;
  claimMode: number;
  contributorPolicy: number;
  dueDate: bigint;
  evidenceCount: number;
  confirmationCount: number;
  confirmationThreshold: number;
  contributorsFrozen: boolean;
  metadataCID: string;
  consideration: { amount: bigint };
}

/** The pooling module's on-chain states, by name. */
export const STATE = {
  offered: 1,
  requested: 2,
  accepted: 3,
  ready: 4,
  fulfilled: 5,
  disputed: 8,
} as const;

export const readPromise = (id: bigint) =>
  rpc.readContract({
    address: moduleAddress,
    abi,
    functionName: "getCommitment",
    args: [id],
  }) as Promise<PromiseRow>;

export const isContributor = (id: bigint, who: Address) =>
  rpc.readContract({
    address: moduleAddress,
    abi,
    functionName: "isContributor",
    args: [id, who],
  }) as Promise<boolean>;

export const pendingClaim = async (id: bigint, who: Address) =>
  (
    (await rpc.readContract({
      address: moduleAddress,
      abi,
      functionName: "getPendingClaim",
      args: [id, who],
    })) as { active: boolean }
  ).active;

/** The exact call data of a pooling module function, for an unsigned-preview check. */
export const call = (functionName: string, args: unknown[]): Hex =>
  encodeFunctionData({ abi, functionName, args });

/**
 * Opens the installed App signed in as the case's identity, with its wallet prompts answered from
 * `plan` (qa-wallet-prompt.ts); any send past it is rejected before it reaches the QA wallet.
 */
export async function openWatchedApp(qa: QaCase, plan: PromptAnswer[] = []): Promise<Page> {
  watchIndexer(qa.browser.context);
  await watchWalletPrompts(qa.browser.context, plan);
  const app = await qa.openApp();
  await skipTermsWhenAsked(app);
  await signInApp(app);
  return app;
}

/** The indexer endpoint each browser's App was seen to query. */
const indexers = new WeakMap<BrowserContext, string>();

/**
 * Notes the deployed indexer the App queries, from the browser's own requests: the installed App
 * loads too many files for its resource timings to keep the indexer's entry.
 */
export function watchIndexer(context: BrowserContext) {
  context.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol === "https:" && url.pathname.endsWith("/v1/graphql") && !indexers.has(context))
      indexers.set(context, url.origin + url.pathname);
  });
}

/** The indexer the App on this page queries; the garden page queries it if nothing has yet. */
async function appIndexer(page: Page, ctx: LocalContext): Promise<string> {
  const context = page.context();
  if (!indexers.has(context)) {
    await page.goto(new URL(`/home/${ctx.garden}`, profile.appOrigin).href);
    await expect
      .poll(() => indexers.get(context), { message: "the App's indexer", timeout: 45_000 })
      .toBeTruthy();
  }
  return indexers.get(context)!;
}

/**
 * Promise IDs in the test garden's pool from the deployed indexer, oldest first, filtered on the
 * indexer's own enums. Each case then checks its pick on chain, which is what the App acts on.
 */
export async function poolPromises(
  page: Page,
  ctx: LocalContext,
  where: string
): Promise<bigint[]> {
  const endpoint = await appIndexer(page, ctx);
  const { Commitment: rows } = await query<{ Commitment: { commitmentId: string }[] }>(
    page,
    endpoint,
    `query($pool:numeric!){Commitment(where:{chainId:{_eq:42161},poolId:{_eq:$pool},${where}},order_by:{commitmentId:asc},limit:40){commitmentId}}`,
    { pool: String(ctx.poolId) }
  );
  return rows.map((row) => BigInt(row.commitmentId));
}

/** Whether a due date (seconds, 0 for none) is still ahead. */
export const notDue = (dueDate: bigint) =>
  dueDate === 0n || dueDate > BigInt(Math.floor(Date.now() / 1000) + 3600);

/** A Request the QA gardener can take up, and the act the App offers for it. */
export interface TakeUpTarget {
  id: bigint;
  /** "takeUp" in open claim mode; "askToTakeUp" when a steward approves who takes it. */
  act: "takeUp" | "askToTakeUp";
}

/**
 * The oldest open, untaken, zero-reward Request for one person in the test garden's pool, before
 * its due date, that someone else made and the QA gardener has not asked for. Its claim mode says
 * whether the gardener takes it up at once or asks a steward.
 */
export async function openRequestForTakeUp(page: Page, ctx: LocalContext): Promise<TakeUpTarget> {
  const ids = await poolPromises(
    page,
    ctx,
    "state:{_eq:REQUESTED},claimType:{_eq:INDIVIDUAL},direction:{_eq:REQUEST}"
  );
  for (const id of ids) {
    const target = await takeUpTarget(ctx, id);
    if (target) return target;
  }
  return blocked(
    "Needs an open, untaken, zero-reward Request in the test garden, before its due date, that the QA gardener can take up."
  );
}

/** The promise as a take-up target when the QA gardener may take it up now, otherwise null. */
async function takeUpTarget(ctx: LocalContext, id: bigint): Promise<TakeUpTarget | null> {
  const row = await readPromise(id);
  return row.poolId === ctx.poolId &&
    row.state === STATE.requested &&
    row.claimType === 1 &&
    row.consideration.amount === 0n &&
    getAddress(row.creator) !== ctx.gardener &&
    notDue(row.dueDate) &&
    !(await isContributor(id, ctx.gardener)) &&
    !(await pendingClaim(id, ctx.gardener))
    ? { id, act: row.claimMode === 1 ? "askToTakeUp" : "takeUp" }
    : null;
}

/** This job's own request for a take-up case (SERVICE_FIXTURES), checked as any take-up target. */
export async function fixtureForTakeUp(
  ctx: LocalContext,
  caseId: "PWA-125" | "PWA-126"
): Promise<TakeUpTarget> {
  const fixture = SERVICE_FIXTURES[caseId];
  const target = await takeUpTarget(ctx, await jobFixture(fixture, ctx));
  return target ?? blocked(`This job's ${fixture} request is no longer open for the QA gardener.`);
}

/**
 * The oldest open, zero-reward Request for one person in the test garden, before its due date,
 * whoever reads it: for a reader whose own seat the case checks in the App, such as a non-member or
 * the passkey account.
 */
export async function openRequestBeforeDue(page: Page, ctx: LocalContext): Promise<bigint> {
  const ids = await poolPromises(
    page,
    ctx,
    "state:{_eq:REQUESTED},claimType:{_eq:INDIVIDUAL},direction:{_eq:REQUEST}"
  );
  for (const id of ids) {
    const row = await readPromise(id);
    if (row.state === STATE.requested && row.consideration.amount === 0n && notDue(row.dueDate))
      return id;
  }
  return blocked("Needs an open, zero-reward Request in the test garden before its due date.");
}

/** Opens a promise's page in the App and waits for its status band. */
export async function openPromise(app: Page, ctx: LocalContext, id: bigint): Promise<void> {
  await app.goto(new URL(`/home/${ctx.garden}/commitments/${id}`, profile.appOrigin).href);
  await expect(
    app.locator('[data-component="CommitmentStatusBand"]'),
    "the promise's status band"
  ).toBeVisible({ timeout: 90_000 });
}

/**
 * Whether `locator` becomes visible within `timeout` ms. Playwright's `isVisible()` never waits (its
 * timeout option is ignored), so a check for something that may appear uses this instead.
 */
export const appears = (locator: Locator, timeout: number): Promise<boolean> =>
  locator.waitFor({ state: "visible", timeout }).then(
    () => true,
    () => false
  );

/** The page's one act button in the fixed bar, by the act's kind (data-act). */
export const actButton = (app: Page, kind: string) =>
  app.locator(`[data-component="CommitmentActionBar"][data-act="${kind}"]`);

/**
 * The oldest service promise in the test garden ready for confirmation that the QA steward may
 * confirm: a named confirmer, or without named confirmers the person it was for, and never one of
 * its own team.
 */
export async function readyForSteward(app: Page, ctx: LocalContext): Promise<bigint> {
  const ids = await poolPromises(
    app,
    ctx,
    "state:{_eq:READY_FOR_CONFIRMATION},commitmentType:{_eq:SUPPORT_SERVICE}"
  );
  for (const id of ids) if (await confirmableBySteward(ctx, id)) return id;
  return blocked(
    "Needs a service promise ready for confirmation in the test garden with the QA steward as an eligible confirmer outside its team."
  );
}

/** Whether the QA steward may confirm the ready service promise now, from outside its team. */
export async function confirmableBySteward(ctx: LocalContext, id: bigint): Promise<boolean> {
  const row = await readPromise(id);
  if (row.poolId !== ctx.poolId || row.state !== STATE.ready || row.commitmentType !== 1)
    return false;
  if (await isContributor(id, ctx.creator)) return false;
  const named = ((await read("getConfirmers", id)) as string[]).map((a) => getAddress(a));
  const forWhom = row.direction === 1 ? row.creator : row.counterparty;
  return named.length ? named.includes(ctx.creator) : getAddress(forWhom) === ctx.creator;
}

/** Waits until the page has asked the wallet for `count` sends, and returns them. */
export async function expectPrompts(app: Page, count: number) {
  await expect
    .poll(async () => (await promptedSends(app)).length, {
      message: `the App asked the wallet ${count} time(s)`,
      timeout: 90_000,
    })
    .toBe(count);
  return promptedSends(app);
}

/**
 * The test garden's context with the QA gardener a member there and, unless `seat` is false, with
 * a free open-promise slot to take a promise. Steps that only work on a promise the gardener
 * already keeps pass `seat: false`, so the fixtures' own take-ups cannot block them.
 */
export async function memberContext({ seat = true } = {}): Promise<LocalContext> {
  const ctx = await context();
  if (!ctx.canClaim) blocked("Needs the QA gardener's membership in the test garden.");
  if (seat && !ctx.hasRoom) blocked("Needs a free open-promise slot for the QA gardener.");
  return ctx;
}

/**
 * The service request each Lane B App case starts from, one per case and job: the steward places it
 * (app-compose.writes.ts), and app-promise-fixtures.writes.ts takes it as far as the case needs.
 */
export const SERVICE_FIXTURES = {
  "PWA-092": "QA-FIXTURE-OPEN-TEAM",
  "PWA-125": "QA-FIXTURE-PARKED-TAKE-UP",
  "PWA-126": "QA-FIXTURE-LOST-TAKE-UP",
  "PWA-130": "QA-FIXTURE-READY-SENT",
  "PWA-131": "QA-FIXTURE-READY-REJECTED",
  "PWA-137": "QA-FIXTURE-PROOF",
  // The steward's request the gardener takes up and adds one proof to, not yet sent (PWA-088).
  "PWA-088": "QA-FIXTURE-PROOF-UNSENT",
  // Taken up, proved and sent for confirmation, for the steward's final vote (PWA-159).
  "PWA-159": "QA-FIXTURE-READY-KEPT",
} as const;

/**
 * The fixture this job places for each promise case that finds its record through `fixture()`
 * (qa-promise-transition.ts), and who places it: its creator, whose receipt the case reads.
 */
export const CASE_FIXTURES: Record<string, { fixture: string; placer: "steward" | "gardener" }> = {
  // An approval-gated request from the steward, with the gardener's pending ask.
  "PWA-086": { fixture: "QA-FIXTURE-PENDING-CLAIM", placer: "steward" },
  "PWA-088": { fixture: SERVICE_FIXTURES["PWA-088"], placer: "steward" },
  // Seeded in the Hub naming the steward and the evaluator, two must confirm; then made ready.
  "PWA-118": { fixture: "QA-FIXTURE-TWO-CONFIRMERS", placer: "steward" },
  // The gardener's own request, untaken, to withdraw.
  "PWA-156": { fixture: "QA-FIXTURE-OWN-REQUEST", placer: "gardener" },
  // Garden-work requests for one Learning Reflection, taken up by the gardener.
  "PWA-158": { fixture: "QA-FIXTURE-WORK-REQUEST", placer: "steward" },
  "PWA-159": { fixture: SERVICE_FIXTURES["PWA-159"], placer: "steward" },
  "PWA-160": { fixture: "QA-FIXTURE-PENDING-LINK", placer: "steward" },
};

/**
 * The open help request each passkey case takes up (app-passkey-queue.writes.ts), placed by the
 * QA steward for the job (app-compose.writes.ts). One fixture per case, so a run selects exactly
 * the requests its approved cases need.
 */
export const PASSKEY_FIXTURES = {
  "PWA-112": "QA-FIXTURE-PASSKEY-GAVE-UP",
  "PWA-120": "QA-FIXTURE-PASSKEY-OFFLINE",
  "PWA-121": "QA-FIXTURE-PASSKEY-LIVE",
} as const;

/**
 * The disputed requests the Hub's resolution cases settle (hub-disputes.writes.ts), one per outcome.
 * The QA steward places each (app-compose.writes.ts; Kept's in the Hub's seed, the only composer that
 * names a confirmer), the QA gardener takes it up and sends it with proof, and its raise step
 * disputes it (app-dispute-fixtures.writes.ts). Kept may not be resolved by whoever raised it, so
 * its raiser is the QA evaluator, named as its confirmer, and the QA steward resolves it from
 * outside the team.
 */
export const DISPUTE_FIXTURES = {
  "ADM-113": {
    placed: "QA-FIXTURE-DISPUTE-RESTORE",
    raised: "QA-FIXTURE-RAISE-RESTORE",
    raiser: "steward",
  },
  "ADM-114": {
    placed: "QA-FIXTURE-DISPUTE-KEPT",
    raised: "QA-FIXTURE-RAISE-KEPT",
    raiser: "evaluator",
  },
  "ADM-115": {
    placed: "QA-FIXTURE-DISPUTE-CANCELED",
    raised: "QA-FIXTURE-RAISE-CANCELED",
    raiser: "steward",
  },
  "ADM-116": {
    placed: "QA-FIXTURE-DISPUTE-EXPIRED",
    raised: "QA-FIXTURE-RAISE-EXPIRED",
    raiser: "steward",
  },
} as const;

/** The ready request PWA-157 disputes itself (promise-app-decisions.writes.ts), placed the same way. */
export const NOT_YET_FIXTURE = "QA-FIXTURE-NOT-YET";

/** This job's fixture request, from the steward's creation receipt in the claim ledger. */
export async function jobFixture(caseId: string, ctx: LocalContext): Promise<bigint> {
  const [hash] = hashes(caseId, ctx.garden, ctx.creator);
  if (!hash) blocked(`Needs this job's ${caseId} request, placed by the steward first.`);
  const created = await event(hash, moduleAddress, ctx.creator, "CommitmentCreated");
  return created.commitmentId as bigint;
}
