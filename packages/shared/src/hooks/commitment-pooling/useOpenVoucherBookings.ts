/**
 * useOpenVoucherBookings Hook
 *
 * The promises whose voucher booking the reader made and that can still need them once the
 * promise settles: the escrow holds their vouchers and has neither closed its books nor finished
 * a refund (a split to send, a failed transfer to retry, a return to review). A settled list
 * reads these bookings and no others, so Home never reads a member's whole history.
 *
 * @module hooks/commitment-pooling/useOpenVoucherBookings
 */

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { STALE_TIME_MEDIUM } from "../../config/query-keys/constants";
import { commitmentPoolingKeys } from "../../config/query-keys/commitment-pooling";
import { getOpenVoucherBookingIds } from "../../modules/commitment-pooling/data";
import type { Address } from "../../types/domain";
import { ZERO_ADDRESS } from "../../utils/blockchain/address";
import { getNetworkContracts } from "../../utils/blockchain/contracts";
import { useCommitmentPoolingAvailability } from "./useCommitmentPoolingAvailability";

/** Each open booking's promise id, as a string; empty until the read answers. */
export function useOpenVoucherBookings({
  chainId,
  viewer,
}: {
  chainId: number;
  viewer: Address | null | undefined;
}): ReadonlySet<string> {
  const availability = useCommitmentPoolingAvailability({ chainId });
  const coreModule = getNetworkContracts(chainId).commitmentPoolingModule as Address;
  const account = viewer ?? ZERO_ADDRESS;
  const query = useQuery({
    queryKey: commitmentPoolingKeys.openVoucherBookings(chainId, coreModule, account),
    queryFn: () => getOpenVoucherBookingIds({ sourceChainId: chainId, coreModule, account }),
    enabled: availability.status === "available" && Boolean(viewer),
    staleTime: STALE_TIME_MEDIUM,
  });
  return useMemo(() => new Set((query.data ?? []).map((id) => id.toString())), [query.data]);
}
