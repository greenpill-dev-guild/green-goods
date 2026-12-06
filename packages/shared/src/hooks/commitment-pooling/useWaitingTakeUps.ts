/**
 * useWaitingTakeUps Hook
 *
 * The reader's take-up requests that still wait on a steward's yes, as rows of their Live list:
 * they are the reader's business before anything is theirs (PRD-1368, decision 3). A voucher
 * booking sits here until the steward accepts it, so its deposit and its request are read from
 * these rows. Home's badge and the Commitments sheet both read them, so the two list one set.
 *
 * @module hooks/commitment-pooling/useWaitingTakeUps
 */

import { useMemo } from "react";

import type { Address } from "../../types/domain";
import { compareAddresses } from "../../utils/blockchain/address";
import { useCommitmentPools } from "./useCommitmentPooling";
import type { InboxCommitment } from "./useCommitmentsInbox";
import { usePoolClaimRequests } from "./usePoolClaimRequests";

export interface WaitingTakeUps {
  /** One row per promise the reader asked to take up, none the inbox already lists. */
  rows: InboxCommitment[];
  /** Until both pools' requests answer, nobody can say that nothing waits. */
  isLoading: boolean;
  isError: boolean;
  /** Reads again whichever pool's requests failed. */
  retry: () => void;
}

export function useWaitingTakeUps({
  chainId,
  viewer,
  gardenId,
  live,
}: {
  chainId: number;
  viewer: Address | null | undefined;
  /** The active garden (`useActiveGarden`); without one no request is read. */
  gardenId: string | null | undefined;
  /** The inbox's Live rows: a promise listed there keeps its own row. */
  live: readonly InboxCommitment[];
}): WaitingTakeUps {
  const { pools } = useCommitmentPools({ chainId });
  // The garden's pool is its first, as its Pool tab reads it.
  const gardenPool = gardenId
    ? pools.find((pool) => compareAddresses(pool.garden, gardenId))
    : undefined;
  const pendingClaims = usePoolClaimRequests(
    { chainId, poolId: gardenPool?.poolId ?? 0n, state: "PENDING" },
    { enabled: Boolean(gardenPool && viewer) }
  );
  // On the protocol pool a take-up goes through a garden of the reader's (its garden context),
  // so the requests made through the chip's garden belong here too.
  const protocolPool = pools.find(
    (pool) => pool.poolType === "PROTOCOL" && pool.poolId !== gardenPool?.poolId
  );
  const protocolClaims = usePoolClaimRequests(
    { chainId, poolId: protocolPool?.poolId ?? 0n, state: "PENDING" },
    { enabled: Boolean(protocolPool && viewer && gardenId) }
  );

  const rows = useMemo<InboxCommitment[]>(() => {
    if (!viewer) return [];
    const listed = new Set(live.map((row) => row.commitment.id));
    const seen = new Set<string>();
    const waiting: InboxCommitment[] = [];
    const claims = [
      ...pendingClaims.rows,
      ...protocolClaims.rows.filter(({ claim }) => compareAddresses(claim.gardenContext, gardenId)),
    ];
    for (const { claim, commitment } of claims) {
      const theirs =
        compareAddresses(claim.requestedBy, viewer) || compareAddresses(claim.claimant, viewer);
      if (!theirs || listed.has(commitment.id) || seen.has(commitment.id)) continue;
      seen.add(commitment.id);
      waiting.push({ commitment, seat: "bystander", needsYou: false });
    }
    return waiting;
  }, [pendingClaims.rows, protocolClaims.rows, gardenId, live, viewer]);

  const reads = [pendingClaims, protocolClaims];
  return {
    rows,
    isLoading: reads.some((read) => read.isLoading),
    isError: reads.some((read) => read.isError),
    retry: () => {
      for (const read of reads) if (read.isError) void read.refetch();
    },
  };
}
