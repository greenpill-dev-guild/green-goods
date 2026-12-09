/**
 * State machine and session-persisted pending registry for garden reward Safe top-ups (PRD-1696).
 *
 * Persists pending/unconfirmed top-up records in `sessionStorage` keyed by `chainId:garden:account`
 * so a page reload or dialog reopen restores an unconfirmed guard instead of allowing a duplicate
 * deposit.
 *
 * @module modules/commitment-pooling/reward-safe-top-up-state
 */

import { formatUnits, type Hex } from "viem";
import type { FormatMessageFn } from "../../components/toast";
import type { Address } from "../../types/domain";
import { getBlockExplorer } from "../../utils/blockchain/chain-registry";
import { logger } from "../app/logger";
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

export type RestoredPendingRewardSafeTopUp = Extract<
  RewardSafeTopUpState,
  { status: "unconfirmed" }
>;

export const REWARD_SAFE_TOP_UP_STORAGE_PREFIX = "green-goods:reward-safe-top-up:v1:";

interface PersistedPendingRewardSafeTopUp {
  scopeKey: string;
  status: PendingRewardSafeTopUp["status"];
  transactionHash: Hex | null;
  amount: string;
  timestamp: number;
  awaiting?: "safe-signers";
}

const PENDING_STATUSES = new Set<string>(["waiting-wallet", "pending-tx", "unconfirmed"]);

function getSessionStorage(): Storage | null {
  try {
    if (typeof window !== "undefined" && window.sessionStorage) return window.sessionStorage;
    return typeof sessionStorage !== "undefined" ? sessionStorage : null;
  } catch (error) {
    logger.warn("Reward Safe top-up sessionStorage unavailable", { error });
    return null;
  }
}

function isPersistedPendingRecord(
  value: unknown,
  expectedScopeKey: string
): value is PersistedPendingRewardSafeTopUp {
  if (!value || typeof value !== "object") return false;
  const record = value as Partial<PersistedPendingRewardSafeTopUp>;
  return (
    record.scopeKey === expectedScopeKey &&
    typeof record.status === "string" &&
    PENDING_STATUSES.has(record.status) &&
    (record.transactionHash === null ||
      (typeof record.transactionHash === "string" &&
        /^0x[0-9a-fA-F]+$/.test(record.transactionHash))) &&
    typeof record.amount === "string" &&
    /^[1-9]\d*$/.test(record.amount) &&
    typeof record.timestamp === "number" &&
    Number.isFinite(record.timestamp) &&
    record.timestamp > 0 &&
    (record.awaiting === undefined || record.awaiting === "safe-signers")
  );
}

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
  return PENDING_STATUSES.has(state.status);
}

/**
 * Restores a persisted pending top-up record from `sessionStorage` as `"unconfirmed"`.
 * Records with a hash restore with Check Status; records without a hash (interrupted at the
 * wallet prompt) restore without a hash so the steward can check wallet activity and clear it.
 */
export function readPendingRewardSafeTopUp(
  scopeKey: string | null
): RestoredPendingRewardSafeTopUp | null {
  if (!scopeKey) return null;
  const chainId = Number(scopeKey.slice(0, scopeKey.indexOf(":")));
  if (!Number.isInteger(chainId) || chainId <= 0) return null;

  const storage = getSessionStorage();
  if (!storage) {
    logger.warn("Reward Safe top-up sessionStorage unavailable; treating as no pending record");
    return null;
  }

  const key = `${REWARD_SAFE_TOP_UP_STORAGE_PREFIX}${scopeKey}`;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isPersistedPendingRecord(parsed, scopeKey)) {
      logger.warn("Ignoring invalid pending reward Safe top-up record in sessionStorage");
      storage.removeItem(key);
      return null;
    }
    const transactionHash = parsed.transactionHash;
    return {
      status: "unconfirmed",
      amount: BigInt(parsed.amount),
      transactionHash,
      explorerUrl: transactionHash ? `${getBlockExplorer(chainId)}/tx/${transactionHash}` : null,
      ...(parsed.awaiting ? { awaiting: parsed.awaiting } : {}),
    };
  } catch (error) {
    logger.warn("Ignoring unreadable or corrupt pending reward Safe top-up record", { error });
    try {
      storage.removeItem(key);
    } catch {
      // Best-effort cleanup when storage itself rejects writes.
    }
    return null;
  }
}

export function writePendingRewardSafeTopUp(
  scopeKey: string | null,
  state: RewardSafeTopUpState
): void {
  if (!scopeKey) return;
  const storage = getSessionStorage();
  if (!storage) {
    logger.warn("Reward Safe top-up sessionStorage unavailable; pending state not persisted");
    return;
  }

  const key = `${REWARD_SAFE_TOP_UP_STORAGE_PREFIX}${scopeKey}`;
  try {
    if (isRewardSafeTopUpPending(state)) {
      const record: PersistedPendingRewardSafeTopUp = {
        scopeKey,
        status: state.status,
        transactionHash: state.status === "waiting-wallet" ? null : state.transactionHash,
        amount: state.amount.toString(),
        timestamp: Date.now(),
        ...(state.status === "unconfirmed" && state.awaiting ? { awaiting: state.awaiting } : {}),
      };
      storage.setItem(key, JSON.stringify(record));
    } else {
      storage.removeItem(key);
    }
  } catch (error) {
    logger.warn("Failed to persist pending reward Safe top-up in sessionStorage", { error });
  }
}

function removeMatchingPendingKeys(match: (key: string) => boolean): void {
  const storage = getSessionStorage();
  if (!storage) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key && key.startsWith(REWARD_SAFE_TOP_UP_STORAGE_PREFIX) && match(key)) {
        keys.push(key);
      }
    }
    for (const key of keys) storage.removeItem(key);
  } catch (error) {
    logger.warn("Failed to clear pending reward Safe top-up records", { error });
  }
}

/** Clears all persisted pending reward Safe top-up records (sign-out, account switch, tests). */
export function clearPendingRewardSafeTopUps(): void {
  removeMatchingPendingKeys(() => true);
}

/** Clears persisted pending reward Safe top-up records belonging to a specific account. */
export function clearPendingRewardSafeTopUpsForAccount(account: Address | null | undefined): void {
  if (!account) return;
  const suffix = `:${account.toLowerCase()}`;
  removeMatchingPendingKeys((key) => key.endsWith(suffix));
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
    case "wrong-network":
    case "failed":
      return { status: outcome.status, amount, ...outcome.toast };
    case "reverted":
      return {
        status: "reverted",
        amount,
        transactionHash: outcome.transactionHash,
        explorerUrl: outcome.explorerUrl,
        ...outcome.toast,
      };
    case "refused":
      return { status: "idle" };
  }
}

export function stateFromCheckOutcome(
  current: Extract<RewardSafeTopUpState, { status: "pending-tx" | "unconfirmed" }>,
  outcome: RewardSafeTopUpCheckOutcome
): RewardSafeTopUpState {
  const awaiting = current.status === "unconfirmed" ? current.awaiting : undefined;
  const base = {
    amount: current.amount,
    transactionHash: outcome.transactionHash,
    explorerUrl: outcome.explorerUrl,
  };
  switch (outcome.status) {
    case "confirmed":
      return { status: "confirmed", ...base };
    case "reverted":
      return { status: "reverted", ...base, ...outcome.toast };
    case "check-failed":
      return { status: "unconfirmed", ...base, awaiting, checkError: outcome.toast };
    case "pending":
      return { status: "unconfirmed", ...base, awaiting };
  }
}

function localizedText(
  formatMessage: FormatMessageFn | undefined,
  id: string,
  defaultMessage: string,
  values?: Record<string, string>
): string {
  if (formatMessage) return formatMessage({ id, defaultMessage }, values);
  if (!values) return defaultMessage;
  return Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`{${key}}`, value),
    defaultMessage
  );
}

export function topUpConfirmedToast(
  amount: bigint,
  target: RewardSafeTopUpTarget,
  formatMessage?: FormatMessageFn
): RewardSafeTopUpErrorToast {
  const formatted = formatUnits(amount, target.token.decimals);
  return {
    title: localizedText(
      formatMessage,
      "hub.garden.pool.topUp.toast.confirmedTitle",
      "Reward Safe topped up"
    ),
    message: localizedText(
      formatMessage,
      "hub.garden.pool.topUp.toast.confirmedMessage",
      "{amount} {symbol} deposited to the garden's reward Safe.",
      { amount: formatted, symbol: target.token.symbol }
    ),
  };
}

export function topUpUnconfirmedToast(formatMessage?: FormatMessageFn): RewardSafeTopUpErrorToast {
  return {
    title: localizedText(
      formatMessage,
      "hub.garden.pool.topUp.toast.unconfirmedTitle",
      "Top-up submitted, still confirming"
    ),
    message: localizedText(
      formatMessage,
      "hub.garden.pool.topUp.toast.unconfirmedMessage",
      "Check transaction status before trying again."
    ),
  };
}
