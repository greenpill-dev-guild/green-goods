/**
 * useRewardSafeSweep Hook
 *
 * A garden's retired reward Safes, and a steward moving what one still holds to the garden's
 * current Safe. A garden gets a new Safe when its gate's signing rule changes, since a locked gate
 * can't change in place, and the record retires the old one. `useRetiredRewardSafeBalances` only
 * reads, so a read surface can say a retired Safe still holds USDC without any wallet;
 * `useRewardSafeSweep` is the steward's move, mounted once they open it. The move itself is in
 * `modules/commitment-pooling/reward-safe-sweep`, which reads again before asking for a signature.
 *
 * @module hooks/commitment-pooling/useRewardSafeSweep
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { commitmentPoolingKeys } from "../../config/query-keys/commitment-pooling";
import { rewardUsdcToken } from "../../modules/commitment-pooling/reward-legs";
import { createRewardPayChain } from "../../modules/commitment-pooling/reward-safe-chain";
import {
  type RewardSafeSweepOutcome,
  type RewardSafeSweepStep,
  readRewardSafeSweep,
  sendRewardSafeSweep,
} from "../../modules/commitment-pooling/reward-safe-sweep";
import type { Address } from "../../types/domain";
import { getGardenRetiredRewardSafes, getGardenRewardSafe } from "../../utils/blockchain/contracts";
import { useOnlineStatus } from "../app/useOnlineStatus";
import { usePrimaryAddress } from "../auth/usePrimaryAddress";
import { useTransactionSender } from "../blockchain/useTransactionSender";

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** A retired Safe and the USDC it still holds: null until the read answers. */
export interface RetiredRewardSafeBalance {
  safe: Address;
  balance: bigint | null;
}

export interface RetiredRewardSafeBalances {
  /** The garden's current Safe, which receives a move; null when the record names none. */
  current: Address | null;
  /** Each retired Safe the record names for the garden, oldest first. */
  safes: RetiredRewardSafeBalance[];
  decimals: number;
  isLoading: boolean;
  isError: boolean;
  refetch: () => Promise<unknown>;
}

/**
 * The USDC each of a garden's retired reward Safes still holds, read without a wallet. Reads
 * nothing when the garden has no retired Safe, no current Safe to move to, or the chain lists no
 * USDC.
 */
export function useRetiredRewardSafeBalances(input: {
  chainId: number;
  garden: Address | null | undefined;
  enabled?: boolean;
}): RetiredRewardSafeBalances {
  const { chainId, garden } = input;
  const retired = getGardenRetiredRewardSafes(chainId, garden);
  const current = getGardenRewardSafe(chainId, garden);
  const token = rewardUsdcToken(chainId);
  const enabled =
    (input.enabled ?? true) && retired.length > 0 && current !== null && token !== null;
  const query = useQuery({
    queryKey: commitmentPoolingKeys.retiredRewardSafeBalances(chainId, garden ?? ""),
    queryFn: () => {
      const chain = createRewardPayChain(chainId);
      return Promise.all(retired.map((row) => chain.balance(token?.address as Address, row.safe)));
    },
    enabled,
    staleTime: 0,
    refetchOnMount: "always",
    retry: false,
  });
  return {
    current: current?.safe ?? null,
    safes: retired.map((row, index) => ({
      safe: row.safe,
      balance: enabled && !query.isError ? (query.data?.[index] ?? null) : null,
    })),
    decimals: token?.decimals ?? 6,
    isLoading: enabled && query.isPending,
    isError: enabled && query.isError,
    refetch: query.refetch,
  };
}

/**
 * A steward moving one retired Safe's whole USDC balance to the garden's current Safe: where the
 * move stands, read afresh, and the steward's step towards it (the signer update if due, then
 * their approval or the move itself).
 */
export function useRewardSafeSweep(input: {
  chainId: number;
  garden: Address | null | undefined;
  /** The retired Safe being emptied. */
  safe: Address | null;
  enabled?: boolean;
}) {
  const { chainId, garden } = input;
  const queryClient = useQueryClient();
  const sender = useTransactionSender();
  const account = usePrimaryAddress();
  const isOnline = useOnlineStatus();
  const [isMoving, setIsMoving] = useState(false);
  const [step, setStep] = useState<RewardSafeSweepStep | null>(null);
  const retired =
    getGardenRetiredRewardSafes(chainId, garden).find(
      (row) => input.safe !== null && same(row.safe, input.safe)
    ) ?? null;
  const current = getGardenRewardSafe(chainId, garden);
  const token = rewardUsdcToken(chainId);
  const enabled = (input.enabled ?? true) && retired !== null && current !== null && token !== null;
  // Keyed on the reader too: the read says whether they wear the garden's steward hat.
  const queryKey = commitmentPoolingKeys.rewardSafeSweep(
    chainId,
    retired?.safe ?? "",
    account ?? ""
  );
  const read = useQuery({
    queryKey,
    queryFn: () =>
      readRewardSafeSweep({
        chain: createRewardPayChain(chainId),
        retired: retired as NonNullable<typeof retired>,
        destination: (current as NonNullable<typeof current>).safe,
        token: token?.address as Address,
        viewer: account ?? null,
      }),
    enabled,
    // Balances, approvals and the nonce change on chain without this app, so the move reads them
    // afresh whenever it opens.
    staleTime: 0,
    refetchOnMount: "always",
  });

  const move = async (intent: "approve" | "move"): Promise<RewardSafeSweepOutcome> => {
    const data = read.data;
    if (!retired || !current || !token || !data || data.status !== "ready" || read.isError) {
      return { status: "refused-before-asking", refusal: "unreadable" };
    }
    if (!sender || !account) return { status: "refused-before-asking", refusal: "not-a-steward" };
    setIsMoving(true);
    try {
      return await sendRewardSafeSweep({
        sender,
        chain: createRewardPayChain(chainId),
        chainId,
        retired,
        destination: current.safe,
        token: token.address as Address,
        account,
        expectedAmount: data.amount,
        expectedTransactionHash: data.transaction.hash,
        intent,
        onStep: setStep,
      });
    } finally {
      setIsMoving(false);
      setStep(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({
          queryKey: commitmentPoolingKeys.retiredRewardSafeBalances(chainId, garden ?? ""),
        }),
        queryClient.invalidateQueries({
          queryKey: commitmentPoolingKeys.rewardSafeBalance(chainId, current.safe, token.address),
        }),
      ]);
    }
  };

  return {
    /** The retired Safe being emptied; null when the record names no such Safe for the garden. */
    retired: retired?.safe ?? null,
    /** The garden's current Safe, which receives the balance. */
    destination: current?.safe ?? null,
    decimals: token?.decimals ?? 6,
    account: account ?? null,
    isOnline,
    /** Where the move stands, read afresh; null until it reads. */
    read: read.data ?? null,
    isReading: enabled && read.data === undefined && !read.isError,
    readFailed: read.isError,
    recheck: () => void read.refetch(),
    move,
    isMoving,
    step,
  };
}
