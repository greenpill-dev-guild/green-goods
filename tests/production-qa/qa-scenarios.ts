// The state each read case needs when the deployed indexer holds no such record. A scenario
// changes real QA records rather than inventing them, so every field the App, the Hub or the
// website reads stays real except the ones the case is about. See tests/fixtures/qa-injection.ts.
//
// Run a case against its scenario with GREEN_GOODS_QA_INJECT=1. Its receipt then carries
// `injectedState`, which records that the verdict proves the deployed build's behaviour on that
// state and not that the state exists on chain.
import type { Scenario, ScenarioBuilder, ScenarioContext } from "../fixtures/qa-injection";

type Commitment = {
  commitmentId: string;
  direction: string;
  state: string;
  creator: string;
  leadProvider: string | null;
  metadataCID: string | null;
};

async function qaPool(ctx: ScenarioContext): Promise<string> {
  const data = await ctx.query<{ CommitmentPool: { poolId: string }[] }>(
    `query QaScenarioPool($chain: Int!, $garden: String!) {
      CommitmentPool(where: {chainId: {_eq: $chain}, garden: {_eq: $garden}, registrationSeen: {_eq: true}}, order_by: {poolId: asc}) { poolId }
    }`,
    { chain: ctx.chainId, garden: ctx.garden.toLowerCase() }
  );
  const pool = data.CommitmentPool[0]?.poolId;
  if (pool === undefined) throw new Error("The QA garden has no registered pool to change.");
  return String(pool);
}

async function poolCommitments(ctx: ScenarioContext, pool: string) {
  const { Commitment: rows } = await ctx.query<{ Commitment: Commitment[] }>(
    `query QaScenarioCommitments($chain: Int!, $pool: numeric!) {
      Commitment(where: {chainId: {_eq: $chain}, poolId: {_eq: $pool}, creationSeen: {_eq: true}}, order_by: {commitmentId: desc}) {
        commitmentId direction state creator leadProvider metadataCID
      }
    }`,
    { chain: ctx.chainId, pool }
  );
  const { CommitmentContributor: contributors } = await ctx.query<{
    CommitmentContributor: { commitmentId: string; contributor: string }[];
  }>(
    `query QaScenarioRoster($chain: Int!, $ids: [numeric!]!) {
      CommitmentContributor(where: {chainId: {_eq: $chain}, commitmentId: {_in: $ids}, additionSeen: {_eq: true}, active: {_eq: true}}) {
        commitmentId contributor
      }
    }`,
    { chain: ctx.chainId, ids: rows.map((row) => String(row.commitmentId)) }
  );
  const roster = new Map<string, Set<string>>();
  for (const row of contributors) {
    const set = roster.get(String(row.commitmentId)) ?? new Set<string>();
    set.add(row.contributor.toLowerCase());
    roster.set(String(row.commitmentId), set);
  }
  const onRoster = (row: Commitment, account: string) =>
    row.leadProvider?.toLowerCase() === account ||
    (roster.get(String(row.commitmentId))?.has(account) ?? false);
  return { rows, onRoster };
}

function key(ctx: ScenarioContext, commitmentId: string) {
  return { chainId: ctx.chainId, commitmentId };
}

function account(ctx: ScenarioContext, role: "steward" | "gardener"): string {
  const address = ctx.signers[role];
  if (!address) throw new Error(`The profile names no QA ${role}.`);
  return address.toLowerCase();
}

/**
 * This promise's saved answers as a gateway serves them, under their CID, or undefined when none
 * does. The scenario hands the verified document to the App and the test, so neither depends on a
 * gateway answering a second time.
 */
async function savedAnswers(
  ctx: ScenarioContext,
  raw: string | null
): Promise<Record<string, unknown> | undefined> {
  const cid = raw?.replace(/^ipfs:\/\//, "");
  if (!cid) return undefined;
  for (const base of [
    "https://greengoods.mypinata.cloud",
    "https://gateway.pinata.cloud",
    "https://ipfs.io",
  ]) {
    const document = (await ctx.json(`${base}/ipfs/${cid}`)) as { title?: unknown } | undefined;
    if (typeof document?.title === "string" && document.title.trim()) return { [cid]: document };
  }
  return undefined;
}

/**
 * PWA-115 and PWA-116: a real promise in this direction, with saved answers the gateways serve,
 * reads as the QA gardener's own and lapsed. The gardener's own promise is used when one exists.
 */
function endedOwnPromise(direction: "OFFER" | "REQUEST"): ScenarioBuilder {
  return async (ctx) => {
    const gardener = account(ctx, "gardener");
    const pool = await qaPool(ctx);
    const { rows } = await poolCommitments(ctx, pool);
    const candidates = rows
      .filter((row) => row.direction === direction && row.metadataCID)
      .sort(
        (a, b) =>
          Number(b.creator?.toLowerCase() === gardener) -
          Number(a.creator?.toLowerCase() === gardener)
      );
    for (const row of candidates) {
      const documents = await savedAnswers(ctx, row.metadataCID);
      if (!documents) continue;
      const own = row.creator?.toLowerCase() === gardener;
      return {
        summary: `${direction === "OFFER" ? "Offer" : "Request"} ${row.commitmentId}${own ? ", the QA gardener's own," : " reads as the QA gardener's and"} reads as lapsed (EXPIRED).`,
        overlays: [
          {
            entity: "Commitment",
            key: key(ctx, row.commitmentId),
            set: own ? { state: "EXPIRED" } : { creator: gardener, state: "EXPIRED" },
          },
        ],
        documents,
      };
    }
    throw new Error(
      `No ${direction.toLowerCase()} in the QA pool has saved answers a gateway serves.`
    );
  };
}

/** ADM-112, ADM-117, ADM-136 and ADM-141: one QA promise in the state the confirmation rule needs. */
function stewardPromise(
  summary: string,
  pickRow: (row: Commitment, steward: string, onRoster: boolean) => boolean,
  set: Record<string, unknown>,
  joinRoster = false
): ScenarioBuilder {
  return async (ctx) => {
    const steward = account(ctx, "steward");
    const pool = await qaPool(ctx);
    const { rows, onRoster } = await poolCommitments(ctx, pool);
    const row = rows.find((r) => pickRow(r, steward, onRoster(r, steward)));
    if (row)
      return {
        summary: `Promise ${row.commitmentId}: ${summary}`,
        overlays: [{ entity: "Commitment", key: key(ctx, row.commitmentId), set }],
      };
    // No live promise has the steward on its roster: one reads as led by the steward instead, on
    // the promise and on its lead's roster row alike, so the Facts and the Team agree.
    const lead = joinRoster ? rows.find((r) => notEnded(r) && r.leadProvider) : undefined;
    if (!lead?.leadProvider) throw new Error(`No QA promise can be changed so that ${summary}.`);
    return {
      summary: `Promise ${lead.commitmentId}, read as led by the QA steward: ${summary}`,
      overlays: [
        {
          entity: "Commitment",
          key: key(ctx, lead.commitmentId),
          set: { ...set, leadProvider: steward },
        },
        {
          entity: "CommitmentContributor",
          key: { ...key(ctx, lead.commitmentId), contributor: lead.leadProvider.toLowerCase() },
          set: { contributor: steward },
        },
      ],
    };
  };
}

/** PUB-058: a canceled copy of a published season, named so it cannot be mistaken for one. */
const canceledCycle: ScenarioBuilder = async (ctx) => {
  const pool = await qaPool(ctx);
  const data = await ctx.query<{ CommitmentCycle: { cycleId: string; state: string }[] }>(
    `query QaScenarioCycles($chain: Int!, $pool: numeric!) {
      CommitmentCycle(where: {chainId: {_eq: $chain}, poolId: {_eq: $pool}, seedSeen: {_eq: true}}, order_by: {cycleId: desc}) { cycleId state }
    }`,
    { chain: ctx.chainId, pool }
  );
  const published = data.CommitmentCycle.find((c) =>
    ["OPEN", "RECONCILED", "COMPOSTED"].includes(c.state)
  );
  if (!published) throw new Error("The QA pool has no published season to copy.");
  const cycleId = String(BigInt(data.CommitmentCycle[0].cycleId) + 1000n);
  const cid = "bqaqainjectedcanceledseason";
  return {
    summary: `A canceled copy of season ${published.cycleId} as ${cycleId}, named "QA Injected Canceled Season".`,
    rows: [
      {
        entity: "CommitmentCycle",
        from: { chainId: ctx.chainId, poolId: pool, cycleId: published.cycleId },
        set: { cycleId, state: "CANCELLED", metadataCID: `ipfs://${cid}` },
      },
    ],
    documents: { [cid]: { name: "QA Injected Canceled Season" } },
  };
};

/** ADM-133: the QA steward already holds as many open promises as the pool allows each person. */
const stewardAtOfferLimit: ScenarioBuilder = async (ctx) => {
  const steward = account(ctx, "steward");
  const pool = await qaPool(ctx);
  const data = await ctx.query<{
    CommitmentPool: { id: string; providerOpenCommitmentCap: string }[];
    CommitmentProviderExposure: {
      id: string;
      provider: string;
      openCommitmentCount: string;
      updatedAt: string;
    }[];
  }>(
    `query QaScenarioExposure($chain: Int!, $pool: numeric!) {
      CommitmentPool(where: {chainId: {_eq: $chain}, poolId: {_eq: $pool}}) { id providerOpenCommitmentCap }
      CommitmentProviderExposure(where: {chainId: {_eq: $chain}, poolId: {_eq: $pool}}) { id provider openCommitmentCount updatedAt }
    }`,
    { chain: ctx.chainId, pool }
  );
  const record = data.CommitmentPool[0];
  if (!record) throw new Error("The QA pool record is missing.");
  const configured = BigInt(record.providerOpenCommitmentCap ?? 0);
  const cap = configured > 0n ? configured : 2n;
  const overlays: Scenario["overlays"] = [];
  const rows: Scenario["rows"] = [];
  if (configured <= 0n)
    overlays.push({
      entity: "CommitmentPool",
      key: { id: record.id },
      set: { providerOpenCommitmentCap: String(cap) },
    });
  const own = data.CommitmentProviderExposure.find((row) => row.provider.toLowerCase() === steward);
  if (own)
    overlays.push({
      entity: "CommitmentProviderExposure",
      key: { id: own.id },
      set: { openCommitmentCount: String(cap) },
    });
  else
    rows.push({
      entity: "CommitmentProviderExposure",
      row: {
        id: `${ctx.chainId}-${pool}-${steward}-qa`,
        chainId: ctx.chainId,
        poolId: pool,
        provider: steward,
        openCommitmentCount: String(cap),
        updatedAt: data.CommitmentProviderExposure[0]?.updatedAt ?? "0",
      },
    });
  return {
    summary: `The QA steward holds ${cap} open promises against a limit of ${cap} per person${configured > 0n ? "" : " (limit set for this run)"}.`,
    overlays,
    rows,
  };
};

const notEnded = (row: Commitment) =>
  !["FULFILLED", "RECONCILED", "CANCELLED", "EXPIRED"].includes(row.state);

/**
 * PWA-113: a live promise on the QA gardener's own list, to carry the act that gave up, which the
 * case writes to the device. The gardener's own live promise is used when one exists; otherwise a
 * live QA promise with saved answers reads as the gardener's, as its creator.
 */
const ownLivePromise: ScenarioBuilder = async (ctx) => {
  const gardener = account(ctx, "gardener");
  const pool = await qaPool(ctx);
  const { rows } = await poolCommitments(ctx, pool);
  const live = rows.filter(notEnded);
  const own = live.find((row) => row.creator?.toLowerCase() === gardener);
  if (own) return { summary: `Promise ${own.commitmentId}, the QA gardener's own, is live` };
  for (const row of live.filter((candidate) => candidate.metadataCID)) {
    const documents = await savedAnswers(ctx, row.metadataCID);
    if (!documents) continue;
    return {
      summary: `Live promise ${row.commitmentId} reads as the QA gardener's own, as its creator`,
      overlays: [
        { entity: "Commitment", key: key(ctx, row.commitmentId), set: { creator: gardener } },
      ],
      documents,
    };
  }
  throw new Error("No live QA promise has saved answers a gateway serves.");
};

export const QA_SCENARIOS: Record<string, ScenarioBuilder> = {
  "PUB-058": canceledCycle,
  "ADM-133": stewardAtOfferLimit,
  "PWA-115": endedOwnPromise("OFFER"),
  "PWA-116": endedOwnPromise("REQUEST"),
  "PWA-113": ownLivePromise,
  "ADM-112": stewardPromise(
    "a request the QA steward asked, off its roster, waits for an ordinary confirmation",
    (row, steward, mine) =>
      row.direction === "REQUEST" &&
      row.creator?.toLowerCase() === steward &&
      !mine &&
      notEnded(row),
    { state: "READY_FOR_CONFIRMATION", confirmers: [] }
  ),
  "ADM-136": stewardPromise(
    "a promise on the QA steward's roster is ready for confirmation",
    (row, _steward, mine) => mine && notEnded(row),
    { state: "READY_FOR_CONFIRMATION" },
    true
  ),
  "ADM-117": stewardPromise(
    "a promise on the QA steward's roster is disputed after it was ready",
    (row, _steward, mine) => mine && notEnded(row),
    { state: "DISPUTED", preDisputeState: "READY_FOR_CONFIRMATION" },
    true
  ),
  "ADM-141": stewardPromise(
    "a promise off the QA steward's roster is disputed after it expired",
    (row, _steward, mine) => !mine && notEnded(row),
    { state: "DISPUTED", preDisputeState: "EXPIRED" }
  ),
};
