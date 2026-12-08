/**
 * State machine and session-scoped pending registry for garden reward Safe top-ups (PRD-1696).
 *
 * Keeps submitted transaction hashes keyed by `chainId:garden:account` across dialog close/reopen
 * within a session so a steward can check status without triggering a duplicate deposit.
 *
 * @module modules/commitment-pooling/reward-safe-top-up-state
 */

import { formatUnits, type Hex } from "viem";
import type { FormatMessageFn } from "../../components/toast";
import type { Address } from "../../types/domain";
import type {
  RewardSafeTopUpCheckOutcome,
  RewardSafeTopUpErrorToast,
  RewardSafeTopUpOutcome,
  RewardSafeTopUpTarget,
} from "./reward-safe-top-up-read";

export type RewardSafeTopUpState =
  | { status: "idle" }
  | { status: "waiting-wallet"; amount: bigint }
  | { status: "pending-tx"; amount: bigint; transactionHash: Hex; explorerUrl: string }
  | {
      status: "unconfirmed";
      amount: bigint;
      transactionHash: Hex | null;
      explorerUrl: string | null;
      awaiting?: "safe-signers";
      checkError?: RewardSafeTopUpErrorToast;
    }
  | { status: "confirmed"; amount: bigint; transactionHash: Hex; explorerUrl: string }
  | { status: "declined"; amount: bigint; title: string; message: string }
  | {
      status: "reverted";
      amount: bigint;
      transactionHash: Hex | null;
      explorerUrl: string | null;
      title: string;
      message: string;
    }
  | { status: "wrong-network"; amount: bigint; title: string; message: string }
  | { status: "failed"; amount: bigint; title: string; message: string };

export type RewardSafeTopUpSendResult =
  | RewardSafeTopUpOutcome
  | { status: "already-pending"; transactionHash: Hex | null }
  | { status: "not-connected" }
  | { status: "offline" };

export type PendingRewardSafeTopUp = Extract<
  RewardSafeTopUpState,
  { status: "waiting-wallet" | "pending-tx" | "unconfirmed" }
>;

const pendingByScope = new Map<string, PendingRewardSafeTopUp>();

export function rewardSafeTopUpScopeKey(
  chainId: number,
  garden: Address | null | undefined,
  account: Address | null | undefined
): string | null {
  if (!garden || !account) return null;
  return `${chainId}:${garden.toLowerCase()}:${account.toLowerCase()}`;
}

export function isRewardSafeTopUpPending(
  state: RewardSafeTopUpState
): state is PendingRewardSafeTopUp {
  return (
    state.status === "waiting-wallet" ||
    state.status === "pending-tx" ||
    state.status === "unconfirmed"
  );
}

export function readPendingRewardSafeTopUp(scopeKey: string | null): PendingRewardSafeTopUp | null {
  return scopeKey ? (pendingByScope.get(scopeKey) ?? null) : null;
}

export function writePendingRewardSafeTopUp(
  scopeKey: string | null,
  state: RewardSafeTopUpState
): void {
  if (!scopeKey) return;
  if (isRewardSafeTopUpPending(state)) {
    pendingByScope.set(scopeKey, state);
  } else {
    pendingByScope.delete(scopeKey);
  }
}

/** Clears session pending records; intended for deterministic test isolation. */
export function clearPendingRewardSafeTopUps(): void {
  pendingByScope.clear();
}

export function stateFromTopUpOutcome(
  amount: bigint,
  outcome: RewardSafeTopUpOutcome
): RewardSafeTopUpState {
  switch (outcome.status) {
    case "confirmed":
      return {
        status: "confirmed",
        amount: outcome.amount,
        transactionHash: outcome.transactionHash,
        explorerUrl: outcome.explorerUrl,
      };
    case "unconfirmed":
      return {
        status: "unconfirmed",
        amount: outcome.amount,
        transactionHash: outcome.transactionHash,
        explorerUrl: outcome.explorerUrl,
        awaiting: outcome.awaiting,
      };
    case "declined":
      return {
        status: "declined",
        amount,
        title: outcome.toast.title,
        message: outcome.toast.message,
      };
    case "wrong-network":
      return {
        status: "wrong-network",
        amount,
        title: outcome.toast.title,
        message: outcome.toast.message,
      };
    case "reverted":
      return {
        status: "reverted",
        amount,
        transactionHash: outcome.transactionHash,
        explorerUrl: outcome.explorerUrl,
        title: outcome.toast.title,
        message: outcome.toast.message,
      };
    case "refused":
      return { status: "idle" };
    case "failed":
      return {
        status: "failed",
        amount,
        title: outcome.toast.title,
        message: outcome.toast.message,
      };
  }
}

export function stateFromCheckOutcome(
  current: Extract<RewardSafeTopUpState, { status: "pending-tx" | "unconfirmed" }>,
  outcome: RewardSafeTopUpCheckOutcome
): RewardSafeTopUpState {
  const awaiting = current.status === "unconfirmed" ? current.awaiting : undefined;
  switch (outcome.status) {
    case "confirmed":
      return {
        status: "confirmed",
        amount: current.amount,
        transactionHash: outcome.transactionHash,
        explorerUrl: outcome.explorerUrl,
      };
    case "reverted":
      return {
        status: "reverted",
        amount: current.amount,
        transactionHash: outcome.transactionHash,
        explorerUrl: outcome.explorerUrl,
        title: outcome.toast.title,
        message: outcome.toast.message,
      };
    case "check-failed":
      return {
        status: "unconfirmed",
        amount: current.amount,
        transactionHash: outcome.transactionHash,
        explorerUrl: outcome.explorerUrl,
        awaiting,
        checkError: outcome.toast,
      };
    case "pending":
      return {
        status: "unconfirmed",
        amount: current.amount,
        transactionHash: outcome.transactionHash,
        explorerUrl: outcome.explorerUrl,
        awaiting,
      };
  }
}

export function topUpConfirmedToast(
  amount: bigint,
  target: RewardSafeTopUpTarget,
  formatMessage?: FormatMessageFn
): RewardSafeTopUpErrorToast {
  const formatted = formatUnits(amount, target.token.decimals);
  return {
    title: formatMessage
      ? formatMessage({
          id: "hub.garden.pool.topUp.toast.confirmedTitle",
          defaultMessage: "Reward Safe topped up",
        })
      : "Reward Safe topped up",
    message: formatMessage
      ? formatMessage(
          {
            id: "hub.garden.pool.topUp.toast.confirmedMessage",
            defaultMessage: "{amount} {symbol} deposited to the garden's reward Safe.",
          },
          { amount: formatted, symbol: target.token.symbol }
        )
      : `${formatted} ${target.token.symbol} deposited to the garden's reward Safe.`,
  };
}

export function topUpUnconfirmedToast(formatMessage?: FormatMessageFn): RewardSafeTopUpErrorToast {
  return {
    title: formatMessage
      ? formatMessage({
          id: "hub.garden.pool.topUp.toast.unconfirmedTitle",
          defaultMessage: "Top-up submitted, still confirming",
        })
      : "Top-up submitted, still confirming",
    message: formatMessage
      ? formatMessage({
          id: "hub.garden.pool.topUp.toast.unconfirmedMessage",
          defaultMessage: "Check transaction status before trying again.",
        })
      : "Check transaction status before trying again.",
  };
}
