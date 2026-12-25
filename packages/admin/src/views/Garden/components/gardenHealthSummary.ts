import type { CycleMetadataNameResolution } from "@green-goods/shared/modules/commitment-pooling/cycle-metadata";
import type { PoolConsoleStatus } from "@green-goods/shared/modules/commitment-pooling/pool-console";
import type { CommitmentReadModel } from "@green-goods/shared/modules/commitment-pooling/types-core";
import type { IntlShape } from "react-intl";
import { summarizeKeptThisSeason } from "../Pool/poolCommitmentRows";

export interface GardenHealthPoolSummary {
  status: PoolConsoleStatus;
  hasSeason: boolean;
  openCount: number;
  pastDueCount: number;
  keptCount: number;
  /** Pending claim requests waiting on review; undefined while loading or failed. */
  pendingReviewCount?: number;
  /** Active season's resolved name; undefined while loading, failed, or unnamed. */
  seasonName?: string;
  /** Active season's kept-of-made counts from `summarizeKeptThisSeason`; undefined while loading or failed. */
  seasonKeptOfMade?: { kept: number; made: number };
}

/**
 * Derive active-season name and kept-of-made counts for Health's Promise Pool status row.
 * Reuses `summarizeKeptThisSeason` from the Promises tab rather than re-deriving made/kept rules.
 * Leaves either detail undefined while its own read is still loading or failed.
 */
export function deriveHealthSeasonSummary(params: {
  seasonCycleId: bigint | null;
  commitments?: readonly CommitmentReadModel[];
  nameResolution?: CycleMetadataNameResolution;
}): Pick<GardenHealthPoolSummary, "seasonName" | "seasonKeptOfMade"> {
  const { seasonCycleId, commitments, nameResolution } = params;
  if (seasonCycleId === null || seasonCycleId === 0n) {
    return { seasonName: undefined, seasonKeptOfMade: undefined };
  }

  const seasonName =
    nameResolution?.status === "resolved" && nameResolution.name.trim().length > 0
      ? nameResolution.name.trim()
      : undefined;

  if (commitments === undefined) {
    return { seasonName, seasonKeptOfMade: undefined };
  }

  const confirmed = commitments.filter(
    (row) => row.onchainState === "FULFILLED" || row.derivedState === "RECONCILED"
  );
  const summary = summarizeKeptThisSeason({
    season: { cycleId: seasonCycleId },
    campaigns: [],
    commitments,
    confirmed,
  });

  return {
    seasonName,
    seasonKeptOfMade: summary.hasSeason ? { kept: summary.kept, made: summary.made } : undefined,
  };
}

/** Supporting note under the Open Promises stat tile. */
export function formatOpenPromisesNote(
  poolSummary: GardenHealthPoolSummary | null | undefined,
  formatMessage: IntlShape["formatMessage"]
): string | undefined {
  if (poolSummary === null) {
    return formatMessage({
      id: "hub.garden.health.stat.noPool",
      defaultMessage: "No pool yet",
    });
  }
  if (poolSummary === undefined) {
    return undefined;
  }

  const toReview =
    typeof poolSummary.pendingReviewCount === "number" && poolSummary.pendingReviewCount > 0
      ? poolSummary.pendingReviewCount
      : 0;
  const pastDue = poolSummary.pastDueCount > 0 ? poolSummary.pastDueCount : 0;

  if (toReview > 0 && pastDue > 0) {
    return formatMessage(
      {
        id: "hub.garden.health.stat.reviewAndPastDue",
        defaultMessage: "{reviewCount} to review, {pastDueCount} past due",
      },
      { reviewCount: toReview, pastDueCount: pastDue }
    );
  }
  if (toReview > 0) {
    return formatMessage(
      {
        id: "hub.garden.health.stat.toReviewCount",
        defaultMessage: "{count} to review",
      },
      { count: toReview }
    );
  }
  if (pastDue > 0) {
    return formatMessage(
      {
        id: "hub.garden.health.stat.pastDueCount",
        defaultMessage: "{count} past due",
      },
      { count: pastDue }
    );
  }
  if (poolSummary.openCount > 0) {
    return formatMessage({
      id: "hub.garden.pool.summary.note.offersAndRequests",
      defaultMessage: "Offers and requests",
    });
  }
  return formatMessage({
    id: "hub.garden.pool.summary.note.noPromises",
    defaultMessage: "No promises yet",
  });
}

/**
 * Detail line under Garden Status -> Promise Pool.
 * When a season is active, shows the season's name and kept-of-made count as each resolves,
 * and shows nothing (never zero) while both are still loading or failed.
 */
export function formatPromisePoolStatusDetail(
  poolSummary: GardenHealthPoolSummary | null | undefined,
  formatMessage: IntlShape["formatMessage"]
): string | null {
  if (!poolSummary) return null;

  if (poolSummary.hasSeason) {
    const { seasonName, seasonKeptOfMade } = poolSummary;
    if (seasonName && seasonKeptOfMade) {
      return formatMessage(
        {
          id: "hub.garden.health.status.poolSeasonDetail",
          defaultMessage: "{seasonName}, {kept} of {made} kept.",
        },
        {
          seasonName,
          kept: seasonKeptOfMade.kept,
          made: seasonKeptOfMade.made,
        }
      );
    }
    if (seasonKeptOfMade) {
      return formatMessage(
        {
          id: "hub.garden.health.status.poolSeasonKeptOnly",
          defaultMessage: "{kept} of {made} kept.",
        },
        {
          kept: seasonKeptOfMade.kept,
          made: seasonKeptOfMade.made,
        }
      );
    }
    if (seasonName) {
      return seasonName;
    }
    return null;
  }

  return formatMessage(
    {
      id: "hub.garden.health.status.poolSummary",
      defaultMessage: "{open} open · {kept} kept",
    },
    { open: poolSummary.openCount, kept: poolSummary.keptCount }
  );
}

/**
 * Detail line under Garden Status -> Joining.
 * Appends "N are waiting." only once a positive waiting count is known.
 */
export function formatJoiningStatusDetail(
  openJoining: boolean,
  joinRequestsWaiting: number | undefined,
  formatMessage: IntlShape["formatMessage"]
): string {
  const base = openJoining
    ? formatMessage({
        id: "hub.garden.health.status.joiningOpenDetail",
        defaultMessage: "Anyone can join this garden.",
      })
    : formatMessage({
        id: "hub.garden.health.status.joiningInviteDetail",
        defaultMessage: "Stewards invite or approve new members.",
      });

  if (typeof joinRequestsWaiting !== "number" || joinRequestsWaiting <= 0) {
    return base;
  }

  const waiting = formatMessage(
    {
      id: "hub.garden.health.status.joiningWaiting",
      defaultMessage: "{count, plural, one {# is waiting.} other {# are waiting.}}",
    },
    { count: joinRequestsWaiting }
  );
  return `${base} ${waiting}`;
}
