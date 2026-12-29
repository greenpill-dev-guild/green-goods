import type { CommitmentDerivedState } from "@green-goods/shared/commitment-pooling";
import type { ItemRowDetail } from "@green-goods/shared/components/Cards/ItemRow/ItemRow";
import { formatCommitmentUnits } from "@green-goods/shared/i18n/commitmentUnits";
import type { IntlShape } from "react-intl";

/**
 * How a commitment's state and its due date are said in the member's own words.
 *
 * The machine vocabulary never reaches a member, so the contract's own state
 * names are translated rather than printed. How the reader is involved is said
 * on the promise itself, where the people are named from their seat.
 */

type BadgeTone = "success" | "warning" | "error" | "info" | "neutral";

export interface StatePresentation {
  /** i18n key for the member-facing label. */
  labelId: string;
  tone: BadgeTone;
}

const STATE_PRESENTATION: Record<CommitmentDerivedState, StatePresentation> = {
  OFFERED: { labelId: "app.commitments.state.offered", tone: "info" },
  REQUESTED: { labelId: "app.commitments.state.requested", tone: "info" },
  ACCEPTED: { labelId: "app.commitments.state.inProgress", tone: "info" },
  ACTIVE: { labelId: "app.commitments.state.inProgress", tone: "info" },
  EVIDENCE_SUBMITTED: { labelId: "app.commitments.state.proofAdded", tone: "info" },
  PARTIALLY_APPROVED: { labelId: "app.commitments.state.partlyApproved", tone: "info" },
  READY_FOR_CONFIRMATION: {
    labelId: "app.commitments.state.awaitingConfirmation",
    tone: "warning",
  },
  FULFILLED: { labelId: "app.commitments.state.kept", tone: "success" },
  RECONCILED: { labelId: "app.commitments.state.kept", tone: "success" },
  CANCELLED: { labelId: "app.commitments.state.withdrawn", tone: "neutral" },
  EXPIRED: { labelId: "app.commitments.state.lapsed", tone: "neutral" },
  // The steward ceiling: a member never reads the contract's own word for this.
  DISPUTED: { labelId: "app.commitments.state.underReview", tone: "warning" },
  DRAFT: { labelId: "app.commitments.state.beingSetUp", tone: "neutral" },
  UNKNOWN: { labelId: "app.commitments.state.beingSetUp", tone: "neutral" },
};

const PAST_DUE: StatePresentation = { labelId: "app.commitments.state.pastDue", tone: "warning" };

/**
 * The pill for a state. An untaken promise past its due date says "Past due" in its place, as
 * the Hub's rows do; expiring it stays the Hub's act (DL-110 as amended).
 */
export function presentState(
  state: CommitmentDerivedState,
  options: { pastDue?: boolean } = {}
): StatePresentation {
  if (options.pastDue && (state === "OFFERED" || state === "REQUESTED")) return PAST_DUE;
  return STATE_PRESENTATION[state] ?? STATE_PRESENTATION.UNKNOWN;
}

/**
 * "due 24 Oct": a row's due date in its short form, without the weekday and with the year
 * only when it is not this one, as a moment with the full date behind it.
 */
export function promiseDueDetail(
  intl: Pick<IntlShape, "formatDate" | "formatMessage">,
  dueDate: bigint | null | undefined,
  now: number = Date.now()
): ItemRowDetail | null {
  if (!dueDate) return null;
  const ms = Number(dueDate) * 1000;
  if (!Number.isFinite(ms) || ms <= 0) return null;
  const sameYear = new Date(ms).getFullYear() === new Date(now).getFullYear();
  const date = intl.formatDate(ms, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" as const }),
  });
  return {
    text: intl.formatMessage({ id: "app.commitments.row.due" }, { date }),
    dateTime: new Date(ms).toISOString(),
    title: intl.formatDate(ms, { dateStyle: "long" }),
  };
}

/**
 * "2 of 5 buckets": how far one copy of a request is, in the promise's own unit, as the chain
 * counts its approved units (DL-221). With its due date, it is what tells a reader's copies apart.
 * Null for a promise that counts no work toward its units.
 */
export function copyProgressText(
  intl: Pick<IntlShape, "formatMessage" | "locale">,
  copy: {
    approvedUnits?: bigint | null;
    targetUnits: bigint;
    unitLabel?: string | null;
    /** It names work to count: approved work moves its units. */
    countsWork: boolean;
  }
): string | null {
  if (!copy.countsWork || copy.targetUnits <= 0n) return null;
  const approved = copy.approvedUnits ?? 0n;
  const done = (approved > copy.targetUnits ? copy.targetUnits : approved).toString();
  const unit = copy.unitLabel?.trim();
  return unit
    ? intl.formatMessage(
        { id: "app.commitments.copy.progress" },
        { done, units: formatCommitmentUnits(intl, copy.targetUnits, unit) }
      )
    : intl.formatMessage(
        { id: "app.commitment.progress.count" },
        { done, of: copy.targetUnits.toString() }
      );
}
