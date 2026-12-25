/**
 * Read-only hook for a garden's registered reward Safe and its USDC balance on Arbitrum One.
 *
 * Keeps read surfaces (`PoolStatusCard`, `PoolDetailsDialog`, `CommitmentUsdcShares`) free of
 * wallet-provider coupling until the steward opens the top-up flow.
 *
 * @module hooks/commitment-pooling/useRewardSafeBalance
 */

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { commitmentPoolingKeys } from "../../config/query-keys/commitment-pooling";
import {
  createRewardSafeTopUpChain,
  resolveRewardSafeTopUpTarget,
  type RewardSafeTopUpTarget,
  type RewardSafeTopUpUnavailableReason,
} from "../../modules/commitment-pooling/reward-safe-top-up-read";
import type { Address } from "../../types/domain";

export interface UseRewardSafeBalanceInput {
  chainId: number;
  garden: Address | null | undefined;
  enabled?: boolean;
}

export interface RewardSafeBalanceState {
  target: RewardSafeTopUpTarget | null;
  unavailableReason: RewardSafeTopUpUnavailableReason | null;
  hasRegisteredSafe: boolean;
  balance: bigint | null;
  isLoading: boolean;
  isFetching: boolean;
  isError: boolean;
  refetch: () => Promise<unknown>;
}

export function useRewardSafeBalance(input: UseRewardSafeBalanceInput): RewardSafeBalanceState {
  const { chainId, garden, enabled = true } = input;
  const resolution = useMemo(
    () => resolveRewardSafeTopUpTarget(chainId, garden),
    [chainId, garden]
  );
  const target = resolution.status === "ready" ? resolution.target : null;
  const unavailableReason = resolution.status === "unavailable" ? resolution.reason : null;
  const queryEnabled = enabled && target !== null;

  const queryKey = useMemo(
    () =>
      commitmentPoolingKeys.rewardSafeBalance(
        target?.chainId ?? chainId,
        target?.safe ?? "",
        target?.token.address ?? ""
      ),
    [chainId, target]
  );

  const query = useQuery({
    queryKey,
    queryFn: () => {
      if (!target) throw new Error("No registered reward Safe for this garden");
      return createRewardSafeTopUpChain(target.chainId).balance(target.token.address, target.safe);
    },
    enabled: queryEnabled,
    staleTime: 0,
    refetchOnMount: "always",
    retry: false,
  });

  return {
    target,
    unavailableReason,
    hasRegisteredSafe: target !== null,
    balance: queryEnabled && !query.isError && typeof query.data === "bigint" ? query.data : null,
    isLoading: queryEnabled && query.isPending,
    isFetching: queryEnabled && query.isFetching,
    isError: queryEnabled && query.isError,
    refetch: query.refetch,
  };
}
