/**
 * useRewardSafeTopUp Hook (PRD-1696)
 *
 * Drives steward USDC top-ups to a garden's registered reward Safe on Arbitrum One:
 * reads Safe and wallet balances, enforces Arbitrum One network alignment, sends plain
 * ERC-20 `transfer`, retains submitted transaction hashes per `(chainId, garden, account)`
 * to prevent duplicate deposits, and refreshes balance and payment queries on confirmation.
 *
 * @module hooks/commitment-pooling/useRewardSafeTopUp
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAccount, useConfig } from "wagmi";
import { type FormatMessageFn, toastService } from "../../components/toast";
import { commitmentPoolingKeys } from "../../config/query-keys/commitment-pooling";
import { queryInvalidation } from "../../config/query-keys/invalidation";
import {
  checkRewardSafeTopUpStatus,
  createRewardSafeTopUpChain,
  REWARD_SAFE_TOP_UP_CHAIN_ID,
  type RewardSafeTopUpCheckOutcome,
  type RewardSafeTopUpTarget,
  type RewardSafeTopUpUnavailableReason,
  sendRewardSafeTopUp,
} from "../../modules/commitment-pooling/reward-safe-top-up";
import {
  clearPendingRewardSafeTopUpsForAccount,
  isRewardSafeTopUpPending,
  readPendingRewardSafeTopUp,
  type RewardSafeTopUpSendResult,
  type RewardSafeTopUpState,
  rewardSafeTopUpScopeKey,
  stateFromCheckOutcome,
  stateFromTopUpOutcome,
  topUpConfirmedToast,
  topUpUnconfirmedToast,
  writePendingRewardSafeTopUp,
} from "../../modules/commitment-pooling/reward-safe-top-up-state";
import { ensureWagmiWalletChain } from "../../modules/transactions/chain-guard";
import type { Address } from "../../types/domain";
import { formatErrorForToast, parseContractError } from "../../utils/errors/contract-errors";
import { useOnlineStatus } from "../app/useOnlineStatus";
import { usePrimaryAddress } from "../auth/usePrimaryAddress";
import { useUser } from "../auth/useUser";
import { useTransactionSender } from "../blockchain/useTransactionSender";
import { useRewardSafeBalance } from "./useRewardSafeBalance";

export interface UseRewardSafeTopUpInput {
  chainId: number;
  garden: Address | null | undefined;
  enabled?: boolean;
  /** Optional react-intl formatter for localized success and pending toasts. */
  formatMessage?: FormatMessageFn;
}

export interface RewardSafeTopUpController {
  target: RewardSafeTopUpTarget | null;
  unavailableReason: RewardSafeTopUpUnavailableReason | null;
  hasRegisteredSafe: boolean;
  account: Address | null;
  isOnline: boolean;
  safeBalance: bigint | null;
  safeBalanceLoading: boolean;
  safeBalanceFetching: boolean;
  safeBalanceError: boolean;
  refetchSafeBalance: () => Promise<unknown>;
  walletBalance: bigint | null;
  walletBalanceLoading: boolean;
  walletBalanceError: boolean;
  refetchWalletBalance: () => Promise<unknown>;
  walletChainId: number | null;
  isWrongNetwork: boolean;
  isSwitchingNetwork: boolean;
  switchToArbitrum: () => Promise<boolean>;
  txState: RewardSafeTopUpState;
  hasPendingSubmission: boolean;
  isSending: boolean;
  isCheckingStatus: boolean;
  canSend: boolean;
  sendTopUp: (amount: bigint) => Promise<RewardSafeTopUpSendResult>;
  checkStatus: () => Promise<RewardSafeTopUpCheckOutcome | null>;
  clearUnconfirmed: () => void;
  reset: () => void;
}

export function useRewardSafeTopUp(input: UseRewardSafeTopUpInput): RewardSafeTopUpController {
  const { chainId, garden, enabled = true, formatMessage } = input;
  const queryClient = useQueryClient();
  const config = useConfig();
  const isOnline = useOnlineStatus();
  const { authMode } = useUser();
  const account = (usePrimaryAddress() as Address | null) ?? null;
  const sender = useTransactionSender();
  const { chainId: connectedWalletChainId } = useAccount();

  const safeRead = useRewardSafeBalance({ chainId, garden, enabled });
  const { target, unavailableReason, hasRegisteredSafe } = safeRead;

  const walletBalanceEnabled = enabled && target !== null && account !== null;
  const walletBalanceQuery = useQuery({
    queryKey: commitmentPoolingKeys.rewardSafeWalletBalance(
      target?.chainId ?? chainId,
      account ?? "",
      target?.token.address ?? ""
    ),
    queryFn: () => {
      if (!target || !account) throw new Error("Connected wallet and registered Safe required");
      return createRewardSafeTopUpChain(target.chainId).balance(target.token.address, account);
    },
    enabled: walletBalanceEnabled,
    staleTime: 0,
    refetchOnMount: "always",
    retry: false,
  });

  const scopeKey = rewardSafeTopUpScopeKey(chainId, garden, account);
  const [txState, setTxStateRaw] = useState<RewardSafeTopUpState>(
    () => readPendingRewardSafeTopUp(scopeKey) ?? { status: "idle" }
  );
  const [isSwitchingNetwork, setIsSwitchingNetwork] = useState(false);
  const [isCheckingStatus, setIsCheckingStatus] = useState(false);
  const inFlightRef = useRef(false);
  const activeScopeRef = useRef<string | null>(scopeKey);
  const previousAccountRef = useRef<Address | null>(account);
  activeScopeRef.current = scopeKey;

  useEffect(() => {
    const previous = previousAccountRef.current;
    previousAccountRef.current = account;
    if (previous && (!account || previous.toLowerCase() !== account.toLowerCase())) {
      clearPendingRewardSafeTopUpsForAccount(previous);
    }
    setTxStateRaw(readPendingRewardSafeTopUp(scopeKey) ?? { status: "idle" });
  }, [account, scopeKey]);

  const setScopedState = useCallback((forScope: string | null, next: RewardSafeTopUpState) => {
    writePendingRewardSafeTopUp(forScope, next);
    if (activeScopeRef.current === forScope) setTxStateRaw(next);
  }, []);

  const walletChainId =
    authMode === "wallet" && typeof connectedWalletChainId === "number"
      ? connectedWalletChainId
      : null;
  const isWrongNetwork = walletChainId !== null && walletChainId !== REWARD_SAFE_TOP_UP_CHAIN_ID;

  const invalidateBalances = useCallback(
    async (confirmedTarget: RewardSafeTopUpTarget, senderAccount: Address) => {
      const { chainId: targetChain, safe, token } = confirmedTarget;
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: commitmentPoolingKeys.rewardSafeBalance(targetChain, safe, token.address),
        }),
        queryClient.invalidateQueries({
          queryKey: commitmentPoolingKeys.rewardSafeWalletBalance(
            targetChain,
            senderAccount,
            token.address
          ),
        }),
        queryClient.invalidateQueries({
          predicate: (query) =>
            Array.isArray(query.queryKey) &&
            query.queryKey[1] === "commitment-pooling" &&
            query.queryKey[2] === targetChain &&
            query.queryKey[3] === "reward-safe-payment",
        }),
        ...queryInvalidation
          .onTokenSent(senderAccount, targetChain)
          .map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      ]);
    },
    [queryClient]
  );

  const switchToArbitrum = useCallback(async (): Promise<boolean> => {
    setIsSwitchingNetwork(true);
    try {
      await ensureWagmiWalletChain(config, REWARD_SAFE_TOP_UP_CHAIN_ID, "write");
      return true;
    } catch (error) {
      toastService.error(formatErrorForToast(parseContractError(error)));
      return false;
    } finally {
      setIsSwitchingNetwork(false);
    }
  }, [config]);

  const hasPendingSubmission = isRewardSafeTopUpPending(txState);
  const isSending = txState.status === "waiting-wallet" || txState.status === "pending-tx";

  const sendTopUp = useCallback(
    async (amount: bigint): Promise<RewardSafeTopUpSendResult> => {
      const existing = isRewardSafeTopUpPending(txState)
        ? txState
        : readPendingRewardSafeTopUp(scopeKey);
      if (inFlightRef.current || existing) {
        const hash =
          existing && (existing.status === "pending-tx" || existing.status === "unconfirmed")
            ? existing.transactionHash
            : null;
        return { status: "already-pending", transactionHash: hash };
      }
      if (!target) return { status: "refused", reason: unavailableReason ?? "no-registered-safe" };
      if (!isOnline) return { status: "offline" };
      if (!sender || !account) return { status: "not-connected" };

      const sendScope = scopeKey;
      inFlightRef.current = true;
      setScopedState(sendScope, { status: "waiting-wallet", amount });

      try {
        const outcome = await sendRewardSafeTopUp({
          sender,
          chain: createRewardSafeTopUpChain(target.chainId),
          chainId: target.chainId,
          garden,
          account,
          amount,
          walletChainId,
          onStage: (stage) =>
            setScopedState(
              sendScope,
              stage.status === "waiting-wallet"
                ? { status: "waiting-wallet", amount }
                : { ...stage, amount }
            ),
        });

        setScopedState(sendScope, stateFromTopUpOutcome(amount, outcome));

        if (outcome.status === "confirmed") {
          toastService.success(topUpConfirmedToast(outcome.amount, outcome.target, formatMessage));
          await invalidateBalances(outcome.target, account);
        } else if (outcome.status === "unconfirmed") {
          toastService.info(topUpUnconfirmedToast(formatMessage));
        } else if (
          outcome.status === "wrong-network" ||
          outcome.status === "reverted" ||
          outcome.status === "failed" ||
          (outcome.status === "refused" && outcome.toast)
        ) {
          if (outcome.toast) toastService.error(outcome.toast);
        }

        return outcome;
      } finally {
        inFlightRef.current = false;
      }
    },
    [
      account,
      formatMessage,
      garden,
      invalidateBalances,
      isOnline,
      scopeKey,
      sender,
      setScopedState,
      target,
      txState,
      unavailableReason,
      walletChainId,
    ]
  );

  const checkStatus = useCallback(async (): Promise<RewardSafeTopUpCheckOutcome | null> => {
    if (
      !target ||
      !account ||
      (txState.status !== "unconfirmed" && txState.status !== "pending-tx") ||
      !txState.transactionHash
    ) {
      return null;
    }
    const checkScope = scopeKey;
    const current = txState;
    const transactionHash = txState.transactionHash;
    setIsCheckingStatus(true);
    try {
      const outcome = await checkRewardSafeTopUpStatus({
        chain: createRewardSafeTopUpChain(target.chainId),
        transactionHash,
        chainId: target.chainId,
      });
      setScopedState(checkScope, stateFromCheckOutcome(current, outcome));
      if (outcome.status === "confirmed") {
        toastService.success(topUpConfirmedToast(current.amount, target, formatMessage));
        await invalidateBalances(target, account);
      } else if (outcome.status === "reverted") {
        toastService.error(outcome.toast);
      }
      return outcome;
    } finally {
      setIsCheckingStatus(false);
    }
  }, [account, formatMessage, invalidateBalances, scopeKey, setScopedState, target, txState]);

  const clearUnconfirmed = useCallback(() => {
    if (inFlightRef.current) return;
    if (txState.status !== "unconfirmed" || txState.transactionHash !== null) return;
    setScopedState(scopeKey, { status: "idle" });
  }, [scopeKey, setScopedState, txState]);

  const reset = useCallback(() => {
    if (inFlightRef.current || isRewardSafeTopUpPending(txState)) return;
    setScopedState(scopeKey, { status: "idle" });
  }, [scopeKey, setScopedState, txState]);

  return {
    target,
    unavailableReason,
    hasRegisteredSafe,
    account,
    isOnline,
    safeBalance: safeRead.balance,
    safeBalanceLoading: safeRead.isLoading,
    safeBalanceFetching: safeRead.isFetching,
    safeBalanceError: safeRead.isError,
    refetchSafeBalance: safeRead.refetch,
    walletBalance:
      walletBalanceEnabled &&
      !walletBalanceQuery.isError &&
      typeof walletBalanceQuery.data === "bigint"
        ? walletBalanceQuery.data
        : null,
    walletBalanceLoading: walletBalanceEnabled && walletBalanceQuery.isPending,
    walletBalanceError: walletBalanceEnabled && walletBalanceQuery.isError,
    refetchWalletBalance: walletBalanceQuery.refetch,
    walletChainId,
    isWrongNetwork,
    isSwitchingNetwork,
    switchToArbitrum,
    txState,
    hasPendingSubmission,
    isSending,
    isCheckingStatus,
    canSend:
      hasRegisteredSafe &&
      Boolean(account && sender) &&
      isOnline &&
      !isWrongNetwork &&
      !hasPendingSubmission,
    sendTopUp,
    checkStatus,
    clearUnconfirmed,
    reset,
  };
}
