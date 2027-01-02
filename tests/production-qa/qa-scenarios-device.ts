// Scenarios for read cases whose missing state lives on the device: a queued upload, an unsent
// creation, an act that gave up. The case's spec writes those rows into the page's own storage with
// tests/fixtures/qa-injection-device.ts once the app has opened it; the scenario here only says what
// the indexer reads, which is as it is unless the case also needs a membership the QA accounts lack.
// PWA-113 also needs a live promise on the gardener's list, so its scenario is in qa-scenarios.ts.
import { isGardenHiddenEverywhere } from "../../packages/shared/src/config/garden-visibility";
import type { ScenarioBuilder } from "../fixtures/qa-injection";

interface GardenRoles {
  id: string;
  name: string;
  gardeners: string[];
  operators: string[];
  evaluators: string[];
  owners: string[];
}

/** The newest fifty gardens, as the App's garden list reads them, with every role it counts. */
export const MEMBER_GARDENS = /* GraphQL */ `
  query QaMemberGardens($chainId: Int!) {
    Garden(where: {chainId: {_eq: $chainId}}, order_by: [{createdAt: desc}], limit: 50) {
      id
      name
      gardeners
      operators
      evaluators
      owners
    }
  }
`;

/** The visible gardens the account holds a role in, newest first, as the App counts "your gardens". */
export function memberGardens(gardens: GardenRoles[], account: string): GardenRoles[] {
  const me = account.toLowerCase();
  return gardens.filter(
    (garden) =>
      garden.name.trim() &&
      !isGardenHiddenEverywhere(garden.id) &&
      [garden.gardeners, garden.operators, garden.evaluators, garden.owners].some((role) =>
        role.some((address) => address.toLowerCase() === me)
      )
  );
}

const asItIs: ScenarioBuilder = async () => ({ summary: "The indexer reads as it is" });

export const DEVICE_SCENARIOS: Record<string, ScenarioBuilder> = {
  "ADM-128": asItIs,
  // PWA-134's send of a Work saved on this device, read as far as the upload rules.
  "QA-SAVED-WORK-SEND": asItIs,
  // The guide's steps need work saved on the phone and an upload that failed; docs.spec.ts writes
  // both rows once the App has opened its queue. That walk stays offline, so it supports DOCS-040
  // under its own name; DOCS-040 itself has no scenario, because a person must reconnect and upload.
  "QA-GUIDE-UNSENT-WORK": asItIs,
  // "Queued only in another of your gardens" needs a second garden. When the QA gardener holds a
  // role in only the QA garden, they read as a gardener of the newest other visible garden too.
  "PWA-069": async (ctx) => {
    const gardener = ctx.signers.gardener;
    if (!gardener) throw new Error("PWA-069 needs the profile's QA gardener.");
    const { Garden } = await ctx.query<{ Garden: GardenRoles[] }>(MEMBER_GARDENS, {
      chainId: ctx.chainId,
    });
    const qaGarden = ctx.garden.toLowerCase();
    const mine = memberGardens(Garden, gardener);
    if (mine.some((garden) => garden.id.toLowerCase() !== qaGarden))
      return {
        summary: `The indexer reads as it is: the QA gardener already holds a role in ${mine.length} gardens`,
      };
    const second = Garden.find(
      (garden) =>
        garden.id.toLowerCase() !== qaGarden &&
        garden.name.trim() &&
        !isGardenHiddenEverywhere(garden.id)
    );
    if (!second) throw new Error("No other visible garden to place the QA gardener in.");
    return {
      summary: `The QA gardener also reads as a gardener of ${second.name}, a second real garden`,
      overlays: [
        {
          entity: "Garden",
          key: { id: second.id },
          set: { gardeners: [...second.gardeners, gardener.toLowerCase()] },
        },
      ],
    };
  },
};
