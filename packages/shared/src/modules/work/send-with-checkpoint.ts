/**
 * Sending one call while recording how far it got
 *
 * A queued send must never go out twice. So the job records an intent just
 * before the call can reach the network, then the broadcast's reference, then
 * its transaction, and what a failure means depends on how far that got: before
 * the intent nothing was sent, and after it only a refusal proves nothing was.
 *
 * This is the one place that protocol lives. The work executor, the decision
 * executor and Upload all each bring their own `record`, and each decides what
 * a revert or a declined prompt means for its jobs. A new job kind that sends a
 * call joins by doing the same.
 *
 * @module modules/work/send-with-checkpoint
 */

import type { Hex } from "viem";
import type { BatchReference } from "../transactions/batch-types";
import { rememberBatchBroadcast, retainedBatchBroadcast } from "./batch-send-reference";
import type { SendCheckpoint } from "../../types/job-queue";
import { logger } from "../app/logger";
import { intentHead } from "../job-queue/send-chain-reads";
import {
  type BroadcastReference,
  type ContractCall,
  TransactionReplacementError,
  TransactionRevertedError,
  type TransactionSender,
  type TxResult,
} from "../transactions/types";
import { classifySendFailure } from "./send-outcome";
import {
  AwaitingWorkConfirmation,
  forgetWorkBroadcast,
  reconcileWorkTransaction,
  rememberTransactionReplaced,
  rememberWorkBroadcast,
  retainedWorkBroadcastReference,
} from "./work-confirmation";

/** Applies a change to the send record of every job the call carries, and persists it. */
type RecordSend = (next: (current: SendCheckpoint) => SendCheckpoint | undefined) => Promise<void>;

export interface CheckpointedSend {
  sender: TransactionSender;
  call: ContractCall;
  /** Every job this call carries: an acknowledged broadcast is remembered under each. */
  jobIds: readonly string[];
  /** Must reject when a write fails: nothing may be sent without its intent on record. */
  record: RecordSend;
  /**
   * The chain's head, kept with the intent: read at the last point before the
   * send can reach the network, so a prompt left open never ages it.
   */
  readChainHead?: () => Promise<{ number: bigint; timestamp: number }>;
  /** A head read before the send, kept when the one at the intent cannot be read. */
  headBeforeSend?: Pick<SendCheckpoint, "intentBlock" | "intentChainTime">;
  assertOwnership?: () => void | Promise<void>;
  /** Revalidate action eligibility after a prompt, before the send intent can be recorded. */
  beforeBroadcast?: () => Promise<void>;
  /**
   * How long the sender waits for the receipt (`TransactionSendOptions.receiptWaitLimitMs`).
   * Past it the send is `may-have-sent`, its error a `ReceiptWaitLimitError`.
   */
  receiptWaitLimitMs?: number;
  now?: () => number;
}

export type CheckpointedSendResult =
  | {
      status: "sent";
      hash: Hex;
      confirmation?: TxResult["confirmation"];
      awaiting?: TxResult["awaiting"];
    }
  /** Mined and reverted. The record is left alone: what a revert means is the caller's call. */
  | { status: "reverted"; error: TransactionRevertedError }
  /** Nothing reached the network, and the intent is cleared so the job may be sent again. */
  | { status: "not-sent"; cancelled: boolean; error: unknown }
  /** The answer was lost. The record is kept, so the send is confirmed and never repeated. */
  | { status: "may-have-sent"; error: unknown };

/**
 * Notes on the record what a sent call waits for, such as a Safe's signers, so a screen can say so
 * after this send ends (PRD-1564). Its broadcast is already on record, which is all that keeps it
 * from going out twice, so a write that fails here is logged and the send stays sent.
 */
async function recordAwaiting(
  write: RecordSend,
  jobIds: readonly string[],
  awaiting: NonNullable<TxResult["awaiting"]>
): Promise<void> {
  try {
    await write((current) => ({ ...current, awaiting }));
  } catch (error) {
    logger.warn("[SendCheckpoint] Could not note what a sent call waits for", {
      jobIds,
      awaiting,
      error,
    });
  }
}

export async function sendWithCheckpoint({
  sender,
  call,
  jobIds,
  record,
  readChainHead,
  headBeforeSend,
  assertOwnership,
  beforeBroadcast,
  receiptWaitLimitMs,
  now = Date.now,
}: CheckpointedSend): Promise<CheckpointedSendResult> {
  let intentAttempted = false;
  let intentRecorded = false;
  let broadcastKnown = false;
  let transactionRecorded = false;
  let carriedByOperation = false;
  // The chain's head is read once, at the last point before the send can reach
  // the network: after a passkey's prompt, so a prompt left open never ages it.
  // Every record carries it, even the hash a sender only returns.
  let head: Pick<SendCheckpoint, "intentBlock" | "intentChainTime"> | undefined;
  let headRead = false;
  const readHead = async () => {
    if (headRead) return;
    headRead = true;
    head = (await intentHead(readChainHead)) ?? headBeforeSend;
  };
  const write: RecordSend = (next) =>
    record((current) => {
      const send = next(current);
      return send && head ? { ...send, ...head } : send;
    });

  // Every reference is kept in memory before it is written, so a failed write
  // never turns a retry into a second send.
  const onBroadcastReference = async (reference: BroadcastReference) => {
    broadcastKnown = true;
    carriedByOperation ||= reference.kind === "user-operation";
    transactionRecorded ||= reference.kind === "transaction";
    for (const id of jobIds) rememberWorkBroadcast(id, reference);
    await write((current) => ({
      ...current,
      broadcast: reference,
      broadcastPending: false,
      ...(reference.kind === "transaction" ? { transactionHash: reference.hash } : {}),
    }));
  };
  const onBroadcast = async (hash: Hex) => {
    // A UserOperation keeps its own reference; anything else is this transaction.
    if (!carriedByOperation) return onBroadcastReference({ kind: "transaction", hash });
    broadcastKnown = true;
    transactionRecorded = true;
    await write((current) => ({ ...current, transactionHash: hash, broadcastPending: false }));
  };

  try {
    const result = await sender.sendContractCall(call, {
      ...(assertOwnership ? { assertOwnership } : {}),
      ...(receiptWaitLimitMs ? { receiptWaitLimitMs } : {}),
      onBeforeBroadcast: async (reference) => {
        await assertOwnership?.();
        await beforeBroadcast?.();
        carriedByOperation ||= reference?.kind === "user-operation";
        await readHead();
        const at = new Date(now()).toISOString();
        intentAttempted = true;
        await write(() => ({
          broadcastPending: true,
          broadcastPendingAt: at,
          ...(reference ? { broadcast: reference } : {}),
        }));
        // A session may change during the chain read or a checkpoint write.
        // Until this check passes, the sender has not been released to broadcast.
        await assertOwnership?.();
        intentRecorded = true;
      },
      onBatchReference: async (reference: BatchReference) => {
        broadcastKnown = true;
        for (const id of jobIds) rememberBatchBroadcast(id, reference);
        await write((current) => ({
          ...current,
          batchReference: reference,
          broadcastPending: true,
        }));
      },
      onBroadcastReference,
      onBroadcast,
    });
    // Older and custom senders only expose the hash on return. Nothing marked the
    // point before it went out, and a head read now could follow its own block,
    // so only the head read before the send is kept.
    if (!transactionRecorded) {
      if (!headRead) {
        headRead = true;
        head = headBeforeSend;
      }
      await onBroadcast(result.hash);
    }
    if (result.awaiting) await recordAwaiting(write, jobIds, result.awaiting);
    return {
      status: "sent",
      hash: result.hash,
      confirmation: result.confirmation,
      ...(result.awaiting ? { awaiting: result.awaiting } : {}),
    };
  } catch (error) {
    if (error instanceof TransactionRevertedError) return { status: "reverted", error };
    if (error instanceof TransactionReplacementError && error.code === "transaction_cancelled") {
      // The wallet confirmed replacement by a cancellation transaction. The
      // original call cannot be included, so its checkpoint may be retried.
      await write(() => undefined);
      for (const id of jobIds) forgetWorkBroadcast(id);
      return { status: "not-sent", cancelled: true, error };
    }
    if (error instanceof TransactionReplacementError && error.code === "transaction_replaced") {
      // Another call took this transaction's place, so it can never be
      // included. Whether that call did the same thing is unknown until the
      // caller inspects what landed, so the record stays and says so. The mark
      // is remembered first: storage that refuses it only loses it on reload.
      for (const id of jobIds) rememberTransactionReplaced(id);
      try {
        await write((current) => ({ ...current, transactionReplaced: true }));
      } catch (markError) {
        logger.warn("[SendCheckpoint] Could not mark a replaced transaction", {
          jobIds,
          error: markError,
        });
      }
      return { status: "may-have-sent", error };
    }
    const failure = classifySendFailure(error, { intentRecorded, broadcastKnown });
    if (failure.kind === "may-have-sent") return { status: "may-have-sent", error };
    // Cleared even when the intent only half landed: a call that carries several
    // jobs may have written some of them before one write failed.
    if (intentAttempted) await write(() => undefined);
    for (const id of jobIds) forgetWorkBroadcast(id);
    return { status: "not-sent", cancelled: failure.cancelled, error };
  }
}

/**
 * Settle a send already on record instead of sending it again: a transaction by
 * its receipt, a UserOperation through the sender's own reconcile, and an
 * intent no receipt can answer through the caller's `settleStranded`. A revert
 * clears the record through `clear`, so the call may be sent again; a send
 * still on its way throws `AwaitingWorkConfirmation`. A transaction no receipt
 * answers is waited on, unless the caller settles it by `settleUnanswered`.
 */
export async function settleRecordedSend(input: {
  jobId: string;
  checkpoint: SendCheckpoint | undefined;
  chainId: number;
  sender: TransactionSender;
  reconcile?: typeof reconcileWorkTransaction;
  /** Removes the record from the job and persists it. */
  clear: () => Promise<void>;
  /** The transaction that landed, or a waiting or reopened error. */
  settleStranded: (pendingHash: Hex) => Promise<Hex>;
  /**
   * The transaction that landed, for a transaction no receipt answers (a
   * Safe's own id never produces one), or a waiting error. Absence alone must
   * never reopen the send, since the Safe may still be collecting signatures:
   * only proof the transaction can never be included may.
   */
  settleUnanswered?: (transactionHash: Hex) => Promise<Hex>;
}): Promise<Hex> {
  const { checkpoint, jobId } = input;
  const batch = checkpoint?.batchReference ?? retainedBatchBroadcast(jobId);
  if (batch) {
    if (batch.chainId !== input.chainId) throw new Error("batch-reference-scope-mismatch");
    const outcome = await input.sender.reconcileBatch?.(batch);
    if (
      outcome?.status === "confirmed" &&
      outcome.receipts.length === 1 &&
      outcome.receipts[0].status === "success"
    )
      return outcome.receipts[0].transactionHash;
    if (outcome?.status === "reverted") {
      forgetWorkBroadcast(jobId);
      await input.clear();
      throw new TransactionRevertedError(outcome.receipts[0]?.transactionHash ?? "0x");
    }
    // An expired wallet ID or multiple candidate receipts must never fall through to absence-based reopening.
    throw new AwaitingWorkConfirmation(outcome?.receipts[0]?.transactionHash ?? "0x");
  }
  const broadcast = checkpoint?.broadcast ?? retainedWorkBroadcastReference(jobId);
  let transactionHash =
    checkpoint?.transactionHash ?? (broadcast?.kind === "transaction" ? broadcast.hash : undefined);
  let state: "confirmed" | "reverted" | "unresolved" = "unresolved";
  if (broadcast?.kind === "user-operation" && !transactionHash) {
    const result = await input.sender.reconcileBroadcast?.(broadcast);
    state = result?.status ?? "unresolved";
    if (result?.status === "confirmed") transactionHash = result.transactionHash;
  } else if (transactionHash) {
    state = await (input.reconcile ?? reconcileWorkTransaction)(transactionHash, input.chainId);
  }
  if (state === "confirmed") return transactionHash!;
  if (state === "reverted") {
    // Nothing was recorded on chain, so the call may be sent again.
    const revertedHash = transactionHash ?? broadcast?.hash ?? "0x";
    forgetWorkBroadcast(jobId);
    await input.clear();
    throw new TransactionRevertedError(revertedHash);
  }
  if (transactionHash) {
    // A transaction hash may be a Safe transaction still collecting signatures.
    if (!input.settleUnanswered) throw new AwaitingWorkConfirmation(transactionHash);
    return input.settleUnanswered(transactionHash);
  }
  return input.settleStranded(broadcast?.hash ?? "0x");
}
