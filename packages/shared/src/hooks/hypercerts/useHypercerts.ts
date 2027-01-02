import { isWorkVisible } from "../../modules/work/work-visibility";
import { useWorkVisibility } from "../work/useWorkVisibility";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { logger } from "../../modules/app/logger";
import { cancellableReader, greenGoodsIndexer } from "../../modules/data/graphql-client";
import {
  getGardenHypercerts,
  getHypercertById,
  getHypercertFromSdkApi,
  hydrateHypercertMetadata,
  hydrateHypercertRecords,
} from "../../modules/data/hypercerts";
import type { HypercertRecord, HypercertStatus } from "../../types/hypercerts";
import { ValidationError } from "../../utils/errors/validation-error";
import { useCurrentChain } from "../blockchain/useChainConfig";
import { STALE_TIME_MEDIUM } from "../../config/query-keys/constants";
import { hypercertsKeys } from "../../config/query-keys/hypercert";

/**
 * Sync status for newly minted hypercerts.
 * Used to show appropriate UI feedback during indexer lag.
 */
export type HypercertSyncStatus = "synced" | "syncing" | "optimistic" | "failed";

/**
 * Optimistic data for a hypercert that was just minted.
 * Passed via React Router navigation state to provide immediate feedback.
 */
export interface OptimisticHypercertData {
  id: string;
  title: string;
  description: string;
  workScopes: string[];
  imageUri?: string;
  attestationCount: number;
  mintedAt: number;
  txHash?: `0x${string}`;
}

export interface UseHypercertsResult {
  hypercerts: HypercertRecord[];
  hypercert: HypercertRecord | null;
  isLoading: boolean;
  /** Linked-work classification can load independently of certificate issuance facts. */
  evidenceLoading: boolean;
  /** Whether a read is in flight, the first or a refresh. */
  isFetching: boolean;
  error: Error | null;
  hasError: boolean;
  /** The one hypercert asked for could not be read; any shown is from an earlier read. */
  hypercertUnread: boolean;
  /** Its linked work could not be read, so none listed is not none recorded. */
  evidenceUnread: boolean;
  /**
   * Sync status for newly minted hypercerts.
   * - "synced": Data is fully indexed and available
   * - "syncing": Polling for indexer to catch up
   * - "optimistic": Showing optimistic data, indexer not yet caught up
   * - "failed": Failed to fetch after max retries
   */
  syncStatus: HypercertSyncStatus;
  /** Triggers a refetch and returns a promise that resolves when complete */
  refetch: () => Promise<HypercertRecord[] | HypercertRecord | null>;
  /** Whether the garden has minted more hypercerts than the list holds. */
  hasOlder: boolean;
  /** Widen the list by one page of older hypercerts and read it. */
  loadOlder: () => void;
  /** Whether a read of a widened list is in flight. */
  isLoadingOlder: boolean;
  /** When the garden list last read successfully, in milliseconds; undefined before its first read. */
  listReadAt?: number;
}

export interface UseHypercertsParams {
  gardenId?: string;
  status?: HypercertStatus;
  hypercertId?: string;
  /**
   * Optimistic data for a newly minted hypercert.
   * When provided, shows this data while polling for indexer sync.
   */
  optimisticData?: OptimisticHypercertData;
}

/** How many of a garden's newest hypercerts its list reads at a time. */
const HYPERCERT_LIST_PAGE_SIZE = 50;
/** Max polling attempts for newly minted hypercerts */
const MAX_POLL_ATTEMPTS = 10;
/** Polling interval in milliseconds */
const POLL_INTERVAL_MS = 2000;

/**
 * Fetches hypercert data with multi-source fallback strategy.
 *
 * Order of precedence:
 * 1. Envio indexer (has garden-specific data like attestationUIDs)
 * 2. SDK API fallback (faster indexing, more reliable for basic data)
 *
 * Returns null only if both sources answer that they have no such hypercert. A read that fails
 * rejects when there is a held record to keep: the SDK API knows less, so its answer never
 * replaces one. On a first read its answer is shown, with what it cannot say left out.
 */
async function fetchHypercertWithFallback(
  hypercertId: string,
  held: HypercertRecord | null | undefined
): Promise<HypercertRecord | null> {
  // Try Envio indexer first (has richer Green Goods data)
  let indexerFailure: unknown;
  try {
    const envioResult = await getHypercertById(hypercertId, held);
    if (envioResult) return envioResult;
  } catch (error) {
    if (held) throw error;
    indexerFailure = error;
  }

  // Fall back to SDK API (faster indexing for basic hypercert data)
  logger.debug("[useHypercerts] Envio miss, trying SDK API", { hypercertId });
  const sdkResult = await getHypercertFromSdkApi(hypercertId);

  if (sdkResult) {
    // SDK API returns partial data - construct a full HypercertRecord
    return {
      id: sdkResult.id ?? hypercertId,
      tokenId: sdkResult.tokenId ?? 0n,
      gardenId: sdkResult.gardenId ?? "",
      metadataUri: sdkResult.metadataUri ?? "",
      imageUri: sdkResult.imageUri,
      mintedAt: sdkResult.mintedAt ?? 0,
      mintedBy: sdkResult.mintedBy ?? ("0x" as `0x${string}`),
      txHash: sdkResult.txHash ?? ("0x" as `0x${string}`),
      totalUnits: sdkResult.totalUnits ?? 0n,
      claimedUnits: sdkResult.claimedUnits ?? 0n,
      attestationCount: sdkResult.attestationCount,
      title: sdkResult.title,
      description: sdkResult.description,
      workScopes: sdkResult.workScopes,
      status: sdkResult.status ?? "active",
      // A hypercert the indexer has yet to list has no claims or evidence there. One it could not
      // be asked about may have both.
      attestations: indexerFailure ? undefined : [],
      allowlistEntries: indexerFailure ? undefined : [],
    } satisfies HypercertRecord;
  }

  if (indexerFailure) throw indexerFailure;
  return null;
}

/**
 * Converts optimistic data to a HypercertRecord for display.
 */
function optimisticToRecord(data: OptimisticHypercertData, gardenId?: string): HypercertRecord {
  return {
    id: data.id,
    tokenId: 0n, // Unknown until indexed
    gardenId: gardenId ?? "",
    metadataUri: "",
    imageUri: data.imageUri,
    mintedAt: data.mintedAt,
    mintedBy: "0x" as `0x${string}`, // Unknown from optimistic data
    txHash: data.txHash ?? ("0x" as `0x${string}`),
    totalUnits: 0n,
    claimedUnits: 0n,
    attestationCount: data.attestationCount,
    title: data.title,
    description: data.description,
    workScopes: data.workScopes,
    status: "active",
    allowlistEntries: [],
  };
}

/**
 * The records a garden list shows: its window, without the one row read past
 * it to tell whether there are more, narrowed to a status when one is asked.
 */
function shownRecords(
  records: HypercertRecord[] | undefined,
  take: number,
  status?: HypercertStatus
): HypercertRecord[] {
  const listed = (records ?? []).slice(0, take);
  return status ? listed.filter((record) => record.status === status) : listed;
}

/**
 * Adds what a metadata read learned. A read that learned nothing about a field
 * (the SDK and the document both failed) leaves what an earlier read knew.
 */
function withLearnedMetadata(
  current: Record<string, Partial<HypercertRecord>>,
  learned: Record<string, Partial<HypercertRecord>>
): Record<string, Partial<HypercertRecord>> {
  const next = { ...current };
  for (const [id, metadata] of Object.entries(learned)) {
    const known = Object.entries(metadata).filter(([, value]) => value !== undefined);
    next[id] = { ...next[id], ...Object.fromEntries(known) };
  }
  return next;
}

function mergeRecordWithMetadata(
  record: HypercertRecord,
  metadata?: Partial<HypercertRecord>
): HypercertRecord {
  if (!metadata) return record;

  return {
    ...record,
    title: metadata.title ?? record.title,
    description: metadata.description ?? record.description,
    imageUri: metadata.imageUri ?? record.imageUri,
    workScopes: metadata.workScopes ?? record.workScopes,
  };
}

export function useHypercerts(params: UseHypercertsParams = {}): UseHypercertsResult {
  const { gardenId, status, hypercertId, optimisticData } = params;
  const chainId = useCurrentChain();
  const visibility = useWorkVisibility(chainId);
  const { isVisible, refetch: refetchVisibility, snapshot: visibilitySnapshot } = visibility;
  const queryClient = useQueryClient();

  // Polling state for newly minted hypercerts
  const [pollAttempts, setPollAttempts] = useState(0);
  const [hasFoundData, setHasFoundData] = useState(false);
  const [syncStatus, setSyncStatus] = useState<HypercertSyncStatus>(
    optimisticData ? "syncing" : "synced"
  );
  const [metadataById, setMetadataById] = useState<Record<string, Partial<HypercertRecord>>>({});

  // Reset polling state when hypercertId changes
  useEffect(() => {
    setPollAttempts(0);
    setHasFoundData(false);
    setSyncStatus(optimisticData ? "syncing" : "synced");
  }, [hypercertId, optimisticData]);

  // Prevent metadata bleed when chain context changes.
  useEffect(() => {
    setMetadataById({});
  }, [chainId]);

  const listKey = useMemo(
    () => hypercertsKeys.list(gardenId, chainId, status),
    [gardenId, chainId, status]
  );
  // Every observer of a garden's list shares one window, as the work list does,
  // so a second screen never reads it narrower than the steward widened it.
  const windowKey = useMemo(() => hypercertsKeys.window(gardenId, chainId), [gardenId, chainId]);
  const listWindow = useQuery<number>({
    queryKey: windowKey,
    queryFn: () => queryClient.getQueryData<number>(windowKey) ?? HYPERCERT_LIST_PAGE_SIZE,
    initialData: HYPERCERT_LIST_PAGE_SIZE,
    enabled: false,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const take = listWindow.data;

  const listQuery = useQuery({
    queryKey: listKey,
    queryFn: ({ signal }) => {
      if (!gardenId) {
        throw new ValidationError("gardenId is required for listing hypercerts");
      }
      const requested = queryClient.getQueryData<number>(windowKey) ?? HYPERCERT_LIST_PAGE_SIZE;
      // The row past the window says whether the garden has more: the indexer
      // leaves out records a list never shows before its limit, and the row is
      // read across every status, so a status narrows only what is shown.
      return getGardenHypercerts(
        gardenId,
        chainId,
        undefined,
        requested + 1,
        cancellableReader(greenGoodsIndexer, signal)
      );
    },
    enabled: Boolean(gardenId) && !hypercertId,
    staleTime: STALE_TIME_MEDIUM,
  });
  const hasOlder = (listQuery.data?.length ?? 0) > take;
  const loadOlder = useCallback(() => {
    queryClient.setQueryData<number>(
      windowKey,
      (current) => Math.max(current ?? HYPERCERT_LIST_PAGE_SIZE, take) + HYPERCERT_LIST_PAGE_SIZE
    );
    void queryClient.refetchQueries({ queryKey: listKey, exact: true });
  }, [listKey, queryClient, take, windowKey]);

  const listMetadataQuery = useQuery({
    queryKey: [
      ...hypercertsKeys.all,
      "metadata",
      "list",
      chainId,
      shownRecords(listQuery.data, take, status)
        .map((record) => record.id)
        .sort()
        .join(","),
    ] as const,
    queryFn: async () =>
      hydrateHypercertRecords(shownRecords(listQuery.data, take, status), chainId),
    // A widened window shows nothing new until its read lands, so the list is
    // hydrated once per landed read, not again for the rows it is replacing.
    enabled: Boolean(listQuery.data?.length) && !hypercertId && !listQuery.isFetching,
    staleTime: STALE_TIME_MEDIUM,
  });

  useEffect(() => {
    if (!listMetadataQuery.data) return;
    const learned = listMetadataQuery.data;
    setMetadataById((current) => withLearnedMetadata(current, learned));
  }, [listMetadataQuery.data]);

  // Should poll: have optimistic data, haven't found real data yet, haven't exceeded attempts
  const shouldPoll = Boolean(optimisticData) && !hasFoundData && pollAttempts < MAX_POLL_ATTEMPTS;

  const detailKey = hypercertsKeys.detail(hypercertId);
  const detailQuery = useQuery({
    queryKey: detailKey,
    queryFn: () => {
      if (!hypercertId) return Promise.resolve(null);
      return fetchHypercertWithFallback(
        hypercertId,
        queryClient.getQueryData<HypercertRecord | null>(detailKey)
      );
    },
    enabled: Boolean(hypercertId),
    staleTime: STALE_TIME_MEDIUM,
    // Enable polling when we have optimistic data but no real data yet
    refetchInterval: shouldPoll ? POLL_INTERVAL_MS : false,
  });

  const detailMetadataQuery = useQuery({
    queryKey: [
      ...hypercertsKeys.all,
      "metadata",
      "detail",
      chainId,
      hypercertId,
      detailQuery.data?.metadataUri ?? "",
    ] as const,
    queryFn: async () => {
      if (!hypercertId) return null;
      return hydrateHypercertMetadata(hypercertId, detailQuery.data?.metadataUri, chainId);
    },
    enabled: Boolean(hypercertId),
    staleTime: STALE_TIME_MEDIUM,
  });

  useEffect(() => {
    if (!detailMetadataQuery.data || !hypercertId) return;
    const learned = { [hypercertId]: detailMetadataQuery.data };
    setMetadataById((current) => withLearnedMetadata(current, learned));
  }, [detailMetadataQuery.data, hypercertId]);

  // Track polling attempts and update sync status
  useEffect(() => {
    if (!optimisticData || !hypercertId) return;

    if (detailQuery.data) {
      // Data arrived from indexer - we're synced!
      setHasFoundData(true);
      setSyncStatus("synced");
      logger.info("[useHypercerts] Hypercert synced from indexer", {
        hypercertId,
        attempts: pollAttempts,
      });
    } else if (detailQuery.isFetching && pollAttempts < MAX_POLL_ATTEMPTS) {
      // Still polling - increment attempts
      setPollAttempts((prev) => prev + 1);
    } else if (pollAttempts >= MAX_POLL_ATTEMPTS && !detailQuery.data) {
      // Max attempts reached, fall back to optimistic
      setSyncStatus("optimistic");
      logger.warn("[useHypercerts] Max poll attempts reached, using optimistic data", {
        hypercertId,
        attempts: pollAttempts,
      });
    }
  }, [detailQuery.data, detailQuery.isFetching, optimisticData, hypercertId, pollAttempts]);

  const mergedList = useMemo(
    () =>
      shownRecords(listQuery.data, take, status).map((record) =>
        mergeRecordWithMetadata(record, metadataById[record.id])
      ),
    [listQuery.data, take, status, metadataById]
  );

  const mergedDetail = useMemo(() => {
    if (!detailQuery.data) return null;
    return mergeRecordWithMetadata(detailQuery.data, metadataById[detailQuery.data.id]);
  }, [detailQuery.data, metadataById]);

  const optimisticFallback =
    optimisticData && hypercertId
      ? mergeRecordWithMetadata(
          optimisticToRecord(optimisticData, gardenId),
          metadataById[hypercertId] ?? metadataById[optimisticData.id]
        )
      : optimisticData
        ? optimisticToRecord(optimisticData, gardenId)
        : null;

  const isLoading = listQuery.isLoading || detailQuery.isLoading;
  const evidenceLoading = Boolean(hypercertId) && !visibility.isReady && visibility.isLoading;
  const readRecord = detailQuery.data;
  const evidenceUnread =
    Boolean(hypercertId) &&
    ((!visibility.isReady && !visibility.isLoading) ||
      Boolean(readRecord && !readRecord.attestations && readRecord.attestationUIDs?.length !== 0));
  const error =
    (listQuery.error as Error) ??
    (detailQuery.error as Error) ??
    (hypercertId ? visibility.error : null) ??
    null;

  // Determine the hypercert to return:
  // 1. Real indexed data if available
  // 2. Optimistic data as fallback
  const rawHypercert = mergedDetail ?? optimisticFallback;
  // The certificate's issuance facts stay intact; only displayed linked work is projected.
  const hypercert = useMemo(
    () =>
      rawHypercert
        ? {
            ...rawHypercert,
            attestations: rawHypercert.attestations?.filter((row) => isVisible(row.workUid)),
          }
        : null,
    [rawHypercert, isVisible]
  );

  const refetch = useCallback(async () => {
    if (hypercertId) {
      const [refreshed, result] = await Promise.all([refetchVisibility(), detailQuery.refetch()]);
      const snapshot = refreshed.data ?? visibilitySnapshot;
      return result.data
        ? {
            ...result.data,
            // Without the snapshot nothing says which linked work may be shown.
            attestations: snapshot
              ? result.data.attestations?.filter((row) => isWorkVisible(row.workUid, snapshot))
              : undefined,
          }
        : null;
    }
    const result = await listQuery.refetch();
    return shownRecords(result.data, take, status);
  }, [hypercertId, detailQuery, listQuery, take, status, refetchVisibility, visibilitySnapshot]);

  return {
    hypercerts: mergedList,
    hypercert,
    evidenceLoading,
    isLoading: isLoading && !optimisticData, // Don't show loading if we have optimistic data
    isFetching:
      listQuery.isFetching ||
      detailQuery.isFetching ||
      (Boolean(hypercertId) && visibility.isFetching),
    error,
    hypercertUnread: detailQuery.isError,
    evidenceUnread,
    hasError:
      Boolean(error) || (Boolean(hypercertId) && !visibility.isReady && !visibility.isLoading),
    syncStatus,
    refetch,
    hasOlder,
    loadOlder,
    isLoadingOlder: listQuery.isFetching && take > HYPERCERT_LIST_PAGE_SIZE,
    listReadAt: listQuery.dataUpdatedAt || undefined,
  };
}
