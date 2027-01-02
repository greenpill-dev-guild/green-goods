import { hashKey, type QueryKey, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { logger } from "../../modules/app/logger";
import { jobQueueDB } from "../../modules/job-queue/db";
import type { Address } from "../../types/domain";

/**
 * Reads a list of queued work again after every write to this account's work jobs.
 *
 * Background preparation and Upload all record what they found on a work's stored job and
 * raise no queue event, so a list that heard only those events stayed on "Preparing" after the
 * work was ready (PRD-1488, PRD-1812). The store's live view answers after every write, whoever
 * made it, in this tab or another, and each answer reads the queued work again.
 *
 * `queryKey` must name the read of `userAddress`'s queued work; nothing is watched while
 * `userAddress` is undefined.
 */
export function useQueuedWorkReread(userAddress: Address | null | undefined, queryKey: QueryKey) {
  const queryClient = useQueryClient();
  const queryKeyRef = useRef(queryKey);
  queryKeyRef.current = queryKey;
  const watched = hashKey(queryKey);
  useEffect(() => {
    // A new key watches afresh: its read may be cached from before the last write.
    void watched;
    if (!userAddress) return;
    const subscription = jobQueueDB
      .observeJobs({ userAddress, kind: "work", synced: false })
      .subscribe({
        next: () =>
          void queryClient.invalidateQueries({ queryKey: queryKeyRef.current, exact: true }),
        // The queue's own events still refresh the read; a list left on them can be stale.
        error: (error: unknown) =>
          logger.warn("[useQueuedWorkReread] The queue's live view stopped; queued work may lag", {
            error,
          }),
      });
    return () => subscription.unsubscribe();
  }, [userAddress, watched, queryClient]);
}
