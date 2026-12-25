/**
 * Sending a set's creations
 *
 * Every copy of a set is its own `commitment` job, and the queue stays its
 * record: a copy that doesn't send waits there to be finished from the pool
 * tab, and one whose answer was lost is read back from the chain before it is
 * ever sent again. What this adds is how many times the wallet asks:
 *
 * - a wallet that runs several calls as one transaction is asked once per
 *   bundle of up to ten copies, all or nothing (PRD-1022 D7), and so is a
 *   passkey where the enablement list names its rail for creations;
 * - any other wallet or passkey is asked once per copy, and declining one
 *   skips only that one;
 * - embedded accounts send nothing from here: their copies wait in the queue,
 *   as any queued act does, for the pool tab's Send Now (or a background
 *   flush, where the app runs one; the admin runs none).
 *
 * A bundle refused by the sender's own checks before it went out (past its
 * ceilings, say) created nothing. A bundle past its ceilings comes back with
 * every copy `over-ceilings`, and the caller's next pass asks once per copy
 * (`oneByOne`), so the count it states first stays the count the wallet asks.
 *
 * Each copy runs through `processJob` either way, so its claim, its metadata
 * publishing, its recovery read and its failure record behave exactly as they
 * do for a single commitment. A creation's first pass only submits; a second
 * reads the new commitment back from the chain and completes the job.
 *
 * When nothing of a set can be on chain (declined, or refused before or on the
 * chain), its jobs are cleared: the dialog keeps the answers, which the steward
 * may still change. Otherwise, and whenever some of the set exists outside this
 * pass (`clearable`), its unsent copies stay queued.
 *
 * @module modules/commitment-pooling/creation-send
 */

import type { Address } from "../../types/domain";
import { extractErrorMessage } from "../../utils/errors/extract-message";
import {
  classifyTxError,
  isMeaningfulTxErrorMessage,
} from "../../utils/errors/tx-error-classifier";
import { logger } from "../app/logger";
import { redactTelemetryString } from "../app/telemetry-redaction";
import type { JobQueueHandle, JobSendPhase, ProcessJobResult } from "../job-queue/ports";
import type { AtomicBatchAction } from "../transactions/batch-enablement";
import type { BatchBudget } from "../transactions/batch-types";
import { type BundleOutcome, createBundlingSender } from "../transactions/bundling-sender";
import type { TransactionSender } from "../transactions/types";
import { creationRefusalOf } from "./creation-standing";
import type { CommitmentCreationPayload } from "./job-types";
import {
  CREATION_BUNDLE_SIZE,
  chunkCopies,
  type SeedCopyMiss,
  type SeedCopyProgress,
  seedSetLeftNothing,
} from "./seed-sets";

/** How the wallet is asked: once per bundle, once per copy, or not from here at all. */
export type CreationSendMode = "bundle" | "one-by-one" | "background";

/**
 * A passkey's ceilings for one bundle of creations, on the chains they were measured on. On a fork
 * of Arbitrum (block 520,827,637, 2026-11-03), ten copies of a live promise took 5.7M gas from the
 * steward's own address and 14.2 KB of Kernel calldata, and twenty-five took 14.1M. A Green Goods
 * passkey UserOperation adds about 730k for validation and sponsorship, and Pimlico's bundler
 * refuses one past 16M gas or 90 KB. So ten fit one signature with room for a heavier promise. The
 * first live bundle confirms them before the rail is listed. A wallet sets its own limits.
 */
const CREATION_BUDGETS: Partial<Record<number, BatchBudget>> = {
  42161: {
    maxCalls: CREATION_BUNDLE_SIZE,
    maxCalldataBytes: 24_576,
    maxGas: "12000000",
    maxFeePerGas: "1000000000",
    maxFee: "3000000000000000",
    sponsorship: "required",
  },
};

export function creationBudget(chainId: number): BatchBudget | null {
  return CREATION_BUDGETS[chainId] ?? null;
}

/**
 * How a steward act that writes one call per copy asks: once per bundle where the sender can take
 * several calls as one transaction, once per copy otherwise, or not from here. A passkey bundles
 * only where the enablement list names `action` for its rail, and only within `budget`. Asking
 * never prompts anyone, and a sender that cannot answer is asked once per copy.
 */
export async function copiesSendMode(
  sender: TransactionSender | null,
  chainId: number,
  action: AtomicBatchAction,
  budget: BatchBudget | null
): Promise<CreationSendMode> {
  if (!sender || sender.authMode === "embedded") return "background";
  if (!sender.sendAtomicBatch || !sender.canSendAtomicBatch) return "one-by-one";
  if (sender.authMode === "passkey" && !budget) return "one-by-one";
  const able = await sender.canSendAtomicBatch(chainId, action).catch(() => false);
  return able ? "bundle" : "one-by-one";
}

export interface CreationCopy {
  clientCommitmentId: string;
  /** The set it belongs to, so a set that left nothing is cleared as one. */
  setId: string;
  /** Built once, at the set's first Create; never rebuilt for a retry. */
  payload: Omit<CommitmentCreationPayload, "creationRequestKey">;
}

export type CreationQueue = Pick<
  JobQueueHandle,
  "addJob" | "processJob" | "discardJob" | "retryJob" | "getJobs"
>;

export interface CreationSendInput {
  copies: readonly CreationCopy[];
  queue: CreationQueue;
  sender: TransactionSender | null;
  owner: Address;
  chainId: number;
  /** Told each time a copy moves. Report-only: a throw here never reaches a send. */
  onCopy?: (progress: SeedCopyProgress) => void;
  /**
   * Whether a set that left nothing in this pass may be cleared: true only when
   * nothing of it exists outside this pass either. A Try Again of a set with
   * copies already created, or Finish Creating, must say no, or a declined
   * prompt would discard copies the group is still waiting for. Absent means
   * every set sent here is whole in this pass.
   */
  clearable?: (setId: string) => boolean;
  /**
   * Ask once per copy even where the wallet could take a bundle: an earlier
   * bundle was past its ceilings, and the count said up front follows that.
   */
  oneByOne?: boolean;
}

/** Asking the wallet what it can do never prompts anyone. */
export function creationSendMode(
  sender: TransactionSender | null,
  chainId: number
): Promise<CreationSendMode> {
  return copiesSendMode(sender, chainId, "commitment-creations", creationBudget(chainId));
}

/**
 * Why a copy's send failed, when its error is all there is to go on. A send its
 * sender proved never went out left nothing on chain, whatever its error says.
 */
export function missOfSend(error: unknown, neverSent = false): SeedCopyMiss {
  const { kind } = classifyTxError(error);
  if (kind === "cancelled") return "declined";
  if (kind === "reverted") return "refused";
  if (neverSent) return kind === "overCeilings" ? "over-ceilings" : "refused";
  return "failed";
}

/**
 * Why a bundled copy's send failed, from how its one request ended and the copy's own error.
 * Exported for every act that bundles queued jobs, so each reads a bundle's ending the same way.
 */
export function missOfBundle(outcome: BundleOutcome, error: unknown): SeedCopyMiss {
  if (outcome.status === "declined") return "declined";
  // The bundle reads as refused only once nothing of it can be on chain.
  if (outcome.status === "refused") return missOfSend(outcome.error, true);
  if (outcome.status === "failed") return "failed";
  return missOfSend(error);
}

/** A provider can put its reason in the RPC data while its message stays generic. */
function rpcDataMessage(data: unknown): string | undefined {
  if (!data || typeof data !== "object") return undefined;
  const { originalError, message } = data as {
    originalError?: { message?: unknown };
    message?: unknown;
  };
  return [originalError?.message, message].find(
    (candidate): candidate is string =>
      typeof candidate === "string" && isMeaningfulTxErrorMessage(candidate)
  );
}

/** Prefer the wallet's reason to the wrapping RPC error, without displaying its request dump. */
function walletErrorMessage(error: unknown): string | undefined {
  let reason: string | undefined;
  let rpcReason: string | undefined;
  for (let depth = 0; error !== null && error !== undefined && depth < 5; depth++) {
    const wrapped =
      typeof error === "object"
        ? (error as { cause?: unknown; data?: unknown; details?: unknown; shortMessage?: unknown })
        : null;
    const rpcMessage = rpcDataMessage(wrapped?.data);
    const text =
      rpcMessage ??
      (typeof wrapped?.details === "string" && wrapped.details
        ? wrapped.details
        : typeof wrapped?.shortMessage === "string"
          ? wrapped.shortMessage
          : extractErrorMessage(error));
    const line = redactTelemetryString(
      text
        .replace(/0x[\da-f]{41,}/gi, "[REDACTED]")
        .replace(/https?:\/\/[^\s"'<>]+/gi, "[REDACTED]")
    )
      .trim()
      .split(/\r?\n/, 1)[0]
      ?.trim()
      .slice(0, 240);
    if (isMeaningfulTxErrorMessage(line)) {
      if (rpcMessage) rpcReason = line;
      else reason = line;
    }
    error = wrapped?.cause;
  }
  return rpcReason ?? reason;
}

/**
 * The sender one copy's own sends go through, keeping how they ended: the error
 * itself, since the queue keeps only its message and a passkey's closed prompt
 * is known by its name, and whether a call reached the point where it can go
 * out (`onBeforeBroadcast`). One that never did sent nothing.
 */
export function watchedSender(base: TransactionSender) {
  const watch: { error?: unknown; crossed: boolean } = { crossed: false };
  const sender = Object.create(base) as TransactionSender;
  sender.sendContractCall = async (call, options = {}) => {
    try {
      return await base.sendContractCall(call, {
        ...options,
        onBeforeBroadcast: async (reference) => {
          watch.crossed = true;
          await options.onBeforeBroadcast?.(reference);
        },
      });
    } catch (error) {
      watch.error = error;
      throw error;
    }
  };
  return { sender, watch };
}

/** A creation's first pass submitted it; the second reads it back. */
function submitted(result: ProcessJobResult): boolean {
  return !result.success && Boolean(result.skipped) && Boolean(result.txHash);
}

function clientIdOf(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const value = (payload as { clientCommitmentId?: unknown }).clientCommitmentId;
  return typeof value === "string" ? value : null;
}

export async function sendCreationCopies(input: CreationSendInput): Promise<SeedCopyProgress[]> {
  const { copies, queue, sender, owner, chainId } = input;
  const progress = new Map<string, SeedCopyProgress>(
    copies.map((copy) => [
      copy.clientCommitmentId,
      { clientCommitmentId: copy.clientCommitmentId, status: "waiting", txHash: null, jobId: null },
    ])
  );
  const tell = (id: string, patch: Partial<SeedCopyProgress>) => {
    const next = { ...(progress.get(id) as SeedCopyProgress), ...patch };
    progress.set(id, next);
    try {
      input.onCopy?.(next);
    } catch (error) {
      logger.warn("[creation-send] a progress report threw", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };
  const ended = (
    id: string,
    result: ProcessJobResult,
    miss: () => SeedCopyMiss,
    walletError?: unknown
  ) => {
    // It went out and nothing answered for it, so it may have been created.
    const unanswered = result.error === "awaiting-confirmation" && !result.txHash;
    if (result.success) tell(id, { status: "created", txHash: result.txHash ?? null });
    else if (result.skipped && !unanswered)
      tell(id, { status: "later", txHash: result.txHash ?? null });
    // One the queue refused before sending (a closed action, an ended season) never went out.
    else {
      const reason = unanswered ? "failed" : creationRefusalOf(result.error) ? "refused" : miss();
      const errorMessage =
        reason === "refused" || reason === "failed" ? walletErrorMessage(walletError) : undefined;
      tell(id, { status: "not-sent", miss: reason, ...(errorMessage ? { errorMessage } : {}) });
    }
  };

  // A copy tried before keeps its job, and the retry is that same job: a second
  // admission would be refused once the first has published its words. That
  // holds for a job that ran out of attempts too: `retryJob` gives it a fresh
  // run, where a new job would leave the spent one behind as a copy that
  // "didn't send" long after it was created.
  const live = new Map<string, string>();
  for (const job of await queue.getJobs(owner, { kind: "commitment", synced: false })) {
    const id = clientIdOf(job.payload);
    if (id) live.set(id, job.id);
  }
  const admitted: Array<{ id: string; jobId: string }> = [];
  for (const copy of copies) {
    const id = copy.clientCommitmentId;
    try {
      const existing = live.get(id);
      if (existing) await queue.retryJob(existing);
      const jobId =
        existing ??
        (await queue.addJob("commitment", copy.payload as CommitmentCreationPayload, owner, {
          chainId,
        }));
      tell(id, { jobId });
      admitted.push({ id, jobId });
    } catch (error) {
      logger.error("[creation-send] a copy could not be queued", {
        clientCommitmentId: id,
        error: error instanceof Error ? error.message : String(error),
      });
      tell(id, { status: "not-sent", miss: "failed" });
    }
  }

  const probed = await creationSendMode(sender, chainId);
  const mode = probed === "bundle" && input.oneByOne ? "one-by-one" : probed;
  if (mode === "background" || !sender) {
    for (const { id } of admitted) tell(id, { status: "later" });
  } else if (mode === "bundle") {
    const batchBudget = sender.authMode === "passkey" ? creationBudget(chainId) : null;
    for (const chunk of chunkCopies(admitted)) {
      const bundle = createBundlingSender(
        sender,
        chunk.map(({ jobId }) => jobId),
        {
          onAsking: () => chunk.forEach(({ id }) => tell(id, { status: "wallet" })),
          onAccepted: () => chunk.forEach(({ id }) => tell(id, { status: "confirming" })),
          ...(batchBudget ? { batchBudget } : {}),
        }
      );
      for (const { id } of chunk) tell(id, { status: "preparing" });
      const firsts = await Promise.all(
        chunk.map(({ jobId }) =>
          queue
            .processJob(jobId, { transactionSender: bundle.senderFor(jobId), explicit: true })
            .finally(() => bundle.finished(jobId))
        )
      );
      const outcome = await bundle.outcome;
      for (const [index, { id, jobId }] of chunk.entries()) {
        const first = firsts[index] as ProcessJobResult;
        if (submitted(first)) {
          tell(id, { status: "confirming", txHash: first.txHash ?? null });
          const second = await queue.processJob(jobId, {
            transactionSender: sender,
            explicit: true,
          });
          ended(id, { ...second, txHash: second.txHash ?? first.txHash }, () => "failed");
        } else {
          const bundled = bundle.sentBy(jobId);
          ended(
            id,
            first,
            () => (bundled ? missOfBundle(outcome, first.error) : missOfSend(first.error)),
            bundled && "error" in outcome ? outcome.error : undefined
          );
        }
      }
    }
  } else {
    for (const { id, jobId } of admitted) {
      tell(id, { status: "preparing" });
      const { sender: watched, watch } = watchedSender(sender);
      const context = {
        transactionSender: watched,
        explicit: true,
        // A creation a Safe only proposed keeps saying confirming: how its send ended says the rest.
        onPhase: (phase: JobSendPhase) => {
          if (phase.stage === "safe-signers") return;
          tell(
            id,
            phase.stage === "wallet"
              ? { status: "wallet" }
              : { status: "confirming", txHash: phase.txHash }
          );
        },
      };
      const first = await queue.processJob(jobId, context);
      const result = submitted(first) ? await queue.processJob(jobId, context) : first;
      ended(
        id,
        { ...result, txHash: result.txHash ?? first.txHash },
        () => missOfSend(watch.error ?? result.error, !watch.crossed),
        watch.error
      );
    }
  }

  await clearSetsThatLeftNothing(copies, progress, queue, tell, input.clearable);
  return copies.map((copy) => progress.get(copy.clientCommitmentId) as SeedCopyProgress);
}

/**
 * A set none of whose copies can be on chain goes back to being the steward's
 * answers: its jobs are discarded, so the queue and the pool tab hold nothing
 * of it. A job the queue won't let go of may have been sent after all; that
 * copy is kept, and so is the rest of its set.
 */
async function clearSetsThatLeftNothing(
  copies: readonly CreationCopy[],
  progress: Map<string, SeedCopyProgress>,
  queue: CreationQueue,
  tell: (id: string, patch: Partial<SeedCopyProgress>) => void,
  clearable: ((setId: string) => boolean) | undefined
): Promise<void> {
  const sets = new Map<string, string[]>();
  for (const copy of copies) {
    sets.set(copy.setId, [...(sets.get(copy.setId) ?? []), copy.clientCommitmentId]);
  }
  for (const [setId, ids] of sets) {
    if (clearable && !clearable(setId)) continue;
    const rows = ids.map((id) => progress.get(id) as SeedCopyProgress);
    if (!seedSetLeftNothing(rows)) continue;
    for (const row of rows) {
      if (row.status !== "not-sent" || !row.jobId) continue;
      const discarded = await queue.discardJob(row.jobId).catch(() => false);
      tell(row.clientCommitmentId, discarded ? { jobId: null } : { miss: "failed" });
    }
  }
}
