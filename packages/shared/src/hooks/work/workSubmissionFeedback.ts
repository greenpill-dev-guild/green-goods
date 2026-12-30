import type { IntlShape } from "react-intl";
import type { UseWorkMutationOptions, WorkMutationOrigin } from "./useWorkMutation.types";
import { DEFAULT_CHAIN_ID } from "../../config/default-chain";
import { recordBestEffort } from "../../modules/job-queue/job-analytics";
import { isOfflineTxHash } from "../../modules/job-queue/queue-policy";
import { WorkTransactionReverted } from "../../modules/work/work-confirmation";
import { WorkSubmissionError } from "../../modules/work/wallet-submission/types";
import { WorkSendCancelledError } from "../../modules/work/send-outcome";
import { UploadPolicyCancelledError } from "../../modules/work/upload-policy";
import { isCancelledTxError } from "../../utils/errors/tx-error-classifier";
import { SEND_STAGE_WORDS } from "../../modules/transactions/send-stage";
import {
  trackWorkSubmissionCancelled,
  trackWorkSubmissionFailed,
  trackWorkSubmissionOffline,
  trackWorkSubmissionQueued,
  trackWorkSubmissionStarted,
  trackWorkSubmissionStopped,
  trackWorkSubmissionSuccess,
  trackWorkWalletRequestExpired,
  trackWorkWalletRequestFailed,
} from "../../modules/app/analytics-events";
import { createAttemptLinker } from "../../modules/app/sendActAnalytics";
import {
  getTelemetryAccount,
  getTelemetryAccountGeneration,
} from "../../modules/app/telemetry-context";
import { normalizeTelemetryAddress } from "../../public-contracts/telemetry-segmentation";
import type { Address } from "../../types/domain";
import { connectivityStore } from "../../stores/connectivity";
import { trackContractError, trackUploadError } from "../../modules/app/error-tracking";
import { walletProgressToasts, toastService } from "../../components/toast";
import { formatErrorForToast, parseAndFormatError } from "../../utils/errors/contract-errors";
import { connectionNeededFailure, wasAskedToReconnect } from "../../utils/errors/unsent-failures";
import { DEBUG_ENABLED, debugError } from "../../utils/debug";

/** Without the offline queue nothing is kept to sync, so offline means nothing was sent. */
function parseSubmissionFailure(error: unknown, allowOfflineQueue: boolean) {
  const formatted = parseAndFormatError(error);
  if (allowOfflineQueue || formatted.parsed.name !== "Offline") return formatted;
  const parsed = connectionNeededFailure(formatted.parsed.raw);
  return { ...formatErrorForToast(parsed), parsed };
}

interface FailureRecord extends Pick<UseWorkMutationOptions, "authMode" | "actionUID"> {
  allowOfflineQueue: boolean;
  attemptId: string;
  chainId: number;
  gardenAddress: Address | null;
  imageCount: number;
  workSubmissionJourneyId: string;
}

/**
 * What a Submit's records take from the press that started it, so an ending says what was pressed
 * even when the flow has moved on (PRD-1508), and every record joins on one attempt (PRD-1601).
 */
export interface WorkSubmissionAttempt {
  attemptId: string;
  /** The press before it in the same journey, when this one is an explicit retry. */
  retryOfAttemptId?: string;
  journeyId: string;
  authMode: UseWorkMutationOptions["authMode"];
  actionUID: number | null;
  gardenAddress: Address | null;
  /**
   * The account that pressed, from the press's own session and normalized as telemetry places it:
   * an ending under another account is not recorded.
   */
  account: string | null;
  /** The sign-in placements so far at the press: a sign-out since then means another session. */
  accountGeneration: number;
  /** What the press is a retry for, forgotten once a press on it goes out. */
  retryKey: string;
}

const pressOnSameWork = createAttemptLinker();

/**
 * Starts a Submit attempt: one id per press. A press is a retry of the one before it only for the
 * same account, journey, garden and action: the Hub keeps one journey for a whole visit.
 */
export function beginWorkSubmissionAttempt(
  press: Pick<WorkSubmissionAttempt, "journeyId" | "authMode" | "actionUID" | "gardenAddress">,
  userAddress: Address | null | undefined
): WorkSubmissionAttempt {
  const pressedBy = pressAccount(userAddress);
  const target = [pressedBy.account, press.journeyId, press.gardenAddress?.toLowerCase()];
  const retryKey = [...target, press.actionUID].join(":");
  return { ...press, ...pressOnSameWork(retryKey), ...pressedBy, retryKey };
}

/** The account a press is made under: from its own session, as telemetry would place it. */
export type PressAccount = Pick<WorkSubmissionAttempt, "account" | "accountGeneration">;

/** Who pressed: the press's own address, and how many times sign-in has placed one so far. */
export function pressAccount(userAddress: Address | null | undefined): PressAccount {
  const account = normalizeTelemetryAddress(userAddress);
  return { account, accountGeneration: getTelemetryAccountGeneration() };
}

/** The properties every record of the attempt carries. */
export function workSubmissionRecord(attempt: WorkSubmissionAttempt) {
  return {
    attemptId: attempt.attemptId,
    actionUID: attempt.actionUID ?? 0,
    authMode: attempt.authMode,
    ...(attempt.gardenAddress ? { gardenAddress: attempt.gardenAddress } : {}),
    workSubmissionJourneyId: attempt.journeyId,
    chainId: DEFAULT_CHAIN_ID,
  };
}

/**
 * Records how a Submit failed (the funnel event, the wallet request, the error itself) and
 * returns what its screen should say, or nothing when there is nothing to say.
 */
function recordFailure(error: unknown, record: FailureRecord) {
  const { attemptId, authMode, actionUID, chainId, imageCount, workSubmissionJourneyId } = record;
  const submission = {
    attemptId,
    actionUID: actionUID ?? 0,
    authMode,
    imageCount,
    ...(record.gardenAddress ? { gardenAddress: record.gardenAddress } : {}),
    workSubmissionJourneyId,
    chainId,
  };

  // The person declined the Terms, left before answering them, or accepted and then left the flow:
  // nothing was admitted.
  // A step before admission, such as a promise take-up, said why it did not go where it ran; its
  // own records say whether that was a failure or a decline. The Submit only stopped: nothing was
  // admitted or sent, so it is neither its failure nor a cancel (PRD-1508).
  if (error instanceof UploadPolicyCancelledError) {
    if (error.stage !== "before-admission")
      trackWorkSubmissionCancelled({
        ...submission,
        submissionPhase: "review",
        // Accepting the Terms and then leaving the flow is not a decline.
        reason: error.stage === "flow-left" ? "flow_left" : "terms_declined",
      });
    else
      trackWorkSubmissionStopped({
        ...submission,
        submissionPhase: "review",
        reason: "before_admission",
      });
    return undefined;
  }

  // Extract phase information from WorkSubmissionError for category-aware tracking.
  // This lets us distinguish IPFS upload failures from transaction failures in PostHog.
  const isPhased = error instanceof WorkSubmissionError;
  const phase = isPhased ? error.phase : "unknown";
  const uploadBatchId = isPhased ? error.uploadBatchId : undefined;

  // Unwrap the original error from `cause` if the wallet-submission layer wrapped it.
  // This ensures tracking sees the real error, not the user-friendly formatted message.
  const originalError =
    error instanceof Error && error.cause instanceof Error ? error.cause : error;

  // The send boundary has proved this was declined before broadcast. Keep the
  // durable work available for retry without reporting a contract failure.
  if (
    originalError instanceof WorkSendCancelledError ||
    (phase === "transaction" && isCancelledTxError(originalError))
  ) {
    trackWorkSubmissionCancelled({
      ...submission,
      submissionPhase: "transaction",
      reason: "signature_declined",
    });
    return { cancelled: true } as const;
  }

  // Parse contract error for user-friendly message
  const { title, message, parsed } = parseSubmissionFailure(
    originalError,
    record.allowOfflineQueue
  );

  // Track submission failure - funnel event
  trackWorkSubmissionFailed({
    ...submission,
    error: parsed.name,
    submissionPhase: phase,
    parsedErrorFamily: parsed.name,
  });

  // Refused before it started because the wallet has not answered: the reconnect
  // prompt already asked, and the draft is still on Review.
  if (wasAskedToReconnect(error)) return undefined;

  if (authMode === "wallet" && parsed.name === "WalletRequestExpired") {
    trackWorkWalletRequestExpired({
      attemptId,
      ...(record.gardenAddress ? { gardenAddress: record.gardenAddress } : {}),
      workSubmissionJourneyId,
      authMode,
      chainId,
      actionUID: actionUID ?? undefined,
      imageCount: imageCount,
      submissionPhase: phase,
      parsedErrorFamily: parsed.name,
    });
  } else if (authMode === "wallet" && phase === "transaction") {
    trackWorkWalletRequestFailed({
      attemptId,
      ...(record.gardenAddress ? { gardenAddress: record.gardenAddress } : {}),
      workSubmissionJourneyId,
      authMode,
      chainId,
      actionUID: actionUID ?? undefined,
      imageCount: imageCount,
      submissionPhase: phase,
      parsedErrorFamily: parsed.name,
    });
  }

  // Route tracking by phase: upload failures go to storage category,
  // transaction failures go to contract category
  if (phase === "upload") {
    trackUploadError(originalError, {
      uploadCategory: "file_upload",
      source: "useWorkMutation",
      authMode,
      userAction: "submitting work",
      severity: "error",
      recoverable: true,
      metadata: {
        actionUID,
        imageCount: imageCount,
        submission_phase: phase,
      },
    });
  } else {
    trackContractError(originalError, {
      source: "useWorkMutation",
      authMode,
      userAction: "submitting work",
      metadata: {
        actionUID,
        imageCount: imageCount,
        parsedErrorName: parsed.name,
        isKnown: parsed.isKnown,
        submission_phase: phase,
      },
    });
  }
  return { cancelled: false, phase, uploadBatchId, title, message, parsed } as const;
}

/**
 * Records that a Submit started. The mutation's callbacks still run after the submitting screen is
 * gone, by when the account may have changed, so its endings are recorded only under the account
 * it started under (PRD-1495). That account is the one signed in, read whether or not analytics
 * has connected (PRD-1508).
 */
export function recordWorkSubmissionStart(
  attempt: WorkSubmissionAttempt,
  press: { imageCount: number; actionTitle?: string }
): void {
  recordBestEffort(() => {
    trackWorkSubmissionStarted({
      ...workSubmissionRecord(attempt),
      ...(attempt.retryOfAttemptId ? { retryOfAttemptId: attempt.retryOfAttemptId } : {}),
      imageCount: press.imageCount,
      submissionPhase: "review",
    });
  });
}

/**
 * True while the account that pressed is the one signed in. Sign-in places the account only once
 * auth is ready, so a press can come first: an empty place still counts as that account until
 * sign-in or sign-out places one, and then only that account does.
 */
export function pressedByCurrentAccount(attempt: PressAccount): boolean {
  const current = getTelemetryAccount();
  if (current === attempt.account) return true;
  return current === null && getTelemetryAccountGeneration() === attempt.accountGeneration;
}

/**
 * Records how a Submit failed when nobody is watching it any more: the person left the flow
 * while it was sent. Nothing is shown, but the attempt keeps its ending (PRD-1495).
 */
export function recordWorkSubmissionFailure(
  error: unknown,
  options: Pick<UseWorkMutationOptions, "allowOfflineQueue">,
  attempt: WorkSubmissionAttempt,
  variables: { images: readonly File[] }
): void {
  // Called from the mutation's own callbacks: a record that fails must not change the Submit.
  recordBestEffort(() => {
    if (!pressedByCurrentAccount(attempt)) return;
    recordFailure(error, {
      authMode: attempt.authMode,
      actionUID: attempt.actionUID,
      allowOfflineQueue: options.allowOfflineQueue ?? true,
      attemptId: attempt.attemptId,
      chainId: DEFAULT_CHAIN_ID,
      gardenAddress: attempt.gardenAddress,
      imageCount: variables.images.length,
      workSubmissionJourneyId: attempt.journeyId,
    });
  });
}

/**
 * Records how a Submit that did not fail ended, whether or not the person is still in the flow
 * (PRD-1495). Only a send that reached the chain is a success. A send on record whose check has
 * not answered is queued and awaiting confirmation, and work the queue keeps to send later is
 * saved for later (`work_submission_offline`), each with the reason it was not sent.
 */
export function recordWorkSubmissionOutcome(
  attempt: WorkSubmissionAttempt,
  outcome: Pick<WorkMutationOrigin, "outcome">["outcome"],
  txHash: unknown
): void {
  // Sent, queued or confirming, the work is out: a press after it on the same work is new work.
  pressOnSameWork.forget(attempt.retryKey);
  // Called from the mutation's own callbacks: a record that fails must not change the Submit.
  recordBestEffort(() => {
    if (!pressedByCurrentAccount(attempt)) return;
    const submission = workSubmissionRecord(attempt);
    if (outcome?.kind === "awaiting-confirmation") {
      trackWorkSubmissionQueued({
        ...submission,
        status: "awaiting-confirmation",
        ...(outcome.reason ? { reason: outcome.reason } : {}),
      });
      return;
    }
    if (outcome?.kind === "queued") {
      trackWorkSubmissionOffline({
        ...submission,
        reason: outcome.reason ?? (connectivityStore.getSnapshot() ? "not-sent" : "offline"),
      });
      return;
    }
    trackWorkSubmissionSuccess({
      ...submission,
      wasOffline: typeof txHash === "string" && isOfflineTxHash(txHash),
      submissionPhase: "success",
    });
  });
}

/**
 * A Submit whose send is on record and whose receipt has not come says it is still confirming,
 * in the shared stage words (PRD-1552), or that its check waits for a confirmed connection.
 */
export function showWorkStillConfirming(intl: IntlShape, unchecked: boolean): void {
  const words = SEND_STAGE_WORDS["still-confirming"];
  walletProgressToasts.dismiss();
  toastService.info({
    title: intl.formatMessage(words.label),
    message: intl.formatMessage(
      unchecked ? { id: "app.work.confirmationUnchecked" } : words.detail
    ),
    context: "work",
  });
}

export function showWorkSubmissionFailure(
  error: unknown,
  context: FailureRecord & Pick<UseWorkMutationOptions, "gardenAddress"> & { intl: IntlShape }
) {
  const { intl, authMode, actionUID, gardenAddress, imageCount, allowOfflineQueue } = context;
  const recorded = recordFailure(error, context);
  if (!recorded) return;

  if (recorded.cancelled) {
    walletProgressToasts.dismiss();
    toastService.info({
      id: "work-upload",
      title: intl.formatMessage({ id: "app.work.sendCancelled.title" }),
      // Only the queue keeps declined work to send from Your Work later.
      message: intl.formatMessage({
        id: allowOfflineQueue
          ? "app.work.sendCancelled.message"
          : "app.errors.blockchain.userRejected.message",
      }),
      context: "work upload",
    });
    return;
  }

  const { phase, uploadBatchId, title, message, parsed } = recorded;

  // A passkey account has no wallet to reconnect, so a wallet's own advice reads as an unknown
  // failure there and gets the phase-aware fallback instead.
  const known =
    parsed.isKnown && !(parsed.suggestedAction === "check-wallet" && authMode !== "wallet");

  // Use parsed error if known, otherwise provide phase-aware fallback
  let displayMessage: string;
  if (error instanceof WorkTransactionReverted) {
    displayMessage = intl.formatMessage({ id: "app.work.confirmationFailed" });
  } else if (known) {
    displayMessage = parsed.messageKey
      ? intl.formatMessage({ id: parsed.messageKey, defaultMessage: message }, parsed.messageValues)
      : message;
  } else if (phase === "upload") {
    displayMessage = "Media upload failed. Please check your connection and try again.";
  } else if (authMode === "wallet") {
    displayMessage = "Transaction failed. Check your wallet and try again.";
  } else {
    displayMessage = intl.formatMessage({ id: "app.home.work.retryError" });
  }

  if (authMode === "wallet") {
    // Use wallet progress toast for consistent UX
    walletProgressToasts.error(displayMessage, parsed.recoverable ?? false);
  } else {
    // A send that failed for an unknown reason has the one name every surface gives it.
    const displayTitle = known
      ? parsed.titleKey
        ? intl.formatMessage({ id: parsed.titleKey, defaultMessage: title })
        : title
      : intl.formatMessage({ id: "app.toast.queue.jobFailed.title" });
    const description = known
      ? parsed.action || undefined
      : intl.formatMessage({ id: "app.home.work.retryFailedMessage" });

    toastService.error({
      id: "work-upload",
      title: displayTitle,
      message: displayMessage,
      context: "work upload",
      description,
      error,
    });
  }

  if (DEBUG_ENABLED) {
    debugError("[WorkMutation] Work submission failed", error, {
      gardenAddress,
      actionUID,
      authMode,
      phase,
      uploadBatchId,
      imageCount: imageCount,
      parsedError: parsed.name,
      message: displayMessage,
    });
  }
}
