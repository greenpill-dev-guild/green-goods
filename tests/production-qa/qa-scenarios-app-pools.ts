// Injected state for the App's pool, composer and Home read cases: real QA records with the fields
// each case is about changed. See qa-scenarios.ts for how a scenario runs, and
// tests/fixtures/qa-injection.ts for how the indexer's answers are rewritten.
import { getAddress } from "viem";
import { isGardenHiddenEverywhere } from "../../packages/shared/src/config/garden-visibility";
import type { Scenario, ScenarioBuilder, ScenarioContext } from "../fixtures/qa-injection";
import type { EasState } from "../fixtures/qa-injection-eas";
import { MEMBER_GARDENS, memberGardens } from "./qa-scenarios-device";
import { decoded, gardenWorks } from "./qa-scenarios-eas";

const DAY = 24 * 60 * 60;

/**
 * How long after the scenario is built (the run's first indexer read, as the App opens) the chosen
 * action stops taking Work. A run reaches the composer's Review about 30 seconds in, so this leaves
 * room for a slow sign-in and still closes the action while the composer is open.
 */
const ACTION_CLOSES_AFTER_SECONDS = 120;

type ActionWindow = { id: string; title: string; startTime: string; endTime: string };

/**
 * PWA-135: the newest open garden action's Work window ends two minutes into the run, so an offer
 * that chose it while it was open finds it closed before placement. A second open action stays as
 * it is, for the case to choose instead.
 */
const actionClosingWhileComposing: ScenarioBuilder = async (ctx) => {
  const now = Math.floor(Date.now() / 1000);
  // The App's own read: the newest hundred actions on the chain, newest first (getActions).
  const { Action: actions } = await ctx.query<{ Action: ActionWindow[] }>(
    `query QaScenarioActions($chain: Int!) {
      Action(where: {chainId: {_eq: $chain}}, order_by: {createdAt: desc}, limit: 100) { id title startTime endTime }
    }`,
    { chain: ctx.chainId }
  );
  const open = actions.filter(
    (action) =>
      Number(action.startTime) <= now && now + ACTION_CLOSES_AFTER_SECONDS < Number(action.endTime)
  );
  if (open.length < 2)
    throw new Error(
      "PWA-135 needs two open garden actions: one whose window closes and one to choose instead."
    );
  const [closing] = open;
  const end = now + ACTION_CLOSES_AFTER_SECONDS;
  return {
    summary: `Garden action ${closing.id} ("${closing.title}") stops taking Work at ${new Date(end * 1000).toISOString()}, ${ACTION_CLOSES_AFTER_SECONDS} seconds after the run's first indexer read.`,
    overlays: [{ entity: "Action", key: { id: closing.id }, set: { endTime: String(end) } }],
  };
};

type GardenRoles = Parameters<typeof memberGardens>[0][number];

type TakenUp = {
  commitmentId: string;
  creator: string;
  leadProvider: string | null;
  counterparty: string | null;
  acceptanceAt: string | null;
};

function signer(ctx: ScenarioContext, role: "gardener" | "steward"): string {
  const address = ctx.signers[role];
  if (!address) throw new Error(`PWA-149 needs the profile's QA ${role}.`);
  return address.toLowerCase();
}

const same = (a: string | null | undefined, b: string) => a?.toLowerCase() === b;

/** A garden's works with the latest decision on each, as the bell reads them. */
async function reviewedAndWaiting(ctx: ScenarioContext, garden: string) {
  const { works, decisions, pending } = await gardenWorks(ctx, garden);
  const latest = (id: string) => decisions.get(id.toLowerCase())?.[0];
  const approved = (id: string) => {
    const decision = latest(id);
    return decision !== undefined && decoded(decision, "approved") === true;
  };
  return { works, pending, latest, approved };
}

/**
 * PWA-149: the QA gardener and the QA steward, taking turns on one device, each have Work and
 * Promise events in the bell, in two gardens, inside the bell's week:
 *
 * - QA garden: the gardener's newest approved work reads as reviewed a day ago, a promise taken up
 *   by another member reads as the gardener's own and taken up a day ago, the newest submission
 *   waiting for review by someone other than the steward reads as made a day ago, and one of the
 *   steward's own promises reads as taken up a day ago.
 * - A second real garden, where neither account holds a role: the gardener reads as one of its
 *   gardeners and the steward as one of its stewards; another member's approved work there reads
 *   as the gardener's, reviewed two days ago, and a submission waiting there reads as made two days
 *   ago. It has no pool for the QA accounts, so its bell holds Work events only.
 */
const twoAccountsTwoGardens: ScenarioBuilder = async (ctx) => {
  const gardener = signer(ctx, "gardener");
  const steward = signer(ctx, "steward");
  const qaGarden = ctx.garden.toLowerCase();
  const now = Math.floor(Date.now() / 1000);
  const isQa = (address: string | null | undefined) =>
    same(address, gardener) || same(address, steward);
  const eas: Required<Pick<EasState, "overlays">> = { overlays: [] };
  const overlays: NonNullable<Scenario["overlays"]> = [];

  // The QA garden's Work events.
  const qa = await reviewedAndWaiting(ctx, ctx.garden);
  const ownReviewed = qa.works.find((w) => same(w.attester, gardener) && qa.approved(w.id));
  const ownReview = ownReviewed && qa.latest(ownReviewed.id);
  if (!ownReviewed || !ownReview)
    throw new Error("The QA gardener has no approved work in the QA garden.");
  const waitingHere = qa.pending.find((w) => !same(w.attester, steward));
  if (!waitingHere)
    throw new Error("No submission waits for review in the QA garden from another member.");
  eas.overlays.push(
    { id: ownReview.id, set: { time: now - DAY } },
    { id: waitingHere.id, set: { time: now - DAY } }
  );

  // The QA garden's Promise events.
  const { CommitmentPool: pools } = await ctx.query<{ CommitmentPool: { poolId: string }[] }>(
    `query QaScenarioPool($chain: Int!, $garden: String!) {
      CommitmentPool(where: {chainId: {_eq: $chain}, garden: {_eq: $garden}, registrationSeen: {_eq: true}}, order_by: {poolId: asc}) { poolId }
    }`,
    { chain: ctx.chainId, garden: qaGarden }
  );
  const pool = pools[0]?.poolId;
  if (pool === undefined) throw new Error("The QA garden has no registered pool.");
  const { Commitment: commitments } = await ctx.query<{ Commitment: TakenUp[] }>(
    `query QaScenarioTakenUp($chain: Int!, $pool: numeric!) {
      Commitment(where: {chainId: {_eq: $chain}, poolId: {_eq: $pool}, creationSeen: {_eq: true}, acceptanceAt: {_is_null: false}}, order_by: {commitmentId: desc}) {
        commitmentId creator leadProvider counterparty acceptanceAt
      }
    }`,
    { chain: ctx.chainId, pool: String(pool) }
  );
  // The contract refuses a creator as their own taker, so neither copy is taken by its new creator.
  const byOthers = commitments.filter(
    (c) => !isQa(c.creator) && !isQa(c.leadProvider) && !isQa(c.counterparty)
  );
  const gardenerPromise = byOthers[0];
  const stewardPromise =
    commitments.find(
      (c) =>
        same(c.creator, steward) && !same(c.leadProvider, steward) && !same(c.counterparty, steward)
    ) ?? byOthers[1];
  if (!gardenerPromise || !stewardPromise)
    throw new Error("The QA pool has no two promises taken up that could read as the accounts'.");
  const key = (c: TakenUp) => ({ chainId: ctx.chainId, commitmentId: c.commitmentId });
  overlays.push(
    {
      entity: "Commitment",
      key: key(gardenerPromise),
      set: { creator: gardener, acceptanceAt: String(now - DAY) },
    },
    {
      entity: "Commitment",
      key: key(stewardPromise),
      set: { creator: steward, acceptanceAt: String(now - DAY) },
    }
  );

  // The second garden: the newest visible one with an approved work and a waiting submission, both
  // by other members.
  const { Garden: gardens } = await ctx.query<{ Garden: GardenRoles[] }>(MEMBER_GARDENS, {
    chainId: ctx.chainId,
  });
  if (memberGardens(gardens, gardener).some((g) => g.id.toLowerCase() !== qaGarden))
    throw new Error("The QA gardener already holds a role in a second garden; read it as it is.");
  let second: { garden: GardenRoles; reviewed: string; review: string; waiting: string } | null =
    null;
  for (const garden of gardens) {
    if (garden.id.toLowerCase() === qaGarden || !garden.name.trim()) continue;
    if (isGardenHiddenEverywhere(garden.id)) continue;
    const there = await reviewedAndWaiting(ctx, garden.id);
    const reviewed = there.works.find((w) => !isQa(w.attester) && there.approved(w.id));
    const review = reviewed && there.latest(reviewed.id);
    const waiting = there.pending.find((w) => !isQa(w.attester));
    if (reviewed && review && waiting) {
      second = { garden, reviewed: reviewed.id, review: review.id, waiting: waiting.id };
      break;
    }
  }
  if (!second)
    throw new Error(
      "No other visible garden has both an approved work and a waiting submission by its members."
    );
  overlays.push({
    entity: "Garden",
    key: { id: second.garden.id },
    set: {
      gardeners: [...second.garden.gardeners, gardener, steward],
      operators: [...second.garden.operators, steward],
    },
  });
  eas.overlays.push(
    { id: second.reviewed, set: { attester: getAddress(gardener) } },
    { id: second.review, set: { time: now - 2 * DAY } },
    { id: second.waiting, set: { time: now - 2 * DAY } }
  );

  return {
    summary: `The QA gardener and steward also hold roles in ${second.garden.name} (the steward as a steward). In the QA garden, the gardener's work ${ownReviewed.id.slice(0, 10)} reads as reviewed and promise ${gardenerPromise.commitmentId} as the gardener's, taken up, a day ago; submission ${waitingHere.id.slice(0, 10)} waits for the steward and the steward's promise ${stewardPromise.commitmentId} reads as taken up a day ago. In ${second.garden.name}, work ${second.reviewed.slice(0, 10)} reads as the gardener's, reviewed two days ago, and submission ${second.waiting.slice(0, 10)} waits for the steward.`,
    overlays,
    extensions: { eas: eas satisfies EasState },
  };
};

export const APP_POOLS_SCENARIOS: Record<string, ScenarioBuilder> = {
  "PWA-135": actionClosingWhileComposing,
  "PWA-149": twoAccountsTwoGardens,
};
