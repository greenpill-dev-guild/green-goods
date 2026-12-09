/**
 * Transaction receipt wait
 *
 * @module modules/transactions/receipt-wait
 */

import type { Config } from "@wagmi/core";
import type { Hex, TransactionReceipt } from "viem";
import { waitForTransactionReceipt } from "viem/actions";
import {
  asReceiptWaitLimit,
  isReceiptWaitTimeout,
  ReceiptWaitLimitError,
  TransactionConfirmationPendingError,
  TransactionReplacementError,
  TransactionRevertedError,
  type TxResult,
} from "./types";

export interface ReceiptWait {
  hash: Hex;
  chainId?: number;
  /**
   * Milliseconds to wait; past it the wait rejects with viem's timeout error. Every wait names
   * its limit, usually `TX_RECEIPT_TIMEOUT_MS`: viem waits with no limit at all when given 0, and
   * a wait with none leaves the person watching a spinner that never ends (PRD-1551).
   */
  timeout: number;
  onReplaced?: (replacement: { reason: "cancelled" | "replaced" | "repriced" }) => void;
}

/**
 * Waits for a transaction's receipt and returns it, reverted or not.
 *
 * wagmi's `waitForTransactionReceipt` never returns a reverted receipt: it replays the
 * transaction as a call to read a reason and throws whatever that replay throws, which can be the
 * same RPC error a lost receipt raises. This runs viem's own wait on the wagmi config's client for
 * the chain, so a revert arrives as `status: "reverted"` for the caller to act on, and only a wait
 * that failed rejects.
 */
export function waitForReceipt(
  config: Config,
  { hash, chainId, timeout, onReplaced }: ReceiptWait
): Promise<TransactionReceipt> {
  return waitForTransactionReceipt(config.getClient({ chainId }), { hash, timeout, onReplaced });
}

/** A failed read after broadcast leaves the outcome unknown. A UserOperation has no transaction hash yet. */
export function pendingReceiptError(
  error: unknown,
  limitMs?: number,
  submission?: TxResult
): unknown {
  if (
    error instanceof ReceiptWaitLimitError ||
    error instanceof TransactionReplacementError ||
    error instanceof TransactionRevertedError
  ) {
    return error;
  }
  return isReceiptWaitTimeout(error)
    ? asReceiptWaitLimit(error, limitMs, submission?.hash)
    : new TransactionConfirmationPendingError(submission, { cause: error });
}
