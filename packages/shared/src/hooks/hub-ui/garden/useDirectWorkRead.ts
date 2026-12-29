import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { worksKeys } from "../../../config/query-keys/work";
import { GC_TIMES } from "../../../config/react-query";
import {
  type OverlayWork,
  resolveGardenWorkRows,
} from "../../../modules/work/local-status-overlay";
import type { WorkVisibilitySnapshot } from "../../../modules/work/work-visibility";
import { readWorkByUID } from "../../../modules/work/work-list";
import type { Work } from "../../../types/domain";
import { compareAddresses } from "../../../utils/blockchain/address";
import { isValidAttestationId } from "../../../utils/eas/explorers";
import { workSessionStartedAt } from "../../work/gardenWorkListQuery";

/**
 * One work and its latest decision, read on its own, for a work the garden's list read does not
 * cover: the list holds the garden's newest page, so newer work pushes an open one out of it.
 *
 * `enabled` goes false while the list is read and true once it settles, and the answer is always
 * stale, so each refresh of the list reads the work again too. The answer is kept per work: one
 * that arrives late, for a work opened before, never reaches the work open now.
 */
export function useDirectWorkRead({
  workId,
  gardenId,
  chainId,
  visibility,
  known,
  enabled,
}: {
  workId: string | undefined;
  gardenId: string | null | undefined;
  chainId: number;
  visibility: WorkVisibilitySnapshot | undefined;
  /** The copy of the work a screen kept: it can carry a decision made here, not indexed yet. */
  known: Work | undefined;
  enabled: boolean;
}): {
  /** The work, when it was read and belongs to the garden. */
  work: Work | undefined;
  /** Whether its status is current: read in this session, decisions included, and not failing now. */
  statusKnown: boolean;
  isLoading: boolean;
  /** No answer: the read failed, or waits for a connection. */
  isUnread: boolean;
  error: Error | null;
} {
  const queryClient = useQueryClient();
  // Taken before the read, since the first call is what starts the session's clock.
  const sessionStartedAt = workSessionStartedAt();
  const canRead = enabled && Boolean(gardenId) && !!workId && isValidAttestationId(workId);
  const read = useQuery({
    queryKey: worksKeys.byUID(workId ?? "", chainId),
    queryFn: () => readWorkByUID(workId ?? "", chainId, visibility),
    enabled: canRead,
    networkMode: "online",
    staleTime: 0,
    gcTime: GC_TIMES.works,
  });
  // Decisions made on this device, which the indexer may not report yet.
  const overlayKey = worksKeys.merged(gardenId ?? "", chainId);
  const { data: decided } = useQuery<OverlayWork[], Error, OverlayWork | undefined>({
    queryKey: overlayKey,
    queryFn: () => queryClient.getQueryData<OverlayWork[]>(overlayKey) ?? [],
    enabled: false,
    select: (rows) => rows.find((row) => row.id === workId),
  });

  const row =
    read.data && compareAddresses(read.data.gardenAddress, gardenId) ? read.data : undefined;
  const work = useMemo(
    () =>
      row
        ? (resolveGardenWorkRows({
            remote: [row],
            saved: known ? [known] : undefined,
            overlay: decided ? [decided] : undefined,
          }).rows.find((candidate) => candidate.id === row.id) as Work | undefined)
        : undefined,
    [row, known, decided]
  );

  return {
    work,
    // A copy restored from an earlier session may be old, whatever it says.
    statusKnown:
      row?.approval !== undefined && !read.isError && read.dataUpdatedAt >= sessionStartedAt,
    isLoading: canRead && read.isLoading,
    isUnread: canRead && read.data === undefined && (read.isError || read.isPaused),
    error: read.error,
  };
}
