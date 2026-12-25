// Scenarios for read cases that need an action or a promise in a state the deployed indexer does
// not hold: ADM-189 in the Hub, and PWA-132 in the App. See qa-scenarios.ts for the rest and
// tests/fixtures/qa-injection.ts for how a scenario changes the indexer's answers.
import type { ScenarioBuilder } from "../fixtures/qa-injection";
import { QA_SCENARIOS } from "./qa-scenarios";

const DAY = 24 * 60 * 60;

/**
 * How long after the Hub's first indexer read the closing action's Work window ends. The seed
 * flow needs about ten seconds to prepare two rows on beta, so this leaves room for a slow sign-in
 * without making the case wait long for the close.
 */
const CLOSE_AFTER_SECONDS = 90;

type ActionWindow = { id: string; title: string; startTime: string; endTime: string };

/**
 * ADM-189: an action the Hub's chooser offers, open for at least another day, reads as closing
 * shortly after the case opens Seed Promises. It has a title no other open action shares, so the
 * closed-action note names it unambiguously, and another action stays open for a valid row.
 */
const closingAction: ScenarioBuilder = async (ctx) => {
  // The Hub's own action list: the newest 100 on the chain, whatever garden made them.
  const { Action: actions } = await ctx.query<{ Action: ActionWindow[] }>(
    `query QaScenarioActions($chain: Int!) {
      Action(where: {chainId: {_eq: $chain}}, order_by: {createdAt: desc}, limit: 100) { id title startTime endTime }
    }`,
    { chain: ctx.chainId }
  );
  const now = Math.floor(Date.now() / 1000);
  const open = actions.filter(
    (action) => Number(action.startTime) <= now && now <= Number(action.endTime)
  );
  const titleOnce = (title: string) =>
    open.filter((other) => other.title.trim() === title.trim()).length === 1;
  const action = open.find(
    (candidate) => titleOnce(candidate.title) && Number(candidate.endTime) > now + DAY
  );
  if (!action || open.length < 2)
    throw new Error("The Hub offers no two open actions, one with a title of its own, to close.");
  const end = now + CLOSE_AFTER_SECONDS;
  return {
    summary: `Action ${action.id} ("${action.title}") reads as closing at ${new Date(end * 1000).toISOString()}, ${CLOSE_AFTER_SECONDS} s after the Hub's first indexer read; ${open.length - 1} other actions stay open.`,
    overlays: [{ entity: "Action", key: { id: action.id }, set: { endTime: String(end) } }],
  };
};

/**
 * PWA-132: a live promise on the QA gardener's own list, to carry the act the case leaves on the
 * device, as PWA-113's scenario supplies one.
 */
const gardenerLivePromise: ScenarioBuilder = async (ctx) => {
  const build = QA_SCENARIOS["PWA-113"];
  if (!build) throw new Error("PWA-113's scenario, which supplies the live promise, is missing.");
  return build(ctx);
};

export const HUB_GARDEN_SCENARIOS: Record<string, ScenarioBuilder> = {
  "ADM-189": closingAction,
  "PWA-132": gardenerLivePromise,
};
