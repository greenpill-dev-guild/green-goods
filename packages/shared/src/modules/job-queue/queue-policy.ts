import type { Job, SendCheckpoint, WorkJobPayload } from "../../types/job-queue";
import {
  canonicalJobPayload,
  commitmentJobIdentity,
  isSameCreationPlacedAgain,
} from "../commitment-pooling/job-identity";

export const MAX_RETRIES = 5;
export const COMMITMENT_WAITING_REPROBE_MS = 30_000;
/** The error a `job:failed` event carries when the person discarded the job. */
export const JOB_DISCARDED = "discarded";

/** An unsent act whose fixed inputs were refused by the contract. */
export class ActRefusedByChain extends Error {
  constructor(refusal: Error) {
    super(refusal.message, { cause: refusal });
    this.name = "ActRefusedByChain";
  }
}

/** The press that started a queued job's Submit, when its build kept one (PRD-1601). */
export function attemptIdOf(job: Job): string | undefined {
  const attemptId = job.meta?.attemptId;
  return typeof attemptId === "string" ? attemptId : undefined;
}

export function createOfflineTxHash(jobId: string): `0x${string}` {
  const paddedId = jobId.replace(/-/g, "").substring(0, 56).padStart(56, "0");
  return `0xoffline_${paddedId}` as `0x${string}`;
}

export function isOfflineTxHash(txHash: string): boolean {
  return txHash.startsWith("0xoffline_");
}

export function isTerminallyFailedJob(job: Job): boolean {
  return !job.synced && job.attempts >= MAX_RETRIES;
}

export function matchingCommitmentJob(
  jobs: readonly Job[],
  kind: string,
  payload: unknown,
  chainId?: number
) {
  const identity = commitmentJobIdentity(kind, payload);
  if (!identity) return null;
  const job = jobs.find(
    (row) =>
      !isTerminallyFailedJob(row) &&
      (chainId === undefined || row.chainId === chainId) &&
      commitmentJobIdentity(row.kind, row.payload) === identity
  );
  if (!job) return null;
  const queued = payloadWithoutSendRecord(job);
  const same =
    canonicalJobPayload(queued) === canonicalJobPayload(payload) ||
    isSameCreationPlacedAgain(job.kind, queued, payload);
  return { job, same, identity };
}

/** Whether a failed attempt was the last: the job will not be tried again on its own. */
export function gaveUpAfter(error: string | undefined, job: Job | undefined): boolean {
  const reason = error ?? "";
  return (
    reason.startsWith("Max retries") ||
    reason.startsWith("identity_conflict:") ||
    reason.startsWith("unavailable:") ||
    (job ? isTerminallyFailedJob(job) : false)
  );
}

export function isWaitingReprobeThrottled(job: Job, now: number = Date.now()): boolean {
  return Boolean(
    job.meta?.waitingForDependency === true &&
      job.lastAttemptAt &&
      now - job.lastAttemptAt < COMMITMENT_WAITING_REPROBE_MS
  );
}

/**
 * Where each job kind keeps its send record, inside its payload. A work's record
 * shares its field with the uploads it saved, so that field is never removed. A
 * kind that starts recording its sends adds one line here, and every reader and
 * writer below follows.
 */
const SEND_RECORDS: Record<string, { field: string; keepsOtherState?: boolean }> = {
  work: { field: "uploadCheckpoint", keepsOtherState: true },
  approval: { field: "sendCheckpoint" },
  // Commitment acts. A creation is asked for on the chain by its request key before this record
  // is settled, and keeps `submittedTxHash` beside it once its transaction is known.
  commitment: { field: "sendCheckpoint" },
  commitmentSeries: { field: "sendCheckpoint" },
  claim: { field: "sendCheckpoint" },
  evidence: { field: "sendCheckpoint" },
  workLink: { field: "sendCheckpoint" },
  confirmation: { field: "sendCheckpoint" },
};

/**
 * Whether the tap that finds a lost send never landed also sends it again.
 * Work and decisions do, since their button says Send. A commitment act's says
 * Check Again, so the act only reopens, and the person reads why before sending.
 */
export function sendsOnReopen(kind: string): boolean {
  return kind === "work" || kind === "approval";
}

/** A promise or a series being made. The chain keeps one per request key, so it is asked first. */
export function isCreation(kind: string): boolean {
  return kind === "commitment" || kind === "commitmentSeries";
}

/** What a creation is admitted with: every send of it, from its first, leaves a record. */
export function admissionMeta(kind: string): Record<string, unknown> {
  return isCreation(kind) ? { recordsSends: true } : {};
}

/** A creation's meta without the transaction it was submitted with, once that can never land. */
export function withoutSubmission(meta: Job["meta"]): Record<string, unknown> {
  const { submittedTxHash: _hash, submittedTxNonce: _nonce, ...rest } = meta ?? {};
  return rest;
}

/**
 * Whether a creation was queued before its sends were recorded. Having no record proves nothing
 * about one of these: an earlier version may have sent it and lost the answer.
 */
export function mayHaveUnrecordedSend(job: Pick<Job, "kind" | "meta">): boolean {
  return isCreation(job.kind) && job.meta?.recordsSends !== true;
}

/**
 * Whether a commitment act that was declined, or lost and then reopened, waits for the person's own
 * tap. A creation does not: it is tried again on the queue's usual timing.
 */
export function waitsForExplicitSend(kind: string): boolean {
  return !isCreation(kind);
}

/**
 * A job's payload without its send record. The record is the queue's, not the
 * act's: two records of the same act compare equal whether or not one of them
 * has been sent.
 */
export function payloadWithoutSendRecord(job: Pick<Job, "kind" | "payload">): unknown {
  const record = SEND_RECORDS[job.kind];
  if (!record || !job.payload || typeof job.payload !== "object") return job.payload;
  const { [record.field]: _sent, ...rest } = job.payload as Record<string, unknown>;
  return rest;
}

/** What a job recorded about reaching the network while it was sent. */
export function sendCheckpointOf(job: Pick<Job, "kind" | "payload">): SendCheckpoint | undefined {
  const record = SEND_RECORDS[job.kind];
  if (!record) return undefined;
  return (job.payload as Record<string, SendCheckpoint | undefined>)[record.field];
}

/** Whether a job's send may already be on-chain, so it is confirmed and never sent again. */
export function hasRecordedSend(job: Pick<Job, "kind" | "payload">): boolean {
  const sent = sendCheckpointOf(job);
  return Boolean(
    sent?.batchReference || sent?.broadcast || sent?.transactionHash || sent?.broadcastPending
  );
}

/**
 * What a send on record waits for besides its receipt: a Safe's signers, when the wallet answered
 * with a Safe proposal (PRD-1564). A screen that shows the job says so in place of still
 * confirming; the queue settles the send the same way either way.
 */
export function recordedSendAwaiting(
  job: Pick<Job, "kind" | "payload">
): SendCheckpoint["awaiting"] | undefined {
  return hasRecordedSend(job) ? sendCheckpointOf(job)?.awaiting : undefined;
}

/** A confirmed revert permits a fresh Work send. A missing receipt does not. */
export function hasRevertedWorkSend(job: Pick<Job, "kind" | "payload" | "meta">): boolean {
  return (
    job.kind === "work" &&
    Boolean(
      job.meta?.workTransactionReverted ||
        (job.payload as WorkJobPayload).uploadCheckpoint?.transactionReverted
    )
  );
}

/** Replace a job's send record, or clear it, keeping whatever else shares its field. */
export function writeSendCheckpoint(job: Job, send: SendCheckpoint | undefined): void {
  const record = SEND_RECORDS[job.kind];
  if (!record) return;
  const payload = job.payload as Record<string, unknown>;
  const {
    broadcast: _broadcast,
    batchReference: _batchReference,
    broadcastPending: _pending,
    broadcastPendingAt: _pendingAt,
    intentBlock: _block,
    intentChainTime: _chainTime,
    idleBlock: _idleBlock,
    transactionNonce: _nonce,
    // A floor an earlier build kept in place of the transaction's own nonce.
    intentNonce: _legacyNonce,
    transactionHash: _hash,
    transactionReplaced: _replaced,
    awaiting: _awaiting,
    ...rest
  } = (payload[record.field] ?? {}) as Record<string, unknown>;
  if (!send && (!record.keepsOtherState || payload[record.field] === undefined)) {
    delete payload[record.field];
    return;
  }
  payload[record.field] = record.keepsOtherState
    ? { submittedAt: new Date().toISOString(), files: {}, ...rest, ...send }
    : { ...rest, ...send };
}
