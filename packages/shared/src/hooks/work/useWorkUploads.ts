import { useMutation } from "@tanstack/react-query";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useIntl } from "react-intl";
import { toastService } from "../../components/toast";
import { DEFAULT_CHAIN_ID } from "../../config/default-chain";
import { logger } from "../../modules/app/logger";
import { createAttemptLinker } from "../../modules/app/sendActAnalytics";
import { appCodeRecovery } from "../../modules/app/cache-recovery";
import { jobQueueDB } from "../../modules/job-queue/db";
import { jobQueue } from "../../modules/job-queue/default-instance";
import {
  recordBestEffort,
  trackQueuedUploadFinished,
  trackQueuedUploadStarted,
} from "../../modules/job-queue/job-analytics";
import { takeUpOf } from "../../modules/job-queue/take-up-hold";
import { uploadOutcomeToast } from "../../modules/work/upload-outcome-toast";
import {
  prepareUploadsNow,
  scheduleUploadPreparation,
  uploadPreparationStore,
} from "../../modules/work/upload-preparation";
import type { UploadOutcome } from "../../modules/work/upload-queued-work";
import {
  isPendingUploadFor,
  type QueuedUploadStatus,
  queuedUploadStatus,
} from "../../modules/work/upload-state";
import { connectivityStore } from "../../stores/connectivity";
import type { Address } from "../../types/domain";
import type { ApprovalJobPayload, Job, WorkJobPayload } from "../../types/job-queue";
import { wasAskedToReconnect } from "../../utils/errors/unsent-failures";
import { useConnectivityStatus } from "../app/useOnlineStatus";
import { usePrimaryAddress } from "../auth/usePrimaryAddress";
import { useTransactionSender } from "../blockchain/useTransactionSender";
import { useLiveQuery } from "../utils/useLiveQuery";
import { type PressAccount, pressAccount, pressedByCurrentAccount } from "./workSubmissionFeedback";

/**
 * What background preparation is doing for one queued item it has not answered yet. It is
 * working on it, now or later in this pass; or a try failed and it will try again by itself;
 * or it waits, for everyone, on Data Saver, a steady connection, or an app update.
 */
export type ItemPreparation = "working" | "retrying" | "data-saver" | "connection" | "app-update";

/** How many of a queued work's files have uploaded, identical files each counted. */
export interface UploadProgress {
  uploaded: number;
  total: number;
}

export interface WorkUploads {
  /** Items Upload all sends now. */
  readyCount: number;
  /** Items still being prepared, including photos waiting for the decoder. */
  preparingCount: number;
  /** Items that cannot go until the person acts: refused, failed, or a photo that won't convert. */
  attentionCount: number;
  /** Every queued work and decision not sent yet. */
  queuedCount: number;
  /** Background preparation waits for Data Saver, until the person asks to prepare. */
  pausedForDataSaver: boolean;
  /** Items are being prepared now, or will be shortly; not waiting for the connection. */
  isPreparing: boolean;
  isUploading: boolean;
  /** Works whose decision from this device has not finished queue confirmation. */
  waitingDecisionWorkIds: ReadonlySet<string>;
  /**
   * The gardens those decisions write to, in lowercase, whatever the scope: a list reads each
   * one's works to show the decisions it lists (`useQueuedDecisions`).
   */
  waitingDecisionGardenIds: readonly string[];
  /** A review made on this device and still queued: its job, its upload, and when it was saved (ms). */
  decisionFor(
    workUID: string
  ): { jobId: string; status: QueuedUploadStatus; savedAt: number } | undefined;
  statusOf(jobId: string): QueuedUploadStatus | undefined;
  /** A work's uploaded files; undefined until its upload has recorded how many it expects. */
  uploadProgressOf(jobId: string): UploadProgress | undefined;
  /** What preparation is doing for this item, read when its status is still preparing. */
  preparationOf(jobId: string): ItemPreparation;
  upload(): Promise<UploadOutcome | undefined>;
  uploadOne(jobId: string): Promise<UploadOutcome | undefined>;
  retryOne(jobId: string): Promise<void>;
  checkOne(jobId: string): Promise<void>;
  prepareNow(): void;
  /** This phone's queue has not answered yet, so every list above may still be missing items. */
  isLoading: boolean;
  /** This phone's queue could not be read; `refetch` reads it again, with no connection. */
  isError: boolean;
  refetch(): void;
}

/** Whether a garden-scoped list shows an item naming these gardens (`useActiveGarden`). */
type GardenScopeFilter = (gardens: readonly (string | null | undefined)[]) => boolean;

/** One tap: every item, a garden's items, or the ones picked. */
type UploadTapRequest = { scope: "all" | "garden" | "selected"; jobIds?: readonly string[] };

/** A tap after an earlier one on the same items is its retry (PRD-1601). */
const tapOnItems = createAttemptLinker();
/** Each tap's attempt and the account that tapped, for its upload. */
const tapAttempts = new WeakMap<UploadTapRequest, PressAccount & { attemptId: string }>();

function uploadProgress(job: Job): UploadProgress | undefined {
  const checkpoint = (job.payload as WorkJobPayload).uploadCheckpoint;
  if (!checkpoint?.expectedHashes) return undefined;
  const { expectedHashes, files } = checkpoint;
  // Each file the person added counts, though identical ones upload once. A file uploaded
  // before the work was edited stays in the checkpoint and does not count.
  return {
    uploaded: expectedHashes.filter((hash) => files[hash]).length,
    total: expectedHashes.length,
  };
}

function summarize(
  jobs: Job[],
  userAddress: Address | null,
  chainId: number,
  inScope?: GardenScopeFilter
) {
  const statuses = new Map<string, QueuedUploadStatus>();
  const progressByJobId = new Map<string, UploadProgress>();
  const waitingDecisionWorkIds = new Set<string>();
  const waitingDecisionGardenIds = new Set<string>();
  const decisionsByWorkId = new Map<string, NonNullable<ReturnType<WorkUploads["decisionFor"]>>>();
  const scopedJobIds: string[] = [];
  let readyCount = 0;
  let preparingCount = 0;
  let attentionCount = 0;
  for (const job of jobs) {
    if (!isPendingUploadFor(job, userAddress, chainId)) continue;
    const status = queuedUploadStatus(job, { takeUp: takeUpOf(job, jobs) });
    statuses.set(job.id, status);
    if (job.kind === "work") {
      const progress = uploadProgress(job);
      if (progress) progressByJobId.set(job.id, progress);
    }
    if (job.kind === "approval") {
      const { workUID, gardenAddress } = job.payload as ApprovalJobPayload;
      const workId = workUID.toLowerCase();
      waitingDecisionWorkIds.add(workId);
      if (gardenAddress) waitingDecisionGardenIds.add(gardenAddress.toLowerCase());
      decisionsByWorkId.set(workId, { jobId: job.id, status, savedAt: job.createdAt });
    }
    // Work and decisions both name the garden they write to.
    if (inScope && !inScope([(job.payload as { gardenAddress?: string }).gardenAddress])) continue;
    scopedJobIds.push(job.id);
    // A sent item is still visible until the queue confirms it, but cannot be sent twice.
    if (status.state === "sent") continue;
    if (status.state === "ready") readyCount += 1;
    else if (
      status.state === "preparing" ||
      status.state === "photo-pending" ||
      status.state === "take-up-pending"
    )
      preparingCount += 1;
    else attentionCount += 1;
  }
  return {
    statuses,
    progressByJobId,
    decisionsByWorkId,
    waitingDecisionWorkIds,
    waitingDecisionGardenIds: [...waitingDecisionGardenIds],
    scopedJobIds,
    readyCount,
    preparingCount,
    attentionCount,
    queuedCount: readyCount + preparingCount + attentionCount,
  };
}

/**
 * Queued work and decisions for the work dashboard, and Upload all: one tap
 * that sends every prepared item with one signature. Opening the dashboard
 * also wakes background preparation.
 *
 * Given a garden scope (DL-129), the counts and Upload all cover only what the
 * scoped list shows: a control never acts outside the scope its sheet names.
 * The per-item lookups (`decisionFor`, `statusOf`) still answer for any item.
 */
export function useWorkUploads(options: { inScope?: GardenScopeFilter } = {}): WorkUploads {
  const { inScope } = options;
  const { formatMessage } = useIntl();
  const userAddress = usePrimaryAddress();
  const sender = useTransactionSender();
  const chainId = DEFAULT_CHAIN_ID;
  const live = useLiveQuery(userAddress?.toLowerCase() ?? null, () =>
    jobQueueDB.observeJobs({ userAddress: userAddress ?? "", synced: false })
  );
  const preparation = useSyncExternalStore(
    uploadPreparationStore.subscribe,
    uploadPreparationStore.getSnapshot,
    uploadPreparationStore.getSnapshot
  );
  const summary = useMemo(
    () => summarize(live.data ?? [], userAddress, chainId, inScope),
    [live.data, userAddress, chainId, inScope]
  );
  const connectivity = useConnectivityStatus();

  useEffect(() => {
    scheduleUploadPreparation();
  }, []);

  const mutation = useMutation({
    mutationFn: async (request: UploadTapRequest): Promise<UploadOutcome | undefined> => {
      const { jobIds } = request;
      if (!userAddress || !sender) {
        toastService.info({
          id: "work-uploads",
          title: formatMessage({ id: "app.uploads.notUploadedTitle" }),
          message: formatMessage({ id: "app.uploads.signInToUpload" }),
          context: "work uploads",
        });
        return undefined;
      }
      // Check before loading: the upload modules may not be on this device yet,
      // and an import that fails offline stays failed for the life of the page.
      if (!(await connectivityStore.confirmOnline())) return { status: "connection-unconfirmed" };
      // A wallet that has not answered is asked to reconnect before anything is sent.
      sender.assertReadyToSign?.();
      const [{ uploadQueuedWork }, { createDefaultUploadQueuedWorkPorts }] = await Promise.all([
        import("../../modules/work/upload-queued-work"),
        import("../../modules/work/upload-queued-work-defaults"),
      ]);
      const tap = tapAttempts.get(request);
      const ports = await createDefaultUploadQueuedWorkPorts();
      const { recordItem } = ports;
      // Like the tap's ending, its items are recorded only under the account that tapped.
      ports.recordItem = (job, record) => {
        if (tap && pressedByCurrentAccount(tap)) recordItem?.(job, record);
      };
      return uploadQueuedWork(
        { userAddress, chainId, sender, jobIds, attemptId: tap?.attemptId },
        ports
      );
    },
    // Each tap leaves its start before anything is signed, and its end, even one that sent
    // nothing: a page suspended mid-prompt still shows that someone tried (PRD-1495).
    // A record never decides the upload: both callbacks run inside the mutation.
    onMutate: (request) => {
      // A tap retries an earlier one only for the same account and the same items.
      const pressedBy = pressAccount(userAddress);
      const items = [...(request.jobIds ?? summary.scopedJobIds)].sort().join();
      const press = tapOnItems(`${pressedBy.account}:${request.scope}:${items}`);
      tapAttempts.set(request, { attemptId: press.attemptId, ...pressedBy });
      const tap = {
        ...press,
        scope: request.scope,
        authMode: sender?.authMode,
        // Its ending is recorded only under the account that tapped (PRD-1508), the way a
        // Submit's is: the tap's own address, which sign-in may place in telemetry later.
        ...pressedBy,
        startedAt: Date.now(),
      };
      recordBestEffort(() =>
        trackQueuedUploadStarted({
          ...press,
          scope: tap.scope,
          // What the person could send: the ready items in scope, not every item listed.
          itemCount:
            request.scope === "selected" ? (request.jobIds?.length ?? 0) : summary.readyCount,
          authMode: tap.authMode,
        })
      );
      return tap;
    },
    onSettled: (outcome, error, _request, tap) => {
      if (!tap || !pressedByCurrentAccount(tap)) return;
      recordBestEffort(() =>
        trackQueuedUploadFinished({
          attemptId: tap.attemptId,
          scope: tap.scope,
          authMode: tap.authMode,
          durationMs: Date.now() - tap.startedAt,
          status: error
            ? wasAskedToReconnect(error)
              ? "wallet-reconnect-required"
              : "stopped"
            : (outcome?.status ?? "not-signed-in"),
          sent: outcome && "sent" in outcome ? outcome.sent : 0,
          flagged: outcome && "flagged" in outcome ? outcome.flagged : 0,
          error: error ?? (outcome?.status === "failed" ? outcome.error : undefined),
        })
      );
    },
    onSuccess: (outcome) => {
      if (outcome?.status === "failed" && appCodeRecovery.report(outcome.error)) return;
      const toast = outcome && uploadOutcomeToast(outcome);
      if (!toast) return;
      if (outcome.status === "failed")
        logger.warn("[useWorkUploads] Upload all did not send", { error: outcome.error });
      toastService[toast.tone]({
        id: "work-uploads",
        context: "work uploads",
        title: formatMessage({ id: toast.title.id }, toast.title.values),
        message: formatMessage({ id: toast.message.id }, toast.message.values),
        ...("error" in toast ? { error: toast.error } : {}),
      });
    },
    onError: (error) => {
      // The reconnect prompt already asked, and the work is still queued.
      if (wasAskedToReconnect(error)) return;
      logger.error("[useWorkUploads] Upload all stopped", { error });
      if (appCodeRecovery.report(error)) return;
      toastService.error({
        id: "work-uploads",
        title: formatMessage({ id: "app.uploads.notSentTitle" }),
        message: formatMessage({ id: "app.uploads.failedMessage" }),
        context: "work uploads",
        error,
      });
    },
  });

  return {
    readyCount: summary.readyCount,
    preparingCount: summary.preparingCount,
    attentionCount: summary.attentionCount,
    queuedCount: summary.queuedCount,
    pausedForDataSaver: preparation.paused === "data-saver",
    // Preparation only runs on a working connection, and until it has loaded it reports no
    // pause. Its pause holds between items, so the bar does not flicker as each one starts.
    isPreparing:
      summary.preparingCount > 0 && preparation.paused === null && connectivity.state === "online",
    isUploading: mutation.isPending,
    waitingDecisionWorkIds: summary.waitingDecisionWorkIds,
    waitingDecisionGardenIds: summary.waitingDecisionGardenIds,
    decisionFor: (workUID) => summary.decisionsByWorkId.get(workUID.toLowerCase()),
    statusOf: (jobId) => summary.statuses.get(jobId),
    uploadProgressOf: (jobId) => summary.progressByJobId.get(jobId),
    preparationOf: (jobId) => {
      // A try under way outranks the backoff it may end with.
      if (preparation.activeJobId === jobId) return "working";
      // Preparation runs only on a confirmed connection, and before it loads it reports no pause.
      if (connectivity.state !== "online" || preparation.paused === "unconfirmed")
        return "connection";
      if (preparation.paused === "data-saver") return "data-saver";
      if (preparation.paused === "app-code") return "app-update";
      if (preparation.retryingJobIds.has(jobId)) return "retrying";
      // Hidden or held for a send, it resumes by itself as soon as it can.
      return "working";
    },
    // The upload reads each job's readiness again; scoped, it is handed this list's jobs only.
    upload: () =>
      mutation.mutateAsync(
        inScope ? { scope: "garden", jobIds: summary.scopedJobIds } : { scope: "all" }
      ),
    uploadOne: (jobId) => mutation.mutateAsync({ scope: "selected", jobIds: [jobId] }),
    retryOne: async (jobId) => {
      await jobQueue.retryJob(jobId);
      scheduleUploadPreparation();
    },
    checkOne: async (jobId) => {
      if (!sender || !(await connectivityStore.confirmOnline())) return;
      await jobQueue.processJob(jobId, { transactionSender: sender, explicit: true });
    },
    prepareNow: () => {
      void connectivityStore
        .confirmOnline()
        .then((confirmed) => {
          if (confirmed) {
            prepareUploadsNow();
            return;
          }
          toastService.info({
            id: "work-uploads",
            title: formatMessage({ id: "app.uploads.notUploadedTitle" }),
            message: formatMessage({ id: "app.work.connectionUnconfirmed" }),
            context: "work uploads",
          });
        })
        .catch((error) => {
          logger.error("[useWorkUploads] Preparation could not start", { error });
          toastService.error({
            id: "work-uploads",
            title: formatMessage({ id: "app.uploads.failedTitle" }),
            message: formatMessage({ id: "app.uploads.failedMessage" }),
            context: "work uploads",
            error,
          });
        });
    },
    isLoading: live.isLoading,
    isError: live.isError,
    refetch: live.retry,
  };
}
