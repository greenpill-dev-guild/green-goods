/**
 * The approved work of the gardens the website lists, read once per page.
 *
 * The garden archive, the headline counters and the impact ledger each need
 * the same read: every Work in the listed gardens, then the decisions for
 * those works. Each is its own query, so without a shared entry `/impact`
 * would send that read three times. Going through the query cache sends it
 * once for all of them, and again only once it is stale.
 *
 * Work is never withdrawn, so it can wait in that cache. Its approval can be
 * withdrawn at any time, so a read that publishes records asks for it again.
 *
 * @module hooks/public/listedApprovedWorks
 */

import type { QueryClient } from "@tanstack/react-query";

import { STALE_TIME_FAST, STALE_TIME_RARE } from "../../config/query-keys/constants";
import { publicKeys } from "../../config/query-keys/public";
import { logger } from "../../modules/app/logger";
import { getWorks } from "../../modules/data/eas";
import { readApprovedWorks, type ApprovedWorks } from "../../modules/work/work-list";
import type { EASWork } from "../../types/eas-responses";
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
 *
 * What is excluded, and whether work is still approved, is never taken from that
 * cache: a caller that brings its own `reporting` read has remembered work checked
 * against both, and work that cannot be checked counts as unread.
 */
export async function fetchListedApprovedWorks(
  queryClient: QueryClient,
  gardenIds: string[],
  chainId: number,
  reporting?: PublicReportingRead
): Promise<ListedApprovedWorks> {
  const queryKey = publicKeys.approvedWorks(chainId, gardenIds);
  const remembered = queryClient.getQueryData<ApprovedWorks>(queryKey);
  try {
    const approved = await queryClient.fetchQuery({
      queryKey,
      queryFn: async (): Promise<ApprovedWorks> => {
        if (gardenIds.length === 0) return { works: [], partial: false };
        return readPublicApprovedWorks(await getWorks(gardenIds, chainId), chainId, reporting);
      },
      retry: false,
      staleTime: ({ state }) => (state.data?.partial ? STALE_TIME_FAST : STALE_TIME_RARE),
      // Every read is its own object, so the one already remembered is known by identity.
      structuralSharing: false,
    });
    if (!reporting || approved.works.length === 0) return approved;
    if (approved === remembered) {
      const confirmed = await confirmApproved(queryClient, approved.works, chainId, reporting);
      return { works: confirmed.works, partial: confirmed.partial || approved.partial };
    }
    return { ...approved, works: withoutExcluded(approved.works, await reporting.links()) };
  } catch (error) {
    logger.warn("[fetchListedApprovedWorks] Approved work could not be read", { error });
    return { works: [], partial: true, error };
  }
}

/**
 * The approved work last read, as far as it is still public: of a garden in `gardenIds`, not
 * excluded, and still approved. For a refresh whose own works read failed. Work whose approval
 * cannot be read is left out, and `partial` says so; without the exclusions this rejects. The
 * contracts never let a work be revoked, so the works themselves need no second read.
 */
export async function confirmLastApprovedWorks(
  queryClient: QueryClient,
  gardenIds: string[],
  chainId: number,
  reporting: PublicReportingRead
): Promise<ApprovedWorks> {
  // Any garden set of this chain: a garden hidden since changes the set, and so the key.
  const [last] = queryClient
    .getQueriesData<ApprovedWorks>({ queryKey: publicKeys.approvedWorks(chainId, []).slice(0, -1) })
    .flatMap(([queryKey, data]) =>
      data ? [{ data, readAt: queryClient.getQueryState(queryKey)?.dataUpdatedAt ?? 0 }] : []
    )
    .sort((left, right) => right.readAt - left.readAt);
  if (!last) return { works: [], partial: true };

  const listed = new Set(gardenIds.map((id) => id.toLowerCase()));
  const confirmed = await confirmApproved(
    queryClient,
    last.data.works.filter((work) => listed.has(work.gardenAddress.toLowerCase())),
    chainId,
    reporting
  );
  return { works: confirmed.works, partial: confirmed.partial || last.data.partial };
}

/**
 * Of work approved when it was read, what its latest decision still approves and nothing excludes.
 * The page's reads that ask at the same time share one request, and its answer is not kept: the
 * next refresh asks again.
 */
async function confirmApproved(
  queryClient: QueryClient,
  works: EASWork[],
  chainId: number,
  reporting: PublicReportingRead
): Promise<ApprovedWorks> {
  if (works.length === 0) return { works: [], partial: false };
  const [links, current] = await Promise.all([
    reporting.links(),
    queryClient.fetchQuery({
      queryKey: publicKeys.currentApprovals(
        chainId,
        works.map((work) => work.id)
      ),
      queryFn: () => readApprovedWorks(works, chainId),
      retry: false,
      staleTime: 0,
      gcTime: 0,
    }),
  ]);
  return { ...current, works: withoutExcluded(current.works, links) };
}

function withoutExcluded(
  works: EASWork[],
  { workUIDs }: Awaited<ReturnType<PublicReportingRead["links"]>>
): EASWork[] {
  return works.filter((work) => !workUIDs.has(work.id.toLowerCase()));
}
