// The state each read case needs when the deployed indexer holds no such record. A scenario
// changes real QA records rather than inventing them, so every field the App, the Hub or the
// website reads stays real except the ones the case is about. See tests/fixtures/qa-injection.ts.
//
// Run a case against its scenario with GREEN_GOODS_QA_INJECT=1. Its receipt then carries
// `injectedState`, which records that the verdict proves the deployed build's behaviour on that
// state and not that the state exists on chain.
import {
  isGardenHiddenEverywhere,
  isGardenUnlisted,
} from "../../packages/shared/src/config/garden-visibility";
import type { Scenario, ScenarioBuilder, ScenarioContext } from "../fixtures/qa-injection";

type Commitment = {
  commitmentId: string;
  direction: string;
  state: string;
  creator: string;
  leadProvider: string | null;
  metadataCID: string | null;
  cycleId: string | null;
  dueDate: string | null;
  commitmentType: string;
};

type PoolRecord = {
  id: string;
  garden: string;
  poolId: string;
  poolType: string;
  state: string;
  liveCommitmentCount: string;
  nonTerminalCycleCount: string;
};

type GardenRecord = {
  id: string;
  name: string | null;
  operators: string[];
  owners: string[];
  gardeners: string[];
};

const DAY = 86_400;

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
        commitmentId direction state creator leadProvider metadataCID cycleId dueDate commitmentType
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

const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Every registered pool on the chain, in pool order, as the App and the tests list them. */
async function registeredPools(ctx: ScenarioContext): Promise<PoolRecord[]> {
  const data = await ctx.query<{ CommitmentPool: PoolRecord[] }>(
    `query QaScenarioRegisteredPools($chain: Int!) {
      CommitmentPool(where: {chainId: {_eq: $chain}, registrationSeen: {_eq: true}}, order_by: {poolId: asc}) {
        id garden poolId poolType state liveCommitmentCount nonTerminalCycleCount
      }
    }`,
    { chain: ctx.chainId }
  );
  return data.CommitmentPool;
}

/** The website's garden directory in its own order: the newest 50 gardens first. */
async function directoryGardens(ctx: ScenarioContext): Promise<GardenRecord[]> {
  const data = await ctx.query<{ Garden: GardenRecord[] }>(
    `query QaScenarioGardens($chain: Int!) {
      Garden(where: {chainId: {_eq: $chain}}, order_by: [{createdAt: desc}], limit: 50) { id name operators owners gardeners }
    }`,
    { chain: ctx.chainId }
  );
  return data.Garden;
}

/** A named garden that no surface curates out, so the website, the App and the Hub all list it. */
const listedEverywhere = (garden: GardenRecord) =>
  Boolean(garden.name?.trim()) &&
  !isGardenHiddenEverywhere(garden.id) &&
  !isGardenUnlisted({ id: garden.id });

/** PWA-100: another listed garden's open pool reads as closed, so the App explains a closed pool. */
const closedNeighbourPool: ScenarioBuilder = async (ctx) => {
  const listed = new Set(
    (await directoryGardens(ctx)).filter(listedEverywhere).map((g) => g.id.toLowerCase())
  );
  const pool = (await registeredPools(ctx)).find(
    (p) =>
      !sameAddress(p.garden, ctx.garden) &&
      p.poolType === "GARDEN" &&
      p.state === "OPEN" &&
      listed.has(p.garden.toLowerCase())
  );
  if (!pool) throw new Error("No other listed garden has an open pool that could read as closed.");
  return {
    summary: `Pool ${pool.poolId}, another listed garden's open pool, reads as closed (CLOSED).`,
    overlays: [{ entity: "CommitmentPool", key: { id: pool.id }, set: { state: "CLOSED" } }],
  };
};

/**
 * PWA-153: a listed garden whose pool was registered but never set up, with nothing in it, reads
 * as having no pool at all, so the App draws a garden without the Promises tab.
 */
const unpooledGarden: ScenarioBuilder = async (ctx) => {
  const byGarden = new Map<string, PoolRecord[]>();
  for (const pool of await registeredPools(ctx)) {
    const own = byGarden.get(pool.garden.toLowerCase()) ?? [];
    own.push(pool);
    byGarden.set(pool.garden.toLowerCase(), own);
  }
  const empty = (pool: PoolRecord) =>
    pool.state === "NOT_READY" &&
    BigInt(pool.liveCommitmentCount) === 0n &&
    BigInt(pool.nonTerminalCycleCount) === 0n;
  const garden = (await directoryGardens(ctx)).find((g) => {
    const own = byGarden.get(g.id.toLowerCase()) ?? [];
    return (
      listedEverywhere(g) && !sameAddress(g.id, ctx.garden) && own.length > 0 && own.every(empty)
    );
  });
  if (!garden) throw new Error("No listed garden has only an empty pool that was never set up.");
  const own = byGarden.get(garden.id.toLowerCase())!;
  return {
    summary: `A listed garden's empty, never-opened pool (${own.map((p) => p.poolId).join(", ")}) reads as absent, so that garden has no pool.`,
    hide: own.map((p) => ({ entity: "CommitmentPool", key: { id: p.id } })),
  };
};

/**
 * PWA-133: a real QA offer reads as an untaken offer by one QA identity that names the other as
 * its confirmer: OFFERED, with no lead, taker or team yet, so only its creator may withdraw it.
 * An offer one of them already made is used when there is one; a service offer is used last.
 */
const offerWithSeparateConfirmer: ScenarioBuilder = async (ctx) => {
  const gardener = account(ctx, "gardener");
  const steward = account(ctx, "steward");
  const pool = await qaPool(ctx);
  const { rows } = await poolCommitments(ctx, pool);
  const own = (row: Commitment) => [gardener, steward].includes(row.creator.toLowerCase());
  const rank = (row: Commitment) =>
    (own(row) ? 2 : 0) + (row.commitmentType === "SUPPORT_SERVICE" ? 0 : 1);
  const offer = rows
    .filter((row) => row.direction === "OFFER")
    .sort((a, b) => rank(b) - rank(a))[0];
  if (!offer) throw new Error("The QA pool has no offer to read as untaken.");
  const creator = own(offer) ? offer.creator.toLowerCase() : gardener;
  const confirmer = creator === gardener ? steward : gardener;
  const role = (address: string) => (address === gardener ? "gardener" : "steward");
  const { CommitmentContributor: roster } = await ctx.query<{
    CommitmentContributor: { contributor: string }[];
  }>(
    `query QaScenarioOfferRoster($chain: Int!, $id: numeric!) {
      CommitmentContributor(where: {chainId: {_eq: $chain}, commitmentId: {_eq: $id}}) { contributor }
    }`,
    { chain: ctx.chainId, id: offer.commitmentId }
  );
  return {
    summary: `Offer ${offer.commitmentId} reads as the QA ${role(creator)}'s untaken offer (OFFERED), naming the QA ${role(confirmer)} as its confirmer.`,
    overlays: [
      {
        entity: "Commitment",
        key: key(ctx, offer.commitmentId),
        set: {
          state: "OFFERED",
          creator,
          recordedBy: creator,
          leadProvider: null,
          counterparty: null,
          counterpartyKind: null,
          contributorCount: 0,
          confirmers: [confirmer],
        },
      },
    ],
    // An untaken offer has no team yet.
    hide: roster.map((row) => ({
      entity: "CommitmentContributor",
      key: { ...key(ctx, offer.commitmentId), contributor: row.contributor },
    })),
  };
};

/**
 * PWA-148: the QA pool's open season still runs for 30 days, and one untaken promise that neither
 * QA identity made is due when it ends, so Home has a current cycle and a promise both identities
 * could take part in. Records already in that state are left as they are. When the pool has no
 * such promise left (once a season's are wound down, every live one may be a QA identity's own),
 * the season's newest promise another member made, which nobody took up, reads as open again.
 */
const runningSeasonWithOpenPromise: ScenarioBuilder = async (ctx) => {
  const qa = [account(ctx, "gardener"), account(ctx, "steward")];
  const pool = await qaPool(ctx);
  const now = BigInt(Math.floor(Date.now() / 1000));
  const end = (now + BigInt(30 * DAY)).toString();
  const { CommitmentCycle: cycles } = await ctx.query<{
    CommitmentCycle: {
      id: string;
      cycleId: string;
      cycleType: string;
      state: string;
      endTime: string | null;
    }[];
  }>(
    `query QaScenarioSeasons($chain: Int!, $pool: numeric!) {
      CommitmentCycle(where: {chainId: {_eq: $chain}, poolId: {_eq: $pool}, seedSeen: {_eq: true}}, order_by: {cycleId: desc}) { id cycleId cycleType state endTime }
    }`,
    { chain: ctx.chainId, pool }
  );
  const season =
    cycles.find((c) => c.state === "OPEN" && c.cycleType === "SEASON") ??
    cycles.find((c) => c.state === "OPEN");
  if (!season) throw new Error("The QA pool has no open season to keep running.");
  const { rows } = await poolCommitments(ctx, pool);
  const untaken = (row: Commitment) =>
    ["REQUESTED", "OFFERED"].includes(row.state) &&
    !row.leadProvider &&
    !qa.includes(row.creator.toLowerCase());
  const live =
    rows.find((row) => untaken(row) && String(row.cycleId) === String(season.cycleId)) ??
    rows.find(untaken);
  const lapsed = live
    ? undefined
    : rows.find(
        (row) =>
          String(row.cycleId) === String(season.cycleId) &&
          !row.leadProvider &&
          !qa.includes(row.creator.toLowerCase())
      );
  const promise = live ?? lapsed;
  if (!promise)
    throw new Error(
      "The QA pool's open season has no promise another member made to read as open."
    );
  const open = promise.direction === "OFFER" ? "OFFERED" : "REQUESTED";
  const past = (second: string | null) => !second || BigInt(second) <= now;
  const overlays: Scenario["overlays"] = [];
  if (past(season.endTime))
    overlays.push({ entity: "CommitmentCycle", key: { id: season.id }, set: { endTime: end } });
  if (lapsed)
    overlays.push({
      entity: "Commitment",
      key: key(ctx, promise.commitmentId),
      set: { state: open, dueDate: end },
    });
  else if (promise.dueDate && BigInt(promise.dueDate) !== 0n && past(promise.dueDate))
    overlays.push({
      entity: "Commitment",
      key: key(ctx, promise.commitmentId),
      set: { dueDate: end },
    });
  const until = new Date(Number(end) * 1000).toISOString().slice(0, 10);
  const kind = promise.direction === "OFFER" ? "offer" : "request";
  return {
    summary: lapsed
      ? `Season ${season.cycleId} runs until ${until}, and ${kind} ${promise.commitmentId}, made by another member and never taken up, reads as open (${open}, really ${lapsed.state}) and due then.`
      : `Season ${season.cycleId} runs until ${until}, and ${kind} ${promise.commitmentId}, untaken and made by another member, is due then.`,
    overlays,
  };
};

/**
 * ADM-015 and ADM-096: the QA steward also stewards a second listed garden, the most-populated one
 * that a fellow steward of the QA garden already stewards, so the Hub offers two gardens.
 */
const secondStewardGarden: ScenarioBuilder = async (ctx) => {
  const steward = account(ctx, "steward");
  const gardens = await directoryGardens(ctx);
  const qaGarden = gardens.find((g) => sameAddress(g.id, ctx.garden));
  if (!qaGarden) throw new Error("The QA garden is not in the garden directory.");
  const lower = (list: string[]) => list.map((address) => address.toLowerCase());
  const fellows = new Set(
    [...lower(qaGarden.operators), ...lower(qaGarden.owners)].filter((a) => a !== steward)
  );
  const garden = gardens
    .filter(
      (g) =>
        listedEverywhere(g) &&
        !sameAddress(g.id, ctx.garden) &&
        ![...lower(g.operators), ...lower(g.owners)].includes(steward) &&
        lower(g.operators).some((a) => fellows.has(a))
    )
    .sort((a, b) => b.gardeners.length - a.gardeners.length)[0];
  if (!garden) throw new Error("No other listed garden shares a steward with the QA garden.");
  return {
    summary: `The QA steward also reads as a steward of a second listed garden (${garden.gardeners.length} gardeners) that a fellow QA-garden steward stewards.`,
    overlays: [
      {
        entity: "Garden",
        key: { id: garden.id },
        set: { operators: [...garden.operators, steward] },
      },
    ],
  };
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
  "PWA-100": closedNeighbourPool,
  "PWA-133": offerWithSeparateConfirmer,
  "PWA-148": runningSeasonWithOpenPromise,
  "PWA-153": unpooledGarden,
  "ADM-015": secondStewardGarden,
  "ADM-096": secondStewardGarden,
};
