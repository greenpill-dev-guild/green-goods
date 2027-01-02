/**
 * useMyWorks Hook
 *
 * Fetches works submitted by the current user with optional offline merging and time filtering.
 *
 * @module hooks/work/useMyWorks
 */

import { useInfiniteQuery, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { DEFAULT_CHAIN_ID } from "../../config/default-chain";
import { worksKeys } from "../../config/query-keys/work";
import { getGardenerWorkPage, getWorksByUIDs } from "../../modules/data/eas";
import {
  compareGardenerWork,
  type GardenerWorkCursor,
  isWithinReadPages,
} from "../../modules/work/gardener-work-order";
import { resolveGardenWorkRows } from "../../modules/work/local-status-overlay";
import { useJobQueueEvents } from "../../modules/job-queue/event-bus";
import type { Work } from "../../types/domain";
import type { EASWorkListRow } from "../../types/eas-responses";
import { filterByTimeRange, getTimeCutoff, type TimeFilter } from "../../utils/time";
import { deduplicateById, mergeAndDeduplicateByClientId } from "../../utils/work/deduplication";
import { fetchOfflineWorks } from "../../utils/work/offline";
import { useOnlineStatus } from "../app/useOnlineStatus";
import { useUser } from "../auth/useUser";
import { jobQueueDB } from "../../modules/job-queue/db";
import { retireWorkCompletionSnapshots } from "../../modules/job-queue/work-completions";
import { logger } from "../../modules/app/logger";
import { useLiveQuery } from "../utils/useLiveQuery";
import { useQueuedWorkReread } from "./useQueuedWorkReread";
import { useSendingWork } from "./useSendingWork";
import { useWorkVisibility, workVisibilityQuery } from "./useWorkVisibility";

export interface UseMyWorksOptions {
  /**
   * Include offline (queued) works in the result
   * @default false
   */
  includeOffline?: boolean;

  /**
   * Filter works by time range
   */
  timeFilter?: TimeFilter;

  /**
   * How many of the record's works one page reads. Work still on this phone is returned past it,
   * and `loadOlder` reads the next page.
   * @default 50
   */
  limit?: number;

  /**
   * Chain ID to query
   * @default DEFAULT_CHAIN_ID
   */
  chainId?: number;
}

/**
 * Hook for fetching works submitted by the current user
 *
 * Features:
 * - Fetches online works from EAS/indexer
 * - Optionally merges offline works from job queue
 * - Deduplicates by ID and clientWorkId
 * - Optionally filters by time range
 * - Sorts by creation time (newest first), then by id
 * - Reads one page of the record, and older pages only when `loadOlder` asks
 *
 * @param options - Configuration options
 * @returns Query result with user's works
 *
 * @example
 * ```tsx
 * // Fetch online works only
 * const { data: works } = useMyWorks();
 *
 * // Include offline works
 * const { data: allWorks } = useMyWorks({ includeOffline: true });
 *
 * // Filter by time
 * const { data: recentWorks } = useMyWorks({ timeFilter: "week" });
 * ```
 */
export function useMyWorks(options: UseMyWorksOptions = {}) {
  const { includeOffline = false, timeFilter, limit = 50, chainId = DEFAULT_CHAIN_ID } = options;
  const visibility = useWorkVisibility(chainId);
  const { isVisible } = visibility;
  const { user } = useUser();
  const activeAddress = user?.id;
  const queryClient = useQueryClient();
  const completions = useLiveQuery(
    activeAddress ? `${chainId}:${activeAddress.toLowerCase()}` : null,
    () => jobQueueDB.observeWorkCompletions(activeAddress!, chainId)
  );
  const queryKey = worksKeys.mine(activeAddress, chainId, timeFilter, limit);

  const isOnline = useOnlineStatus();
  const sendingJobs = useSendingWork(activeAddress, chainId);
  const online = useInfiniteQuery({
    queryKey,
    queryFn: async ({ pageParam }) => {
      if (!activeAddress) return { works: [], nextCursor: null };
      // The saved snapshot is enough: `isVisible` hides what a newer one excludes.
      const { excludedWorkUIDs } = await queryClient.ensureQueryData(workVisibilityQuery(chainId));
      const page = await getGardenerWorkPage(activeAddress, {
        chainId,
        limit,
        after: pageParam,
        since: timeFilter && Math.floor(getTimeCutoff(timeFilter) / 1000),
        excludedWorkUIDs,
      });
      return {
        ...page,
        works: page.works.map((work) => ({ ...work, status: "pending" as const })),
      };
    },
    // A refresh reads every open page again from the top, each from where the one before it now
    // ends, so work indexed since moves the page edges without hiding or repeating a row.
    initialPageParam: null as GardenerWorkCursor | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled: !!activeAddress,
    networkMode: "online",
    staleTime: includeOffline ? 10_000 : 30_000,
  });
  const indexed = useMemo(
    () => online.data && deduplicateById(online.data.pages.flatMap((page) => page.works)),
    [online.data]
  );
  const refresh = async () => {
    if (isOnline) await visibility.refetch();
    if (includeOffline) await local.refetch();
    return isOnline ? online.refetch() : online;
  };
  const refreshing = useRef<ReturnType<typeof refresh> | null>(null);
  // The first page may have used a cached exclusion list. Refill once for a
  // newer snapshot that hides a loaded row, including a one-item badge read.
  const lastRefill = useRef<string | null>(null);
  const { isFetching, refetch: reloadPages } = online;
  const snapshot = visibility.snapshot;
  useEffect(() => {
    if (!activeAddress || !isOnline || !snapshot || !indexed || isFetching || refreshing.current)
      return;
    if (!indexed.some((work) => !isVisible(work.id))) {
      lastRefill.current = null;
      return;
    }
    const key = JSON.stringify([
      activeAddress,
      chainId,
      timeFilter,
      limit,
      snapshot.excludedWorkUIDs,
    ]);
    if (lastRefill.current === key) return;
    lastRefill.current = key;
    void reloadPages({ cancelRefetch: false });
  }, [
    activeAddress,
    chainId,
    timeFilter,
    limit,
    isOnline,
    isFetching,
    reloadPages,
    indexed,
    isVisible,
    snapshot,
  ]);
  /** Where the read stopped; null once the whole record was read. Undefined before any read. */
  const lastPage = online.data?.pages.at(-1);
  const readThrough = lastPage && "fromSavedList" in lastPage ? undefined : lastPage?.nextCursor;
  const localKey = worksKeys.offline("mine", chainId, activeAddress);
  useEffect(() => {
    if (!activeAddress || !indexed?.length) return;
    const retire = (ids: string[]) =>
      retireWorkCompletionSnapshots(jobQueueDB, activeAddress, chainId, ids);
    // A confirmed work older than the pages read is not in them, so ask for it by id.
    const read = new Set(indexed.map((work) => work.id.toLowerCase()));
    const beyond = (completions.data ?? []).flatMap(({ work }) =>
      work &&
      readThrough &&
      !read.has(work.id.toLowerCase()) &&
      !isWithinReadPages(work, readThrough)
        ? [work.id]
        : []
    );
    void (async () => {
      await retire([...read]);
      if (!isOnline || beyond.length === 0) return;
      await retire((await getWorksByUIDs(beyond, chainId)).map((work) => work.id));
    })().catch((error) => logger.error("Could not retire indexed work snapshots", { error }));
  }, [activeAddress, chainId, completions.data, indexed, isOnline, readThrough]);
  const local = useQuery({
    queryKey: localKey,
    queryFn: () =>
      activeAddress
        ? fetchOfflineWorks(activeAddress, undefined, chainId, { includeMedia: false })
        : Promise.resolve([]),
    enabled: includeOffline && !!activeAddress,
    networkMode: "always",
    staleTime: 10_000,
    // The job events below reach only a mounted list, and Submit Work queues work while
    // Home's lists are not, so each list reads the queue again when it mounts.
    refetchOnMount: "always",
  });
  useJobQueueEvents(
    ["job:added", "job:completed", "job:failed", "queue:sync-completed"],
    (event) => {
      if (!includeOffline) return;
      void queryClient.invalidateQueries({ queryKey: localKey });
      if (event === "job:completed") void queryClient.invalidateQueries({ queryKey });
    }
  );
  // Preparation's answers raise no queue event, so the events above miss them.
  useQueuedWorkReread(includeOffline ? activeAddress : null, localKey);
  // Own work opens offline from any garden list already downloaded, whether a
  // garden screen or background preparation fetched it; the personal dashboard
  // does not need to have been opened first.
  const cache = queryClient.getQueryCache();
  const gardenReads = useSyncExternalStore(
    (notify) =>
      cache.subscribe((event) => {
        if (
          event.query.queryKey[1] === "works" &&
          ["online", "merged"].includes(String(event.query.queryKey[2]))
        )
          notify();
      }),
    () =>
      cache
        .findAll({ queryKey: worksKeys.all })
        .filter((query) => ["online", "merged"].includes(String(query.queryKey[2])))
        .map((query) => `${query.queryHash}:${query.state.dataUpdateCount}`)
        .join("|"),
    () => ""
  );
  const downloaded = useMemo(() => {
    if (!gardenReads || !activeAddress) {
      return { rows: [] as Work[], updatedAt: undefined };
    }
    const queries = cache
      .findAll({ queryKey: worksKeys.all })
      .filter(
        (query) =>
          ["online", "merged"].includes(String(query.queryKey[2])) &&
          query.queryKey[4] === chainId &&
          query.state.data !== undefined
      );
    const gardens = new Set(queries.map((query) => String(query.queryKey[3] ?? "")));
    const rows = [...gardens].flatMap((gardenId) => {
      const saved = queryClient.getQueryData<Work[]>(worksKeys.merged(gardenId, chainId));
      return resolveGardenWorkRows({
        remote: queryClient.getQueryData<EASWorkListRow[]>(worksKeys.online(gardenId, chainId)),
        saved,
        overlay: saved,
      }).rows.filter((work) => work.gardenerAddress.toLowerCase() === activeAddress.toLowerCase());
    });
    const updated = queries.map((query) => query.state.dataUpdatedAt).filter(Boolean);
    return { rows, updatedAt: updated.length ? Math.min(...updated) : undefined };
  }, [cache, gardenReads, activeAddress, chainId, queryClient]);
  const remoteRows = useMemo(() => {
    // `gardenReads` is the cache revision that makes legacy merged-status
    // lookups reactive even though they are synchronous QueryClient reads.
    void gardenReads;
    // The garden cache holds receipt-confirmed work before the personal indexer
    // read catches up. Prefer that read once it returns the same attestation.
    const confirmed = (completions.data ?? []).flatMap((row) =>
      row.chainId === chainId && row.userAddress === activeAddress?.toLowerCase() && row.work
        ? [row.work]
        : []
    );
    return deduplicateById([...(indexed ?? []), ...downloaded.rows, ...confirmed]).map((work) => {
      if (work.status === "approved" || work.status === "rejected") return work;
      const legacy = (
        queryClient.getQueryData<Work[]>(worksKeys.merged(work.gardenAddress, chainId)) ?? []
      ).find((candidate) => candidate.id === work.id);
      return legacy?.status === "approved" || legacy?.status === "rejected"
        ? { ...work, status: legacy.status }
        : work;
    });
  }, [
    activeAddress,
    chainId,
    completions.data,
    downloaded.rows,
    gardenReads,
    indexed,
    queryClient,
  ]);
  const metadataByWork = useQueries({
    queries: remoteRows.map((work) => ({
      queryKey: worksKeys.metadata(work.metadata.trim()),
      enabled: false,
    })),
    combine: (results) => results.map((result) => result.data),
  });
  const works = useMemo(() => {
    const metadataByKey = new Map(
      remoteRows.map((work, index) => [work.metadata.trim(), metadataByWork[index]])
    );
    const remote = deduplicateById(remoteRows as Work[])
      .filter(
        (work) =>
          isVisible(work.id) &&
          !["syncing", "sync_failed", "offline", "uploading"].includes(work.status) &&
          !work.id.startsWith("0xoffline_")
      )
      .map((work) => {
        const metadata = metadataByKey.get(work.metadata.trim());
        return metadata ? { ...work, metadata: JSON.stringify(metadata) } : work;
      });
    // Queued rows carry no media: each card reads its own thumbnail (useQueuedWorkThumbnail).
    const localRows = (local.data ?? []).map((work) => {
      if (!isOnline || !sendingJobs.has(work.id) || work.status !== "offline") return work;
      const sendStage = sendingJobs.get(work.id);
      return {
        ...work,
        status: "uploading" as const,
        metadata: JSON.stringify({
          ...JSON.parse(work.metadata),
          submissionState: "sending",
          ...(sendStage ? { sendStage } : {}),
        }),
      };
    });
    // The record is listed down to where its read stopped: an older row known from a garden's
    // list waits for its page, so none between is missing. Before any read, its newest `limit`
    // rows stand in. The cut comes before the queue joins, so queued work is always listed: it
    // gives way only to a sent copy that is itself on the list.
    const inRange = timeFilter ? filterByTimeRange(remote, timeFilter) : remote;
    const recorded = [...inRange].sort(compareGardenerWork);
    const listed =
      readThrough === undefined
        ? recorded.slice(0, limit)
        : recorded.filter((work) => isWithinReadPages(work, readThrough));
    if (!includeOffline) return listed;
    const queued = timeFilter ? filterByTimeRange(localRows, timeFilter) : localRows;
    return mergeAndDeduplicateByClientId(listed, queued).sort(compareGardenerWork);
  }, [
    remoteRows,
    local.data,
    includeOffline,
    timeFilter,
    limit,
    readThrough,
    metadataByWork,
    sendingJobs,
    isOnline,
    isVisible,
  ]);
  const hasRows = works.length > 0;
  const loadOlder = async (): Promise<boolean> => {
    if (!isOnline || !online.hasNextPage) return true;
    // Wait for the prerequisite visibility and queue reads too. A later
    // refetch would otherwise cancel the page while reporting success.
    if (refreshing.current) {
      if ((await refreshing.current).isError) return false;
    } else if (online.isFetching && !online.isFetchingNextPage) {
      await online.refetch({ cancelRefetch: false });
    }
    return !(await online.fetchNextPage({ cancelRefetch: false })).isError;
  };
  return {
    ...online,
    data: works,
    isSuccess: online.isSuccess || hasRows,
    isError: (online.isError || (!visibility.isReady && visibility.isError)) && !hasRows,
    error: visibility.error || online.error,
    isLoading:
      isOnline && (online.isLoading || (!visibility.isReady && visibility.isLoading)) && !hasRows,
    /** This phone's queue has not been read yet; only with `includeOffline`. */
    isLoadingQueued: includeOffline && local.isLoading,
    /** This phone's queue could not be read, so queued work may be missing; only with `includeOffline`. */
    isErrorQueued: includeOffline && local.isError,
    isFetching: isOnline && online.isFetching,
    isPaused: !isOnline || online.isPaused,
    availability:
      visibility.isReady && online.data !== undefined
        ? hasRows
          ? "available"
          : "empty"
        : hasRows
          ? "partial"
          : "unavailable",
    lastSuccessfulRefresh: online.dataUpdatedAt || downloaded.updatedAt,
    /** The record holds older work than the pages read. */
    hasOlder: online.hasNextPage,
    isLoadingOlder: online.isFetchingNextPage,
    /** Read the next older page; does nothing offline. Resolves false when the read failed. */
    loadOlder,
    refreshWarning: (online.isError || visibility.isError) && hasRows,
    refetch: () => {
      refreshing.current ??= refresh().finally(() => {
        refreshing.current = null;
      });
      return refreshing.current;
    },
  };
}

/**
 * Hook for fetching only online works (no offline merging)
 *
 * Convenience wrapper around useMyWorks with includeOffline=false.
 */
export function useMyOnlineWorks(options: Omit<UseMyWorksOptions, "includeOffline"> = {}) {
  return useMyWorks({ ...options, includeOffline: false });
}
