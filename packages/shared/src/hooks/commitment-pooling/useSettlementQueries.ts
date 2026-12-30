import { useQuery } from "@tanstack/react-query";

import { STALE_TIME_MEDIUM } from "../../config/query-keys/constants";
import { commitmentPoolingKeys } from "../../config/query-keys/commitment-pooling";
import { getSettlementAccount } from "../../modules/commitment-pooling/data";
import type { Address } from "../../types/domain";
import { useCommitmentPoolingAvailability } from "./useCommitmentPoolingAvailability";

export type { GardenerSettlementReceipt } from "../../modules/commitment-pooling/types-settlement";

export function useSettlementAccount(input: { chainId: number; garden: Address }) {
  const availability = useCommitmentPoolingAvailability(input);
  const query = useQuery({
    queryKey: commitmentPoolingKeys.settlementAccount(input.chainId, input.garden),
    queryFn: () => getSettlementAccount(input.chainId, input.garden),
    enabled: availability.status === "available",
    staleTime: STALE_TIME_MEDIUM,
  });
  return { ...query, detail: query.data ?? null, availability };
}
