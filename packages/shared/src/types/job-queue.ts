/**
 * Job Queue Types
 *
 * Type definitions for the offline job queue system.
 * Import these explicitly instead of relying on global declarations.
 *
 * @example
 * ```typescript
 * import type { Job, JobProcessor, WorkJobPayload } from '@green-goods/shared';
 * ```
 */

import type { SmartAccountClient } from "permissionless";

import type {
  Address,
  ApproximateWorkLocation,
  Domain,
  WorkUploadCheckpoint,
  WorkDisplayStatus,
} from "./domain";
import type {
  ClaimJobPayload,
  CommitmentCreationPayload,
  CommitmentSeriesJobPayload,
  ConfirmationJobPayload,
  EvidenceJobPayload,
  WorkLinkJobPayload,
} from "../modules/commitment-pooling/jobs";

// ============================================
// Core Job Types
// ============================================

/**
 * A queued piece of work.
 *
 * **Ownership rule, and it has cost two bugs.** A `Job` is passed by reference
 * from `processJob` into an executor and back. The executor may persist changes
 * itself, but `processJob` then writes *its own copy* of the same object on the
 * waiting and submitted paths, and `markJobFailed` re-reads from storage. So a
 * value written only to storage is silently overwritten on the same attempt.
 *
 * Anything that must survive to the next attempt has to be **mutated on this
 * object** before it is persisted — `payload.metadataCID = cid` and
 * `job.meta = {...}` are both written that way for exactly this reason. Writing
 * `updateJob({ ...job, meta: { ... } })` without also mutating `job` is the
 * mistake; it looks correct and is undone microseconds later.
 */
/** One file a queued job holds, described without its bytes. `id` is its `job_images` row. */
export interface QueuedAttachment {
  id: string;
  name: string;
  type: string;
}

export interface Job<T = unknown> {
  id: string;
  kind: string;
  payload: T;
  meta?: Record<string, unknown>;
  createdAt: number;
  attempts: number;
  lastAttemptAt?: number;
  lastError?: string;
  synced: boolean;
  chainId?: number;
  /** User address (smart account or wallet) that created this job */
  userAddress: Address;
  /**
   * The job's files in the order they were added, so a list can count them and choose a
   * thumbnail without reading any. The store writes it beside the file rows; a job queued by an
   * older build has none.
   */
  attachments?: QueuedAttachment[];
}

export interface QueueEvent {
  type: "job_added" | "job_processing" | "job_completed" | "job_failed";
  jobId: string;
  job?: Job;
  error?: string;
  txHash?: string;
}

export interface JobProcessor<TPayload = unknown, TEncoded = unknown> {
  encodePayload: (payload: TPayload, chainId: number) => Promise<TEncoded>;
  execute: (
    encoded: TEncoded,
    meta: Record<string, unknown>,
    smartAccountClient: SmartAccountClient
  ) => Promise<string>;
}

// ============================================
// Specific Job Payload Types
// ============================================

export interface WorkJobPayload {
  uploadConsent?: import("./domain").WorkUploadConsent;
  /** Admission input; replaced with a canonical dependent job before persistence. */
  linkIntent?: DraftWorkLink | null;
  /** Kept with the admitted Work so cancellation cannot lose its original target. */
  dependentWorkLink?: Extract<WorkLinkJobPayload, { clientWorkId: string }>;
  /** Receipt-verified snapshot, committed with the completion before the queued files leave. */
  confirmedWork?: import("./domain").Work;
  location?: ApproximateWorkLocation;
  uploadCheckpoint?: WorkUploadCheckpoint;
  /** Stable identity encoded into metadata; optional only for persisted legacy jobs. */
  clientWorkId?: string;
  /**
   * The chosen Action's domain and slug, set together at admission. Absent on jobs stored before
   * they were kept and when the domain is unknown; those publish the legacy metadata, so an
   * earlier upload's metadata hash still matches.
   */
  domain?: Domain;
  actionSlug?: string;
  title?: string;
  feedback: string;
  metadata?: Record<string, unknown>;
  details?: Record<string, unknown>;
  timeSpentMinutes?: number;
  tags?: string[];
  audioNotes?: File[];
  actionUID: number;
  gardenAddress: Address;
  media?: File[];
}

/** What a queued send recorded about reaching the network, so it is confirmed, never sent twice. */
export type SendCheckpoint = Pick<
  WorkUploadCheckpoint,
  | "broadcast"
  | "batchReference"
  | "broadcastPending"
  | "broadcastPendingAt"
  | "intentBlock"
  | "intentChainTime"
  | "idleBlock"
  | "transactionNonce"
  | "transactionHash"
  | "transactionReplaced"
  | "awaiting"
>;

export interface ApprovalJobPayload {
  actionUID: number;
  workUID: string;
  gardenAddress: Address;
  gardenerAddress: Address;
  approved: boolean;
  feedback?: string;
  /** Verification confidence (NONE for rejections, >=LOW for approvals) */
  confidence: number;
  /** Bitmask of VerificationMethod flags */
  verificationMethod: number;
  /** Optional IPFS CID for review audio + notes */
  reviewNotesCID?: string;
  /** Recorded as the decision is sent; the resolver accepts a second decision for the same work. */
  sendCheckpoint?: SendCheckpoint;
}

// ============================================
// Job Kind Mapping
// ============================================

export interface JobKindMap {
  work: WorkJobPayload;
  approval: ApprovalJobPayload;
  commitmentSeries: CommitmentSeriesJobPayload;
  commitment: CommitmentCreationPayload;
  claim: ClaimJobPayload;
  evidence: EvidenceJobPayload;
  workLink: WorkLinkJobPayload;
  confirmation: ConfirmationJobPayload;
}

export type JobKind = keyof JobKindMap;
export type JobPayload<K extends JobKind = JobKind> = JobKindMap[K];

// ============================================
// Queue Management Types
// ============================================

export type QueueSubscriber = (event: QueueEvent) => void;

export interface QueueStats {
  total: number;
  pending: number;
  failed: number;
  synced: number;
}

// ============================================
// Database Schema Types
// ============================================

/**
 * Serialized file data for IndexedDB storage.
 * iOS Safari cannot store File objects directly in IndexedDB due to
 * structured cloning limitations. We store the raw data and metadata
 * separately, then reconstruct the File when reading.
 */
export interface SerializedFileData {
  /** Raw file bytes as ArrayBuffer (IndexedDB-safe) */
  data: ArrayBuffer;
  /** Original filename */
  name: string;
  /** MIME type */
  type: string;
  /** Last modified timestamp */
  lastModified: number;
}

export interface JobQueueDBImage {
  attachmentId?: string;
  contentHash?: string;
  order?: number;
  id: string;
  jobId: string;
  /**
   * Serialized file data. We store as SerializedFileData instead of File
   * because iOS Safari fails to clone File objects to IndexedDB.
   * @see https://bugs.webkit.org/show_bug.cgi?id=228005
   */
  fileData: SerializedFileData;
  url?: string;
  createdAt: number;
  /**
   * @deprecated Use fileData instead. Kept for migration compatibility.
   */
  file?: File;
}

export interface CachedWork {
  id: string;
  title: string;
  actionUID: number;
  gardenerAddress: Address;
  gardenAddress: Address;
  feedback: string;
  metadata: string;
  media: string[];
  createdAt: number;
  status?: WorkDisplayStatus;
}

// ============================================
// Draft Types
// ============================================

export type DraftStep = "intro" | "media" | "details" | "review";

/**
 * Persisted work draft state in IndexedDB.
 * Tracks multi-step form progress with resume capability.
 *
 * This is different from WorkSubmission (domain.ts) which is the
 * final form data submitted to the blockchain. WorkDraftRecord
 * includes persistence metadata (id, timestamps, step tracking).
 *
 * @example
 * ```typescript
 * const draft: WorkDraftRecord = {
 *   id: "draft-123",
 *   userAddress: "0x...",
 *   chainId: 11155111,
 *   gardenAddress: "0x...",
 *   actionUID: 1,
 *   feedback: "In progress...",
 *   currentStep: "details",
 *   firstIncompleteStep: "details",
 *   createdAt: 1704067200000,
 *   updatedAt: 1704067200000
 * };
 * ```
 *
 * @see WorkSubmission for the form input shape (what gets submitted)
 * @see DraftStep for valid step values
 */
export interface MissingDraftAttachment {
  id: string;
  name: string;
  order: number;
  kind: "media" | "audio";
}

/**
 * The promise a work draft is for, as Submit Work's link carries it. The id is
 * a decimal string so the draft survives IndexedDB and JSON.
 */
export interface DraftWorkLink {
  commitmentId: string;
  requirementIndex: number;
  actionUID: number;
  garden: Address;
  commitmentTitle: string;
  requirementLabel: string;
  returnTo: string;
  /** The promise is an Open ask that Submit takes up first (decision 18), so Pending says so. */
  takesUp?: true;
}

/** What a save compares about a stored attachment, without the file itself. */
export type DraftAttachmentSummary = Pick<DraftImage, "id" | "kind" | "order" | "contentHash"> &
  Partial<Pick<SerializedFileData, "name" | "type">>;

export interface WorkDraftRecord {
  kind?: "work";
  /**
   * The promise this draft is for, kept so resuming it keeps the promise. Null
   * once the person unlinked it; absent on drafts that never had one.
   */
  linkIntent?: DraftWorkLink | null;
  missingAttachments?: MissingDraftAttachment[];
  legacySourceId?: string;
  legacyEntries?: Array<{ id: string; index: number; name: string }>;
  thumbnail?: { attachmentId: string; contentHash?: string } | null;
  attachmentCount?: number;
  /**
   * The draft's stored attachments as of `revision`, so a save can compare them
   * without loading the files. It says nothing once the draft has moved past that
   * revision: a build that does not know this field carries it along unchanged.
   */
  attachmentManifest?: { revision: number; attachments: DraftAttachmentSummary[] };
  legacyRecovery?: boolean;
  tags?: string[];
  location?: ApproximateWorkLocation;
  revision?: number;
  /**
   * Counts the saves that changed the work itself: its garden, action, words,
   * details, time, tags, place or attachments. Moving between steps does not.
   */
  contentRevision?: number;
  clientWorkId?: string;
  uploadCheckpoint?: WorkUploadCheckpoint;
  id: string;
  userAddress: Address;
  chainId: number;
  gardenAddress: Address | null;
  actionUID: number | null;
  feedback: string;
  /** Action-specific form values. Optional for drafts created before this field existed. */
  details?: Record<string, unknown>;
  /** Time spent on the work in minutes */
  timeSpentMinutes?: number;
  /** Current step in the flow (for resume) */
  currentStep: DraftStep;
  /** First incomplete step (computed on save) */
  firstIncompleteStep: DraftStep;
  createdAt: number;
  updatedAt: number;
}

export interface DraftImage {
  kind?: "media" | "audio";
  order?: number;
  contentHash?: string;
  id: string;
  draftId: string;
  /**
   * Serialized file data. We store as SerializedFileData instead of File
   * because iOS Safari fails to clone File objects to IndexedDB.
   */
  fileData: SerializedFileData;
  url?: string;
  createdAt: number;
  /**
   * @deprecated Use fileData instead. Kept for migration compatibility.
   */
  file?: File;
}
