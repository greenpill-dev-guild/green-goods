// Scenarios for the Lane A P0 cases that need a QA account in two gardens: ADM-144 (a steward of
// two gardens compares their Confirm stages) and PWA-147 (a gardener of two gardens chooses and
// switches the active one). Both apps list an account's gardens from the indexer's `Gardens`
// read, newest fifty first, so one Garden overlay gives the account its second garden, as
// PWA-069's does in qa-scenarios-device.ts. Each starts from real QA records and says in its
// summary what it pretends. The overlay is added even when the account already holds a role in
// another garden: an injected pass counts only when the page read something the scenario changed.
import { isGardenHiddenEverywhere } from "../../packages/shared/src/config/garden-visibility";
import type { ScenarioBuilder, ScenarioContext } from "../fixtures/qa-injection";
import { MEMBER_GARDENS, memberGardens } from "./qa-scenarios-device";

type GardenRoles = Parameters<typeof memberGardens>[0][number];

function account(ctx: ScenarioContext, role: "steward" | "gardener"): string {
  const address = ctx.signers[role];
  if (!address) throw new Error(`The profile names no QA ${role}.`);
  return address.toLowerCase();
}

/** The gardens both apps list, newest first, that are named and shown. */
async function listedGardens(ctx: ScenarioContext): Promise<GardenRoles[]> {
  const { Garden } = await ctx.query<{ Garden: GardenRoles[] }>(MEMBER_GARDENS, {
    chainId: ctx.chainId,
  });
  return Garden.filter((garden) => garden.name.trim() && !isGardenHiddenEverywhere(garden.id));
}

/**
 * ADM-144: the QA steward also stewards a garden with nothing waiting in its Confirm stage, so
 * the stage can be read for a garden with waiting rows (the QA garden, as it is) and for one
 * with none. It is the first such garden by name after the QA garden's, so the Hub's garden menu,
 * which is sorted by name, lists the QA garden and then, unless the steward manages a garden
 * between them, this one.
 */
const secondStewardedGarden: ScenarioBuilder = async (ctx) => {
  const steward = account(ctx, "steward");
  const listed = await listedGardens(ctx);
  const qa = listed.find((garden) => garden.id.toLowerCase() === ctx.garden.toLowerCase());
  if (!qa) throw new Error("The QA garden is not among the gardens the Hub lists.");
  const manages = (garden: GardenRoles) =>
    [garden.operators, garden.owners, garden.evaluators].some((role) =>
      role.some((address) => address.toLowerCase() === steward)
    );
  // A garden reads a promise in its Confirm stage through any party to it, or through its pool.
  const data = await ctx.query<{
    CommitmentPool: { garden: string; poolId: string }[];
    Commitment: {
      poolId: string | null;
      garden: string | null;
      counterparty: string | null;
      creator: string | null;
      leadProvider: string | null;
    }[];
  }>(
    `query QaLaneAConfirmations($chain: Int!) {
      CommitmentPool(where: {chainId: {_eq: $chain}}) { garden poolId }
      Commitment(where: {chainId: {_eq: $chain}, state: {_in: [READY_FOR_CONFIRMATION, DISPUTED]}}) { poolId garden counterparty creator leadProvider }
    }`,
    { chain: ctx.chainId }
  );
  const poolGarden = new Map(data.CommitmentPool.map((pool) => [String(pool.poolId), pool.garden]));
  const waiting = new Set(
    data.Commitment.flatMap((row) => [
      row.garden,
      row.counterparty,
      row.creator,
      row.leadProvider,
      row.poolId === null ? null : poolGarden.get(String(row.poolId)),
    ])
      .filter((id): id is string => Boolean(id))
      .map((id) => id.toLowerCase())
  );
  const second = listed
    .filter(
      (garden) =>
        garden.id !== qa.id &&
        garden.name.localeCompare(qa.name) > 0 &&
        !waiting.has(garden.id.toLowerCase()) &&
        !manages(garden)
    )
    .sort((a, b) => a.name.localeCompare(b.name))[0];
  if (!second) throw new Error("No other listed garden has nothing waiting for confirmation.");
  return {
    summary: `The QA steward also stewards ${second.name}, a real garden with nothing waiting for confirmation`,
    overlays: [
      {
        entity: "Garden",
        key: { chainId: ctx.chainId, id: second.id },
        set: { operators: [...second.operators, steward] },
      },
    ],
  };
};

/**
 * PWA-147: the QA gardener is also a gardener of the newest listed garden they are not in, so
 * Home asks which garden to open and the switcher can change the active one.
 */
const secondMemberGarden: ScenarioBuilder = async (ctx) => {
  const gardener = account(ctx, "gardener");
  const listed = await listedGardens(ctx);
  const qaGarden = ctx.garden.toLowerCase();
  const mine = new Set(memberGardens(listed, gardener).map((garden) => garden.id.toLowerCase()));
  const second = listed.find(
    (garden) => garden.id.toLowerCase() !== qaGarden && !mine.has(garden.id.toLowerCase())
  );
  if (!second) throw new Error("No listed garden the QA gardener is not already in.");
  return {
    summary: `The QA gardener also reads as a gardener of ${second.name}, a second real garden`,
    overlays: [
      {
        entity: "Garden",
        key: { chainId: ctx.chainId, id: second.id },
        set: { gardeners: [...second.gardeners, gardener] },
      },
    ],
  };
};

export const LANE_A_SCENARIOS: Record<string, ScenarioBuilder> = {
  "ADM-144": secondStewardedGarden,
  "PWA-147": secondMemberGarden,
};
