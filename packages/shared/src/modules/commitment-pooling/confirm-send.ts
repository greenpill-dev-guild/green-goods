/**
 * Confirming several kept promises
 *
 * Every confirmation is its own `confirmation` job (`confirm`, one per
 * promise), and the queue stays its record: it simulates the call, records the
 * send before it can go out, and reads a send whose answer was lost back from
 * the chain before it is ever sent again. What this adds is how many times the
 * wallet asks:
 *
 * - a sender that runs several calls as one transaction is asked once per
 *   bundle of up to ten confirmations, and so is a passkey where the enablement
 *   list names its account for `commitment-confirmations`;
 * - any other sender is asked once per promise, and declining one leaves only
 *   that one unconfirmed.
 *
 * The Hub sends every confirmation from the steward's own press, as its single
 * Confirm Kept does (`useCommitmentJobs` in the foreground), so an embedded
 * account is asked once per promise too. With no sender, every confirmation
 * stays queued on this device.
 *
 * A bundle is all or nothing. Declined, reverted, or refused by the sender
 * before it went out (past its ceilings, say), every promise in it ends not
 * sent with the same reason and nothing of it is on chain, so its jobs are
 * cleared and a later press admits them afresh. A caller that saw a bundle
 * refused or past its ceilings asks once per promise next (`oneByOne`), so one
 * promise the chain refuses no longer holds back the rest. A bundle whose
 * answer was lost keeps its jobs, to be read back before anything is sent again.
 *
 * The same promise can be listed under two gardens. It is confirmed once, from
 * the reader's own account, whichever garden listed it.
 *
 * @module modules/commitment-pooling/confirm-send
 */

import type { Address } from "../../types/domain";
import { logger } from "../app/logger";
import type { JobQueueHandle, JobSendPhase, ProcessJobResult } from "../job-queue/ports";
import { recordedSendAwaiting } from "../job-queue/queue-policy";
import type { BatchBudget } from "../transactions/batch-types";
import { createBundlingSender } from "../transactions/bundling-sender";
import type { TransactionSender } from "../transactions/types";
import {
  type CreationSendMode,
  copiesSendMode,
  missOfBundle,
  missOfSend,
  watchedSender,
} from "./creation-send";
import { chunkCopies, type SeedCopyMiss } from "./seed-sets";

/** Confirmations per wallet approval. */
export const CONFIRMATION_BUNDLE_SIZE = 10;

/**
 * A passkey's ceilings for one bundle of confirmations, sized from the gas benchmark's ceiling
 * rather than measured on a fork: `confirmFulfillment` stays under 125k gas on its costliest path,
 * where the last confirmation closes the promise (`MAX_CONFIRM_FULFILLMENT_GAS` in
 * `GasBenchmarks.t.sol`), so ten take at most 1.25M, and a Green Goods passkey UserOperation adds
 * about 730k for validation and sponsorship. Four million leaves about twice that. Each call is 36
 * bytes of calldata. Pimlico's bundler refuses past 16M gas or 90 KB. The first live bundle
 * confirms them before the rail leaves beta. A wallet sets its own limits.
 */
const CONFIRMATION_BUDGETS: Partial<Record<number, BatchBudget>> = {
  42161: {
    maxCalls: CONFIRMATION_BUNDLE_SIZE,
    maxCalldataBytes: 8_192,
    maxGas: "4000000",
    maxFeePerGas: "1000000000",
    maxFee: "1000000000000000",
    sponsorship: "required",
  },
};

export function confirmationBudget(chainId: number): BatchBudget | null {
  return CONFIRMATION_BUDGETS[chainId] ?? null;
}

/** How confirming several asks: once per bundle where the sender can. Asking prompts nobody. */
export function confirmationSendMode(
  sender: TransactionSender | null,
  chainId: number
): Promise<CreationSendMode> {
  return copiesSendMode(sender, chainId, "commitment-confirmations", confirmationBudget(chainId));
}

/**
 * How many times the wallet asks to confirm `count` promises: once per bundle of ten where the
 * sender bundles and nothing says to go one by one, otherwise once per promise.
 */
export function confirmationSignatures(
  count: number,
  mode: CreationSendMode | null,
  oneByOne = false
): number {
  if (count <= 0) return 0;
  return mode === "bundle" && !oneByOne ? Math.ceil(count / CONFIRMATION_BUNDLE_SIZE) : count;
}

/** One promise to confirm, from the reader's own account. */
export interface ConfirmationRequest {
  commitmentId: bigint;
  /** The garden whose membership the queue checks before it sends. */
  gardenAddress: Address;
  /** The chain takes the reader by account, so no garden role is waited for. */
  membershipNotRequired?: boolean;
}

/**
 * Where one promise's confirmation stands. `later` stays queued on this device:
 * not sent yet, or sent with its receipt still to come (`txHash`), or proposed
 * to a Safe whose signers have still to approve it (`awaiting`). `not-sent` says
 * why in `miss`, as a set's copies do.
 */
export type ConfirmationStatus =
  | "waiting"
  | "preparing"
  | "wallet"
  | "confirming"
  | "confirmed"
  | "later"
  | "not-sent";

export interface ConfirmationProgress {
  commitmentId: bigint;
  status: ConfirmationStatus;
  miss?: SeedCopyMiss;
  /** What a send that went out still waits for besides its receipt. */
  awaiting?: "safe-signers";
  /** The transaction that carried it, once known. */
  txHash: string | null;
  /** Its job in the queue, while it has one. */
  jobId: string | null;
}

export type ConfirmationQueue = Pick<
  JobQueueHandle,
  "addJob" | "processJob" | "discardJob" | "retryJob" | "getJobs"
>;

export interface ConfirmationSendInput {
  commitments: readonly ConfirmationRequest[];
  queue: ConfirmationQueue;
  sender: TransactionSender | null;
  owner: Address;
  chainId: number;
  /** Told each time a promise's confirmation moves. Report-only: a throw never reaches a send. */
  onRow?: (progress: ConfirmationProgress) => void;
  /**
   * Ask once per promise even where the sender could take a bundle: an earlier
   * bundle was refused or past its ceilings, and the count said up front follows that.
   */
  oneByOne?: boolean;
}

/** Nothing of these reached the chain, so their jobs can go. */
const PROVABLY_UNSENT = new Set<SeedCopyMiss | undefined>(["declined", "refused", "over-ceilings"]);

const keyOf = (commitmentId: bigint) => commitmentId.toString();

/** The promise a queued `confirm` job confirms; null for any other job. */
function confirmedBy(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const value = payload as { action?: unknown; commitmentId?: unknown };
  if (value.action !== "confirm") return null;
  return typeof value.commitmentId === "bigint" || typeof value.commitmentId === "string"
    ? String(value.commitmentId)
    : null;
}

/**
 * One request per promise, in the order first asked. A promise listed under two
 * gardens is one confirmation from the reader's account; where one listing says
 * the chain takes the reader by account, that one is sent, since a membership
 * wait would only hold what the chain already accepts.
 */
function onePerPromise(commitments: readonly ConfirmationRequest[]): ConfirmationRequest[] {
  const unique = new Map<string, ConfirmationRequest>();
  for (const request of commitments) {
    const key = keyOf(request.commitmentId);
    const kept = unique.get(key);
    if (!kept || (request.membershipNotRequired && !kept.membershipNotRequired)) {
      unique.set(key, request);
    }
  }
  return [...unique.values()];
}

export async function sendConfirmations(
  input: ConfirmationSendInput
): Promise<ConfirmationProgress[]> {
  const { queue, sender, owner, chainId } = input;
  const requests = onePerPromise(input.commitments);
  const progress = new Map<string, ConfirmationProgress>(
    requests.map(({ commitmentId }) => [
      keyOf(commitmentId),
      { commitmentId, status: "waiting", txHash: null, jobId: null },
    ])
  );
  const tell = (key: string, patch: Partial<ConfirmationProgress>) => {
    const next = { ...(progress.get(key) as ConfirmationProgress), ...patch };
    progress.set(key, next);
    try {
      input.onRow?.(next);
    } catch (error) {
      logger.warn("[confirm-send] a progress report threw", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };
  const ended = (
    key: string,
    result: ProcessJobResult,
    miss: () => SeedCopyMiss,
    txHash: string | null
  ) => {
    if (result.success) tell(key, { status: "confirmed", txHash: result.txHash ?? txHash });
    else if (result.skipped) tell(key, { status: "later", txHash: result.txHash ?? txHash });
    else tell(key, { status: "not-sent", miss: miss() });
  };

  // A confirmation queued before keeps its job, and this is that same job: the
  // queue admits one per promise, and `retryJob` gives a spent one a fresh run.
  const live = new Map<string, string>();
  for (const job of await queue.getJobs(owner, { kind: "confirmation", synced: false })) {
    const key = confirmedBy(job.payload);
    if (key) live.set(key, job.id);
  }
  const admitted: Array<{ key: string; jobId: string }> = [];
  for (const request of requests) {
    const key = keyOf(request.commitmentId);
    try {
      const existing = live.get(key);
      if (existing) await queue.retryJob(existing);
      const jobId =
        existing ??
        (await queue.addJob(
          "confirmation",
          {
            action: "confirm",
            commitmentId: request.commitmentId,
            gardenAddress: request.gardenAddress,
            ...(request.membershipNotRequired ? { membershipNotRequired: true } : {}),
          },
          owner,
          { chainId }
        ));
      tell(key, { jobId });
      admitted.push({ key, jobId });
    } catch (error) {
      logger.error("[confirm-send] a confirmation could not be queued", {
        commitmentId: key,
        error: error instanceof Error ? error.message : String(error),
      });
      tell(key, { status: "not-sent", miss: "failed" });
    }
  }

  const probed = await confirmationSendMode(sender, chainId);
  if (!sender) {
    for (const { key } of admitted) tell(key, { status: "later" });
  } else if (probed === "bundle" && !input.oneByOne) {
    const batchBudget = sender.authMode === "passkey" ? confirmationBudget(chainId) : null;
    for (const chunk of chunkCopies(admitted, CONFIRMATION_BUNDLE_SIZE)) {
      const bundle = createBundlingSender(
        sender,
        chunk.map(({ jobId }) => jobId),
        {
          onAsking: () => chunk.forEach(({ key }) => tell(key, { status: "wallet" })),
          onAccepted: () => chunk.forEach(({ key }) => tell(key, { status: "confirming" })),
          ...(batchBudget ? { batchBudget } : {}),
        }
      );
      for (const { key } of chunk) tell(key, { status: "preparing" });
      const results = await Promise.all(
        chunk.map(({ jobId }) =>
          queue
            .processJob(jobId, { transactionSender: bundle.senderFor(jobId), explicit: true })
            .finally(() => bundle.finished(jobId))
        )
      );
      const outcome = await bundle.outcome;
      for (const [index, { key, jobId }] of chunk.entries()) {
        const result = results[index] as ProcessJobResult;
        const bundled = bundle.sentBy(jobId);
        ended(
          key,
          result,
          // One that finished without handing its call over sent nothing in this pass.
          () => (bundled ? missOfBundle(outcome, result.error) : missOfSend(result.error, true)),
          bundled && outcome.status === "sent" ? outcome.hash : null
        );
      }
    }
  } else {
    for (const { key, jobId } of admitted) {
      tell(key, { status: "preparing" });
      const { sender: watched, watch } = watchedSender(sender);
      let txHash: string | null = null;
      const result = await queue.processJob(jobId, {
        transactionSender: watched,
        explicit: true,
        onPhase: (phase: JobSendPhase) => {
          if (phase.stage === "wallet") tell(key, { status: "wallet" });
          else if (phase.stage === "confirming") {
            txHash = phase.txHash;
            tell(key, { status: "confirming", txHash });
          }
        },
      });
      ended(key, result, () => missOfSend(watch.error ?? result.error, !watch.crossed), txHash);
    }
  }

  await settleWhatStays(progress, queue, owner, tell);
  return requests.map(
    ({ commitmentId }) => progress.get(keyOf(commitmentId)) as ConfirmationProgress
  );
}

/**
 * What the pass leaves behind. A confirmation that provably never reached the
 * chain is cleared from the queue, as a declined single confirmation is, so
 * nothing waits on this device for a send the steward did not make; one the
 * queue won't let go of may have gone after all, and stays. One left queued
 * after it went out says whether it waits for a Safe's signers.
 */
async function settleWhatStays(
  progress: Map<string, ConfirmationProgress>,
  queue: ConfirmationQueue,
  owner: Address,
  tell: (key: string, patch: Partial<ConfirmationProgress>) => void
): Promise<void> {
  for (const [key, row] of progress) {
    if (row.status !== "not-sent" || !row.jobId || !PROVABLY_UNSENT.has(row.miss)) continue;
    const discarded = await queue.discardJob(row.jobId).catch(() => false);
    tell(key, discarded ? { jobId: null } : { miss: "failed" });
  }
  const later = [...progress].filter(([, row]) => row.status === "later" && row.jobId);
  if (later.length === 0) return;
  const jobs = await queue.getJobs(owner, { kind: "confirmation", synced: false }).catch(() => []);
  for (const [key, row] of later) {
    const job = jobs.find((candidate) => candidate.id === row.jobId);
    if (job && recordedSendAwaiting(job) === "safe-signers")
      tell(key, { awaiting: "safe-signers" });
  }
}
