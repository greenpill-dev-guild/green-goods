import { type QueryKey, type UseQueryResult, useQuery } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";
import {
  getGardenFenceFilters,
  getServerGardenFenceFilters,
  subscribeToGardenFences,
} from "../../modules/garden/garden-departures";
import { DEFAULT_CHAIN_ID } from "../../config/default-chain";
import { withoutHiddenGardens } from "../../config/garden-visibility";
import { GC_TIMES, STALE_TIMES } from "../../config/react-query";
import { getActions, getGardeners, getGardens } from "../../modules/data/greengoods";
import { cancellableReader, greenGoodsIndexer } from "../../modules/data/graphql-client";
import { withKnownCapitals } from "../../modules/data/indexer-capitals";
import type { Action, Garden, GardenerCard } from "../../types/domain";
import { actionsKeys, gardensKeys } from "../../config/query-keys/garden";
import { gardenersKeys } from "../../config/query-keys/identity";

/**
 * Factory function for creating base list hooks with consistent caching behavior.
 * Reduces code duplication across action, garden, and gardener list hooks.
 *
 * NOTE: We intentionally do NOT use `initialData` with `queryClient.getQueryData()`.
 * The admin app uses QueryPersistenceProvider which restores the cache asynchronously.
 * Reading from cache during the isRestoring phase returns undefined (cache is empty),
 * which creates a false "pending" → "success with []" transition that propagates
 * downstream and disables dependent queries (e.g. usePlatformStats).
 * QueryPersistenceProvider handles cache restoration — no manual seeding needed.
 *
 * @param getQueryKey - Function to get the query key
 * @param fetchFn - Function to fetch the data
 * @returns A hook that fetches and caches the list data
 */
function createBaseListHook<T>(
  getQueryKey: (chainId: number) => QueryKey,
  fetchFn: () => Promise<T[]>,
  options?: {
    staleTime?: number;
    gcTime?: number;
    networkMode?: "online" | "always" | "offlineFirst";
    /** Applied to fetched and restored data alike; keep it stable (module scope). */
    select?: (data: T[]) => T[];
  }
): (chainId?: number) => UseQueryResult<T[], Error> {
  return function useBaseList(chainId: number = DEFAULT_CHAIN_ID) {
    const queryKey = getQueryKey(chainId);

    return useQuery({
      queryKey,
      queryFn: () => fetchFn(),
      staleTime: options?.staleTime ?? STALE_TIMES.baseLists,
      gcTime: options?.gcTime ?? GC_TIMES.baseLists,
      placeholderData: (previousData) => previousData,
      ...(options?.networkMode && { networkMode: options.networkMode }),
      ...(options?.select && { select: options.select }),
    });
  };
}

/** Fetches and caches the catalog of actions for the active chain. */
export const useActions = createBaseListHook<Action>(
  (chainId) => actionsKeys.byChain(chainId),
  getActions,
  // A cache an older build wrote can hold the indexer's capital names.
  { staleTime: STALE_TIMES.actions, gcTime: GC_TIMES.baseLists, select: withKnownCapitals }
);

/** Retrieves gardens scoped to the active chain and keeps the list warm. */
export function useGardens(chainId = DEFAULT_CHAIN_ID) {
  const fences = useSyncExternalStore(
    subscribeToGardenFences,
    getGardenFenceFilters,
    getServerGardenFenceFilters
  );
  const select = useCallback(
    (gardens: Garden[]) => fences.roster(withoutHiddenGardens(gardens), chainId),
    [chainId, fences]
  );
  return useQuery({
    queryKey: gardensKeys.byChain(chainId),
    queryFn: ({ signal }) => getGardens(cancellableReader(greenGoodsIndexer, signal)),
    staleTime: STALE_TIMES.baseLists,
    gcTime: GC_TIMES.baseLists,
    placeholderData: (previousData) => previousData,
    networkMode: "offlineFirst",
    select,
  });
}

/** Loads gardener profiles for steward dashboards. */
export const useGardeners = createBaseListHook<GardenerCard>(() => gardenersKeys.all, getGardeners);
