import { StatusBadge } from "@green-goods/shared/components/StatusBadge";
import { isRewardPaid } from "@green-goods/shared/modules/commitment-pooling/settlement-workflow";
import type { CommitmentReadModel } from "@green-goods/shared/modules/commitment-pooling/types-core";
import { RiArrowRightSLine } from "@remixicon/react";
import { Fragment, type ReactNode } from "react";
import { useIntl } from "react-intl";
import { AdminListRow } from "@/components/AdminListRow";
import { PersonName } from "@/components/PersonName";
import { ClaimantName } from "../ClaimantName";
import { commitmentStateChip } from "../poolPresentation";
import { dueDateText, timelineTime } from "../poolTime";
import type { GroupTakenRow } from "./groupInspectorModel";

// The text keeps a 240px basis, so on a narrow sheet the state and chevron
// wrap under it, on the right, as the design's rows do.
const ROW_CLASS =
  "flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[var(--m3-shape-sm)] border-0 bg-transparent px-1 py-2";
const TEXT_CLASS = "min-w-0 grow basis-60";
const END_CLASS = "ms-auto flex shrink-0 items-center gap-3";

export interface GroupPeopleListProps {
  /** The copies someone took, in the order to show them. */
  taken: readonly GroupTakenRow[];
  /** The copies nobody has taken. */
  available: readonly CommitmentReadModel[];
  /** The filter keeps the not-taken row. */
  showAvailable: boolean;
  chainId: number;
  /** The group carries a G$ reward, so each row says whether it was paid. */
  rewarded: boolean;
  /** Copies whose next act is this steward's own: their rows say "Needs you". */
  waitingOnYou: ReadonlySet<string>;
  onOpenCommitment: (commitment: CommitmentReadModel) => void;
  /**
   * An act a taken copy offers beside its row (a voucher booking's optional return), or null.
   * It sits outside the row's button, which opens the copy.
   */
  actFor?: (commitment: CommitmentReadModel) => ReactNode;
}

/**
 * The group inspector's list (PRD-1022 screen 14): each row leads with the
 * person who took the copy, with when they took it, where the proof stands,
 * who confirmed it and whether the reward was paid, and its state on the
 * right; the copies nobody has taken share one row. No copy numbers. Every
 * row opens that promise's own inspector.
 */
export function GroupPeopleList({
  taken,
  available,
  showAvailable,
  chainId,
  rewarded,
  waitingOnYou,
  onOpenCommitment,
  actFor,
}: GroupPeopleListProps) {
  const intl = useIntl();
  const { formatMessage } = intl;
  const now = Date.now();

  const facts = (row: GroupTakenRow): ReactNode[] => {
    const { commitment } = row;
    const line: ReactNode[] = [];
    if (row.tookAt !== null) {
      line.push(
        formatMessage(
          { id: "hub.garden.pool.group.tookIt", defaultMessage: "Took it {when}" },
          { when: timelineTime(intl, row.tookAt, now) }
        )
      );
    }
    if (commitment.evidenceCount === 0) {
      line.push(
        formatMessage({ id: "hub.garden.pool.group.noProof", defaultMessage: "No proof yet" })
      );
    } else if (row.proofAt !== null) {
      line.push(
        formatMessage(
          { id: "hub.garden.pool.group.proofAt", defaultMessage: "Proof {when}" },
          { when: timelineTime(intl, row.proofAt, now) }
        )
      );
    }
    if (row.bucket === "kept" && row.confirmedBy && row.confirmedAt !== null) {
      line.push(
        formatMessage(
          {
            id: "hub.garden.pool.group.confirmedBy",
            defaultMessage: "Confirmed by {who}, {when}",
          },
          {
            who: (
              <PersonName
                key="who"
                address={row.confirmedBy}
                className="type-meta font-normal text-text-sub"
              />
            ),
            when: timelineTime(intl, row.confirmedAt, now),
          }
        )
      );
    } else if (row.bucket === "inProgress") {
      line.push(
        commitment.evidenceCount === 0 && commitment.dueDate
          ? formatMessage(
              { id: "hub.garden.pool.row.due", defaultMessage: "due {date}" },
              { date: dueDateText(intl, Number(commitment.dueDate) * 1000, now) }
            )
          : formatMessage({
              id: "hub.garden.pool.group.notConfirmed",
              defaultMessage: "Not confirmed yet",
            })
      );
    }
    // Names G$: a USDC part matched beside it is paid apart, and the promise's own page shows that.
    if (rewarded && row.bucket !== "ended") {
      line.push(
        isRewardPaid(commitment)
          ? formatMessage({
              id: "hub.garden.pool.group.rewardPaid",
              defaultMessage: "G$ reward paid",
            })
          : formatMessage({
              id: "hub.garden.pool.group.rewardUnpaid",
              defaultMessage: "G$ reward not paid yet",
            })
      );
    }
    if (row.nth > 1) {
      line.push(
        formatMessage(
          {
            id: "hub.garden.pool.group.repeat",
            defaultMessage:
              "{nth, selectordinal, one {#st} two {#nd} few {#rd} other {#th}} from this group",
          },
          { nth: row.nth }
        )
      );
    }
    return line;
  };

  return (
    <ul className="@container divide-y divide-stroke-soft" data-testid="group-people">
      {taken.map((row) => {
        const chip = commitmentStateChip(row.commitment, formatMessage);
        const act = actFor?.(row.commitment) ?? null;
        return (
          <li key={row.commitment.id} className={act ? "flex items-center gap-2" : undefined}>
            <AdminListRow
              onClick={() => onOpenCommitment(row.commitment)}
              className={act ? `${ROW_CLASS} min-w-0 flex-1` : ROW_CLASS}
            >
              <span className={TEXT_CLASS}>
                {row.commitment.counterparty ? (
                  <ClaimantName
                    chainId={chainId}
                    claim={{
                      claimant: row.commitment.counterparty,
                      claimType:
                        row.commitment.counterpartyKind === "GARDEN" ? "GARDEN" : "INDIVIDUAL",
                    }}
                  />
                ) : null}
                <span className="mt-0.5 block type-meta text-text-sub">
                  {facts(row).map((fact, index) => (
                    <Fragment key={index}>
                      {index > 0 ? <span aria-hidden="true"> · </span> : null}
                      {fact}
                    </Fragment>
                  ))}
                </span>
              </span>
              <span className={END_CLASS}>
                {/* A 12px marker in sentence case, like "didn't send" (DL-052). */}
                {waitingOnYou.has(row.commitment.id) ? (
                  <span className="type-label-sm text-warning-dark">
                    {formatMessage({
                      id: "hub.garden.pool.group.needsYou",
                      defaultMessage: "Needs you",
                    })}
                  </span>
                ) : null}
                <StatusBadge variant={chip.variant} size="sm">
                  {chip.label}
                </StatusBadge>
                <RiArrowRightSLine className="h-4 w-4 shrink-0 text-text-soft" aria-hidden />
              </span>
            </AdminListRow>
            {act ? <span className="shrink-0">{act}</span> : null}
          </li>
        );
      })}
      {showAvailable ? (
        <li>
          <AdminListRow
            onClick={() => onOpenCommitment(available[0] as CommitmentReadModel)}
            className={ROW_CLASS}
          >
            <span className={TEXT_CLASS}>
              <span className="block type-body font-semibold text-text-strong">
                {formatMessage(
                  {
                    id: "hub.garden.pool.group.notTaken",
                    defaultMessage: "{count} not taken up yet",
                  },
                  { count: available.length }
                )}
              </span>
              <span className="mt-0.5 block type-meta text-text-sub">
                {formatMessage({
                  id: "hub.garden.pool.group.anyone",
                  defaultMessage: "Anyone in the garden can take one up",
                })}
              </span>
            </span>
            <span className={END_CLASS}>
              <StatusBadge variant="info" size="sm">
                {formatMessage({
                  id: "hub.garden.pool.group.availableChip",
                  defaultMessage: "Available",
                })}
              </StatusBadge>
              <RiArrowRightSLine className="h-4 w-4 shrink-0 text-text-soft" aria-hidden />
            </span>
          </AdminListRow>
        </li>
      ) : null}
    </ul>
  );
}
