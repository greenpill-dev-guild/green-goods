import type { PendingProof } from "@green-goods/shared/hooks/app-ui/commitment/usePendingProof";
import type { DraftWithImages } from "@green-goods/shared/hooks/work/useDrafts";
import type {
  ItemPreparation,
  UploadProgress,
  WorkUploads,
} from "@green-goods/shared/hooks/work/useWorkUploads";
import type { Work } from "@green-goods/shared/types/domain";
import { SEND_STAGE_WORDS } from "@green-goods/shared/modules/transactions/send-stage";
import { toWorkDisplayTitle } from "@green-goods/shared/utils/work/workTitles";
import type { IntlShape } from "react-intl";
import { formatAgo, formatRowDay, formatSavedMeta } from "@/components/Cards/Work/pendingCopy";
import type { PendingCardKind, PendingCardProps } from "@/components/Cards/Work/PendingCard";
import {
  blockedShortReasonMessage,
  PREPARATION_WAIT_TITLES,
  type QueuedWorkState,
  readQueuedWorkState,
} from "@/components/Cards/Work/queuedWorkCopy";
import { canDiscardQueuedWork, workUploadGroup } from "@/components/Cards/Work/workUploadGroup";
import { describeProofContents } from "@/components/Features/Commitments/proofContents";
import type { PendingKind, PendingPlace } from "./pendingRows";

type RowCard<Kind extends PendingCardKind = PendingKind> = Pick<
  PendingCardProps,
  "pill" | "title" | "meta" | "marker" | "status" | "statusTone" | "locked"
> & { kind: Kind };

/** One row of Your Work › Pending, with what opening and discarding it act on. */
export type PendingRow = PendingPlace & { id: string } & (
    | { type: "work"; work: Work; card: RowCard; discardable: boolean }
    | { type: "decision"; work: Work; card: RowCard }
    | { type: "draft"; draft: DraftWithImages }
    | { type: "proof"; proof: PendingProof; card: RowCard }
  );

/** One row of Your Work › To Review (DL-149): work this account's review waits on. */
export interface ToReviewRow {
  type: "toReview";
  work: Work;
  card: RowCard<"needsReview">;
}

export interface PendingRowContext {
  intl: IntlShape;
  isOnline: boolean;
  pausedForDataSaver: boolean;
  /** What preparation is doing for work not ready yet; absent, it reads as being prepared. */
  preparationOf?: (work: Work) => ItemPreparation;
  /** How many of the work's files have uploaded, once its upload has counted them. */
  uploadProgressOf?: (work: Work) => UploadProgress | undefined;
  /**
   * The reader sends queued proof themselves (a wallet sign-in). Nothing sends
   * or checks it for them, so its row never says it will.
   */
  sendsFromTap: boolean;
  /** The action's own name, which titles work its record doesn't name. */
  actionTitle: (actionUID: number) => string | undefined;
  /** Work a promise counts: linked on the record, or by a queued link. */
  isLinked: (work: Work) => boolean;
  /**
   * Queued work for a promise the same tap took up waits for that take-up (decision 18):
   * still on its way, or given up. Absent or null for any other work.
   */
  takeUpStage?: (work: Work) => "pending" | "failed" | null;
  /** Sent work whose link to its promise gave up. */
  linkFailed?: (work: Work) => boolean;
}

/** What naming a work's row reads, the one thing a To Review row needs. */
type WorkRowContext = Pick<PendingRowContext, "intl" | "actionTitle" | "isLinked">;

type QueuedDecision = NonNullable<ReturnType<WorkUploads["decisionFor"]>>;

const message = (intl: IntlShape, id: string, values?: Record<string, string | number>) =>
  intl.formatMessage({ id }, values);

function workTitle(work: Work, context: WorkRowContext): string {
  return (
    toWorkDisplayTitle(work.title, "") ||
    context.actionTitle(work.actionUID) ||
    message(context.intl, "app.workCard.untitledWork")
  );
}

function linkedMarker(work: Work, context: WorkRowContext): RowCard["marker"] {
  return context.isLinked(work)
    ? { kind: "linked", label: message(context.intl, "app.pending.marker.linked") }
    : undefined;
}

/** A row that is sent, or may be, and is being checked: nothing can be done to it meanwhile. */
function checkingCard(
  base: Pick<RowCard, "title" | "meta" | "marker">,
  context: PendingRowContext,
  { awaiting }: Pick<QueuedWorkState, "awaiting"> = {}
) {
  return {
    ...base,
    kind: "checking",
    pill: message(context.intl, "app.uploads.chip.checking"),
    // A Safe only proposed it: it waits for the Safe's signers, not the network (PRD-1564).
    status: awaiting
      ? context.intl.formatMessage(SEND_STAGE_WORDS[awaiting].label)
      : message(
          context.intl,
          context.isOnline
            ? "app.pending.status.checking"
            : "app.pending.status.checksWhenConnected"
        ),
    locked: true,
  } satisfies RowCard;
}

/**
 * A send that gave up reads Didn't send (DL-177): one that used up its tries, one the chain
 * reverted, and one Upload all flagged because the batch it rode in reverted. No single item
 * explains that last revert, so saying the record refused it would contradict the check it passed.
 */
function didntSendCard(base: Pick<RowCard, "title" | "meta" | "marker">, intl: IntlShape) {
  return {
    ...base,
    kind: "needs",
    pill: message(intl, "app.pending.pill.didntUpload"),
    status: message(intl, "app.pending.status.nothingWasSent"),
  } satisfies RowCard;
}

/**
 * Upload all's mark for an item whose batch reverted: blocked so it is not resent unchanged. A
 * check that refuses one item alone records "reverted" instead, and reads as the record refusing it.
 */
const BATCH_REVERTED = "batch-reverted";

/**
 * Where work being prepared stands: what it waits for, or how many of its files have uploaded.
 * Files uploaded are not work sent, so even a full count never says sent or ready.
 */
function preparingStatus(
  work: Work,
  { submissionState }: QueuedWorkState,
  { intl, isOnline, preparationOf, uploadProgressOf }: PendingRowContext
): string {
  // A photo still converting says so either way; plain preparation needs the connection.
  if (submissionState === "photo-pending") return message(intl, "app.uploads.state.photoPending");
  if (!isOnline) return message(intl, "app.pending.status.uploadsWhenConnected");
  const preparation = preparationOf?.(work) ?? "working";
  if (preparation !== "working") return intl.formatMessage(PREPARATION_WAIT_TITLES[preparation]);
  const progress = uploadProgressOf?.(work);
  // Work with no files has nothing to count.
  return progress?.total
    ? message(intl, "app.pending.status.filesUploaded", { ...progress })
    : message(intl, "app.uploads.state.preparing");
}

/**
 * Your own work: on this phone it says where its upload stands, the way its
 * page does; once on the record it waits for a review (O2).
 */
export function submissionRow(
  work: Work,
  onThisDevice: boolean,
  context: PendingRowContext
): PendingRow {
  const { intl } = context;
  const at = work.createdAt * 1000;
  const base = { title: workTitle(work, context), marker: linkedMarker(work, context) };
  const row = { id: work.id, type: "work" as const, source: "work" as const, at, work };
  if (!onThisDevice) {
    const linkFailed = context.linkFailed?.(work) === true;
    const card: RowCard = {
      ...base,
      kind: "review",
      pill: message(intl, "app.pending.pill.inReview"),
      meta: message(intl, "app.pending.meta.submitted", { date: formatRowDay(intl, at) }),
      // The work went; the stage that stopped is its link to the promise.
      ...(linkFailed
        ? { status: message(intl, "app.pending.status.linkFailed"), statusTone: "error" as const }
        : { status: message(intl, "app.pending.status.waitingForReview") }),
    };
    return { ...row, kind: "review", card, discardable: false };
  }

  const state = readQueuedWorkState(work.metadata);
  const discardable = canDiscardQueuedWork(state.submissionState, {
    isOnline: context.isOnline,
    preparationWaiting: context.pausedForDataSaver,
  });
  const saved = { ...base, meta: formatSavedMeta(intl, at) };
  const toUpload = (status: string, locked = false): RowCard => ({
    ...saved,
    kind: "upload",
    pill: message(intl, "app.uploads.chip.toUpload"),
    status,
    locked,
  });
  const takeUp = context.takeUpStage?.(work) ?? null;
  const card = ((): RowCard => {
    // A work for a promise the same tap took up goes after the take-up, which this names.
    if (takeUp === "failed")
      return {
        ...saved,
        kind: "needs",
        pill: message(intl, "app.pending.pill.cantUpload"),
        status: message(intl, "app.pending.status.takeUpFailed"),
        statusTone: "error",
      };
    if (takeUp === "pending")
      return toUpload(
        message(
          intl,
          // A wallet reader's take-up goes from their own tap; any other goes on its own.
          context.sendsFromTap
            ? "app.pending.status.openToTakeUp"
            : "app.pending.status.takeUpFirst"
        )
      );
    switch (workUploadGroup(state.submissionState)) {
      case "attention":
        if (state.blockedReason === BATCH_REVERTED) return didntSendCard(saved, intl);
        return {
          ...saved,
          kind: "needs",
          pill: message(intl, "app.pending.pill.cantUpload"),
          status: intl.formatMessage(blockedShortReasonMessage(state)),
          statusTone: "error",
        };
      case "failed":
        return didntSendCard(saved, intl);
      case "sent":
        return state.submissionState === "sending" && context.isOnline
          ? toUpload(message(intl, "app.pending.status.uploadingNow"), true)
          : checkingCard(saved, context, state);
      case "preparing":
        return toUpload(preparingStatus(work, state, context));
      default:
        return toUpload(
          message(
            intl,
            context.isOnline
              ? "app.pending.status.nothingSent"
              : "app.pending.status.uploadsWhenConnected"
          )
        );
    }
  })();
  return { ...row, kind: card.kind, card, discardable };
}

/**
 * A review you made on this phone that is still on its way to the record. It
 * sorts by when the review was saved, not by when the work was submitted.
 */
export function decisionRow(
  work: Work,
  decision: QueuedDecision | undefined,
  context: PendingRowContext
): PendingRow {
  const { intl } = context;
  const status = decision?.status;
  const base = {
    title: workTitle(work, context),
    meta: message(intl, "app.pending.meta.yourReview"),
    marker: linkedMarker(work, context),
  };
  const card = ((): RowCard => {
    switch (status?.state) {
      case "sent":
        return checkingCard(base, context, status);
      case "blocked":
      case "photo-needs-attention":
        if (status.reason === BATCH_REVERTED) return didntSendCard(base, intl);
        return {
          ...base,
          kind: "needs",
          pill: message(intl, "app.pending.pill.cantUpload"),
          status: intl.formatMessage(
            blockedShortReasonMessage({
              submissionState: status.state,
              blockedReason: status.reason,
            })
          ),
          statusTone: "error",
        };
      case "failed":
      case "reverted":
        return didntSendCard(base, intl);
      default:
        return {
          ...base,
          kind: "upload",
          pill: message(intl, "app.uploads.chip.toUpload"),
          status: message(
            intl,
            context.isOnline
              ? "app.pending.status.reviewSaved"
              : "app.pending.status.uploadsWhenConnected"
          ),
        };
    }
  })();
  return {
    id: `decision:${work.id}`,
    type: "decision",
    kind: card.kind,
    source: "work",
    at: decision?.savedAt ?? work.createdAt * 1000,
    work,
    card,
  };
}

/** Work in a garden you may review that waits for your review. */
export function toReviewRow(work: Work, context: WorkRowContext): ToReviewRow {
  const { intl } = context;
  const card: ToReviewRow["card"] = {
    kind: "needsReview",
    pill: message(intl, "app.pending.pill.toReview"),
    title: workTitle(work, context),
    meta: message(intl, "app.pending.meta.submittedBy", {
      date: formatRowDay(intl, work.createdAt * 1000),
    }),
    marker: linkedMarker(work, context),
    status: message(intl, "app.pending.status.waitingForYourReview"),
  };
  return { type: "toReview", work, card };
}

export function draftRow(draft: DraftWithImages): PendingRow {
  return {
    id: `draft:${draft.id}`,
    type: "draft",
    kind: "draft",
    source: "work",
    at: draft.updatedAt,
    draft,
  };
}

/**
 * Proof still on this phone (D13), named by its promise: a draft not added
 * yet, or proof the queue holds to send.
 *
 * The background flush sends queued proof, and checks one already sent, for a
 * passkey or embedded reader. A wallet reader does both from the promise this
 * row opens, so their row says to open it and never that it goes by itself.
 */
export function proofRow(proof: PendingProof, context: PendingRowContext): PendingRow {
  const { intl, sendsFromTap } = context;
  const base = {
    title: proof.title ?? message(intl, "app.commitments.row.untitled"),
    marker: { kind: "proof" as const, label: message(intl, "app.pending.marker.proof") },
  };
  const row = {
    id: `proof:${proof.id}`,
    type: "proof" as const,
    source: "proof" as const,
    at: proof.savedAt,
    proof,
  };
  if (proof.source === "draft") {
    const contents =
      describeProofContents(intl, proof.contents, { words: "alone" }) ??
      message(intl, "app.proof.contents.words");
    const card: RowCard = {
      ...base,
      kind: "draft",
      pill: message(intl, "app.draft.status"),
      meta: message(intl, "app.pending.meta.edited", { when: formatAgo(intl, proof.savedAt) }),
      status: message(intl, "app.pending.status.proofDraft", { contents }),
    };
    return { ...row, kind: "draft", card };
  }

  const saved = { ...base, meta: formatSavedMeta(intl, proof.savedAt) };
  const card = ((): RowCard => {
    if (proof.failed)
      return {
        ...saved,
        kind: "needs",
        pill: message(intl, "app.pending.pill.didntUpload"),
        status: message(intl, "app.pending.status.notAdded"),
      };
    if (proof.waitingReason === "awaiting-confirmation") {
      const checking = checkingCard(saved, context, proof);
      if (!sendsFromTap) return checking;
      // Opened, it offers Check Again; the row keeps saying who it waits for.
      if (proof.awaiting) return { ...checking, locked: false };
      const status = context.isOnline
        ? "app.pending.status.openToCheck"
        : "app.pending.status.checkAgainWhenConnected";
      return { ...checking, status: message(intl, status), locked: false };
    }
    const toUpload = (status: string, locked = false): RowCard => ({
      ...saved,
      kind: "upload",
      pill: message(intl, "app.uploads.chip.toUpload"),
      status,
      locked,
    });
    if (proof.sending) return toUpload(message(intl, "app.pending.status.uploadingNow"), true);
    if (!context.isOnline) {
      return toUpload(
        message(
          intl,
          sendsFromTap
            ? "app.pending.status.sendItWhenConnected"
            : "app.pending.status.sendsWhenConnected"
        )
      );
    }
    if (sendsFromTap) return toUpload(message(intl, "app.pending.status.openToSend"));
    return toUpload(
      message(
        intl,
        proof.waitingReason === "send-intent-expired"
          ? "app.pending.status.nothingWasSent"
          : "app.pending.status.nothingSent"
      )
    );
  })();
  return { ...row, kind: card.kind, card };
}
