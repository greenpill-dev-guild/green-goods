import { CommitmentRow } from "@green-goods/shared/components/Cards/CommitmentRow/CommitmentRow";
import type { InboxCommitment } from "@green-goods/shared/commitment-pooling";
import { formatCommitmentUnits } from "@green-goods/shared/i18n/commitmentUnits";
import { useIntl } from "react-intl";

import { presentState, promiseDueDetail } from "./presentation";

export interface HeldCopiesRowProps {
  /** The reader's copies of one request, soonest due first (`orderHeldCopies`). */
  rows: readonly InboxCommitment[];
  /** The request's own name, once its metadata has resolved. */
  title?: string | null;
  /** Ids of the promises whose work gave up trying to send. */
  sendFailed: ReadonlySet<string>;
  onOpen: () => void;
}

/**
 * The copies of one request the reader holds, as one row (DL-221): how many they hold is on the
 * tile and in words after the soonest due date ("due 19 Dec · You hold 3"). Nothing waiting on the
 * reader hides inside it. A copy whose work didn't send says so on the row, as its own row would;
 * otherwise the pill says how many need the reader ("Needs you" when all of them do), and with
 * none it is the state they share, or In progress when they stand differently.
 */
export function HeldCopiesRow({ rows, title, sendFailed, onOpen }: HeldCopiesRowProps) {
  const intl = useIntl();
  const { formatMessage } = intl;
  const first = rows[0]?.commitment;
  const units = first?.unitLabel
    ? formatCommitmentUnits(intl, first.targetUnits, first.unitLabel)
    : null;
  const needing = rows.filter((row) => row.needsYou).length;
  const states = rows.map((row) => presentState(row.commitment.derivedState));
  const shared = states.every((state) => state.labelId === states[0]?.labelId) ? states[0] : null;
  const status =
    needing > 0
      ? {
          label:
            needing === rows.length
              ? formatMessage({ id: "app.commitments.row.needsYou" })
              : formatMessage({ id: "app.commitments.row.needsYouCount" }, { count: needing }),
          tone: "warning" as const,
        }
      : shared
        ? { label: formatMessage({ id: shared.labelId }), tone: shared.tone }
        : {
            label: formatMessage({ id: "app.commitments.state.inProgress" }),
            tone: "info" as const,
          };

  return (
    <CommitmentRow
      data-component="HeldCopiesRow"
      data-needs-you={needing > 0 ? "true" : "false"}
      direction={first?.direction}
      title={title ?? units ?? formatMessage({ id: "app.commitments.row.untitled" })}
      status={status}
      pending={
        rows.some((row) => sendFailed.has(row.commitment.commitmentId.toString()))
          ? "sendFailed"
          : null
      }
      due={promiseDueDetail(intl, first?.dueDate)}
      group={{
        size: rows.length,
        counts: formatMessage({ id: "app.commitments.held.row" }, { count: rows.length }),
      }}
      onOpen={onOpen}
    />
  );
}
