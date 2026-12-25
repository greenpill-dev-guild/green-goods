import { DEFAULT_CHAIN_ID } from "../../config/default-chain";
import { getOntologyChainMaturity } from "../../ontology/query";
import { connectivityStore } from "../../stores/connectivity";
import type { ApprovalJobPayload, Job, WorkJobPayload } from "../../types/job-queue";
import { isZeroAddress } from "../../utils/blockchain/address";
import { TX_RECEIPT_TIMEOUT_MS } from "../../utils/blockchain/polling";
import { getNetworkContracts } from "../../utils/blockchain/contracts";
import { scheduleTask, yieldToMain } from "../../utils/scheduler";
import { getStorageQuota } from "../../utils/storage/quota";
import { logger } from "../app/logger";
import { SW_MESSAGE } from "../app/service-worker-protocol";
import { COMMITMENT_JOB_KINDS } from "../commitment-pooling/jobs";
import { createCommitmentQueueAdmission } from "../commitment-pooling/queue-admission";
import { selectCommitmentPoolingAvailability } from "../commitment-pooling/selectors";
import { StrandedSendReopened } from "../work/stranded-intent";
import { UploadPolicyRequiredError } from "../work/upload-policy";
import {
  InvalidWorkAttachmentError,
  PendingHeicConversionError,
  UnpublishablePhotoError,
} from "../work/work-attachments";
import {
  acquireWorkJobs,
  AwaitingWorkConfirmation,
  isWorkSubmissionCancelled,
  WorkTransactionReverted,
} from "../work/work-confirmation";
import { jobQueueDB } from "./db";
import { jobQueueEventBus } from "./event-bus";
import { createJobExecutorRegistry, type JobExecutor } from "./executor-registry";
import {
  trackJobCreated,
  trackJobDiscarded,
  trackJobPermanentlyFailed,
  trackJobProcessed,
  trackJobProcessingError,
  trackJobAwaitingIndex,
  trackJobSkipped,
  trackJobStarted,
  trackPrivateQueueEvent,
  trackReceiptWaitLimitReached,
  trackStorageWarning,
} from "./job-analytics";
import { executeApprovalJob } from "./approval-executor";
import {
  APPROVAL_ALREADY_DECIDED_REASON,
  ApprovalAlreadyDecidedError,
} from "../work/submit-approval-command";
import { executeCommitmentQueueJob } from "./job-executors";
import { executeWorkJob } from "./work-executor";
import { createBrowserJobQueueLifecycle } from "./lifecycle";
import { mediaResourceManager } from "./media-resource-manager";
import type { JobExecution, JobQueueDependencies } from "./ports";
import { MAX_RETRIES } from "./queue-policy";

const browserLifecycle = createBrowserJobQueueLifecycle();

/**
 * What a failed send means, for the reasons work and decisions answer alike: a
 * send that may already be on-chain is confirmed rather than sent again, one
 * never found on-chain waits for the person, and a declined prompt is a choice
 * rather than a failure, so neither spends an attempt.
 */
function waitingAfterFailedSend(error: unknown): JobExecution | undefined {
  if (error instanceof AwaitingWorkConfirmation)
    return { status: "waiting", reason: "awaiting-confirmation" };
  if (error instanceof StrandedSendReopened)
    return { status: "waiting", reason: "send-intent-expired" };
  // Each executor has already held the declined job for an explicit send.
  if (isWorkSubmissionCancelled(error)) return { status: "waiting", reason: "send-cancelled" };
  return undefined;
}

function createDefaultExecutorRegistry() {
  const executors: Record<string, JobExecutor> = {
    work: async (jobId, job, chainId, sender) => {
      try {
        return {
          status: "complete",
          txHash: await executeWorkJob(jobId, job as Job<WorkJobPayload>, chainId, sender),
        };
      } catch (error) {
        const waiting = waitingAfterFailedSend(error);
        if (waiting) return waiting;
        if (error instanceof UploadPolicyRequiredError)
          return { status: "waiting", reason: "upload-policy-required" };
        if (error instanceof PendingHeicConversionError)
          return { status: "waiting", reason: error.reason };
        // A photo that cannot be published waits for the person, like one that will not convert.
        if (error instanceof UnpublishablePhotoError)
          return {
            status: "waiting",
            reason: error.video ? "video-needs-attention" : "photo-needs-attention",
          };
        if (error instanceof WorkTransactionReverted)
          return { status: "unavailable", reason: "work-transaction-reverted" };
        if (error instanceof InvalidWorkAttachmentError)
          return { status: "unavailable", reason: error.message };
        throw error;
      }
    },
    approval: async (_jobId, job, chainId, sender) => {
      try {
        return {
          status: "complete",
          txHash: await executeApprovalJob(job as Job<ApprovalJobPayload>, chainId, sender),
        };
      } catch (error) {
        const waiting = waitingAfterFailedSend(error);
        if (waiting) return waiting;
        // Decided elsewhere since it was kept: settled without a second decision.
        if (error instanceof ApprovalAlreadyDecidedError)
          return { status: "already-done", reason: APPROVAL_ALREADY_DECIDED_REASON };
        throw error;
      }
    },
  };
  for (const kind of COMMITMENT_JOB_KINDS) {
    executors[kind] = (jobId, job, chainId, sender) =>
      executeCommitmentQueueJob(jobId, job, chainId, sender);
  }
  return createJobExecutorRegistry(executors);
}

export function createDefaultJobQueueDependencies(): JobQueueDependencies {
  return {
    store: jobQueueDB,
    executionClaims: {
      acquire: (jobId, scope) => acquireWorkJobs(scope ? [scope, jobId] : [jobId]),
    },
    events: jobQueueEventBus,
    executors: createDefaultExecutorRegistry(),
    admission: createCommitmentQueueAdmission({
      isAvailable: (chainId) =>
        selectCommitmentPoolingAvailability(
          getOntologyChainMaturity("entity:commitment-pool", chainId)
        ).status === "available",
      moduleAddress: (chainId) => getNetworkContracts(chainId).commitmentPoolingModule,
      isUndeployed: isZeroAddress,
    }),
    analytics: {
      jobCreated: trackJobCreated,
      jobPermanentlyFailed: trackJobPermanentlyFailed,
      jobProcessed: trackJobProcessed,
      jobProcessingError: trackJobProcessingError,
      storageWarning: trackStorageWarning,
      privateEvent: trackPrivateQueueEvent,
      processingStarted: trackJobStarted,
      jobSkipped: trackJobSkipped,
      jobAwaitingIndex: trackJobAwaitingIndex,
      receiptWaitLimitReached: trackReceiptWaitLimitReached,
      jobDiscarded: trackJobDiscarded,
    },
    quota: { get: getStorageQuota },
    scheduler: {
      schedule: (task) => scheduleTask(task, { priority: "background" }),
      yield: yieldToMain,
    },
    connectivity: {
      isOnline: () => connectivityStore.getSnapshot(),
      canSend: async () => {
        if (connectivityStore.getStatusSnapshot().state === "offline") return "offline";
        // Probes at most once a minute, so a flush over many jobs neither stops
        // on its own age nor probes once per job.
        if (await connectivityStore.confirmForBackgroundWork()) return null;
        return connectivityStore.getStatusSnapshot().state === "offline"
          ? "offline"
          : "connection-unconfirmed";
      },
    },
    backgroundSync: {
      request() {
        if (typeof navigator !== "undefined") {
          navigator.serviceWorker?.controller?.postMessage({ type: SW_MESSAGE.REGISTER_SYNC });
        }
      },
    },
    clock: { now: () => Date.now() },
    config: {
      defaultChainId: DEFAULT_CHAIN_ID,
      maxRetries: MAX_RETRIES,
      storageQuotaCacheTTL: 30_000,
      receiptWaitLimitMs: TX_RECEIPT_TIMEOUT_MS,
    },
    lifecycle: {
      attach(cleanup) {
        return browserLifecycle.attach(() => {
          jobQueueEventBus.removeAllListeners();
          mediaResourceManager.cleanupAll();
          cleanup();
        });
      },
    },
    logger,
  };
}
