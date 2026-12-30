/**
 * The queue's send record, for commitment acts
 *
 * A promise, a take-up, a proof, a work link and a confirmation each send one
 * call. Each send is recorded the way work and decisions record theirs
 * (`send-with-checkpoint`): an intent before the call can reach the network,
 * then its reference and transaction. A later run settles what is on record
 * instead of sending it again, and Discard reads the same record, so an act
 * whose transaction may still land is neither dropped nor repeated. Each send
 * holds its lock, and a lost one is offered again only as `send-guards` allows:
 * once no tab, account or bundler may still send it, and, for a transaction on
 * record, once another took its nonce. A Safe's id never shows that, so such
 * an act completes only when it lands.
 *
 * A creation differs in one way: the chain keeps one per request key, so its
 * executor asks for it there before settling the record (PRD-1796).
 *
 * @module modules/job-queue/commitment-send-record
 */

import type { Hex } from "viem";
import type { Job } from "../../types/job-queue";
import type { ContractCall, TransactionSender } from "../transactions/types";
import {
  type CheckpointedSend,
  sendWithCheckpoint,
  settleRecordedSend,
} from "../work/send-with-checkpoint";
import { retainedBatchBroadcast } from "../work/batch-send-reference";
import { StrandedSendReopened, settleStrandedCommitmentIntent } from "../work/stranded-intent";
import {
  AwaitingWorkConfirmation,
  forgetWorkBroadcast,
  retainedTransactionReplaced,
  retainedWorkBroadcast,
  retainedWorkBroadcastReference,
} from "../work/work-confirmation";
import type { CommitmentChainReads } from "./commitment-chain-reads";
import { createCommitmentLandedLookup } from "./commitment-landed-lookup";
import type {
  CommitmentExecutorStore,
  CommitmentQueueExecution,
  CommitmentQueueExecutorDeps,
} from "./job-executors";
import {
  isCreation,
  sendCheckpointOf,
  waitsForExplicitSend,
  withoutSubmission,
  writeSendCheckpoint,
} from "./queue-policy";
import {
  holdingSend,
  observeTransactionNonce,
  recordedTransactionSuperseded,
  sendMayStillLand,
} from "./send-guards";

/** A send on record waits for its confirmation; a reopened one waits for the person. */
export function waitingForRecordedSend(error: unknown): CommitmentQueueExecution | undefined {
  if (error instanceof AwaitingWorkConfirmation)
    return { status: "waiting", reason: "awaiting-confirmation" };
  if (error instanceof StrandedSendReopened)
    return { status: "waiting", reason: "send-intent-expired" };
  return undefined;
}

/** Drops an act's send record and the wait it caused, once nothing it sent can land. */
export async function clearActSendRecord(job: Job, store: CommitmentExecutorStore): Promise<void> {
  forgetWorkBroadcast(job.id);
  writeSendCheckpoint(job, undefined);
  const { waitingReason: _waitingReason, ...meta } = withoutSubmission(job.meta);
  job.meta = { ...meta, waitingForDependency: false };
  await store.updateJob(job);
}

/**
 * Whether a wallet's failed creation left nothing to look for: the wallet named no transaction or
 * bundle before it failed, or another transaction took the one it named. The wallet's own reason
 * is what the person can act on, so the creation fails with it and can be sent again at once
 * (the chain is asked for it first). A passkey names its operation before it can go out.
 */
function leftNothingToFind(job: Job, sender: TransactionSender): boolean {
  if (!isCreation(job.kind) || sender.authMode === "passkey") return false;
  const named = retainedWorkBroadcastReference(job.id) ?? retainedBatchBroadcast(job.id);
  return !named || retainedTransactionReplaced(job.id);
}

/**
 * Send one act through the queue's send record: an intent before the call can
 * reach the network, then its reference and transaction. The record goes on
 * the stored job, never the execution copy, so a reload keeps it and the act
 * is neither dropped nor sent twice while its answer is out.
 */
export async function sendRecordedAct(
  jobId: string,
  job: Job,
  call: ContractCall,
  sender: TransactionSender,
  store: CommitmentExecutorStore,
  /** Fresh action checks and the chain head to keep with the send intent. */
  chain?: Pick<CheckpointedSend, "readChainHead" | "headBeforeSend" | "beforeBroadcast">
): Promise<Hex> {
  const result = await holdingSend(jobId, () =>
    sendWithCheckpoint({
      sender,
      call,
      jobIds: [jobId],
      ...chain,
      record: async (next) => {
        writeSendCheckpoint(job, next(sendCheckpointOf(job) ?? {}));
        await store.updateJob(job);
      },
    })
  );
  switch (result.status) {
    case "sent":
      if (result.confirmation === "pending") throw new AwaitingWorkConfirmation(result.hash);
      forgetWorkBroadcast(jobId);
      return result.hash;
    case "reverted":
      // Mined and reverted: nothing landed, so the act may be sent again.
      await clearActSendRecord(job, store);
      throw result.error;
    case "not-sent":
      // Nothing reached the chain. A person who declined is not asked again
      // until they send it themselves: a background flush passes the act by.
      if (result.cancelled && waitsForExplicitSend(job.kind)) {
        job.meta = { ...job.meta, requiresExplicitSend: true };
        await store.updateJob(job);
      }
      throw result.error;
    case "may-have-sent":
      if (leftNothingToFind(job, sender)) {
        await clearActSendRecord(job, store);
        throw result.error;
      }
      throw new AwaitingWorkConfirmation(
        retainedWorkBroadcast(jobId) ?? sendCheckpointOf(job)?.transactionHash ?? "0x"
      );
  }
}

/**
 * Settle an act whose send is on record instead of sending it again: by its
 * receipt, its UserOperation, or, when the answer was lost, by what the chain
 * recorded once the stranded-intent window has passed. A transaction no
 * receipt answers completes when the act lands, and is offered again only once
 * another took its nonce, which a Safe's own id never shows.
 */
export async function settleActSend(
  jobId: string,
  job: Job,
  chainId: number,
  sender: TransactionSender,
  store: CommitmentExecutorStore,
  chainReads: CommitmentChainReads,
  deps: Pick<
    CommitmentQueueExecutorDeps,
    "reconcile" | "settleStrandedIntent" | "lookUpLanded" | "resolveWorkIdentity"
  >
): Promise<CommitmentQueueExecution> {
  const settleStranded =
    deps.settleStrandedIntent ??
    (async (stranded: Job, strandedChain: number, pendingHash: Hex) => {
      // Each pass while the network holds the transaction may keep its nonce.
      await observeTransactionNonce(stranded, chainReads, store);
      return settleStrandedCommitmentIntent(stranded, strandedChain, pendingHash, {
        lookUp:
          deps.lookUpLanded ??
          createCommitmentLandedLookup({
            readWorkLinkPayloadHash: chainReads.readWorkLinkPayloadHash,
            transactionMadeWorkLink: chainReads.transactionMadeWorkLink,
            transactionMadeClaim: chainReads.transactionMadeClaim,
            resolveWorkIdentity: deps.resolveWorkIdentity,
          }),
        stillSending: () => sendMayStillLand(stranded, chainReads),
        transactionSuperseded: () => recordedTransactionSuperseded(stranded, chainReads),
        chainHead: chainReads.readChainHead,
        persist: (updated) => store.updateJob(updated),
      });
    });
  // A bundle's lost answer is never settled by its absence: a wallet's own id may stand for a
  // Safe's proposal still collecting signatures. A creation in a passkey's bundle can be, since
  // the bundler answers for its operation and the chain for its request key.
  const byOperation = sendCheckpointOf(job)?.batchReference?.kind === "user-operation";
  const settleLostBundle = async (error: unknown): Promise<Hex> => {
    if (!(isCreation(job.kind) && byOperation && error instanceof AwaitingWorkConfirmation))
      throw error;
    return settleStranded(job, chainId, "0x");
  };
  try {
    const txHash = await settleRecordedSend({
      jobId,
      checkpoint: sendCheckpointOf(job),
      chainId,
      sender,
      reconcile: deps.reconcile,
      clear: () => clearActSendRecord(job, store),
      settleStranded: (pendingHash) => settleStranded(job, chainId, pendingHash),
      settleUnanswered: (transactionHash) => settleStranded(job, chainId, transactionHash),
    }).catch(settleLostBundle);
    forgetWorkBroadcast(jobId);
    return { status: "complete", txHash };
  } catch (error) {
    const waiting = waitingForRecordedSend(error);
    if (waiting) return waiting;
    throw error;
  }
}
