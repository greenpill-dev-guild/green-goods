import { BaseError, HttpRequestError, RpcRequestError, toEventSelector, type Hex } from "viem";
import type { UserOperationReceipt } from "viem/account-abstraction";
import type { Address } from "../../types/domain";
import { hasNetworkRefusal } from "../../utils/errors/network-refusal";
import {
  TransactionConfirmationPendingError,
  TransactionRevertedError,
  TransactionReplacementError,
  type BroadcastReference,
  type ContractCall,
  type TransactionSendOptions,
  type BroadcastConfirmation,
  type TransactionSender,
  type TxResult,
} from "./types";

/** Checkpoint a signed/accepted reference before a receipt wait can lose its response. */
export async function sendCheckpointedCall(
  sender: TransactionSender,
  call: ContractCall,
  checkpoint: (result: TxResult) => void | Promise<void>,
  clear: (result: TxResult) => void | Promise<void>,
  options: TransactionSendOptions = {}
): Promise<TxResult> {
  let pending: TxResult | undefined;
  let beforeCheckpointFailed = false;
  let accepted = false;
  const record = async (reference: BroadcastReference) => {
    pending = {
      hash: reference.hash,
      sponsored: sender.supportsSponsorship,
      confirmation: "pending",
      broadcastReference: {
        ...reference,
        chainId: reference.chainId ?? call.chainId,
        ...(reference.kind === "transaction" ? { account: reference.account ?? call.account } : {}),
      },
    };
    await checkpoint(pending);
  };
  try {
    const result = await sender.sendContractCall(call, {
      ...options,
      onBeforeBroadcast: async (reference) => {
        try {
          if (reference) await record(reference);
          await options.onBeforeBroadcast?.(reference);
          await options.assertOwnership?.();
        } catch (error) {
          beforeCheckpointFailed = true;
          throw error;
        }
      },
      onBroadcastReference: async (reference) => {
        accepted = true;
        await record(reference);
        await options.onBroadcastReference?.(reference);
      },
    });
    return { ...result, ...(pending ? { broadcastReference: pending.broadcastReference } : {}) };
  } catch (error) {
    if (!pending) throw error;
    if (
      beforeCheckpointFailed ||
      (!accepted &&
        pending.broadcastReference?.kind === "user-operation" &&
        !(error instanceof TransactionConfirmationPendingError) &&
        refusedByBundler(error)) ||
      error instanceof TransactionRevertedError ||
      error instanceof TransactionReplacementError
    ) {
      await clear(pending);
      throw error;
    }
    // A submitted reference plus a failed RPC response says nothing about execution.
    return pending;
  }
}

/** For a caller that acts on a landed send: a result with no receipt says nothing about execution. */
export function requireConfirmed(result: TxResult): TxResult {
  if (result.confirmation === "pending") throw new TransactionConfirmationPendingError(result);
  return result;
}

/** An opaque wallet proposal is not an execution transaction hash. */
export function isCanonicalTransactionHash(hash: string): hash is Hex {
  return /^0x[a-fA-F0-9]{64}$/.test(hash);
}

/** Read an existing submission; an unavailable read never authorizes another send. */
export async function reconcileTransaction(
  sender: TransactionSender,
  submission: TxResult,
  readReceipt: (
    hash: Hex,
    onReplaced: (replacement: { reason: "cancelled" | "replaced" | "repriced" }) => void
  ) => Promise<{ status: "success" | "reverted"; transactionHash: Hex }>
): Promise<BroadcastConfirmation> {
  try {
    const reference =
      submission.broadcastReference ??
      ({
        kind: "transaction",
        hash: submission.hash,
      } as const);
    const outcome = await sender.reconcileBroadcast?.(reference);
    if (outcome && outcome.status !== "unresolved") return outcome;
    if (reference.kind === "user-operation" || !isCanonicalTransactionHash(submission.hash))
      return { status: "unresolved" };
    let invalidReplacement = false;
    const receipt = await readReceipt(submission.hash, ({ reason }) => {
      if (reason !== "repriced") invalidReplacement = true;
    });
    if (invalidReplacement) return { status: "reverted" };
    return receipt.status === "success"
      ? { status: "confirmed", transactionHash: receipt.transactionHash }
      : { status: "reverted" };
  } catch {
    return { status: "unresolved" };
  }
}

/**
 * How long to look for a signed operation's receipt when the bundler never answered the send. The
 * send request has already used its own timeout by then, and an accepted one lands within seconds.
 */
export const UNANSWERED_SEND_WAIT_MS = 30_000;

/** A request the gateway could not read, or would not serve for its rate limit: never passed on. */
const TURNED_AWAY_CODES: ReadonlySet<number> = new Set([-32700, -32600, -32601, -32005, 429]);

/**
 * Whether the bundler's answer to a signed operation says it did not take it: one of its own
 * rejections, or its gateway turning the request away (HTTP 4xx; 408 is a timeout, not an answer).
 * viem reads an HTTP error with a JSON-RPC body as that JSON-RPC error, without its status.
 * After signing, any other failure leaves open that the operation went out.
 */
export function refusedByBundler(error: unknown): boolean {
  if (hasNetworkRefusal(error)) return true;
  const answer =
    error instanceof BaseError
      ? error.walk((cause) => cause instanceof HttpRequestError || cause instanceof RpcRequestError)
      : null;
  if (answer instanceof RpcRequestError) return TURNED_AWAY_CODES.has(answer.code);
  const status = answer instanceof HttpRequestError ? answer.status : undefined;
  return status !== undefined && status >= 400 && status < 500 && status !== 408;
}

/** An operation the bundler never answered for: unconfirmed, under the hash it was signed with. */
export function unansweredSend(
  reference: BroadcastReference,
  cause: unknown
): TransactionConfirmationPendingError {
  return new TransactionConfirmationPendingError(
    {
      hash: reference.hash,
      sponsored: true,
      confirmation: "pending",
      broadcastReference: reference,
    },
    { cause }
  );
}

function kernelCallFailed(
  logs: readonly { address: Address; topics: readonly Hex[] }[],
  account: Address
): boolean {
  if (!Array.isArray(logs)) throw new Error("UserOperation receipt is missing scoped logs");
  const tryFailure = toEventSelector("TryExecuteUnsuccessful(uint256,bytes)").toLowerCase();
  // These are the operation's own logs. The nested execution receipt also contains other UserOperations.
  return logs.some(
    (log) =>
      log.address.toLowerCase() === account.toLowerCase() &&
      log.topics[0]?.toLowerCase() === tryFailure
  );
}

/** Whether a UserOperation's receipt is for this operation, sent by this account. */
export function isReceiptOf(receipt: UserOperationReceipt, hash: Hex, account: Address): boolean {
  return (
    receipt.userOpHash.toLowerCase() === hash.toLowerCase() &&
    receipt.sender.toLowerCase() === account.toLowerCase()
  );
}

/** Whether the operation did what it asked: its transaction can succeed when it did not. */
export function operationSucceeded(receipt: UserOperationReceipt, account: Address): boolean {
  return (
    receipt.success === true &&
    receipt.receipt.status === "success" &&
    !kernelCallFailed(receipt.logs, account)
  );
}
