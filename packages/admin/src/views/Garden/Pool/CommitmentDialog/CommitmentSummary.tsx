import { Button } from "@green-goods/shared/components/Button";
import { StatusBadge } from "@green-goods/shared/components/StatusBadge";
import type { CommitmentReadModel } from "@green-goods/shared/modules/commitment-pooling/types-core";
import { RiArrowLeftLine } from "@remixicon/react";
import { useIntl } from "react-intl";
import { CommitmentPeople } from "../CommitmentPeople";
import { commitmentStateChip, directionLabel } from "../poolPresentation";
import { dueDateText } from "../poolTime";
import { type FallbackPath, STAGES, stageLabels } from "./commitmentDialogPresentation";

/**
 * The record's identity: what kind of thing it is, who it is between, what it
 * asks for and how far along it stands.
 */
export function CommitmentSummary({
  commitment,
  title,
  note,
  isDue,
  fallbackPath,
  stage,
  onBackToList,
}: {
  commitment: CommitmentReadModel;
  title: string;
  /** The author's own words about the record, when the metadata carries them. */
  note: string | null;
  isDue: boolean;
  fallbackPath: FallbackPath;
  /** Where the record stands on STAGES, or -1 once it has left the lifecycle. */
  stage: number;
  /** Return to the originating group promise list dialog when opened from one. */
  onBackToList?: () => void;
}) {
  const intl = useIntl();
  const { formatMessage } = intl;
  const chip = commitmentStateChip(commitment, formatMessage);
  const labels = stageLabels(commitment.direction, formatMessage);

  return (
    <>
      {onBackToList ? (
        <div>
          <Button
            type="button"
            emphasis="tertiary"
            size="compact"
            leadingIcon={<RiArrowLeftLine className="h-4 w-4" aria-hidden="true" />}
            onClick={onBackToList}
          >
            {formatMessage({
              id: "hub.garden.pool.commitment.backToList",
              defaultMessage: "Back to promise list",
            })}
          </Button>
        </div>
      ) : null}
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="whitespace-nowrap type-meta text-text-soft">
            {directionLabel(commitment.direction, formatMessage)}
          </span>
          <StatusBadge variant={chip.variant} size="sm">
            {chip.label}
          </StatusBadge>
          {isDue ? (
            <StatusBadge variant="error" size="sm">
              {formatMessage({ id: "hub.garden.pool.row.pastDue", defaultMessage: "Past due" })}
            </StatusBadge>
          ) : null}
          {fallbackPath ? (
            <StatusBadge variant="warning" size="sm">
              {formatMessage({
                id: "hub.garden.pool.commitment.fallbackEligible",
                defaultMessage: "Ordinary confirmation unreachable",
              })}
            </StatusBadge>
          ) : null}
        </div>
        <h3 className="type-title-md font-semibold text-text-strong" title={title}>
          {title}
        </h3>
        {/* Who it is between, in the pool row's words, then what it asks and when. */}
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 type-body text-text-soft">
          <CommitmentPeople commitment={commitment} className="type-body" />
          <span>
            · {`${commitment.targetUnits.toString()} ${commitment.unitLabel ?? ""}`.trim()}
          </span>
          {commitment.dueDate ? (
            <span>
              ·{" "}
              {formatMessage(
                { id: "hub.garden.pool.row.due", defaultMessage: "due {date}" },
                { date: dueDateText(intl, Number(commitment.dueDate) * 1000, Date.now()) }
              )}
            </span>
          ) : null}
        </p>
        {note ? <p className="type-body text-text-sub">{note}</p> : null}
      </header>

      {stage >= 0 ? (
        <ol
          className="flex flex-wrap gap-1 type-meta"
          aria-label={formatMessage({
            id: "hub.garden.pool.commitment.stages",
            defaultMessage: "Lifecycle",
          })}
        >
          {STAGES.map((key, index) => (
            <li
              key={key}
              aria-current={index === stage ? "step" : undefined}
              className={
                index <= stage
                  ? "rounded-full bg-primary-lighter px-2 py-0.5 text-primary-on-surface"
                  : "rounded-full bg-bg-soft px-2 py-0.5 text-text-soft"
              }
            >
              {labels[key]}
            </li>
          ))}
        </ol>
      ) : null}
    </>
  );
}
