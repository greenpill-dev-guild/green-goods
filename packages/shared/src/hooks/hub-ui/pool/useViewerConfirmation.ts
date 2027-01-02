/**
 * Whether this reader has already confirmed a promise, as the inspector may act on it.
 *
 * `confirmFulfillment` reverts `AlreadyConfirmed` on a repeat, and a threshold above one keeps
 * the record ready in between. A confirmation is never taken back, so a yes holds however old
 * the read is; a no counts only while the read behind it is current and none is in flight.
 *
 * @module hooks/hub-ui/pool/useViewerConfirmation
 */

import { useQuery } from "@tanstack/react-query";

import { commitmentPoolingKeys } from "../../../config/query-keys/commitment-pooling";
import { STALE_TIME_MEDIUM } from "../../../config/query-keys/constants";
import { getViewerConfirmedCommitmentIds } from "../../../modules/commitment-pooling/data";
import type { Address } from "../../../types/domain";
import { reviewRefreshOptions } from "../../commitment-pooling/review-refresh";

export function useViewerConfirmation(input: {
  chainId: number;
  commitmentId: bigint;
  viewer?: Address;
  /** The record waits on confirmations, the only time the answer decides anything. */
  enabled: boolean;
}) {
  const { chainId, commitmentId, viewer } = input;
  const enabled = input.enabled && Boolean(viewer);
  // Same key as the Review queue's read, so both share one answer.
  const read = useQuery({
    queryKey: commitmentPoolingKeys.activity(chainId, {
      actor: viewer,
      eventType: "CONFIRMATION_RECORDED",
    }),
    queryFn: () => getViewerConfirmedCommitmentIds({ chainId, viewer: viewer as Address }),
    enabled,
    staleTime: STALE_TIME_MEDIUM,
    ...reviewRefreshOptions(true),
  });
  const confirmed = read.data?.includes(commitmentId.toString()) ?? false;
  // A read in flight, or one waiting for the network, may be about to answer yes.
  const current =
    read.data !== undefined && !read.isError && !read.isStale && read.fetchStatus === "idle";
  return {
    /** Null while no current read answers. */
    alreadyConfirmed: confirmed || (current ? false : null),
    /** The last read failed, so a no on hand proves nothing. */
    readFailed: enabled && read.isError,
    /** Reads it again with the record; nothing to read while the record waits on no one. */
    refetch: async () => {
      if (enabled) await read.refetch();
    },
  };
}
