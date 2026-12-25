import { connectivityStore } from "../../stores/connectivity";
import { useIntl } from "react-intl";
import {
  beginWorkSubmissionAttempt as beginAttempt,
  pressedByCurrentAccount,
  recordWorkSubmissionFailure,
  recordWorkSubmissionOutcome,
  recordWorkSubmissionStart,
  showWorkStillConfirming,
  showWorkSubmissionFailure,
  workSubmissionRecord,
} from "./workSubmissionFeedback";
import { createDraftUploadPersistence } from "../../modules/work/draft-upload";
import { WorkTransactionReverted } from "../../modules/work/work-confirmation";
import { draftDB } from "../../modules/job-queue/draft-db";
/** Submits work through the current auth mode and preserves durable retry progress. */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import {
  showWalletProgress,
  toastService,
  walletProgressToasts,
  workToasts,
} from "../../components/toast";
import { DEFAULT_CHAIN_ID } from "../../config/default-chain";
import { trackWorkWalletRequestStarted } from "../../modules/app/analytics-events";
import { addBreadcrumb } from "../../modules/app/error-tracking";
import {
  hasRecordedSend,
  hasRevertedWorkSend,
  isOfflineTxHash,
} from "../../modules/job-queue/queue-policy";
import {
  createDefaultSubmitWorkPorts,
  submitWork,
  type SubmitWorkOutcome,
} from "../../modules/work/submit-work-command";
import { useWorkFlowStore } from "../../stores/useWorkFlowStore";
import type { Work, WorkDraft } from "../../types/domain";
import { findActionByUID } from "../../utils/action/parsers";
import { resolveWorkSubmissionTitle } from "../../utils/work/workTitles";
import { hapticError, hapticSuccess } from "../../utils/app/haptics";
import { DEBUG_ENABLED, debugLog } from "../../utils/debug";
import { INDEXER_LAG_SCHEDULE_MS } from "../../config/query-keys/constants";
import { gardensKeys } from "../../config/query-keys/garden";
import { worksKeys } from "../../config/query-keys/work";
import { useTransactionSender } from "../blockchain/useTransactionSender";
import { useSafeMutation } from "../utils/useSafeMutation";
import { useProgressiveInvalidation, useTimeout } from "../utils/useTimeout";
import type { UseWorkMutationOptions, WorkMutationOrigin as Origin } from "./useWorkMutation.types";
import { useUploadPolicy } from "./useUploadPolicy";
import {
  assertWorkUploadConsent,
  UploadPolicyCancelledError,
} from "../../modules/work/upload-policy";

export type { UseWorkMutationOptions } from "./useWorkMutation.types";

/** Checks upload consent and owns a Work submission through queue admission, sending and recovery. */
export function useWorkMutation(options: UseWorkMutationOptions) {
  const {
    authMode,
    gardenAddress,
    actionUID,
    actions,
    userAddress,
    completeClientFlow = true,
    allowOfflineQueue = true,
    retainSubmission = false,
    onProgress,
    onSuccess,
    onError,
    onSettled,
    dependencies,
  } = options;
  const intl = useIntl();
  const uploadPolicy = useUploadPolicy(userAddress, intl.locale);
  const sender = useTransactionSender();
  const chainId = DEFAULT_CHAIN_ID;
  const queryClient = useQueryClient();
  const identity = `${authMode}:${userAddress?.toLowerCase()}:${chainId}`;
  const session = useRef({ identity, generation: 0 });
  if (session.current.identity !== identity)
    session.current = { identity, generation: session.current.generation + 1 };
  type Variables = { draft: WorkDraft; images: File[]; beforeAdmission?: () => Promise<boolean> };
  const origins = useRef(new WeakMap<Variables, Origin>());
  const ownsSession = (origin: Origin | undefined) =>
    Boolean(
      origin &&
        origin.identity === session.current.identity &&
        origin.generation === session.current.generation
    );
  const ownsFlow = (origin: Origin | undefined) =>
    ownsSession(origin) &&
    (!completeClientFlow || origin?.activeDraftId === useWorkFlowStore.getState().activeDraftId);
  const retainedCheckpoint = useRef<{
    id: string;
    checkpoint: NonNullable<WorkDraft["uploadCheckpoint"]>;
  } | null>(null);
  const walletRequestStartedJourneyRef = useRef<string | null>(null);
  const [lastSubmissionOutcome, setLastSubmissionOutcome] = useState<SubmitWorkOutcome | null>(
    null
  );
  const lastSubmissionOutcomeRef = useRef<SubmitWorkOutcome | null>(null);
  const retainedSubmission = useRef<{ scope: string; id: string } | null>(null);
  const journeyWork = useRef<{ scope: string; id: string } | null>(null);

  // Use managed timeout for toast dismissal to ensure cleanup on unmount
  const { set: scheduleToastDismiss } = useTimeout();
  // Progressive invalidation for indexer lag follow-up
  const lastGardenRef = useRef<string | null>(gardenAddress);
  const { start: scheduleFollowUp } = useProgressiveInvalidation(
    useCallback(() => {
      if (lastGardenRef.current) {
        queryClient.invalidateQueries({
          queryKey: worksKeys.online(lastGardenRef.current, chainId),
        });
        queryClient.invalidateQueries({
          queryKey: worksKeys.merged(lastGardenRef.current, chainId),
        });
        queryClient.invalidateQueries({
          queryKey: gardensKeys.memberReadinessForGarden(lastGardenRef.current, chainId),
        });
      }
    }, [queryClient, chainId]),
    INDEXER_LAG_SCHEDULE_MS
  );

  const mutation = useMutation({
    mutationFn: async (variables: Variables) => {
      const { draft, images } = variables;
      const origin = origins.current.get(variables);
      if (!origin || !ownsSession(origin)) throw new Error("submission-ownership-changed");
      const workSubmissionJourneyId = origin.journeyId;

      if (!gardenAddress) {
        throw new Error("Garden must be selected before submitting work");
      }
      if (typeof actionUID !== "number") {
        throw new Error("Action must be selected before submitting work");
      }
      if (!userAddress) {
        throw new Error("User address is required for work submission");
      }

      if (DEBUG_ENABLED) {
        const draftSummary = {
          hasFeedback: Boolean(draft.feedback),
          feedbackLength: draft.feedback?.length ?? 0,
          detailKeys: Object.keys(draft.details ?? {}),
          hasTags: Boolean(draft.tags?.length),
          hasAudioNotes: Boolean(draft.audioNotes?.length),
        };
        debugLog("[WorkMutation] Preparing work submission payload", {
          authMode,
          gardenAddress,
          actionUID,
          userAddress,
          imageCount: images.length,
          draftSummary,
        });
      }

      walletRequestStartedJourneyRef.current = null;
      const activeDraftId = origin.activeDraftId;
      const persistedDraft =
        completeClientFlow && activeDraftId ? await draftDB.getDraft(activeDraftId) : undefined;
      const persistence = persistedDraft
        ? await createDraftUploadPersistence(persistedDraft, draft, retainedCheckpoint)
        : {};
      if (retainSubmission) {
        const scope = `${origin.identity}:${origin.generation}:${gardenAddress}:${actionUID}`;
        if (retainedSubmission.current?.scope !== scope)
          retainedSubmission.current = { scope, id: crypto.randomUUID() };
      }
      const submission = retainSubmission ? retainedSubmission.current : null;
      origin.clientWorkId = submission?.id;
      // A draft names its work, but autosave keeps none when there is nothing to save, as when the
      // flow chose a garden's only action and nothing was added. Such work keeps one identity for
      // its journey, so a Submit after a declined prompt reaches the work the queue already holds
      // instead of admitting a second copy that could also be sent.
      let journeyWorkId: string | undefined;
      if (completeClientFlow && !submission && !persistedDraft?.clientWorkId) {
        const scope = `${origin.identity}:${origin.generation}:${origin.journeyId}:${gardenAddress}:${actionUID}`;
        if (journeyWork.current?.scope !== scope)
          journeyWork.current = { scope, id: crypto.randomUUID() };
        journeyWorkId = journeyWork.current.id;
      }
      const consentedDraft = { ...draft };
      if (origin.uploadConsent) consentedDraft.uploadConsent = origin.uploadConsent;
      const outcome = await submitWork(
        {
          ...persistence,
          ...(journeyWorkId ? { clientWorkId: journeyWorkId } : {}),
          ...(submission
            ? {
                clientWorkId: submission.id,
                onTerminalUnsentFailure: () => {
                  // A late failure must not retire a newer submission's identity.
                  if (retainedSubmission.current === submission) retainedSubmission.current = null;
                },
              }
            : {}),
          assertOwnership: () => {
            if (!ownsSession(origin)) throw new Error("submission-ownership-changed");
          },
          onAdmitted: () => {
            origin.admitted = true;
          },
          attemptId: origin.attempt.attemptId,
          authMode,
          gardenAddress,
          actionUID,
          actions,
          userAddress,
          chainId,
          draft: consentedDraft,
          images,
          allowOfflineQueue,
          retainSubmission,
        },
        createDefaultSubmitWorkPorts({
          sender,
          jobQueue: dependencies?.jobQueue,
          onWalletStage: (stage, message) => {
            if (!ownsFlow(origin)) return;
            if (
              stage === "wallet" &&
              walletRequestStartedJourneyRef.current !== workSubmissionJourneyId
            ) {
              walletRequestStartedJourneyRef.current = workSubmissionJourneyId;
              trackWorkWalletRequestStarted({
                ...workSubmissionRecord(origin.attempt),
                imageCount: images.length,
                submissionPhase: "wallet_request",
              });
            }

            if (stage === "complete") {
              walletProgressToasts.success();
            } else {
              showWalletProgress(stage, message, intl.formatMessage);
            }
            onProgress?.(stage, message);
          },
          onQueueFallback: (optimisticWork) => {
            if (!ownsSession(origin)) return;
            queryClient.setQueryData(
              worksKeys.merged(gardenAddress, chainId),
              (old: Work[] = []) => [optimisticWork, ...old]
            );
          },
        })
      );
      origin.outcome = outcome;
      // A changed draft must not hide a completed send from its caller: that
      // caller still owns scheduling the original commitment link. Only UI
      // effects belong to the current draft; account ownership remains required.
      if (ownsSession(origin)) lastSubmissionOutcomeRef.current = outcome;
      if (ownsFlow(origin)) {
        setLastSubmissionOutcome(outcome);
      }
      return outcome.txHash;
    },
    onMutate: async (variables) => {
      const flow = useWorkFlowStore.getState();
      const journeyId = flow.ensureWorkSubmissionJourneyId();
      const origin: Origin = {
        ...session.current,
        activeDraftId: flow.activeDraftId,
        journeyId,
        // One id per press; its endings keep what this press was for (PRD-1508, PRD-1601).
        attempt: beginAttempt({ journeyId, authMode, actionUID, gardenAddress }, userAddress),
      };
      origins.current.set(variables, origin);
      const work = { kind: "work", payload: variables.draft };
      const hasSubmissionContext = userAddress && gardenAddress && typeof actionUID === "number";
      if (hasSubmissionContext && (!hasRecordedSend(work) || hasRevertedWorkSend(work))) {
        const receipt = await uploadPolicy.request();
        if (!ownsFlow(origin)) throw new UploadPolicyCancelledError("flow-left");
        assertWorkUploadConsent(receipt, userAddress);
        origin.uploadConsent = receipt;
        if (variables.beforeAdmission && !(await variables.beforeAdmission()))
          throw new UploadPolicyCancelledError("before-admission");
        if (!ownsFlow(origin)) throw new UploadPolicyCancelledError("flow-left");
      }
      const workSubmissionJourneyId = origin.journeyId;

      if (DEBUG_ENABLED && variables) {
        debugLog("[WorkMutation] Starting work submission", {
          gardenAddress,
          actionUID,
          imageCount: variables.images.length,
        });
      }

      const actionTitle = resolveWorkSubmissionTitle({
        actionTitle: findActionByUID(actions, actionUID)?.title,
        actionUID,
      });
      addBreadcrumb("work_submission_started", {
        gardenAddress,
        actionUID,
        actionTitle,
        authMode,
        imageCount: variables?.images.length ?? 0,
        workSubmissionJourneyId,
      });
      recordWorkSubmissionStart(origin.attempt, { imageCount: variables?.images.length ?? 0 });

      // --- Optimistic cache insertion ---
      // Skip for online wallet users — submitWorkDirectly handles its own optimistic insert.
      // Only insert here for passkey users and offline wallet users (queue path).
      // NOTE: If the wallet path hits a network error and falls back to the queue,
      // the catch block inserts an optimistic entry at that point.
      const isWalletOnline = authMode === "wallet" && connectivityStore.getSnapshot();
      let previousMerged: Work[] | undefined;
      if (gardenAddress && userAddress) {
        await queryClient.cancelQueries({
          queryKey: worksKeys.merged(gardenAddress, chainId),
        });

        if (!ownsSession(origin)) throw new Error("submission-ownership-changed");
        previousMerged = queryClient.getQueryData<Work[]>(worksKeys.merged(gardenAddress, chainId));

        if (allowOfflineQueue && !isWalletOnline) {
          // Insert an optimistic Work entry so it appears instantly in lists
          const optimisticWork: Work = {
            id: `0xoffline_optimistic_${Date.now()}`,
            title: actionTitle || "",
            actionUID: actionUID ?? 0,
            gardenerAddress: userAddress,
            gardenAddress,
            feedback: variables.draft.feedback || "",
            metadata: JSON.stringify({
              details: variables.draft.details ?? {},
              timeSpentMinutes: variables.draft.timeSpentMinutes,
            }),
            media: [],
            createdAt: Math.floor(Date.now() / 1000),
            status: "pending",
          };

          queryClient.setQueryData(worksKeys.merged(gardenAddress, chainId), (old: Work[] = []) => [
            optimisticWork,
            ...old,
          ]);

          if (DEBUG_ENABLED) {
            debugLog("[WorkMutation] Inserted optimistic work entry", {
              optimisticId: optimisticWork.id,
              gardenAddress,
            });
          }
        }
      }

      const isOffline = !connectivityStore.getSnapshot();

      if (allowOfflineQueue && isOffline) {
        workToasts.savedOffline();
      } else if (authMode !== "wallet") {
        // For wallet mode, progress toasts are shown via onProgress callback
        workToasts.submitting();
      }

      return { previousMerged };
    },
    onSuccess: (txHash, variables) => {
      const origin = origins.current.get(variables);
      if (!origin || !ownsSession(origin)) return;
      // The ending is recorded even when the person has left the flow (PRD-1495).
      recordWorkSubmissionOutcome(origin.attempt, origin.outcome, txHash);
      if (!ownsFlow(origin)) return;
      const isOfflineHash = typeof txHash === "string" && isOfflineTxHash(txHash);

      const awaiting = origin.outcome?.kind === "awaiting-confirmation";
      // A send on record whose check could not run now says so, not that it is being checked.
      const unchecked =
        origin.outcome?.kind === "awaiting-confirmation" &&
        origin.outcome.reason === "connection-unconfirmed";
      if (awaiting) showWorkStillConfirming(intl, unchecked);
      if (!awaiting) hapticSuccess();
      // Offline already said "Saved offline"; an unstable connection says why nothing was sent.
      if (origin.outcome?.kind === "queued" && origin.outcome.reason === "connection-unconfirmed")
        toastService.info({
          id: "work-queued-connection",
          title: intl.formatMessage({ id: "app.offline.degraded" }),
          message: intl.formatMessage({ id: "app.work.queuedConnectionUnconfirmed" }),
          context: "work",
        });

      if (completeClientFlow) {
        // Hand off the committed result to the draft retirement lifecycle.
        useWorkFlowStore.getState().setSubmissionCompleted(true);
      }

      if (isOfflineHash) {
        scheduleToastDismiss(() => workToasts.dismiss(), 1000);
      } else if (authMode === "wallet") {
        scheduleToastDismiss(() => walletProgressToasts.dismiss(), 1500);
      } else {
        workToasts.dismiss();
      }

      if (gardenAddress) {
        queryClient.invalidateQueries({
          queryKey: worksKeys.online(gardenAddress, chainId),
        });
        queryClient.invalidateQueries({
          queryKey: worksKeys.merged(gardenAddress, chainId),
        });
        // A sent work can move its gardener's readiness in the Gardeners view.
        queryClient.invalidateQueries({
          queryKey: gardensKeys.memberReadinessForGarden(gardenAddress, chainId),
        });

        lastGardenRef.current = gardenAddress;
        scheduleFollowUp();
      }

      onSuccess?.(txHash);

      if (DEBUG_ENABLED) {
        debugLog("[WorkMutation] Work submission completed", {
          gardenAddress,
          actionUID,
          authMode,
          txHash,
          wasOffline: isOfflineHash,
        });
      }
    },
    onError: (error: unknown, variables, context) => {
      const origin = origins.current.get(variables);
      // A screen left before another account signed in still holds the old session (PRD-1508).
      if (!origin || !ownsSession(origin) || !pressedByCurrentAccount(origin.attempt)) return;
      // The ending is recorded even when the person has left the flow (PRD-1495).
      if (!ownsFlow(origin))
        return recordWorkSubmissionFailure(error, options, origin.attempt, variables);
      if (error instanceof UploadPolicyCancelledError) {
        recordWorkSubmissionFailure(error, options, origin.attempt, variables);
        onError?.(error);
        return;
      }
      const previous = lastSubmissionOutcomeRef.current;
      if (
        error instanceof WorkTransactionReverted &&
        origin.clientWorkId !== undefined &&
        previous?.kind === "awaiting-confirmation" &&
        previous.clientWorkId === origin.clientWorkId
      ) {
        lastSubmissionOutcomeRef.current = null;
        setLastSubmissionOutcome(null);
      }
      const workSubmissionJourneyId = origin.journeyId;

      // Provide haptic feedback for error
      hapticError();

      // Best-effort cleanup for any blob preview URLs attached to failed upload files.
      variables?.images.forEach((image) => {
        const maybePreviewUrl = (image as File & { preview?: string }).preview;
        if (typeof maybePreviewUrl === "string" && maybePreviewUrl.startsWith("blob:")) {
          URL.revokeObjectURL(maybePreviewUrl);
        }
      });

      // Rollback optimistic cache insertion
      if (context?.previousMerged && gardenAddress) {
        queryClient.setQueryData(worksKeys.merged(gardenAddress, chainId), context.previousMerged);
        if (DEBUG_ENABLED) {
          debugLog("[WorkMutation] Rolled back optimistic work entry");
        }
      }

      showWorkSubmissionFailure(error, {
        allowOfflineQueue,
        intl,
        attemptId: origin.attempt.attemptId,
        authMode: origin.attempt.authMode,
        actionUID: origin.attempt.actionUID,
        gardenAddress: origin.attempt.gardenAddress,
        chainId,
        imageCount: variables?.images.length ?? 0,
        workSubmissionJourneyId,
      });

      // The queue holds admitted work whatever its send did, and Your Work's Pending offers it
      // again, so its draft is retired as after a send: resuming it would be a second copy of the
      // same work. Only work the queue never took keeps its draft for another Submit.
      if (completeClientFlow && origin.admitted)
        useWorkFlowStore.getState().setSubmissionCompleted(true);

      onError?.(error);
    },
    onSettled: (_data, _error, variables) => {
      if (ownsFlow(origins.current.get(variables))) onSettled?.();
    },
  });

  return {
    ...useSafeMutation(mutation),
    uploadPolicy: uploadPolicy.prompt,
    reset: () => {
      retainedSubmission.current = null;
      journeyWork.current = null;
      lastSubmissionOutcomeRef.current = null;
      setLastSubmissionOutcome(null);
      mutation.reset();
    },
    lastSubmissionOutcome,
    getLastSubmissionOutcome: () => lastSubmissionOutcomeRef.current,
    clearLastSubmissionOutcome: () => {
      lastSubmissionOutcomeRef.current = null;
      setLastSubmissionOutcome(null);
    },
  };
}

export type UseWorkMutationReturn = ReturnType<typeof useWorkMutation>;
