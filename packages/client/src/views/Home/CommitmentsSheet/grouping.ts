import type { Address, Garden } from "@green-goods/shared/types/domain";
import type {
  CommitmentMetadataV1,
  CommitmentPoolRecord,
  CommitmentsToConfirm,
  InboxCommitment,
  ServiceAccessKey,
  ServiceAccessSnapshot,
} from "@green-goods/shared/commitment-pooling";
import {
  gatherCopies,
  heldCopyKey,
  holdsCopy,
  identicalOpenCopyKey,
  orderHeldCopies,
} from "@green-goods/shared/modules/commitment-pooling/display-groups";
import { compareAddresses } from "@green-goods/shared/utils/blockchain/address";
import { getNetworkContracts } from "@green-goods/shared/utils/blockchain/contracts";
import { bookingNeedsYouOf, mayBeBooking } from "../Garden/Commitment/serviceBooking";

/**
 * What the To confirm tab lists, and so what its badge and the launcher count:
 * the confirmations its gardens make as the party. The reasoned fallbacks and
 * disputes that `count` adds are the Hub's queue, which this tab does not list.
 */
export function listedToConfirmCount(toConfirm: Pick<CommitmentsToConfirm, "groups">): number {
  return toConfirm.groups.reduce((sum, group) => sum + group.rows.length, 0);
}

export interface GardenGroup {
  key: string;
  gardenName: string;
  rows: InboxCommitment[];
}

/** Whom and where a list's booking reads are for: the reader, on the chain the list reads. */
export function bookingReadScope(
  viewer: Address | null,
  chainId: number
): { viewer: Address | null; sourceChainId: number; coreModule: Address } {
  return {
    viewer,
    sourceChainId: chainId,
    coreModule: getNetworkContracts(chainId).commitmentPoolingModule as Address,
  };
}

/**
 * The rows that may be the reader's booking of a service, keyed as the promise page reads them:
 * an approval-gated offer one person takes up, made by someone else, and taken up by nobody yet
 * or by the reader.
 */
export function bookingReadKeys(
  rows: readonly InboxCommitment[],
  scope: { viewer: Address | null; sourceChainId: number; coreModule: Address }
): ServiceAccessKey[] {
  const { viewer, sourceChainId, coreModule } = scope;
  if (!viewer) return [];
  const seen = new Set<string>();
  return rows.flatMap(({ commitment }) => {
    const id = commitment.commitmentId.toString();
    const takenByAnother =
      Boolean(commitment.counterparty) && !compareAddresses(commitment.counterparty, viewer);
    if (!mayBeBooking(commitment, viewer) || takenByAnother || seen.has(id)) return [];
    seen.add(id);
    return [{ sourceChainId, coreModule, commitmentId: commitment.commitmentId, buyer: viewer }];
  });
}

/**
 * The rows with each booking's own Needs you (its deposit, its split, a failed transfer) added to
 * what the promise's acts say, and what needs the reader first, so it leads the list and never
 * folds into identical copies.
 */
function withBookingNeedsYou(
  rows: readonly InboxCommitment[],
  needs: ReadonlySet<string>
): InboxCommitment[] {
  const marked = rows.map((row) =>
    !row.needsYou && needs.has(row.commitment.commitmentId.toString())
      ? { ...row, needsYou: true }
      : row
  );
  return [...marked.filter((row) => row.needsYou), ...marked.filter((row) => !row.needsYou)];
}

/**
 * The settled rows whose booking's escrow may still owe the reader an act
 * (`useOpenVoucherBookings`): the only settled rows read as bookings.
 */
export function openSettledBookings(
  settled: readonly InboxCommitment[],
  open: ReadonlySet<string>
): InboxCommitment[] {
  return settled.filter((row) => open.has(row.commitment.commitmentId.toString()));
}

/**
 * The list's rows with each answered booking read's own Needs you added, and how many rows need
 * the reader on each tab: Live (its own rows and the waiting requests) and Over time (settled
 * promises whose booking still needs the reader), so each tab says what its rows say (DL-129).
 * Each read names its own promise; the row knows the promise's state.
 */
export function withBookingReads(
  rows: {
    live: readonly InboxCommitment[];
    waiting: readonly InboxCommitment[];
    settled: readonly InboxCommitment[];
  },
  reads: readonly { data?: ServiceAccessSnapshot | null }[]
): {
  live: InboxCommitment[];
  waiting: InboxCommitment[];
  settled: InboxCommitment[];
  liveActCount: number;
  settledActCount: number;
} {
  const promiseOf = new Map(
    [...rows.live, ...rows.waiting, ...rows.settled].map(({ commitment }) => [
      commitment.commitmentId.toString(),
      commitment,
    ])
  );
  const needs = new Set(
    reads.flatMap(({ data }) => {
      const id = data?.key.commitmentId.toString();
      const promise = id ? promiseOf.get(id) : undefined;
      return id && bookingNeedsYouOf(data, promise?.derivedState, promise?.acceptanceAt)
        ? [id]
        : [];
    })
  );
  const live = withBookingNeedsYou(rows.live, needs);
  const waiting = withBookingNeedsYou(rows.waiting, needs);
  const settled = withBookingNeedsYou(rows.settled, needs);
  const count = (list: readonly InboxCommitment[]) => list.filter((row) => row.needsYou).length;
  return {
    live,
    waiting,
    settled,
    liveActCount: count(live) + count(waiting),
    settledActCount: count(settled),
  };
}

/**
 * One line of the Live list: a promise, its identical open copies as one (DL-150), or the
 * reader's own copies of one request as one (DL-221).
 */
export type LiveEntry =
  | { kind: "row"; row: InboxCommitment }
  | { kind: "copies"; rows: InboxCommitment[] }
  | { kind: "held"; rows: InboxCommitment[] };

/**
 * Fold copies into one entry that takes the place of the first of them. The display groups judge
 * which records are copies. Open copies fold while identical, and one that waits on the reader,
 * or says it didn't send, keeps its own row. The copies of a request the reader took up fold
 * whatever they wait on, soonest due first, so their row and their list carry those cues. Every
 * copy stays its own promise.
 */
export function foldIdenticalCopies(
  rows: readonly InboxCommitment[],
  metadataByCID: ReadonlyMap<string, CommitmentMetadataV1>,
  sendFailed: ReadonlySet<string>
): LiveEntry[] {
  const heldKeys = new Set<string>();
  const keyOf = (row: InboxCommitment) => {
    const held = holdsCopy({ seat: row.seat, direction: row.commitment.direction })
      ? heldCopyKey(row.commitment, metadataByCID)
      : null;
    if (held) {
      heldKeys.add(held);
      return held;
    }
    return row.needsYou || sendFailed.has(row.commitment.commitmentId.toString())
      ? null
      : identicalOpenCopyKey(row.commitment, metadataByCID);
  };
  return gatherCopies(rows, keyOf).map(({ key, items }): LiveEntry => {
    if (!key) return { kind: "row", row: items[0]! };
    if (!heldKeys.has(key)) return { kind: "copies", rows: items };
    const order = orderHeldCopies(items.map((row) => row.commitment));
    return {
      kind: "held",
      rows: order.map((copy) => items.find((row) => row.commitment === copy)!),
    };
  });
}

/**
 * The garden a row's commitment belongs to, by address, or null when its pool
 * is not in view yet. A row with no garden has no route to open, so it stays
 * a record: the name-less "Other" group may still hold openable rows, because
 * knowing a garden's address and knowing its name are different things.
 */
export function gardenAddressFor(
  row: InboxCommitment,
  pools: readonly CommitmentPoolRecord[]
): string | null {
  const poolId = row.commitment.poolId;
  if (poolId === null || poolId === undefined) return null;
  const pool = pools.find((candidate) => candidate.poolId === poolId);
  return pool?.garden ?? null;
}

/**
 * Group a member's commitments under the garden they belong to.
 *
 * A commitment names its pool, and a pool names its garden, so the two lookups
 * are chained rather than assumed. A commitment whose pool or garden has not
 * arrived yet is grouped under an explicit unplaced heading instead of being
 * dropped: losing a row silently is worse than showing it without a home.
 */
export function groupByGarden(
  rows: readonly InboxCommitment[],
  pools: readonly CommitmentPoolRecord[],
  gardens: readonly Garden[],
  unplacedLabel = "Other"
): GardenGroup[] {
  const gardenByAddress = new Map(gardens.map((garden) => [garden.id.toLowerCase(), garden.name]));
  // Keyed by the garden's address, not its name. Two gardens are allowed to
  // share a name, and grouping by it silently merges them into one heading.
  const gardenByPoolId = new Map(
    pools.map((pool) => {
      const address = pool.garden?.toLowerCase() ?? null;
      return [
        pool.poolId.toString(),
        address ? { address, name: gardenByAddress.get(address) ?? null } : null,
      ] as const;
    })
  );

  const groups = new Map<string, GardenGroup>();
  for (const row of rows) {
    const poolId = row.commitment.poolId?.toString();
    const garden = (poolId ? gardenByPoolId.get(poolId) : null) ?? null;
    const gardenName = garden?.name ?? null;
    // A group is identified by address so two gardens sharing a name stay
    // apart, but only once it HAS a name. A garden the member cannot see is
    // unnameable, and keying those by address produced one heading per garden
    // all reading "Other", sorted among the real ones instead of after them.
    const key = gardenName ? (garden?.address ?? "__unplaced__") : "__unplaced__";
    const existing = groups.get(key);
    if (existing) {
      existing.rows.push(row);
      continue;
    }
    groups.set(key, { key, gardenName: gardenName ?? unplacedLabel, rows: [row] });
  }

  // Named gardens first, alphabetically; anything unplaced sits at the end.
  return [...groups.values()].sort((left, right) => {
    if (left.key === "__unplaced__") return 1;
    if (right.key === "__unplaced__") return -1;
    return left.gardenName.localeCompare(right.gardenName);
  });
}
