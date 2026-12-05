// Injected state for the App's pool and composer read cases: real QA records with the one field each
// case is about changed. See qa-scenarios.ts for how a scenario runs, and
// tests/fixtures/qa-injection.ts for how the indexer's answers are rewritten.
import type { ScenarioBuilder } from "../fixtures/qa-injection";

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

export const APP_POOLS_SCENARIOS: Record<string, ScenarioBuilder> = {
  "PWA-135": actionClosingWhileComposing,
};
