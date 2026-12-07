/**
 * useWaitingTakeUps Hook
 *
 * The reader's take-up requests that still wait on a steward's yes, as rows of their Live list:
 * they are the reader's business before anything is theirs (PRD-1368, decision 3). A voucher
 * booking sits here until the steward accepts it, so its deposit and its request are read from
 * these rows. Home's badge and the Commitments sheet both read them, so the two list one set.
 *
 * The read is the reader's own pending requests, so it stays as small as their requests on Home
 * too. The active garden keeps those in its pool, and those on the protocol pool made through it.
 *
 * @module hooks/commitment-pooling/useWaitingTakeUps
 */

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { STALE_TIME_MEDIUM } from "../../config/query-keys/constants";
import { commitmentPoolingKeys } from "../../config/query-keys/commitment-pooling";
import { getMemberPendingClaimRequests } from "../../modules/commitment-pooling/data";
import type { Address } from "../../types/domain";
import { compareAddresses, ZERO_ADDRESS } from "../../utils/blockchain/address";
import { useCommitmentPoolingAvailability } from "./useCommitmentPoolingAvailability";
import { useCommitmentPools } from "./useCommitmentPooling";
import type { InboxCommitment } from "./useCommitmentsInbox";

export interface WaitingTakeUps {
  /** One row per promise the reader asked to take up, none the inbox already lists. */
  rows: InboxCommitment[];
  /** Until the requests answer, nobody can say that nothing waits. */
  isLoading: boolean;
  isError: boolean;
  /** Reads the requests again after a failure. */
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
  const availability = useCommitmentPoolingAvailability({ chainId });
  const { pools } = useCommitmentPools({ chainId });
  const requests = useQuery({
    queryKey: commitmentPoolingKeys.memberPendingClaims(chainId, viewer ?? ZERO_ADDRESS),
    queryFn: () => getMemberPendingClaimRequests({ chainId, account: viewer ?? ZERO_ADDRESS }),
    enabled: availability.status === "available" && Boolean(viewer && gardenId),
    staleTime: STALE_TIME_MEDIUM,
  });

  const rows = useMemo<InboxCommitment[]>(() => {
    if (!viewer || !gardenId) return [];
    // The garden's pool is its first, as its Pool tab reads it.
    const gardenPool = pools.find((pool) => compareAddresses(pool.garden, gardenId));
    // On the protocol pool a take-up goes through a garden of the reader's (its garden context),
    // so the requests made through the chip's garden belong here too.
    const protocolPool = pools.find(
      (pool) => pool.poolType === "PROTOCOL" && pool.poolId !== gardenPool?.poolId
    );
    const listed = new Set(live.map((row) => row.commitment.id));
    const seen = new Set<string>();
    const waiting: InboxCommitment[] = [];
    for (const { claim, commitment } of requests.data ?? []) {
      const poolId = commitment.poolId;
      const inGarden =
        (gardenPool !== undefined && poolId === gardenPool.poolId) ||
        (protocolPool !== undefined &&
          poolId === protocolPool.poolId &&
          compareAddresses(claim.gardenContext, gardenId));
      if (!inGarden || listed.has(commitment.id) || seen.has(commitment.id)) continue;
      seen.add(commitment.id);
      waiting.push({ commitment, seat: "bystander", needsYou: false });
    }
    return waiting;
  }, [requests.data, pools, gardenId, live, viewer]);

  return {
    rows,
    isLoading: requests.isLoading,
    isError: requests.isError,
    retry: () => void requests.refetch(),
  };
}
