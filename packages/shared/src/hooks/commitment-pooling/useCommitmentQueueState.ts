/**
 * useCommitmentQueueState Hook
 *
 * What the offline queue currently holds for this member's commitments.
 *
 * Both of the things this replaces were local React state, and both were the
 * wrong shape for the same reason. A flag set when an act is queued never hears
 * that the act landed, so the screen stays suppressed for the component's
 * lifetime. A counter incremented on `job:failed` never resets, is lost on
 * unmount, and double-counts when two components subscribe.
 *
 * The queue already knows all of this and survives both remount and navigation,
 * so it is asked rather than mirrored.
 *
 * @module hooks/commitment-pooling/useCommitmentQueueState
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { SETTLEMENT_ENABLED } from "../../config/app";

import { commitmentPoolingKeys } from "../../config/query-keys/commitment-pooling";
import { useJobQueueEvents } from "../../modules/job-queue/event-bus";
import { DEFAULT_CHAIN_ID } from "../../config/default-chain";
import { jobQueueDB } from "../../modules/job-queue/db";
import { jobQueue } from "../../modules/job-queue/default-instance";
import { isDiscardableJob } from "../../modules/job-queue/job-recovery";
import {
  hasRecordedSend,
  isTerminallyFailedJob,
  mayHaveUnrecordedSend,
  recordedSendAwaiting,
} from "../../modules/job-queue/queue-policy";
import { creationRefusalOf } from "../../modules/commitment-pooling/creation-standing";
import {
  CONSIDERATION_RAIL_ORDINAL,
  type CommitmentJobKind,
  type ConfirmationJobPayload,
  type CreationRefusal,
} from "../../modules/commitment-pooling/job-types";
import {
  COMMITMENT_JOB_KINDS,
  commitmentJobPrerequisite,
} from "../../modules/commitment-pooling/jobs";
import type { Job } from "../../types/job-queue";
import type { Address } from "../../types/domain";
import { compareAddresses } from "../../utils/blockchain/address";
import { parseContractError } from "../../utils/errors/contract-errors";
import { classifyTxError } from "../../utils/errors/tx-error-classifier";

/**
 * Why a queued act's last send did not go, as translated copy a row may show:
 * a message id and the values it takes, never the queue's own text.
 */
export interface FailedSendReason {
  messageId: string;
  values?: Record<string, string>;
  /**
   * The wallet was on another network, or would not move to the one the act
   * needed. A declined switch marks an act as a declined signature does, so a
   * row reads this to say which of the two it was.
   */
  walletNetwork?: true;
}

/** A commitment composed on this phone that has not reached the chain yet. */
export interface PendingCommitmentCreation {
  jobId: string;
  chainId: number;
  poolId: string;
  direction: "OFFER" | "REQUEST";
  title: string | null;
  unitLabel: string;
  targetUnits: string;
  /** Waiting for the member's garden hat; consumes no retries. */
  waitingForMembership: boolean;
  /** An unsent reward is retained for a later release; recorded sends still reconcile. */
  settlementDeferred?: boolean;
  /** An unsent reward held because the garden's settlement account isn't active. */
  waitingForSettlementAccount?: boolean;
  /** Gave up after its attempts; retry or discard are the member's call. */
  failed: boolean;
  /**
   * Why the queue refused it before it was sent: an action it names had closed, or its season or
   * campaign had ended. It is never sent, so Discard is the only way out. Set only on a failed one.
   */
  refusal?: CreationRefusal;
  /**
   * Whether throwing it away is safe. A creation whose transaction was already
   * broadcast keeps its record so a retry can recover the commitment instead
   * of filing a second one.
   */
  discardable: boolean;
  /** Frozen deadline for a display-group copy; absent on legacy creations. */
  groupDueDate?: string;
  /** A send of it may still land: it is only checked, never dropped, even past its deadline. */
  hasRecordedSend?: boolean;
  /** Queued before its sends were recorded, so a try that failed may have gone out all the same. */
  mayHaveUnrecordedSend?: boolean;
  /** Why its last send did not go; absent when none has failed, and once it is tried again. */
  sendFailure?: FailedSendReason;
  createdAt: number;
}

/**
 * An act on an existing commitment that is still on this phone: taken, not
 * sent. The screen names it and offers Send Now and Discard, because a wallet
 * reader has no background flush to send it for them.
 */
export interface PendingCommitmentAct {
  jobId: string;
  kind: CommitmentJobKind;
  /** Submission asks the confirmer to review; confirmation records their decision. */
  confirmationAction?: ConfirmationJobPayload["action"];
  /** Why the last flush left it waiting, when the queue recorded a reason. */
  waitingReason: string | null;
  /** Its send on record is a Safe proposal, waiting for the Safe's signers (PRD-1564). */
  awaiting?: "safe-signers";
  /** Whether throwing it away is safe (its transaction was never sent). */
  discardable: boolean;
  /** Why its last send failed; absent when none has, and once it is tried again. */
  sendFailure?: FailedSendReason;
  createdAt: number;
}

export type CommitmentFailureReason =
  | "mismatchedWork"
  | "sourceWorkFailed"
  | "membershipLost"
  | "commitmentClosed"
  | "identityConflict"
  | "unavailable"
  | "uploadPolicyRequired";

export interface FailedCommitmentJob {
  jobId: string;
  kind: CommitmentJobKind;
  /** When it last tried, so the promise's history can place the line. */
  at: number;
  discardable: boolean;
  /** A terminal cause safe to explain without exposing queue internals. */
  reason: CommitmentFailureReason | null;
  /** Identity conflicts cannot be repaired by replaying the same payload. */
  retryable: boolean;
}

export interface CommitmentQueueState {
  /** Commitments with an act queued and still trying. Keyed by decimal id. */
  pendingCommitmentIds: ReadonlySet<string>;
  /** Commitment work that gave up. Terminal jobs never retry on their own. */
  failedCount: number;
  /** Which commitments those failures belong to, so a surface can name them. */
  failedCommitmentIds: ReadonlySet<string>;
  /**
   * The failed job behind each of those, so the commitment's own screen can
   * offer retry and discard rather than only an alert. A terminal record that
   * nobody can reach drives the alert forever and keeps its media with it.
   */
  failedJobs: ReadonlyMap<string, FailedCommitmentJob>;
  /** The act still waiting on each commitment, keyed by decimal id. */
  pendingActs: ReadonlyMap<string, PendingCommitmentAct>;
  /** True while a new commitment is still waiting to be placed. */
  hasPendingCreate: boolean;
  /** Every creation still on this phone, failed ones included, newest first. */
  pendingCreates: PendingCommitmentCreation[];
  /** Proof still on this phone, failed ones included, newest first: Your Work lists it. */
  proofJobs: Job[];
  /**
   * Queued work that a queued link ties to a promise, by its job id and its
   * client work id, so Your Work can mark it "For a promise".
   */
  linkedWorkIds: ReadonlySet<string>;
  /** Non-failed queued `workLink` counts keyed by `${commitmentId}:${requirementIndex}`. */
  pendingWorkLinkCounts?: ReadonlyMap<string, number>;
  /**
   * Promises this member is taking up from this phone, by decimal id: a claim
   * queued, sending, or failed and not yet discarded. A promise listed here is
   * not offered for taking up again.
   */
  takeUpIds: ReadonlySet<string>;
  /**
   * Sent work whose link to its promise gave up, by client work id and, for work sent from this
   * phone, by its record id (lowercased), so Your Work's row names the stage that stopped.
   */
  failedLinkWorkIds: ReadonlySet<string>;
  /**
   * The queue could not be read. Distinct from "nothing is queued": a surface
   * that treats a failed read as an empty queue re-enables an act already
   * taken and reports no failures when it cannot see any.
   */
  isUnavailable: boolean;
  /**
   * The queue's first read is still in flight, so nothing is known to be queued
   * or not yet. A surface that offers an act waits rather than read it as empty.
   */
  isLoading: boolean;
  /**
   * The queue is being read again, a cached answer's included, or a failed read waits to be tried
   * again (the app is away): what it says may still change.
   */
  isFetching: boolean;
  refresh: () => void;
}

/** Only the acts that name a commitment can be attributed to one. */
function commitmentIdOf(job: Job): string | null {
  const payload = job.payload as { commitmentId?: bigint | string } | undefined;
  if (payload?.commitmentId === undefined) return null;
  return String(payload.commitmentId);
}

function explainTerminalFailure(
  lastError?: string
): Pick<FailedCommitmentJob, "reason" | "retryable"> {
  if (!lastError) return { reason: null, retryable: true };
  if (lastError === "unavailable:upload-policy-required")
    return { reason: "uploadPolicyRequired", retryable: true };
  if (lastError.startsWith("unavailable:")) return { reason: "unavailable", retryable: true };
  if (!lastError.startsWith("identity_conflict:")) return { reason: null, retryable: true };

  const reason = lastError.slice("identity_conflict:".length);
  if (reason === "work-identity-conflict" || reason === "work-link-payload-mismatch") {
    return { reason: "mismatchedWork", retryable: false };
  }
  if (reason === "source-work-terminal") {
    return { reason: "sourceWorkFailed", retryable: false };
  }
  if (reason === "membership-lost") return { reason: "membershipLost", retryable: false };
  if (reason === "commitment-frozen" || reason === "commitment-terminal") {
    return { reason: "commitmentClosed", retryable: false };
  }
  return { reason: "identityConflict", retryable: false };
}

/**
 * Why a send that failed did not go. A wallet on another network says which one
 * the act needed; any other failure reads as its kind (the connection, gas, a
 * refusal by the chain), in the words inline transaction errors already use.
 */
function explainFailedSend(lastError?: string): FailedSendReason | undefined {
  if (!lastError) return undefined;
  const parsed = parseContractError(lastError);
  if (parsed.name === "WalletOnAnotherNetwork" && parsed.messageKey) {
    return {
      messageId: parsed.messageKey,
      ...(parsed.messageValues ? { values: parsed.messageValues } : {}),
      walletNetwork: true,
    };
  }
  return { messageId: classifyTxError(lastError).messageKey };
}

/**
 * What an earlier version stored for a creation that went out and was never answered. A phone
 * keeps that text across App updates, and it is all such a job has to say so.
 */
const EARLIER_UNANSWERED_SEND = "transaction-confirmation-pending";

/**
 * Why a creation still on this phone did not go. One that waits for the chain has not failed,
 * whatever an earlier try left behind, and one whose lost send never landed reads as not sent.
 */
function explainUnsentCreation(job: Job): FailedSendReason | undefined {
  if (job.meta?.waitingReason === "awaiting-confirmation") return undefined;
  if (mayHaveUnrecordedSend(job) && job.lastError === EARLIER_UNANSWERED_SEND) return undefined;
  if (job.meta?.waitingReason === "send-intent-expired")
    return { messageId: "app.pool.queued.notSentNote" };
  return explainFailedSend(job.lastError);
}

/**
 * The viewer is passed in rather than resolved here: every caller already knows
 * who is reading, and a second identity source is a second thing that can
 * disagree about it.
 */
/**
 * Why an act still on this phone waits. A send on record is the answer
 * whatever the stored reason says: the reason can outlive the record, and the
 * record is what keeps the act from being dropped or sent twice. An act the
 * person declined, or whose lost send was reopened, waits for their own send:
 * nothing was sent, so it reads as a send that never went.
 */
function pendingActWaitingReason(job: Job): string | null {
  if (hasRecordedSend(job)) return "awaiting-confirmation";
  if (job.meta?.requiresExplicitSend) return "send-intent-expired";
  const reason = job.meta?.waitingReason;
  return typeof reason === "string" && reason !== "awaiting-confirmation" ? reason : null;
}

interface QueueRead {
  jobs: Job[];
  /** The record id of each sent work whose link gave up, lowercased. */
  failedLinkRecordIds: string[];
}

/**
 * A sent work's row names it by its record id, which its link does not keep. The work's
 * completion on this phone does, for work sent from here.
 */
async function recordIdsOfFailedLinks(jobs: Job[], viewer: Address): Promise<string[]> {
  const ids: string[] = [];
  for (const job of jobs) {
    const { clientWorkId } = job.payload as { clientWorkId?: string };
    if (job.kind !== "workLink" || !clientWorkId || !isTerminallyFailedJob(job)) continue;
    const completion = await jobQueueDB.getWorkCompletion(
      viewer,
      job.chainId ?? DEFAULT_CHAIN_ID,
      clientWorkId
    );
    if (completion?.workUID) ids.push(completion.workUID.toLowerCase());
  }
  return ids;
}

export function useCommitmentQueueState(viewer?: Address | null): CommitmentQueueState {
  const queryClient = useQueryClient();
  const queryKey = useMemo(() => commitmentPoolingKeys.queueState(viewer), [viewer]);

  // One query per reader rather than one per mount. Home, the sheet and the
  // detail screen all ask, and react-query serves them from a single read
  // instead of three scans of the whole queue on every job event.
  const query = useQuery({
    queryKey,
    enabled: Boolean(viewer),
    queryFn: async (): Promise<QueueRead> => {
      const all = await jobQueue.getJobs(viewer as string);
      const jobs = all.filter(
        (job) =>
          (job.chainId ?? DEFAULT_CHAIN_ID) === DEFAULT_CHAIN_ID &&
          compareAddresses(job.userAddress, viewer) &&
          COMMITMENT_JOB_KINDS.includes(job.kind as never)
      );
      return { jobs, failedLinkRecordIds: await recordIdsOfFailedLinks(jobs, viewer as Address) };
    },
    // The queue is this phone's own storage, so no read of it waits for a connection: not a
    // first read, nor another try of a failed one. Offline, the queue still answers.
    networkMode: "always",
    staleTime: Number.POSITIVE_INFINITY,
    // The event bus is in-process, so a second tab never hears the first one
    // queue something. Without this it would keep offering an act already
    // taken, which is the double-enqueue this whole mechanism exists to stop.
    refetchOnWindowFocus: "always",
    // Nor does a cached answer hear what was queued while no screen that reads it was open, so a
    // screen that opens reads the queue again. The app's reading cache never answers for it: a
    // copy from an earlier visit would leave out a promise made since.
    refetchOnMount: "always",
    persister: undefined,
  });

  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey });
  }, [queryClient, queryKey]);

  // A flush that only moved a job to waiting (membership not yet granted, a
  // gateway down) rewrites the record without a completed or failed event, and
  // the query never goes stale on its own. The sync-completed event is the one
  // signal every flush emits, so the stored state is re-read on it.
  useJobQueueEvents(["job:added", "job:completed", "job:failed", "queue:sync-completed"], refresh, [
    refresh,
  ]);

  return useMemo(() => {
    const jobs: Job[] = query.data?.jobs ?? [];
    const failedLinkWorkIds = new Set<string>(query.data?.failedLinkRecordIds);
    const pendingCommitmentIds = new Set<string>();
    const failedCommitmentIds = new Set<string>();
    const failedJobs = new Map<string, FailedCommitmentJob>();
    const pendingActs = new Map<string, PendingCommitmentAct>();
    const pendingCreates: PendingCommitmentCreation[] = [];
    const proofJobs: Job[] = [];
    const linkedWorkIds = new Set<string>();
    const pendingWorkLinkCounts = new Map<string, number>();
    const takeUpIds = new Set<string>();
    let failedCount = 0;
    let hasPendingCreate = false;
    // Add and Send's send waits behind its proof. Until the proof lands the
    // promise speaks for the proof, so the send holds the acts but not the notice.
    const queuedIds = new Set(jobs.filter((job) => !job.synced).map((job) => job.id));
    const waitsForQueuedProof = (job: Job) =>
      queuedIds.has(commitmentJobPrerequisite(job.kind, job.payload) ?? "");

    for (const job of jobs) {
      if (job.synced) continue;
      if (job.kind === "evidence") proofJobs.push(job);
      if (job.kind === "workLink") {
        const link = job.payload as { sourceWorkJobId?: string; clientWorkId?: string };
        if (link.sourceWorkJobId) linkedWorkIds.add(link.sourceWorkJobId);
        if (link.clientWorkId) linkedWorkIds.add(link.clientWorkId);
      }
      const commitmentId = commitmentIdOf(job);
      if (job.kind === "claim" && commitmentId) takeUpIds.add(commitmentId);
      const failed = isTerminallyFailedJob(job);
      if (job.kind === "commitment") {
        const payload = job.payload as {
          poolId?: bigint | string;
          direction?: number;
          metadata?: { title?: string; displayGroup?: { id: string } };
          dueDate?: bigint | string;
          unitLabel?: string;
          targetUnits?: bigint | string;
          consideration?: { rail: number };
        };
        const refusal = failed ? creationRefusalOf(job.lastError) : null;
        pendingCreates.push({
          jobId: job.id,
          chainId: job.chainId ?? DEFAULT_CHAIN_ID,
          poolId: String(payload.poolId ?? ""),
          direction: payload.direction === 1 ? "REQUEST" : "OFFER",
          title: payload.metadata?.title ?? null,
          unitLabel: payload.unitLabel ?? "",
          targetUnits: String(payload.targetUnits ?? ""),
          waitingForMembership: !failed && job.meta?.waitingReason === "membership-unavailable",
          settlementDeferred:
            !SETTLEMENT_ENABLED &&
            payload.consideration?.rail === CONSIDERATION_RAIL_ORDINAL.CELO_SETTLEMENT &&
            isDiscardableJob(job),
          waitingForSettlementAccount:
            SETTLEMENT_ENABLED && !failed && job.meta?.waitingReason === "settlement-unavailable",
          failed,
          ...(refusal ? { refusal } : {}),
          discardable: isDiscardableJob(job),
          ...(payload.metadata?.displayGroup && payload.dueDate
            ? { groupDueDate: String(payload.dueDate) }
            : {}),
          // Discardability also accounts for a broadcast retained in memory, and for the
          // transaction an earlier version kept in the job's meta.
          hasRecordedSend: !isDiscardableJob(job),
          mayHaveUnrecordedSend: mayHaveUnrecordedSend(job),
          // One that gave up says so in its own words, not as a failed send.
          sendFailure: failed ? undefined : explainUnsentCreation(job),
          createdAt: job.createdAt,
        });
      }
      if (failed && job.kind === "workLink") {
        const { clientWorkId } = job.payload as { clientWorkId?: string };
        if (clientWorkId) failedLinkWorkIds.add(clientWorkId);
      }
      if (failed) {
        failedCount += 1;
        if (commitmentId) {
          failedCommitmentIds.add(commitmentId);
          failedJobs.set(commitmentId, {
            jobId: job.id,
            kind: job.kind as CommitmentJobKind,
            at: job.lastAttemptAt ?? job.createdAt,
            discardable: isDiscardableJob(job),
            ...explainTerminalFailure(job.lastError),
          });
        }
        continue;
      }
      if (commitmentId) {
        pendingCommitmentIds.add(commitmentId);
        if (job.kind === "workLink") {
          const { requirementIndex } = job.payload as { requirementIndex?: number };
          if (typeof requirementIndex === "number") {
            const key = `${commitmentId}:${requirementIndex}`;
            pendingWorkLinkCounts.set(key, (pendingWorkLinkCounts.get(key) ?? 0) + 1);
          }
        }
        if (waitsForQueuedProof(job)) continue;
        const awaiting = recordedSendAwaiting(job);
        pendingActs.set(commitmentId, {
          jobId: job.id,
          kind: job.kind as CommitmentJobKind,
          ...(job.kind === "confirmation"
            ? { confirmationAction: (job.payload as ConfirmationJobPayload).action }
            : {}),
          waitingReason: pendingActWaitingReason(job),
          ...(awaiting ? { awaiting } : {}),
          discardable: isDiscardableJob(job),
          sendFailure: explainFailedSend(job.lastError),
          createdAt: job.createdAt,
        });
      } else if (job.kind === "commitment") hasPendingCreate = true;
    }
    pendingCreates.sort((left, right) => right.createdAt - left.createdAt);
    proofJobs.sort((left, right) => right.createdAt - left.createdAt);

    return {
      pendingCommitmentIds,
      failedCount,
      failedCommitmentIds,
      failedJobs,
      pendingActs,
      hasPendingCreate,
      pendingCreates,
      proofJobs,
      linkedWorkIds,
      pendingWorkLinkCounts,
      takeUpIds,
      failedLinkWorkIds,
      isUnavailable: Boolean(viewer) && query.isError,
      // Pending covers a first read that is running or paused; without a reader nothing runs.
      isLoading: Boolean(viewer) && query.isPending,
      // TanStack reports a read that waits to be tried again paused, not fetching.
      isFetching: Boolean(viewer) && query.fetchStatus !== "idle",
      refresh,
    };
  }, [query.data, query.isError, query.isPending, query.fetchStatus, viewer, refresh]);
}
