// Scenarios for the docs walkthroughs whose guide steps read records the QA environment lacks:
// DOCS-020 (Make an Assessment) and DOCS-014 (Join a Garden). Each starts from real QA records and
// says in its summary what it pretends. See qa-scenarios.ts for the indexer-only scenarios and
// tests/fixtures/qa-injection-eas.ts for EAS attestations.
import { getAddress } from "viem";
import type { ScenarioBuilder, ScenarioContext } from "../fixtures/qa-injection";
import { type EasState, qaAttestationUid } from "../fixtures/qa-injection-eas";
import { eas, schemas } from "./qa-scenarios-eas";

/** The recorded assessment DOCS-020 looks for when it runs against injected state. */
export const INJECTED_ASSESSMENT = {
  title: "QA injected: east beds starting assessment",
  /** Agroforestry, as the guide's own example. */
  domain: 1,
  /** The guide's reporting period: October through November 2026, UTC days. */
  start: Date.UTC(2026, 9, 1) / 1000,
  end: Date.UTC(2026, 10, 30) / 1000,
} as const;

/**
 * DOCS-020: the QA garden has one more assessment, a copy of its newest real one recorded an hour
 * ago, titled and dated as the guide's example: Agroforestry, October through November 2026.
 */
const documentedAssessment: ScenarioBuilder = async (ctx: ScenarioContext) => {
  const { rows } = await eas<{ rows: { id: string; timeCreated: number }[] }>(
    ctx,
    `query QaDocsAssessment($where: AttestationWhereInput) {
      rows: attestations(where: $where, take: 1, orderBy: [{timeCreated: desc}]) { id timeCreated }
    }`,
    {
      where: {
        schemaId: { in: schemas(ctx.chainId).assessments },
        recipient: { in: [getAddress(ctx.garden), ctx.garden.toLowerCase()] },
        revoked: { equals: false },
      },
    }
  );
  const source = rows[0];
  if (!source) throw new Error("The QA garden has no assessment to copy.");
  const recorded = Math.floor(Date.now() / 1000) - 3600;
  const part: EasState = {
    clones: [
      {
        from: source.id,
        id: qaAttestationUid("DOCS-020 documented assessment"),
        set: {
          time: recorded,
          decoded: {
            title: INJECTED_ASSESSMENT.title,
            location: "QA garden east beds",
            domain: INJECTED_ASSESSMENT.domain,
            startDate: String(INJECTED_ASSESSMENT.start),
            endDate: String(INJECTED_ASSESSMENT.end),
          },
        },
      },
    ],
  };
  return {
    summary: `The QA garden has one more assessment, a copy of its newest real one titled "${INJECTED_ASSESSMENT.title}", Agroforestry, reporting October through November 2026`,
    extensions: { eas: part },
  };
};

interface GardenRow {
  id: string;
  name: string;
  gardeners: string[];
  operators: string[];
  owners: string[];
  evaluators: string[];
}

/**
 * DOCS-014: of the newest gardens the App lists, the two the QA gardener belongs to in no role
 * read as open to anyone and as invitation-only, so the walk meets one of each whatever the live
 * joining settings are. Membership, the QA gardener's own garden and every other field stay real.
 */
const openAndInvitationOnly: ScenarioBuilder = async (ctx: ScenarioContext) => {
  const gardener = ctx.signers.gardener?.toLowerCase();
  if (!gardener) throw new Error("The profile names no QA gardener.");
  const { Garden: gardens } = await ctx.query<{ Garden: GardenRow[] }>(
    `query QaDocsGardens($chain: Int!) {
      Garden(where: {chainId: {_eq: $chain}}, order_by: [{createdAt: desc}], limit: 50) {
        id name gardeners operators owners evaluators
      }
    }`,
    { chain: ctx.chainId }
  );
  const outside = gardens.filter(
    (garden) =>
      garden.id.toLowerCase() !== ctx.garden.toLowerCase() &&
      ![garden.gardeners, garden.operators, garden.owners, garden.evaluators].some((list) =>
        list.some((member) => member.toLowerCase() === gardener)
      )
  );
  const [open, invitationOnly] = outside;
  if (!open || !invitationOnly)
    throw new Error("The App lists fewer than two gardens the QA gardener is not in.");
  return {
    summary: `${open.name} reads as open to anyone and ${invitationOnly.name} as invitation-only; the QA gardener belongs to neither`,
    overlays: [
      {
        entity: "Garden",
        key: { chainId: ctx.chainId, id: open.id },
        set: { openJoining: true },
      },
      {
        entity: "Garden",
        key: { chainId: ctx.chainId, id: invitationOnly.id },
        set: { openJoining: false },
      },
    ],
  };
};

export const DOCS_MEMBERSHIP_SCENARIOS: Record<string, ScenarioBuilder> = {
  "DOCS-014": openAndInvitationOnly,
  "DOCS-020": documentedAssessment,
};
