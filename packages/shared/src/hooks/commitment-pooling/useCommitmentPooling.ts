import { useQuery } from "@tanstack/react-query";
import { STALE_TIME_MEDIUM } from "../../config/query-keys/constants";
import { commitmentPoolingKeys } from "../../config/query-keys/commitment-pooling";
import {
  getCommitmentActivity,
  getCommitmentClaimRequests,
  getCommitmentCycleDetail,
  getCommitmentCycles,
  getCommitmentDetail,
  getCommitmentPoolDetail,
  getCommitmentPools,
  getCommitmentSeries,
  getCommitments,
  getCommitmentWorkAttributionsByWork,
  getLinkedWorkUIDs,
} from "../../modules/commitment-pooling/data";
import { selectPromiseKeptRate } from "../../modules/commitment-pooling/disclosure";
import type { Address } from "../../types/domain";
import { useCommitmentPoolingAvailability } from "./useCommitmentPoolingAvailability";
import { type ReviewRefreshMode, reviewRefreshOptions } from "./review-refresh";

export function useCommitmentPools(
  input: { chainId: number; garden?: Address },
  /** A caller that needs the pools only some of the time gates here; the key stays the same. */
  options: { enabled?: boolean; refreshWhileOpen?: ReviewRefreshMode } = {}
) {
  const availability = useCommitmentPoolingAvailability(input);
  const query = useQuery({
    queryKey: commitmentPoolingKeys.pools(input.chainId, input.garden),
    queryFn: () => getCommitmentPools(input.chainId, input.garden),
    enabled: availability.status === "available" && options.enabled !== false,
    staleTime: STALE_TIME_MEDIUM,
    ...reviewRefreshOptions(options.refreshWhileOpen ?? false),
  });
  return {
    ...query,
    pools: (query.data ?? []).map((pool) => ({
      ...pool,
      promiseKeptRate: selectPromiseKeptRate(pool),
    })),
    availability,
  };
}

export function useCommitmentPool(
  input: { chainId: number; poolId: bigint },
  /** A caller that may not know the id yet gates here; the key stays the same. */
  options: { enabled?: boolean; refreshWhileOpen?: boolean } = {}
) {
  const availability = useCommitmentPoolingAvailability(input);
  const query = useQuery({
    queryKey: commitmentPoolingKeys.pool(input.chainId, input.poolId),
    queryFn: () => getCommitmentPoolDetail(input.chainId, input.poolId),
    enabled: availability.status === "available" && options.enabled !== false,
    staleTime: STALE_TIME_MEDIUM,
    ...reviewRefreshOptions(options.refreshWhileOpen === true),
  });
  return { ...query, pool: query.data?.pool ?? null, detail: query.data ?? null, availability };
}

export function useCommitmentCycles(
  input: {
    chainId: number;
    poolId: bigint;
    cycleType?: string;
    state?: string;
  },
  /** A caller that may not know the pool yet gates here; the key stays the same. */
  options: { enabled?: boolean; refreshWhileOpen?: ReviewRefreshMode } = {}
) {
  const availability = useCommitmentPoolingAvailability(input);
  const filters = { cycleType: input.cycleType, state: input.state };
  const query = useQuery({
    queryKey: commitmentPoolingKeys.cycles(input.chainId, input.poolId, filters),
    queryFn: () => getCommitmentCycles(input),
    enabled: availability.status === "available" && options.enabled !== false,
    staleTime: STALE_TIME_MEDIUM,
    ...reviewRefreshOptions(options.refreshWhileOpen ?? false),
  });
  return { ...query, cycles: query.data ?? [], availability };
}

export function useCommitmentCycle(
  input: { chainId: number; cycleId: bigint },
  /** A caller that may not know the cycle yet gates here; the key stays the same. */
  options: { enabled?: boolean; refreshWhileOpen?: boolean } = {}
) {
  const availability = useCommitmentPoolingAvailability(input);
  const query = useQuery({
    queryKey: commitmentPoolingKeys.cycle(input.chainId, input.cycleId),
    queryFn: () => getCommitmentCycleDetail(input.chainId, input.cycleId),
    enabled: availability.status === "available" && options.enabled !== false,
    staleTime: STALE_TIME_MEDIUM,
    ...reviewRefreshOptions(options.refreshWhileOpen === true),
  });
  return { ...query, cycle: query.data?.cycle ?? null, detail: query.data ?? null, availability };
}

export function useCommitments(
  input: {
    chainId: number;
    poolId?: bigint;
    cycleId?: bigint;
    seriesId?: bigint;
    account?: Address;
    state?: string;
  },
  /**
   * Callers that scope by a value which may not be known yet must gate here.
   * An absent `account` is not a narrower query, it is an unscoped one: the
   * filter is simply dropped and every commitment on the chain comes back.
   * `options` stays out of the query key so gating never fragments the cache.
   */
  options: { enabled?: boolean; refreshWhileOpen?: ReviewRefreshMode } = {}
) {
  const availability = useCommitmentPoolingAvailability(input);
  const query = useQuery({
    queryKey: commitmentPoolingKeys.commitments(input.chainId, input),
    queryFn: () => getCommitments(input),
    enabled: availability.status === "available" && options.enabled !== false,
    staleTime: STALE_TIME_MEDIUM,
    ...reviewRefreshOptions(options.refreshWhileOpen ?? false),
  });
  return { ...query, commitments: query.data ?? [], availability };
}

export function useCommitment(
  input: { chainId: number; commitmentId: bigint },
  /** A caller that may not know the id yet gates here; the key stays the same. */
  options: { enabled?: boolean; refreshWhileOpen?: boolean } = {}
) {
  const availability = useCommitmentPoolingAvailability(input);
  const query = useQuery({
    queryKey: commitmentPoolingKeys.commitment(input.chainId, input.commitmentId),
    queryFn: () => getCommitmentDetail(input.chainId, input.commitmentId),
    enabled: availability.status === "available" && options.enabled !== false,
    staleTime: STALE_TIME_MEDIUM,
    ...reviewRefreshOptions(options.refreshWhileOpen === true),
  });
  return {
    ...query,
    commitment: query.data?.commitment ?? null,
    detail: query.data ?? null,
    availability,
  };
}

/**
 * Which of the reader's works are already linked to some commitment. The
 * picker leaves those out: the contract keeps one link per work and rejects a
 * second with WorkAlreadyLinked.
 */
export function useLinkedWorkUIDs(input: { chainId: number; workUIDs: readonly string[] }) {
  const availability = useCommitmentPoolingAvailability(input);
  const key = [...input.workUIDs].map((uid) => uid.toLowerCase()).sort();
  const query = useQuery({
    queryKey: commitmentPoolingKeys.linkedWorks(input.chainId, key),
    queryFn: () => getLinkedWorkUIDs(input.chainId, key),
    enabled: availability.status === "available" && key.length > 0,
    staleTime: STALE_TIME_MEDIUM,
  });
  return { ...query, linked: query.data ?? new Set<string>(), availability };
}

/**
 * Which commitment a work fulfils, read from the work's side. Keyed under the
 * chain's pooling prefix so the same invalidation that refreshes a commitment
 * refreshes this; the key is declared here because the registry is not this
 * lane's to extend.
 */
export function useCommitmentWorkAttributionsForWork(input: {
  chainId: number;
  workUID?: string | null;
}) {
  const availability = useCommitmentPoolingAvailability(input);
  const workUID = input.workUID?.toLowerCase() ?? null;
  const query = useQuery({
    queryKey: commitmentPoolingKeys.workAttributions(input.chainId, workUID),
    queryFn: () => getCommitmentWorkAttributionsByWork(input.chainId, workUID as string),
    enabled: availability.status === "available" && Boolean(workUID),
    staleTime: STALE_TIME_MEDIUM,
  });
  return { ...query, attributions: query.data ?? [], availability };
}

export function useCommitmentClaimRequests(input: {
  chainId: number;
  commitmentId: bigint;
  state?: string;
}) {
  const availability = useCommitmentPoolingAvailability(input);
  const query = useQuery({
    queryKey: commitmentPoolingKeys.claims(input.chainId, input.commitmentId, input.state),
    queryFn: () => getCommitmentClaimRequests(input.chainId, input.commitmentId, input.state),
    enabled: availability.status === "available",
    staleTime: STALE_TIME_MEDIUM,
  });
  return { ...query, claimRequests: query.data ?? [], availability };
}

export function useCommitmentSeries(input: {
  chainId: number;
  poolId?: bigint;
  holder?: Address;
  state?: string;
}) {
  const availability = useCommitmentPoolingAvailability(input);
  const query = useQuery({
    queryKey: commitmentPoolingKeys.seriesList(input.chainId, input),
    queryFn: () => getCommitmentSeries(input),
    enabled: availability.status === "available",
    staleTime: STALE_TIME_MEDIUM,
  });
  return { ...query, series: query.data ?? [], availability };
}

export function useCommitmentActivity(
  input: {
    chainId: number;
    poolId?: bigint;
    cycleId?: bigint;
    commitmentId?: bigint;
    limit?: number;
    offset?: number;
  },
  options: { refreshWhileOpen?: boolean } = {}
) {
  const availability = useCommitmentPoolingAvailability(input);
  const query = useQuery({
    queryKey: commitmentPoolingKeys.activity(input.chainId, input),
    queryFn: () => getCommitmentActivity(input),
    enabled: availability.status === "available",
    staleTime: STALE_TIME_MEDIUM,
    ...reviewRefreshOptions(options.refreshWhileOpen === true),
  });
  return { ...query, events: query.data ?? [], availability };
}
