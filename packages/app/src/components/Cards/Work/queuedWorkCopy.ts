import {
  type LiveSendStageReport,
  SEND_STAGE_WORDS,
} from "@green-goods/shared/modules/transactions/send-stage";
import type { ItemPreparation } from "@green-goods/shared/hooks/work/useWorkUploads";
import type { MessageDescriptor } from "react-intl";

/** Where a queued work stands, as its metadata records it. */
export interface QueuedWorkState {
  submissionState?: string;
  /** Where its send stands while it is sending (PRD-1552). */
  sendStage?: LiveSendStageReport["stage"];
  /** The contract error the chain would refuse a blocked work with. */
  blockedReason?: string;
  /** The file a held work waits on is a video, not a photo. */
  heldVideo?: true;
  /** Its send on record is a Safe proposal, waiting for the Safe's signers (PRD-1564). */
  awaiting?: "safe-signers";
}

const LIVE_SEND_STAGES = new Set<string>(["wallet", "confirming", "safe-signers"]);

/** Reads the queued state from work metadata. Remote metadata can be a CID, which has none. */
export function readQueuedWorkState(metadata: string | undefined): QueuedWorkState {
  try {
    const { submissionState, blockedReason, heldVideo, sendStage, awaiting } = JSON.parse(
      metadata || "{}"
    ) as Record<string, unknown>;
    return {
      submissionState: typeof submissionState === "string" ? submissionState : undefined,
      blockedReason: typeof blockedReason === "string" ? blockedReason : undefined,
      ...(heldVideo === true ? { heldVideo } : {}),
      ...(typeof sendStage === "string" && LIVE_SEND_STAGES.has(sendStage)
        ? { sendStage: sendStage as LiveSendStageReport["stage"] }
        : {}),
      ...(awaiting === "safe-signers" ? { awaiting } : {}),
    };
  } catch {
    return {};
  }
}

/** Chips stay short so a work's title keeps its width at 360px in every language. */
const TO_UPLOAD_CHIP = {
  id: "app.uploads.chip.toUpload",
  defaultMessage: "To upload",
} satisfies MessageDescriptor;

const BLOCKED_CHIP = {
  id: "app.uploads.chip.blocked",
  defaultMessage: "Blocked",
} satisfies MessageDescriptor;

/**
 * Sent, with its receipt not seen yet: the shared still confirming words, or the Safe's signers
 * when a Safe only proposed it (PRD-1564).
 */
function sentWords({ awaiting }: Pick<QueuedWorkState, "awaiting">) {
  return SEND_STAGE_WORDS[awaiting ?? "still-confirming"];
}

const CHECKING_SUBMISSION = {
  id: "app.work.checkingSubmission",
  defaultMessage: "Checking whether this work was sent",
} satisfies MessageDescriptor;

const ACTION_ENDED = {
  id: "app.uploads.blocked.actionEnded",
  defaultMessage: "Can't upload: this action has ended",
} satisfies MessageDescriptor;

const CONFIRMATION_FAILED = {
  id: "app.work.confirmationFailed",
  defaultMessage:
    "Your work didn't send. Your media is still saved, so try again when you're ready.",
} satisfies MessageDescriptor;

/** Why the chain would refuse an item, by the resolver error it would revert with. */
const BLOCKED_REASONS = new Map<string, MessageDescriptor>([
  [
    "NotGardenMember",
    {
      id: "app.uploads.blocked.notMember",
      defaultMessage: "Can't upload: you're not a member of this garden",
    },
  ],
  [
    "NotGardenOperator",
    {
      id: "app.uploads.blocked.notSteward",
      defaultMessage: "Can't upload: you're not a steward of this garden",
    },
  ],
  ["NotActiveAction", ACTION_ENDED],
  ["ActionExpired", ACTION_ENDED],
  [
    "NotInActionRegistry",
    {
      id: "app.uploads.blocked.actionMissing",
      defaultMessage: "Can't upload: this action no longer exists",
    },
  ],
  [
    "ActionDomainMismatch",
    {
      id: "app.uploads.blocked.actionNotInGarden",
      defaultMessage: "Can't upload: this garden doesn't offer this action",
    },
  ],
  [
    "NotInWorkRegistry",
    {
      id: "app.uploads.blocked.workMissing",
      defaultMessage: "Can't upload: this work isn't on the garden record",
    },
  ],
  [
    "SelfAttestation",
    {
      id: "app.uploads.blocked.selfReview",
      defaultMessage: "Can't upload: you can't review your own work",
    },
  ],
  // Not a resolver error: Upload all marks a batch the chain reverted when no
  // single item explains it. Saying the record won't accept it would contradict
  // the per-item check that just passed. A check that refuses one item alone
  // records "reverted", which reads as the record refusing it.
  ["batch-reverted", CONFIRMATION_FAILED],
]);

const UPLOADING_NOW = {
  id: "app.home.work.syncingInfo",
  defaultMessage: "Uploading to the garden record...",
} satisfies MessageDescriptor;

/** A send under way says its stage once the queue reported one, in the shared words. */
function sendingMessage(stage: QueuedWorkState["sendStage"]): MessageDescriptor {
  return stage ? SEND_STAGE_WORDS[stage].label : UPLOADING_NOW;
}

const UPLOAD_FAILED = {
  id: "app.work.retryRequiredInfo",
  defaultMessage: "Your media stays saved. Choose Upload now when you’re ready to try again.",
} satisfies MessageDescriptor;

const REFUSED = {
  id: "app.uploads.blocked.refused",
  defaultMessage: "Can't upload: the garden record won't accept it",
} satisfies MessageDescriptor;

export function blockedReasonMessage(reason: string | undefined): MessageDescriptor {
  if (reason === "upload-policy-required") return { id: "app.work.uploadConsent.required" };
  return (reason && BLOCKED_REASONS.get(reason)) || REFUSED;
}

const SHORT_ACTION_ENDED = {
  id: "app.uploads.blocked.short.actionEnded",
  defaultMessage: "Action ended",
} satisfies MessageDescriptor;

/**
 * Why, in two or three words, for a row in Your Work (D20): the row's pill
 * already says it can't upload, and the work's own page keeps the sentence.
 */
const SHORT_BLOCKED_REASONS = new Map<string, MessageDescriptor>([
  [
    "NotGardenMember",
    { id: "app.uploads.blocked.short.notMember", defaultMessage: "Not a member" },
  ],
  [
    "NotGardenOperator",
    { id: "app.uploads.blocked.short.notSteward", defaultMessage: "Not a steward" },
  ],
  ["NotActiveAction", SHORT_ACTION_ENDED],
  ["ActionExpired", SHORT_ACTION_ENDED],
  [
    "NotInActionRegistry",
    { id: "app.uploads.blocked.short.actionMissing", defaultMessage: "Action removed" },
  ],
  [
    "ActionDomainMismatch",
    { id: "app.uploads.blocked.short.actionNotInGarden", defaultMessage: "Not in this garden" },
  ],
  [
    "NotInWorkRegistry",
    { id: "app.uploads.blocked.short.workMissing", defaultMessage: "Not on the record" },
  ],
  [
    "SelfAttestation",
    { id: "app.uploads.blocked.short.selfReview", defaultMessage: "Your own work" },
  ],
]);

export function blockedShortReasonMessage(state: QueuedWorkState): MessageDescriptor {
  if (state.submissionState === "photo-needs-attention")
    return state.heldVideo
      ? { id: "app.uploads.blocked.short.video", defaultMessage: "A video can't be read" }
      : { id: "app.uploads.blocked.short.photo", defaultMessage: "A photo won't convert" };
  return (
    (state.blockedReason && SHORT_BLOCKED_REASONS.get(state.blockedReason)) || {
      id: "app.uploads.blocked.short.refused",
      defaultMessage: "The record refused it",
    }
  );
}

/** The status chip for work still on this device, when its state has a name. */
export function queuedWorkStatusMessage({
  submissionState,
  awaiting,
}: Pick<QueuedWorkState, "submissionState" | "awaiting">): MessageDescriptor | undefined {
  switch (submissionState) {
    case "ready":
    case "preparing":
    case "photo-pending":
      return TO_UPLOAD_CHIP;
    case "blocked":
    case "photo-needs-attention":
      return BLOCKED_CHIP;
    case "awaiting-confirmation":
      return sentWords({ awaiting }).label;
    case "checking-submission":
      return CHECKING_SUBMISSION;
    default:
      return undefined;
  }
}

/** What a work waits on when preparation is not working on it, in its page's notice and its row. */
export const PREPARATION_WAIT_TITLES = {
  retrying: { id: "app.work.notice.retrying.title" },
  connection: { id: "app.work.notice.connection.title" },
  "data-saver": { id: "app.work.notice.dataSaver.title" },
  "app-update": { id: "app.work.notice.update.title" },
} satisfies Record<Exclude<ItemPreparation, "working">, MessageDescriptor>;

/**
 * The line under a queued work that says what it waits for. A ready, sent, or
 * confirming work has none: its status chip already says it.
 */
export function queuedWorkDetailMessage({
  submissionState,
  blockedReason,
  heldVideo,
  sendStage,
}: QueuedWorkState): MessageDescriptor | undefined {
  switch (submissionState) {
    case "reverted":
      return CONFIRMATION_FAILED;
    case "sending":
      return sendingMessage(sendStage);
    case "retry-required":
      return UPLOAD_FAILED;
    case "preparing":
      return { id: "app.uploads.state.preparing", defaultMessage: "Preparing to upload" };
    case "photo-pending":
      return {
        id: "app.uploads.state.photoPending",
        defaultMessage: "A photo is still converting",
      };
    case "photo-needs-attention":
      // A video is not converted: one this cannot read is refused, and the same file would be again.
      return heldVideo
        ? {
            id: "app.uploads.state.videoNeedsAttention",
            defaultMessage: "A video couldn't be read",
          }
        : {
            id: "app.uploads.state.photoNeedsAttention",
            defaultMessage: "A photo couldn't be converted",
          };
    case "blocked":
      return blockedReasonMessage(blockedReason);
    default:
      return undefined;
  }
}

/**
 * The one sentence that says where queued work stands and what happens next.
 * The work detail header shows it; its footer carries only the actions, so the
 * two can never repeat or contradict each other.
 */
export function queuedWorkExplanation(
  state: QueuedWorkState,
  { isOnline, sendFailed = false }: { isOnline: boolean; sendFailed?: boolean }
): MessageDescriptor {
  const waiting = {
    id: "app.home.work.offlineInfo",
    defaultMessage: "Saved on your device. Upload it here when you're connected.",
  };
  switch (state.submissionState) {
    case "awaiting-confirmation":
      return sentWords(state).detail;
    case "checking-submission":
      return {
        id: "app.work.checkingSubmissionInfo",
        defaultMessage: "We’re checking whether this work was sent. Your media stays saved.",
      };
    case "reverted":
      return CONFIRMATION_FAILED;
    case "retry-required":
      return UPLOAD_FAILED;
    // Only an observed send says so: offline, nothing is being sent.
    case "sending":
      return isOnline ? sendingMessage(state.sendStage) : waiting;
    default:
      if (sendFailed) return UPLOAD_FAILED;
      return queuedWorkDetailMessage(state) ?? waiting;
  }
}
