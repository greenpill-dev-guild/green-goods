// Scenarios for read cases whose missing state lives in EAS attestations. See qa-scenarios.ts for
// the indexer-only scenarios and tests/fixtures/qa-injection-eas.ts for the handler.
//
// A builder reads EAS itself through the public GraphQL endpoint's GET form (ctx.json), which
// the browser's routes never see, so it chooses real attestations to change or copy. Copies get
// UIDs from qaAttestationUid and titles that start "QA Injected", so no one can mistake them for
// real submissions. A scenario may also change indexer records, as the indexer-only ones do.
import { readFileSync } from "node:fs";
import { getAddress } from "viem";
import type { Scenario, ScenarioBuilder, ScenarioContext } from "../fixtures/qa-injection";
import { type EasState, qaAttestationUid } from "../fixtures/qa-injection-eas";

const EAS_GRAPHQL: Record<number, string> = {
  42161: "https://arbitrum.easscan.org/graphql",
  42220: "https://celo.easscan.org/graphql",
  11155111: "https://sepolia.easscan.org/graphql",
};

/** The Green Goods schema UIDs the deployed apps read, from the chain's deployment record. */
export function schemas(chainId: number) {
  const record = JSON.parse(
    readFileSync(
      new URL(`../../packages/contracts/deployments/${chainId}-latest.json`, import.meta.url),
      "utf8"
    )
  ) as { schemas?: Record<string, string> };
  const s = record.schemas ?? {};
  if (!s.workSchemaUID || !s.workApprovalSchemaUID)
    throw new Error(`Chain ${chainId} records no work schemas.`);
  return {
    work: s.workSchemaUID,
    approval: s.workApprovalSchemaUID,
    assessments: [s.assessmentSchemaUID, s.assessmentV3SchemaUID].filter(
      (uid): uid is string => !!uid
    ),
  };
}

interface Raw {
  id: string;
  attester: string;
  recipient: string;
  timeCreated: number;
  decodedDataJson: string;
}
const RAW = "id attester recipient timeCreated decodedDataJson";

/** Reads real EAS state, outside the page, through the endpoint's GET form. */
export async function eas<T>(
  ctx: Pick<ScenarioContext, "chainId" | "json">,
  query: string,
  variables: Record<string, unknown>
) {
  const base = EAS_GRAPHQL[ctx.chainId];
  if (!base) throw new Error(`No EAS endpoint is known for chain ${ctx.chainId}.`);
  const url = `${base}?query=${encodeURIComponent(query)}&variables=${encodeURIComponent(JSON.stringify(variables))}`;
  const result = (await ctx.json(url)) as { data?: T; errors?: unknown[] } | undefined;
  if (!result?.data || result.errors?.length)
    throw new Error(
      `The scenario's EAS read failed: ${JSON.stringify(result?.errors ?? "no answer")}`
    );
  return result.data;
}

export function decoded(record: Raw, name: string): unknown {
  const fields = JSON.parse(record.decodedDataJson) as {
    name: string;
    value: { value: unknown };
  }[];
  return fields.find((f) => f.name === name)?.value.value;
}

function actionOf(record: Raw): number {
  const value = decoded(record, "actionUID") as { hex?: string } | number | string | undefined;
  return Number(typeof value === "object" && value?.hex ? BigInt(value.hex) : value);
}

function account(ctx: ScenarioContext, role: "steward" | "gardener"): string {
  const address = ctx.signers[role];
  if (!address) throw new Error(`The profile names no QA ${role}.`);
  return getAddress(address);
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * A garden's works (the QA garden's unless another is named), newest first, and every decision on
 * each, newest first, keyed by lowercase work UID.
 */
export async function gardenWorks(ctx: ScenarioContext, garden: string = ctx.garden) {
  const schema = schemas(ctx.chainId);
  const { works } = await eas<{ works: Raw[] }>(
    ctx,
    `query QaScenarioWorks($where: AttestationWhereInput) {
      works: attestations(where: $where, orderBy: [{ timeCreated: desc }, { id: asc }], take: 500) { ${RAW} }
    }`,
    {
      where: {
        schemaId: { equals: schema.work },
        recipient: { equals: getAddress(garden) },
        revoked: { equals: false },
      },
    }
  );
  const decisions = new Map<string, Raw[]>();
  for (let start = 0; start < works.length; start += 20) {
    const batch = works.slice(start, start + 20);
    const { rows } = await eas<{ rows: Raw[] }>(
      ctx,
      `query QaScenarioDecisions($where: AttestationWhereInput) {
        rows: attestations(where: $where, orderBy: [{ timeCreated: desc }, { id: asc }], take: 500) { ${RAW} }
      }`,
      {
        where: {
          schemaId: { equals: schema.approval },
          revoked: { equals: false },
          OR: batch.map((w) => ({ decodedDataJson: { contains: w.id } })),
        },
      }
    );
    for (const row of rows) {
      const work = String(decoded(row, "workUID") ?? "").toLowerCase();
      if (!batch.some((w) => w.id.toLowerCase() === work)) continue;
      decisions.set(work, [...(decisions.get(work) ?? []), row]);
    }
  }
  const pending = works.filter((w) => !decisions.has(w.id.toLowerCase()));
  return { works, decisions, pending };
}

const HOUR = 3600;

/**
 * A real submission to copy as new pending work: another member's pending submission when one
 * exists, so the copy reads like the queue it joins, otherwise another member's newest work.
 */
function template(works: Raw[], pending: Raw[], steward: string): Raw {
  const chosen =
    pending.find((w) => !same(w.attester, steward)) ??
    works.find((w) => !same(w.attester, steward));
  if (!chosen) throw new Error("The QA garden has no submission by another member to copy.");
  return chosen;
}

/** ADM-031: a pending queue taller than one screen, with distinct searchable titles. */
const fullQueue: ScenarioBuilder = async (ctx) => {
  const steward = account(ctx, "steward");
  const { works, pending } = await gardenWorks(ctx);
  const source = template(works, pending, steward);
  const now = Math.floor(Date.now() / 1000);
  const count = 16;
  const clones = Array.from({ length: count }, (_, i) => {
    const n = String(i + 1).padStart(2, "0");
    return {
      from: source.id,
      id: qaAttestationUid(`ADM-031 queue item ${n}`),
      set: {
        timeCreated: now - (i + 1) * 5 * HOUR,
        decoded: { title: `QA Injected Queue Item ${n}` },
      },
    };
  });
  return {
    summary: `${count} pending copies of a real submission, "QA Injected Queue Item 01" to "${count}", join the QA garden's ${pending.length} pending works.`,
    extensions: { eas: { clones } satisfies EasState },
  };
};

/** ADM-107: the steward's own pending submission, and another member's for an expired action. */
const blockedReviews: ScenarioBuilder = async (ctx) => {
  const steward = account(ctx, "steward");
  const { works, pending } = await gardenWorks(ctx);
  const source = template(works, pending, steward);
  const { Action: actions } = await ctx.query<{
    Action: { id: string; endTime: string | number }[];
  }>(
    `query QaScenarioActions($chain: Int!) {
      Action(where: {chainId: {_eq: $chain}}, order_by: {createdAt: desc}, limit: 100) { id endTime }
    }`,
    { chain: ctx.chainId }
  );
  const nowMs = Date.now();
  const number = (id: string) => Number(id.split("-").at(-1));
  const expired = actions.find((a) => Number(a.endTime) > 0 && Number(a.endTime) * 1000 <= nowMs);
  const overlays: Scenario["overlays"] = [];
  let expiredAction: number;
  if (expired) expiredAction = number(expired.id);
  else {
    // No action has ended: the copy's own action reads as ended a day ago.
    const own = actions.find((a) => number(a.id) === actionOf(source));
    if (!own) throw new Error("The copied submission's action is not in the indexer's list.");
    const ended = Math.floor(nowMs / 1000) - 24 * HOUR;
    overlays.push({
      entity: "Action",
      key: { id: own.id },
      set: { endTime: typeof own.endTime === "number" ? ended : String(ended) },
    });
    expiredAction = number(own.id);
  }
  const now = Math.floor(nowMs / 1000);
  return {
    summary: `Two pending copies of a real submission: one by the QA steward, one by another member for action ${expiredAction}, which ${expired ? "has ended" : "reads as ended a day ago"}.`,
    overlays,
    extensions: {
      eas: {
        clones: [
          {
            from: source.id,
            id: qaAttestationUid("ADM-107 steward submission"),
            set: {
              attester: steward,
              timeCreated: now - 3 * HOUR,
              decoded: { title: "QA Injected Steward Submission" },
            },
          },
          {
            from: source.id,
            id: qaAttestationUid("ADM-107 expired action submission"),
            set: {
              timeCreated: now - 4 * HOUR,
              decoded: { title: "QA Injected Expired Action Submission", actionUID: expiredAction },
            },
          },
        ],
      } satisfies EasState,
    },
  };
};

/** ADM-195: the QA garden's assessments read as revoked and its hypercerts as never minted. */
const emptyRecords: ScenarioBuilder = async (ctx) => {
  const schema = schemas(ctx.chainId);
  const { rows } = await eas<{ rows: { id: string }[] }>(
    ctx,
    `query QaScenarioAssessments($where: AttestationWhereInput) {
      rows: attestations(where: $where, take: 500) { id }
    }`,
    {
      where: {
        schemaId: { in: schema.assessments },
        recipient: { in: [getAddress(ctx.garden), ctx.garden.toLowerCase()] },
        revoked: { equals: false },
      },
    }
  );
  const { Hypercert: hypercerts } = await ctx.query<{ Hypercert: { id: string }[] }>(
    `query QaScenarioHypercerts($chain: Int!, $gardens: [String!]!) {
      Hypercert(where: {chainId: {_eq: $chain}, garden: {_in: $gardens}, metadataUri: {_neq: ""}}) { id }
    }`,
    { chain: ctx.chainId, gardens: [ctx.garden.toLowerCase(), getAddress(ctx.garden)] }
  );
  return {
    summary: `The QA garden's ${rows.length} assessments read as revoked and its ${hypercerts.length} hypercerts as never minted.`,
    overlays: hypercerts.map((h) => ({
      entity: "Hypercert",
      key: { id: h.id },
      set: { metadataUri: "" },
    })),
    extensions: {
      eas: { overlays: rows.map((r) => ({ id: r.id, set: { revoked: true } })) } satisfies EasState,
    },
  };
};

/**
 * PWA-076: a real submission reviewed by someone other than the QA steward within the year reads
 * as the steward's own. The gardener's own submissions are left alone, so the gardener's run
 * reads its real history.
 */
const stewardReviewedWork: ScenarioBuilder = async (ctx) => {
  const steward = account(ctx, "steward");
  const gardener = account(ctx, "gardener");
  const { works, decisions } = await gardenWorks(ctx);
  const yearAgo = Math.floor(Date.now() / 1000) - 360 * 24 * HOUR;
  const reviewed = works.find((w) => {
    if (same(w.attester, steward) || same(w.attester, gardener)) return false;
    const latest = decisions.get(w.id.toLowerCase())?.[0];
    return (
      !!latest &&
      latest.timeCreated >= yearAgo &&
      typeof decoded(latest, "approved") === "boolean" &&
      !same(latest.attester, steward) &&
      same(latest.recipient, ctx.garden)
    );
  });
  if (!reviewed)
    throw new Error("The QA garden has no submission by another member reviewed within the year.");
  return {
    summary: `Submission ${reviewed.id.slice(0, 10)}, reviewed within the year, reads as the QA steward's own.`,
    extensions: {
      eas: { overlays: [{ id: reviewed.id, set: { attester: steward } }] } satisfies EasState,
    },
  };
};

async function qaPool(ctx: ScenarioContext): Promise<string> {
  const data = await ctx.query<{ CommitmentPool: { poolId: string }[] }>(
    `query QaScenarioPool($chain: Int!, $garden: String!) {
      CommitmentPool(where: {chainId: {_eq: $chain}, garden: {_eq: $garden}, registrationSeen: {_eq: true}}, order_by: {poolId: asc}) { poolId }
    }`,
    { chain: ctx.chainId, garden: ctx.garden.toLowerCase() }
  );
  const pool = data.CommitmentPool[0]?.poolId;
  if (pool === undefined) throw new Error("The QA garden has no registered pool.");
  return String(pool);
}

/**
 * PUB-045: thirteen finished seasons. The QA pool has never finished one, so each is a copy of
 * a published season, under a new cycle ID, that reads as reconciled and as having ended a month
 * before the next, all before the real season began.
 */
const finishedSeasons: ScenarioBuilder = async (ctx) => {
  const pool = await qaPool(ctx);
  const { CommitmentCycle: cycles } = await ctx.query<{
    CommitmentCycle: {
      id: string;
      cycleId: string;
      state: string;
      startTime: string | number | null;
      endTime: string | number | null;
    }[];
  }>(
    `query QaScenarioSeasons($chain: Int!, $pool: numeric!) {
      CommitmentCycle(where: {chainId: {_eq: $chain}, poolId: {_eq: $pool}, seedSeen: {_eq: true}}, order_by: {cycleId: desc}) { id cycleId state startTime endTime }
    }`,
    { chain: ctx.chainId, pool }
  );
  const published = cycles.find((c) => ["OPEN", "RECONCILED", "COMPOSTED"].includes(c.state));
  if (!published) throw new Error("The QA pool has no published season to copy.");
  const suffix = `-${published.cycleId}`;
  if (!published.id.endsWith(suffix))
    throw new Error(`Season ${published.cycleId}'s record ID has an unknown form.`);
  const finished = cycles.filter((c) => ["RECONCILED", "COMPOSTED"].includes(c.state)).length;
  const first = BigInt(cycles[0].cycleId) + 2000n;
  const count = 13;
  const month = 30 * 24 * HOUR;
  const began = Number(published.startTime ?? Math.floor(Date.now() / 1000));
  const time = (value: number) => (typeof published.startTime === "number" ? value : String(value));
  return {
    summary: `${count} reconciled copies of season ${published.cycleId}, as ${first} to ${first + BigInt(count - 1)}, join the QA pool's ${finished} finished seasons.`,
    rows: Array.from({ length: count }, (_, i) => {
      const cycleId = String(first + BigInt(i));
      const end = began - (count - 1 - i) * month - 24 * HOUR;
      return {
        entity: "CommitmentCycle",
        from: { chainId: ctx.chainId, poolId: pool, cycleId: published.cycleId },
        set: {
          id: published.id.slice(0, -suffix.length) + `-${cycleId}`,
          cycleId,
          state: "RECONCILED",
          startTime: time(end - month + 24 * HOUR),
          endTime: time(end),
        },
      };
    }),
  };
};

const FINAL = ["FULFILLED", "RECONCILED", "CANCELLED", "EXPIRED"];

/**
 * PWA-101: a promise with linked work also has recorded evidence. In the QA pool only support
 * promises carry evidence, and the App shows linked work only on impact promises, so the evidence
 * of one support promise moves to an impact promise with linked work: its attribution records,
 * the index that lists them, its CIDs and its count. The support promise reads as having none, so
 * every record still belongs to exactly one promise.
 */
const evidenceWithWork: ScenarioBuilder = async (ctx) => {
  const pool = await qaPool(ctx);
  const { Commitment: items } = await ctx.query<{
    Commitment: {
      commitmentId: string;
      commitmentType: string;
      state: string;
      evidenceCount: string | number;
      evidenceCIDs: string[] | null;
    }[];
  }>(
    `query QaScenarioPromises($chain: Int!, $pool: numeric!) {
      Commitment(where: {chainId: {_eq: $chain}, poolId: {_eq: $pool}, creationSeen: {_eq: true}}, order_by: {commitmentId: desc}) { commitmentId commitmentType state evidenceCount evidenceCIDs }
    }`,
    { chain: ctx.chainId, pool }
  );
  const ids = items.map((c) => String(c.commitmentId));
  const data = await ctx.query<{
    CommitmentWorkAttribution: { commitmentId: string }[];
    CommitmentEvidenceAttributionIndex: {
      id: string;
      commitmentId: string;
      attributionEntityIds: string[] | null;
    }[];
  }>(
    `query QaScenarioEvidence($chain: Int!, $ids: [numeric!]!) {
      CommitmentWorkAttribution(where: {chainId: {_eq: $chain}, commitmentId: {_in: $ids}, linkSeen: {_eq: true}, linked: {_eq: true}}) { commitmentId }
      CommitmentEvidenceAttributionIndex(where: {chainId: {_eq: $chain}, commitmentId: {_in: $ids}}, order_by: {id: asc}) { id commitmentId attributionEntityIds }
    }`,
    { chain: ctx.chainId, ids }
  );
  const linked = (c: { commitmentId: string }) =>
    data.CommitmentWorkAttribution.some((l) => String(l.commitmentId) === String(c.commitmentId));
  const impact = items.filter((c) => c.commitmentType === "DOMAIN_IMPACT" && linked(c));
  const already = impact.find((c) => Number(c.evidenceCount) > 0);
  if (already)
    return { summary: `Promise ${already.commitmentId} already has evidence and linked work.` };
  // Settled promises first: their details offer the gardener nothing to act on.
  const settledFirst = <T extends { state: string }>(rows: T[]) =>
    [...rows].sort((a, b) => Number(FINAL.includes(b.state)) - Number(FINAL.includes(a.state)));
  const target = settledFirst(impact)[0];
  const indexOf = (c: { commitmentId: string }) =>
    data.CommitmentEvidenceAttributionIndex.find(
      (row) => String(row.commitmentId) === String(c.commitmentId)
    );
  const source = settledFirst(
    items.filter(
      (c) =>
        c !== target &&
        Number(c.evidenceCount) > 0 &&
        (indexOf(c)?.attributionEntityIds?.length ?? 0) > 0
    )
  )[0];
  if (!target || !source)
    throw new Error("The QA pool needs an impact promise with linked work and evidence to move.");
  const index = indexOf(source)!;
  const entityIds = index.attributionEntityIds ?? [];
  const suffix = `-${source.commitmentId}`;
  if (!index.id.endsWith(suffix) || indexOf(target))
    throw new Error("The evidence index records have an unknown form.");
  const promise = (c: { commitmentId: string }) => ({
    chainId: ctx.chainId,
    commitmentId: String(c.commitmentId),
  });
  const count = (n: number) => (typeof source.evidenceCount === "number" ? n : String(n));
  return {
    summary: `The evidence of support promise ${source.commitmentId} (${entityIds.length} record${entityIds.length === 1 ? "" : "s"}) reads as recorded on impact promise ${target.commitmentId}, which has linked work.`,
    overlays: [
      {
        entity: "Commitment",
        key: promise(target),
        set: {
          evidenceCount: count(Number(source.evidenceCount)),
          evidenceCIDs: source.evidenceCIDs ?? [],
        },
      },
      {
        entity: "Commitment",
        key: promise(source),
        set: { evidenceCount: count(0), evidenceCIDs: [] },
      },
      {
        entity: "CommitmentEvidenceAttributionIndex",
        key: { id: index.id },
        set: { attributionEntityIds: [] },
      },
      ...entityIds.map((id) => ({
        entity: "CommitmentEvidenceAttribution",
        key: { id },
        set: { commitmentId: String(target.commitmentId) },
      })),
    ],
    rows: [
      {
        entity: "CommitmentEvidenceAttributionIndex",
        from: { id: index.id },
        set: {
          id: index.id.slice(0, -suffix.length) + `-${target.commitmentId}`,
          commitmentId: String(target.commitmentId),
        },
      },
    ],
  };
};

export const EAS_SCENARIOS: Record<string, ScenarioBuilder> = {
  "ADM-031": fullQueue,
  "ADM-107": blockedReviews,
  "ADM-195": emptyRecords,
  "PUB-045": finishedSeasons,
  "PWA-076": stewardReviewedWork,
  "PWA-101": evidenceWithWork,
};
