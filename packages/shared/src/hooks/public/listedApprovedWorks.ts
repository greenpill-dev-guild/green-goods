/**
 * The approved work of the gardens the website lists, read once per page.
 *
 * The garden archive, the headline counters and the impact ledger each need
 * the same read: every Work in the listed gardens, then the decisions for
 * those works. Each is its own query, so without a shared entry `/impact`
 * would send that read three times. Going through the query cache sends it
 * once for all of them, and again only once it is stale.
 *
 * @module hooks/public/listedApprovedWorks
 */

import type { QueryClient } from "@tanstack/react-query";

import { STALE_TIME_FAST, STALE_TIME_RARE } from "../../config/query-keys/constants";
import { publicKeys } from "../../config/query-keys/public";
import { logger } from "../../modules/app/logger";
import { getWorks } from "../../modules/data/eas";
import type { ApprovedWorks } from "../../modules/work/work-list";
import { readPublicApprovedWorks } from "./publicReportingRecords";
import type { PublicReportingRead } from "../../modules/commitment-pooling/public-record-exclusions";

/** Approved work of the listed gardens; `error` says why the read failed, when it did. */
export interface ListedApprovedWorks extends ApprovedWorks {
  error?: unknown;
}

/**
 * Approved work of `gardenIds`. A works read that fails leaves the result
 * empty and `partial`, the same as a decision that could not be read, so a
 * caller never has to tell the two apart.
 *
 * A failed read is never kept, so a caller's retry, or a visitor's Try Again,
 * asks the network. The caller's own query owns the retries; this one has none,
 * or each of the caller's attempts would be several. Work with an unread
 * decision is kept for a few seconds only, enough for the page's other
 * aggregates and their retries to share it.
 */
export async function fetchListedApprovedWorks(
  queryClient: QueryClient,
  gardenIds: string[],
  chainId: number,
  reporting?: PublicReportingRead
): Promise<ListedApprovedWorks> {
  try {
    return await queryClient.fetchQuery({
      queryKey: publicKeys.approvedWorks(chainId, gardenIds),
      queryFn: async (): Promise<ApprovedWorks> => {
        if (gardenIds.length === 0) return { works: [], partial: false };
        return readPublicApprovedWorks(await getWorks(gardenIds, chainId), chainId, reporting);
      },
      retry: false,
      staleTime: ({ state }) => (state.data?.partial ? STALE_TIME_FAST : STALE_TIME_RARE),
    });
  } catch (error) {
    logger.warn("[fetchListedApprovedWorks] EAS works fetch failed", { error });
    return { works: [], partial: true, error };
  }
}
