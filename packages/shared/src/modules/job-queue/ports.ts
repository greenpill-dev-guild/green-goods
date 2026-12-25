import type { Address } from "../../types/domain";
import type {
  Job,
  JobKindMap,
  QueueEvent,
  QueueStats,
  WorkJobPayload,
} from "../../types/job-queue";
import type { BatchBudget } from "../transactions/batch-types";
import type { LiveSendStageReport } from "../transactions/send-stage";
import type { TransactionSender } from "../transactions/types";

/**
 * Where one send stands while the person who asked for it watches, in the shared stage model:
 * the wallet is being asked, or the send is broadcast and the network is confirming it.
 */
export type JobSendPhase = LiveSendStageReport;

export interface ProcessJobContext {
  transactionSender: TransactionSender | null;
  assertOwnership?: () => void | Promise<void>;
  /**
   * The person asked for this send (Submit, Upload now, Retry). Only an explicit
   * send processes a job whose earlier prompt was declined, and it skips the
   * retry backoff: nothing is hammering the network when someone taps.
   */
  explicit?: boolean;
  /** The scope already held by this take-up tap and checked by its assertOwnership. */
  takeUpScope?: string;
  /**
   * Told when the wallet is asked and when the send is broadcast, as the queue's
   * `job:stage` event tells every screen. Report-only: it is never stored, never
   * awaited, and a throw inside it never reaches the send.
   */
  onPhase?: (phase: JobSendPhase) => void;
}

export interface ProcessJobResult {
  success: boolean;
  txHash?: string;
  /** Entity recovered on chain, before it is necessarily visible in the index. */
  entityId?: bigint;
  error?: string;
  skipped?: boolean;
  /** What the job would do was already done elsewhere, so the queue cleared it unsent. */
  alreadyDone?: boolean;
}

export interface FlushContext extends ProcessJobContext {
  userAddress: string;
  /** Send only these job kinds; every kind when omitted. */
  kinds?: readonly string[];
  /**
   * The ceilings a job and the one waiting on it in this pass go out under as
   * one atomic request, when the sender sends them that way (Add and Send's
   * proof and send). Null, or absent, sends them one after the other.
   */
  sendsWith?: (lead: Job, follower: Job) => Promise<BatchBudget | null>;
}

export interface AddJobOptions {
  /**
   * False suppresses this admission's wake while a foreground tap owns the send.
   * Call `requestSync` to hand queued work back to the automatic flush.
   */
  wake?: boolean;
}

export interface FlushResult {
  processed: number;
  failed: number;
  skipped: number;
}

export interface JobQueueEventMap {
  "job:added": { jobId: string; job: Job };
  "job:processing": { jobId: string; job: Job };
  "job:completed": { jobId: string; job: Job; txHash: string };
  "job:failed": { jobId: string; job: Job; error: string };
  /**
   * Where a send of this job stands while it runs, for any screen that shows the job, however
   * the send was started (PRD-1552). Null once that send stopped; the other events say how.
   */
  "job:stage": { jobId: string; job: Job; stage: JobSendPhase["stage"] | null };
  "queue:sync-requested": undefined;
  "queue:sync-completed": { result: FlushResult };
  "offline:status-changed": { isOnline: boolean };
  "background:sync-requested": { source: "service-worker"; timestamp: number };
}

export type JobQueueEventType = keyof JobQueueEventMap;

export interface JobQueueEvents {
  emit<T extends JobQueueEventType>(type: T, data: JobQueueEventMap[T]): void;
  on<T extends JobQueueEventType>(
    type: T,
    listener: (data: JobQueueEventMap[T]) => void
  ): () => void;
}

export interface ProofAndSendAdmission {
  proof: JobKindMap["evidence"];
  send: JobKindMap["confirmation"];
  owner: Address;
  chainId: number;
}

interface AdmittedProofAndSend {
  proofJobId: string;
  followUpJobId?: string;
}

export interface JobQueueStore {
  addJob<T = unknown>(
    job: Omit<Job<T>, "id" | "createdAt" | "attempts" | "synced">
  ): Promise<string>;
  addProofAndSend(input: ProofAndSendAdmission): Promise<AdmittedProofAndSend & { added: Job[] }>;
  getJob(id: string): Promise<Job | undefined>;
  getJobs(filter: { userAddress: string; kind?: string; synced?: boolean }): Promise<Job[]>;
  /** Writes a whole job back. A job that is no longer stored is left deleted. */
  updateJob(job: Job): Promise<void>;
  /**
   * Changes a stored job in place, reading and writing it as one step, so a
   * change another holder made in between is never written over.
   */
  amendJob(id: string, amend: (job: Job) => void): Promise<void>;
  markJobSynced(id: string, txHash?: string): Promise<void>;
  markJobFailed(id: string, error: string): Promise<void>;
  markJobTerminalFailed(id: string, error: string): Promise<void>;
  /** When given, verify the lead job's discard claim in the deletion transaction. */
  deleteJob(id: string, discardClaim?: { jobId: string; token: string }): Promise<void>;
  getImagesForJob(jobId: string): Promise<Array<{ id: string; file: File; url: string }>>;
  getStats(userAddress: string): Promise<QueueStats>;
  storeClientWorkIdMapping(
    clientWorkId: string,
    attestationId: string,
    jobId: string
  ): Promise<void>;
  loadFailedDeleteIds(): Promise<string[]>;
  saveFailedDeleteIds(ids: string[]): Promise<void>;
  cleanup(): Promise<void>;
}

export interface StorageQuotaSnapshot {
  used: number;
  quota: number;
  percentUsed: number;
  isLow: boolean;
  isCritical: boolean;
}

export interface JobQueueAnalytics {
  jobCreated(kind: string, isOnline: boolean, chainId: number): void;
  jobPermanentlyFailed(job: Job): void;
  jobProcessed(kind: string, processingTimeMs: number, attempts: number): void;
  jobProcessingError(
    job: Job,
    processingDuration: number,
    chainId: number,
    maxRetries: number,
    error: unknown
  ): Promise<void>;
  storageWarning(kind: string, quota: StorageQuotaSnapshot, isOnline: boolean): void;
  privateEvent(event: string, properties: Record<string, unknown>): void;
  /**
   * A try starts: a send, or the check of a send already on record (`confirming`).
   * `explicit` when a person's tap asked for it rather than a background pass.
   */
  processingStarted(
    kind: string,
    attempt: number,
    context: { explicit: boolean; confirming: boolean }
  ): void;
  /**
   * A try ended with nothing sent and no answer yet: every such end of a try that `started`,
   * and a tap's refusal before one. A background pass that never starts records nothing.
   */
  jobSkipped(kind: string, reason: string, context: { explicit: boolean; started: boolean }): void;
  /**
   * A send went out and reached the chain, and the indexer has not shown its record yet. Not a
   * skip, which says nothing was sent: the job waits for the record to appear (PRD-1508).
   */
  jobAwaitingIndex(kind: string, context: { explicit: boolean }): void;
  /**
   * A send went out and its receipt did not come within the queue's limit. The job stays on
   * record as still confirming; this says how long it waited and who it waited for.
   */
  receiptWaitLimitReached(
    kind: string,
    context: { limitMs: number; explicit: boolean; authMode: string }
  ): void;
  /**
   * A job left the queue unsent because it was thrown away: `discarded` for the job a discard was
   * called on, by a person's tap or by the app rolling back an act that didn't go (a take-up, a
   * proof's send, a creation, a draft), and `with-another` for a job that went with it. Without
   * this, a job could leave with no record of landing, failing or being dropped (PRD-1478).
   */
  jobDiscarded(job: Job, reason: "discarded" | "with-another"): void;
}

export interface JobQueueLogger {
  debug(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
}

export interface JobQueueClock {
  now(): number;
}

export interface JobQueueConnectivity {
  isOnline(): boolean;
  /**
   * Why a send must wait, or `null` when the origin has recently confirmed the
   * connection. An unstable connection never sends.
   */
  canSend(): Promise<"offline" | "connection-unconfirmed" | null>;
}

export interface JobQueueBackgroundSync {
  request(): void;
}

export interface JobQueueQuota {
  get(): Promise<StorageQuotaSnapshot>;
}

export interface JobQueueScheduler {
  schedule<T>(task: () => Promise<T>): Promise<T>;
  yield(): Promise<void>;
}

export type JobExecution =
  | { status: "complete"; txHash?: string; entityId?: bigint }
  | { status: "submitted"; txHash: string }
  | { status: "waiting"; reason: string }
  | { status: "identity-conflict"; reason: string }
  | { status: "unavailable"; reason: string }
  /**
   * What the job would do is already done elsewhere, so nothing is left to send or retry: the
   * queue clears the job instead of keeping it as failed, and still says why.
   */
  | { status: "already-done"; reason: string };

export interface JobExecutorRegistry {
  execute(
    jobId: string,
    job: Job,
    chainId: number,
    sender: TransactionSender
  ): Promise<JobExecution>;
}

export interface JobAdmission {
  prepare<K extends keyof JobKindMap>(input: {
    kind: K;
    payload: JobKindMap[K];
    chainId: number;
    userAddress: string;
  }): JobKindMap[K];
}

export interface JobQueueLifecycle {
  attach(cleanup: () => void): () => void;
}

export interface JobQueueConfig {
  defaultChainId: number;
  maxRetries: number;
  storageQuotaCacheTTL: number;
  /**
   * How long a send the queue keeps a record of waits for its receipt. Past it the
   * send reads as still confirming, and a later pass confirms it from that record.
   */
  receiptWaitLimitMs: number;
}

/**
 * Takes a job's execution claim for the length of a recovery act, so no send
 * can start or be running while it runs. Null when a send holds the claim.
 */
export interface JobQueueExecutionClaims {
  acquire(
    jobId: string,
    takeUpScope?: string
  ): Promise<{ token?: string; release(): Promise<void> } | null>;
}

export interface JobQueueDependencies {
  store: JobQueueStore;
  events: JobQueueEvents;
  executors: JobExecutorRegistry;
  admission: JobAdmission;
  analytics: JobQueueAnalytics;
  quota: JobQueueQuota;
  scheduler: JobQueueScheduler;
  connectivity: JobQueueConnectivity;
  backgroundSync: JobQueueBackgroundSync;
  clock: JobQueueClock;
  config: JobQueueConfig;
  lifecycle: JobQueueLifecycle;
  logger: JobQueueLogger;
  /** Optional, so a queue built without the claim table (tests, fakes) discards unclaimed. */
  executionClaims?: JobQueueExecutionClaims;
}

export interface JobQueueHandle {
  addJob<K extends keyof JobKindMap>(
    kind: K,
    payload: JobKindMap[K],
    userAddress: string,
    meta?: Record<string, unknown>,
    options?: AddJobOptions
  ): Promise<string>;
  /** Admit the proof and its dependent send before either is visible to a flush. */
  addProofAndSend(
    proof: JobKindMap["evidence"],
    owner: Address,
    chainId: number
  ): Promise<AdmittedProofAndSend>;
  processJob(jobId: string, context: ProcessJobContext): Promise<ProcessJobResult>;
  /**
   * Send a job and the one that waits on it as one atomic request, the lead's
   * call first (Add and Send's proof and send). Each runs through its own
   * `processJob`, with its claim and send record; the request goes only with
   * both calls in it.
   */
  processTogether(
    leadJobId: string,
    followerJobId: string,
    context: ProcessJobContext,
    batchBudget: BatchBudget
  ): Promise<{ lead: ProcessJobResult; follower: ProcessJobResult }>;
  flush(context: FlushContext): Promise<FlushResult>;
  /** Wake the background flush, after admitting jobs that did not (`AddJobOptions.wake`). */
  requestSync(): void;
  retryJob(jobId: string): Promise<void>;
  /**
   * Resolves whether the job was removed. `beforeDelete` runs once the job is
   * known to be discardable and before its record goes, inside the same claim:
   * if it rejects, the discard stops and the job stays.
   */
  discardJob(
    jobId: string,
    beforeDelete?: (job: Job) => Promise<void>,
    ownedTakeUpScope?: string
  ): Promise<boolean>;
  getStats(userAddress: string): Promise<QueueStats>;
  getJobs(userAddress: string, filter?: { kind?: string; synced?: boolean }): Promise<Job[]>;
  getJobsWithImages(
    userAddress: string
  ): Promise<
    Array<{ job: Job<WorkJobPayload>; images: Array<{ id: string; file: File; url: string }> }>
  >;
  hasPendingJobs(userAddress: string): Promise<boolean>;
  getPendingCount(userAddress: string): Promise<number>;
  subscribe(listener: (event: QueueEvent) => void): () => void;
  onSyncCompleted(listener: (result: FlushResult) => void): () => void;
  onSyncRequested(listener: () => void): () => void;
  onBackgroundSyncRequested(listener: () => void): () => void;
  cleanup(): Promise<void>;
}
