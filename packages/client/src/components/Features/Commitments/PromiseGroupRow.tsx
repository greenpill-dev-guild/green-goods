import type {
  GroupAvailability,
  GroupTakeUpCounts,
} from "@green-goods/shared/hooks/client-ui/pool/usePromiseGroupController";
import type { TakeUpGroupEntry } from "@green-goods/shared/hooks/client-ui/pool/usePromiseGroups";
import { CommitmentRow } from "@green-goods/shared/components/Cards/CommitmentRow/CommitmentRow";
import { formatCommitmentUnits } from "@green-goods/shared/i18n/commitmentUnits";
import { type IntlShape, useIntl } from "react-intl";

import { promiseDueDetail } from "./presentation";

/**
 * A group's counts, availability first: "4 available · 3 in progress · 3 kept".
 * Copies with a request waiting on a steward follow availability, since no
 * second ask goes to them: "None available · 1 waiting on a steward" (PRD-1492).
 * Counts that can't be read say so, alone, rather than reading as none or
 * standing on a read that failed (PRD-1029 c9).
 */
function groupCountsParts(
  intl: Pick<IntlShape, "formatMessage">,
  counts: GroupTakeUpCounts,
  availability: GroupAvailability
): string[] {
  const { formatMessage } = intl;
  if (availability === "loading") return [formatMessage({ id: "app.pool.group.counts.loading" })];
  if (availability === "unknown") return [formatMessage({ id: "app.pool.group.counts.unknown" })];
  const parts = [
    counts.available > 0
      ? formatMessage({ id: "app.pool.group.counts.available" }, { count: counts.available })
      : formatMessage({ id: "app.pool.group.counts.none" }),
  ];
  if (counts.requested > 0) {
    parts.push(
      formatMessage({ id: "app.pool.group.counts.requested" }, { count: counts.requested })
    );
  }
  if (counts.inProgress > 0) {
    parts.push(
      formatMessage({ id: "app.pool.group.counts.inProgress" }, { count: counts.inProgress })
    );
  }
  if (counts.kept > 0) {
    parts.push(formatMessage({ id: "app.pool.group.counts.kept" }, { count: counts.kept }));
  }
  if (counts.ended > 0) {
    parts.push(formatMessage({ id: "app.pool.group.counts.ended" }, { count: counts.ended }));
  }
  return parts;
}

export function groupCountsText(
  intl: Pick<IntlShape, "formatMessage">,
  counts: GroupTakeUpCounts,
  availability: GroupAvailability
): string {
  return groupCountsParts(intl, counts, availability).join(" · ");
}

export interface PromiseGroupRowProps {
  /** The group, counted as its page counts it (`groupTakeUpCounts`). */
  group: TakeUpGroupEntry;
  /** The promises' shared name, once their metadata has resolved. */
  title?: string | null;
  availability?: GroupAvailability;
  /** No copy is left to take up and the untaken ones are past due: the pill says Past due. */
  pastDue?: boolean;
  onOpen?: () => void;
}

/**
 * Many separate promises made alike, as one row (PRD-1029 c1), on the shared commitment
 * row: the direction's icon carries the number of promises, so "10" never reads as ten units
 * of one promise. The pill says what is still available, then the details give the shared
 * due date and the tile's number in words, followed by the rest of the counts ("10 promises,
 * 3 kept", DL-166). There is no progress bar and no "Yours": the reader's own copies are
 * ordinary rows beside it.
 */
export function PromiseGroupRow({
  group,
  title,
  availability = "known",
  pastDue = false,
  onOpen,
}: PromiseGroupRowProps) {
  const intl = useIntl();
  const { formatMessage } = intl;
  const sample = group.children[0];
  const units = sample?.unitLabel
    ? formatCommitmentUnits(intl, sample.targetUnits, sample.unitLabel)
    : null;
  const primary = title ?? units ?? formatMessage({ id: "app.commitments.row.untitled" });
  const [availabilityLabel, ...rest] = groupCountsParts(intl, group.counts, availability);

  return (
    <CommitmentRow
      data-component="PromiseGroupRow"
      data-availability={availability}
      direction={sample?.direction}
      title={primary}
      // Past due takes the availability's place, as on a single promise's row (DL-176); counts
      // that cannot be read say so instead.
      status={
        pastDue && availability === "known"
          ? { label: formatMessage({ id: "app.commitments.state.pastDue" }), tone: "warning" }
          : {
              label: availabilityLabel,
              tone: availability === "known" && group.counts.available > 0 ? "info" : "neutral",
            }
      }
      due={promiseDueDetail(intl, sample?.dueDate)}
      group={{
        size: group.counts.published,
        counts: [
          formatMessage({ id: "app.pool.group.row.size" }, { count: group.counts.published }),
          ...rest,
        ].join(", "),
      }}
      onOpen={onOpen}
    />
  );
}
