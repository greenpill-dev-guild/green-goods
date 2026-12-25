import type { Domain, WorkUploadCheckpoint } from "../../../types/domain";
import type { LiveSendStageReport } from "../../transactions/send-stage";

/**
 * Where an online Submit stands. Its send's two stages are the shared ones (`send-stage`): the
 * wallet is asked, then the network confirms. It never reports a Safe's signers as a stage.
 */
export type WalletSubmissionStage =
  | "validating"
  | "uploading"
  | Exclude<LiveSendStageReport["stage"], "safe-signers">
  | "syncing"
  | "complete";

export type OnProgressCallback = (stage: WalletSubmissionStage, message: string) => void;

export interface WalletSubmissionOptions {
  userAddress?: import("../../../types/domain").Address;
  assertOwnership?: () => void | Promise<void>;
  onBroadcast?: (hash: `0x${string}`) => Promise<void>;
  checkpoint?: WorkUploadCheckpoint;
  onCheckpoint?: (checkpoint: WorkUploadCheckpoint) => Promise<void>;
  clientWorkId?: string;
  /** The chosen Action's domain and slug (`workActionFields`); without them the metadata is legacy. */
  domain?: Domain | null;
  actionSlug?: string;
  /** The Submit attempt, sent with each upload's signing request (PRD-1601). */
  attemptId?: string;
  onProgress?: OnProgressCallback;
  txTimeout?: number;
}

export type ApprovalWalletLifecycleEvent =
  | { stage: "handoff" }
  | {
      stage: "broadcast";
      txHash: `0x${string}`;
      reason?: "receipt-timeout";
    }
  | { stage: "confirmed"; txHash: `0x${string}` };

export interface ApprovalSubmissionOptions extends WalletSubmissionOptions {
  onLifecycle?: (event: ApprovalWalletLifecycleEvent) => void;
}

/**
 * Submission phase where the error occurred.
 * Used by error handlers to determine category and user message.
 */
export type SubmissionPhase = "upload" | "transaction" | "sync";

/**
 * Typed error that preserves the phase where submission failed.
 * Allows the mutation error handler to distinguish IPFS failures
 * from transaction failures and show the right message.
 */
export class WorkSubmissionError extends Error {
  override readonly name = "WorkSubmissionError";

  constructor(
    message: string,
    public readonly phase: SubmissionPhase,
    public readonly uploadBatchId?: string,
    originalError?: unknown
  ) {
    super(message);
    this.cause = originalError;
  }

  readonly cause?: unknown;
}
