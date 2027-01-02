import { useQuery, useQueryClient } from "@tanstack/react-query";
import { DEFAULT_CHAIN_ID } from "../../config/default-chain";
import { publicKeys } from "../../config/query-keys/public";
import { STALE_TIME_MEDIUM } from "../../config/query-keys/constants";
import { hydrateHypercertRecords } from "../../modules/data/hypercerts-fetch";
import { createPublicReportingRead } from "../../modules/commitment-pooling/public-record-exclusions";
import type { HypercertRecord } from "../../types/hypercerts";
import { PublicRefreshError, publicData, rejectRefresh } from "./publicRefresh";
import {
  certificateBundle,
  getPublicGardenHypercerts,
  isBundlePublic,
} from "./publicReportingRecords";

/**
 * A separate public cache prevents reuse of the operational certificate list. A refresh that fails
 * keeps the certificates nothing has excluded since, and none when that cannot be read.
 */
export function usePublicGardenHypercerts({
  gardenId,
  chainId = DEFAULT_CHAIN_ID,
}: {
  gardenId?: string;
  chainId?: number;
}) {
  const queryClient = useQueryClient();
  const queryKey = publicKeys.gardenDetail(`certificates:${gardenId ?? "none"}`, chainId);
  const query = useQuery({
    queryKey,
    enabled: Boolean(gardenId),
    queryFn: async () => {
      if (!gardenId) return [];
      const reporting = createPublicReportingRead(chainId);
      try {
        return await getPublicGardenHypercerts(gardenId, chainId, undefined, reporting);
      } catch (error) {
        const held = queryClient.getQueryData<HypercertRecord[]>(queryKey);
        if (!held) throw error;
        const links = await reporting.links().catch(rejectRefresh(queryClient, queryKey));
        throw new PublicRefreshError(
          held.filter((certificate) => isBundlePublic(certificateBundle(certificate), links)),
          error
        );
      }
    },
    staleTime: STALE_TIME_MEDIUM,
  });
  const records = publicData(query) ?? [];
  const metadata = useQuery({
    queryKey: publicKeys.gardenCertificateMetadata(gardenId ?? "none", chainId, records),
    enabled: records.length > 0,
    queryFn: () => hydrateHypercertRecords(records, chainId),
    staleTime: STALE_TIME_MEDIUM,
  });
  return {
    hypercerts: records.map((record) => ({
      ...record,
      title: metadata.data?.[record.id]?.title ?? record.title,
      description: metadata.data?.[record.id]?.description ?? record.description,
      imageUri: metadata.data?.[record.id]?.imageUri ?? record.imageUri,
      workScopes: metadata.data?.[record.id]?.workScopes ?? record.workScopes,
    })),
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    hasError: query.isError,
    error: query.error,
    refetch: query.refetch,
  };
}
