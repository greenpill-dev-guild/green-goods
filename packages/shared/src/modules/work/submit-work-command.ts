import type { AuthMode } from "../../types/auth";
import { queuedOutcome, submitAdmittedWork, uncheckedOutcome } from "./admitted-submission";
import { connectivityStore } from "../../stores/connectivity";
import { jobQueueDB } from "../job-queue/db";
import { createOfflineTxHash, hasRecordedSend } from "../job-queue/queue-policy";
import {
  AwaitingWorkConfirmation,
  WorkTransactionReverted,
  reconcileWorkTransaction,
  isNetworkError,
} from "./work-confirmation";
export { isNetworkError } from "./work-confirmation";
import { findActionByUID } from "../../utils/action/parsers";
import { ConnectionNeededError } from "../../utils/errors/unsent-failures";
import { workActionFields } from "../../utils/eas/work-metadata";
import { resolveKnownWorkTitle, resolveWorkSubmissionTitle } from "../../utils/work/workTitles";
import type { Action, Address, Work, WorkDraft, WorkUploadCheckpoint } from "../../types/domain";
import type { JobQueueHandle, ProcessJobResult } from "../job-queue/ports";
import type { TransactionSender } from "../transactions/types";
import type { SimulateWorkSubmissionParams, SimulationDeps } from "./simulate";
import { suspendUploadPreparation } from "./upload-preparation";
import { type WalletSubmissionStage } from "./wallet-submission/types";
import type { DraftWorkLink, WorkJobPayload } from "../../types/job-queue";

export interface SubmitWorkCommand {
  linkIntent?: DraftWorkLink | null;
  assertOwnership?: () => void | Promise<void>;
  onBroadcast?: (hash: `0x${string}`) => Promise<void>;
  /** The admitted job is terminal and proven unsent; a retained identity may be retired. */
  onTerminalUnsentFailure?: () => void;
  /**
   * The queue holds the work from here: called once its admission is durable, before any send,
   * whatever the send then does.
   */
  onAdmitted?: () => void;
  onCheckpoint?: (checkpoint: WorkUploadCheckpoint) => Promise<void>;
  /** Supplied by a resumed journey; otherwise generated once before choosing a transport. */
  clientWorkId?: string;
  /**
   * The press that started this Submit (PRD-1601). The queued job keeps it, so its uploads'
   * signing requests, the queue's automatic retries included, name the same attempt.
   */
  attemptId?: string;
  authMode: AuthMode;
  gardenAddress: Address | null;
  actionUID: number | null;
  actions: Action[];
  userAddress: Address | null;
  chainId: number;
  draft: WorkDraft;
  images: File[];
  allowOfflineQueue: boolean;
  /** Retain an online send for confirmation recovery without offline fallback. */
  retainSubmission?: boolean;
}

export interface ResolvedSubmitWorkCommand extends SubmitWorkCommand {
  clientWorkId: string;
  gardenAddress: Address;
  actionUID: number;
  userAddress: Address;
  /**
   * The domain and slug an admitted job was stored with. They decide its metadata, not today's
   * actions list, so a job stored without them still publishes the metadata it already uploaded.
   */
  storedActionFields?: Pick<WorkJobPayload, "domain" | "actionSlug">;
}

export interface QueuedWorkSubmission {
  newlyAdmitted?: boolean;
  txHash: `0x${string}`;
  jobId: string;
  clientWorkId: string;
}

export interface SubmitWorkPorts {
  reconcile?: typeof reconcileWorkTransaction;
  newClientWorkId?: () => string;
  /** `confirm`: whether a send may start now; unstable connections queue instead. */
  connectivity: { isOnline: () => boolean; confirm: () => Promise<boolean> };
  clock: { now: () => number };
  simulate: (input: SimulateWorkSubmissionParams) => Promise<void>;
  queue: {
    /** Durable admission is required by the PWA runtime; injected legacy ports may omit it. */
    admit?: (input: ResolvedSubmitWorkCommand) => Promise<QueuedWorkSubmission>;
    /** The retained work whose send is already on record and may still land; null otherwise. */
    sendOnRecord?: (input: ResolvedSubmitWorkCommand) => Promise<QueuedWorkSubmission | null>;
    enqueue: (input: ResolvedSubmitWorkCommand) => Promise<QueuedWorkSubmission>;
    process: (
      jobId: string,
      sender: TransactionSender,
      assertOwnership?: SubmitWorkCommand["assertOwnership"]
    ) => Promise<ProcessJobResult>;
  };
  direct: {
    submitWork: (
      input: ResolvedSubmitWorkCommand,
      onProgress?: (stage: WalletSubmissionStage, message: string) => void
    ) => Promise<`0x${string}`>;
  };
  sender: TransactionSender | null;
  /** Holds background preparation back until the returned release, so it cannot claim this Submit's work. */
  suspendPreparation(): Promise<() => void>;
  onWalletStage?: (stage: WalletSubmissionStage, message: string) => void;
  onQueueFallback?: (optimistic: Work) => void | Promise<void>;
}

export type SubmitWorkOutcome =
  | {
      kind: "direct";
      txHash: `0x${string}`;
      sponsored: false;
      clientWorkId: string;
      jobId?: string;
    }
  | {
      kind: "queued" | "awaiting-confirmation";
      txHash: `0x${string}`;
      sponsored: boolean;
      jobId: string;
      clientWorkId: string;
      /**
       * The connection was not confirmed, so nothing went out now: queued work waits for it, and
       * a send already on record waits for it to be checked.
       */
      reason?: "connection-unconfirmed";
    }
  | {
      kind: "processed";
      txHash: `0x${string}`;
      sponsored: boolean;
      jobId: string;
      clientWorkId: string;
    };

export interface DefaultSubmitWorkPortOptions {
  sender: TransactionSender | null;
  jobQueue?: Pick<JobQueueHandle, "processJob">;
  simulationDeps?: SimulationDeps;
  onWalletStage?: SubmitWorkPorts["onWalletStage"];
  onQueueFallback?: SubmitWorkPorts["onQueueFallback"];
}

/** The selected action's own title; empty when it is not in the list, never a placeholder. */
function actionTitleOf(command: ResolvedSubmitWorkCommand): string {
  return findActionByUID(command.actions, command.actionUID)?.title ?? "";
}

/** A send starts only on a confirmed connection; ports without a check use the online signal. */
function resolveCommand(command: SubmitWorkCommand): ResolvedSubmitWorkCommand {
  if (!command.gardenAddress) {
    throw new Error("Garden must be selected before submitting work");
  }
  if (typeof command.actionUID !== "number") {
    throw new Error("Action must be selected before submitting work");
  }
  if (!command.userAddress) {
    throw new Error("User address is required for work submission");
  }
  return command as ResolvedSubmitWorkCommand;
}

export function buildOptimisticWork(
  command: SubmitWorkCommand,
  clock: SubmitWorkPorts["clock"]
): Work {
  const resolved = resolveCommand(command);
  const now = clock.now();
  return {
    id: `0xoffline_optimistic_${now}`,
    title: actionTitleOf(resolved),
    actionUID: resolved.actionUID,
    gardenAddress: resolved.gardenAddress,
    gardenerAddress: resolved.userAddress,
    feedback: resolved.draft.feedback || "",
    metadata: JSON.stringify({
      clientWorkId: resolved.clientWorkId,
      details: resolved.draft.details ?? {},
      timeSpentMinutes: resolved.draft.timeSpentMinutes,
    }),
    media: [],
    createdAt: Math.floor(now / 1000),
    status: "pending",
  };
}

export async function submitWork(
  command: SubmitWorkCommand,
  ports: SubmitWorkPorts
): Promise<SubmitWorkOutcome> {
  const resolved = resolveCommand({
    ...command,
    clientWorkId: command.clientWorkId ?? ports.newClientWorkId?.() ?? crypto.randomUUID(),
  });
  if ((resolved.allowOfflineQueue || resolved.retainSubmission) && ports.queue.admit) {
    // A wallet that has not answered is asked to reconnect before the work is
    // admitted (PRD-1499), once the connection is confirmed. On a connection that
    // is not, the work is admitted to wait, as it would be with the wallet there.
    // A send already on record needs no signature: its check goes ahead.
    const recorded = resolved.draft.uploadCheckpoint;
    if (
      resolved.authMode === "wallet" &&
      !(recorded?.transactionHash || recorded?.broadcast || recorded?.broadcastPending) &&
      ports.sender?.readyToSign?.() === false &&
      (await ports.connectivity.confirm())
    )
      ports.sender.assertReadyToSign?.();
    // Without the offline queue nothing is admitted that cannot be sent now: a
    // wallet signs its own send, and every other session needs the sender.
    if (!resolved.allowOfflineQueue) {
      if (resolved.authMode !== "wallet" && !ports.sender)
        throw new Error("submission-sender-unavailable");
      if (!(await ports.connectivity.confirm())) {
        // A send already on record is only checked from here, so it stays awaiting.
        const recorded = await ports.queue.sendOnRecord?.(resolved);
        if (recorded) return uncheckedOutcome(recorded, ports.sender);
        throw new ConnectionNeededError();
      }
    }
    return submitAdmittedWork(resolved, ports);
  }
  const online = await ports.connectivity.confirm();

  const awaitConfirmation = async (): Promise<SubmitWorkOutcome> => {
    if (!resolved.allowOfflineQueue)
      throw new AwaitingWorkConfirmation(resolved.draft.uploadCheckpoint!.transactionHash!);
    const queued = await ports.queue.enqueue(resolved);
    return {
      ...queuedOutcome(queued, ports.sender),
      kind: "awaiting-confirmation",
    } as SubmitWorkOutcome;
  };
  const checkpoint = resolved.draft.uploadCheckpoint;
  if (checkpoint?.transactionHash) {
    if (checkpoint.transactionReverted) {
      delete checkpoint.transactionHash;
      delete checkpoint.transactionReverted;
      await resolved.onCheckpoint?.(checkpoint);
    } else {
      const state = online
        ? await (ports.reconcile ?? reconcileWorkTransaction)(
            checkpoint.transactionHash,
            resolved.chainId
          )
        : "unresolved";
      if (state === "confirmed")
        return {
          kind: "direct",
          txHash: checkpoint.transactionHash,
          sponsored: false,
          clientWorkId: resolved.clientWorkId,
        };
      if (state === "reverted") {
        checkpoint.transactionReverted = true;
        await resolved.onCheckpoint?.(checkpoint);
        throw new WorkTransactionReverted(checkpoint.transactionHash);
      }
      return awaitConfirmation();
    }
  }

  if (resolved.authMode === "wallet") {
    if (!online) {
      if (!resolved.allowOfflineQueue) throw new ConnectionNeededError();
      return queuedOutcome(await ports.queue.enqueue(resolved), ports.sender);
    }

    ports.sender?.assertReadyToSign?.();
    try {
      const txHash = await ports.direct.submitWork(resolved, ports.onWalletStage);
      return { kind: "direct", txHash, sponsored: false, clientWorkId: resolved.clientWorkId };
    } catch (error) {
      if (error instanceof WorkTransactionReverted) {
        if (resolved.draft.uploadCheckpoint) {
          resolved.draft.uploadCheckpoint.transactionReverted = true;
          await resolved.onCheckpoint?.(resolved.draft.uploadCheckpoint);
        }
        throw error;
      }
      if (
        resolved.draft.uploadCheckpoint?.transactionHash ||
        error instanceof AwaitingWorkConfirmation
      )
        return awaitConfirmation();
      if (!isNetworkError(error)) throw error;
      if (!resolved.allowOfflineQueue) throw error;
      await ports.onQueueFallback?.(buildOptimisticWork(resolved, ports.clock));
      return queuedOutcome(await ports.queue.enqueue(resolved), ports.sender);
    }
  }

  // Every other session sends through a queued job, which only admission (above)
  // holds when the offline queue is off.
  if (!resolved.allowOfflineQueue) throw new Error("submission-requires-admission");

  if (online) {
    await ports.simulate({
      draft: resolved.draft,
      gardenAddress: resolved.gardenAddress,
      actionUID: resolved.actionUID,
      actionTitle: resolveWorkSubmissionTitle({
        actionTitle: actionTitleOf(resolved),
        actionUID: resolved.actionUID,
      }),
      chainId: resolved.chainId,
      images: resolved.images,
      accountAddress: resolved.userAddress,
    });
  }

  const queued = await ports.queue.enqueue(resolved);
  if (online && ports.sender) {
    const processed = await ports.queue.process(queued.jobId, ports.sender);
    // Queue admission is already durable. Failed execution stays in that queue
    // for retry; returning it retires the editable draft instead of enqueueing again.
    if (!processed.success && processed.error && !processed.skipped) {
      return queuedOutcome(queued, ports.sender);
    }
    if (processed.error === "awaiting-confirmation")
      return {
        ...queuedOutcome(queued, ports.sender),
        kind: "awaiting-confirmation",
      } as SubmitWorkOutcome;
    if (processed.success && processed.txHash) {
      return {
        kind: "processed",
        txHash: processed.txHash as `0x${string}`,
        sponsored: ports.sender.supportsSponsorship,
        jobId: queued.jobId,
        clientWorkId: queued.clientWorkId,
      };
    }
  }

  return queuedOutcome(queued, ports.sender);
}

export function createDefaultSubmitWorkPorts(
  options: DefaultSubmitWorkPortOptions
): SubmitWorkPorts {
  return {
    newClientWorkId: () => crypto.randomUUID(),
    connectivity: {
      isOnline: () => connectivityStore.getSnapshot(),
      confirm: () => connectivityStore.confirmOnline(),
    },
    clock: { now: () => Date.now() },
    simulate: async (input) => {
      const { simulateWorkSubmission } = await import("./simulate");
      return simulateWorkSubmission(input, options.simulationDeps);
    },
    queue: {
      admit: async (input) => {
        const admissionToken = crypto.randomUUID();
        const { jobQueue } = await import("../job-queue/default-instance");
        const { title: draftTitle, ...draft } = input.draft;
        // Stored now, while the actions list is at hand. Work queued without a
        // title was sent as "Action N", and that placeholder went on-chain.
        const action = findActionByUID(input.actions, input.actionUID);
        const title = resolveKnownWorkTitle({
          draftTitle,
          actionTitle: action?.title,
          actionUID: input.actionUID,
        });
        const jobId = await jobQueue.addJob(
          "work",
          {
            ...draft,
            ...(title ? { title } : {}),
            ...workActionFields(action),
            clientWorkId: input.clientWorkId,
            linkIntent: input.linkIntent,
            gardenAddress: input.gardenAddress,
            actionUID: input.actionUID,
            media: input.images,
          },
          input.userAddress,
          {
            chainId: input.chainId,
            clientWorkId: input.clientWorkId,
            authMode: input.authMode,
            admissionToken,
            ...(input.attemptId ? { attemptId: input.attemptId } : {}),
            ...(!input.allowOfflineQueue ? { requiresExplicitSend: true } : {}),
          }
        );
        const job = await jobQueueDB.getJob(jobId);
        return {
          jobId,
          clientWorkId: input.clientWorkId,
          txHash: createOfflineTxHash(jobId),
          newlyAdmitted: job?.meta?.admissionToken === admissionToken,
        };
      },
      sendOnRecord: async (input) => {
        const retained = (
          await jobQueueDB.getJobs({ userAddress: input.userAddress, kind: "work", synced: false })
        ).find(
          (job) =>
            job.chainId === input.chainId &&
            (job.payload as WorkJobPayload).clientWorkId === input.clientWorkId
        );
        // A reverted send is settled, not awaiting.
        const reverted =
          retained?.meta?.workTransactionReverted ||
          (retained?.payload as WorkJobPayload | undefined)?.uploadCheckpoint?.transactionReverted;
        return retained && hasRecordedSend(retained) && !reverted
          ? {
              jobId: retained.id,
              clientWorkId: input.clientWorkId,
              txHash: createOfflineTxHash(retained.id),
            }
          : null;
      },
      enqueue: async (input) => {
        const { submitWorkToQueue } = await import("./work-submission");
        return submitWorkToQueue(
          { ...input.draft },
          input.gardenAddress,
          input.actionUID,
          input.actions,
          input.chainId,
          input.images,
          input.userAddress,
          { newClientWorkId: () => input.clientWorkId }
        );
      },
      process: async (jobId, sender, assertOwnership) => {
        const queue = options.jobQueue ?? (await import("../job-queue")).jobQueue;
        // Only a Submit tap reaches this port, so the send is explicit.
        return queue.processJob(jobId, {
          transactionSender: sender,
          explicit: true,
          ...(assertOwnership ? { assertOwnership } : {}),
        });
      },
    },
    direct: {
      submitWork: async (input, onProgress) => {
        const { submitWorkDirectly } = await import("./wallet-submission");
        return submitWorkDirectly(
          input.draft,
          input.gardenAddress,
          input.actionUID,
          actionTitleOf(input),
          input.chainId,
          input.images,
          {
            onProgress,
            assertOwnership: input.assertOwnership,
            userAddress: input.userAddress,
            clientWorkId: input.clientWorkId,
            ...(input.storedActionFields ??
              workActionFields(findActionByUID(input.actions, input.actionUID))),
            attemptId: input.attemptId,
            checkpoint: input.draft.uploadCheckpoint,
            onCheckpoint: input.onCheckpoint,
            onBroadcast: input.onBroadcast,
          }
        );
      },
    },
    sender: options.sender,
    suspendPreparation: suspendUploadPreparation,
    onWalletStage: options.onWalletStage,
    onQueueFallback: options.onQueueFallback,
  };
}
