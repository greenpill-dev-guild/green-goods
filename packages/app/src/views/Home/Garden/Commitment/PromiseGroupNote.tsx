import { Button } from "@green-goods/shared/components/Button";
import type {
  CommitmentMetadataV1,
  CommitmentReadModel,
} from "@green-goods/shared/commitment-pooling";
import {
  useHeldCopiesOf,
  usePromiseGroupOf,
} from "@green-goods/shared/hooks/client-ui/pool/usePromiseGroups";
import type { Address } from "@green-goods/shared/types/domain";
import { RiStackLine } from "@remixicon/react";
import { useIntl } from "react-intl";
import { Link } from "react-router-dom";

import { copyProgressText, promiseDueDetail } from "@/components/Features/Commitments";

export interface PromiseGroupLineProps {
  /** The group this copy was made in, when its words name one the app can read as one. */
  group?: {
    /** Published promises in the group, this one included. */
    count: number;
    /** The reader took this one up, so it is theirs to finish on its own. */
    yours: boolean;
    /** Where See the Group goes, relative to this promise's page, naming this copy. */
    to: string;
  } | null;
  /**
   * The reader holds this copy and more of its request (DL-221): how many, and what tells this
   * one apart, its due date and its progress ("due Dec 19 · 2 of 5 buckets").
   */
  held?: { count: number; label: string } | null;
}

/**
 * One line on a copy's page (PRD-1029 c5): it is one of several separate promises, and the
 * reader's is confirmed on its own, with the way back to the group. A copy the reader holds with
 * others of its request says which of theirs it is instead (DL-221): "One of your 3 · due Dec 19 · 2
 * of 5 buckets", the label their Promises sheet gives it.
 */
export function PromiseGroupLine({ group = null, held = null }: PromiseGroupLineProps) {
  const { formatMessage } = useIntl();
  if (!group && !held) return null;
  const text = held
    ? [formatMessage({ id: "app.pool.group.heldLine" }, { count: held.count }), held.label]
        .filter(Boolean)
        .join(" · ")
    : formatMessage(
        { id: group?.yours ? "app.pool.group.copyLineYours" : "app.pool.group.copyLine" },
        { count: group?.count }
      );
  return (
    <div
      className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-text-sub-600"
      data-component="PromiseGroupLine"
      data-held={held ? "true" : undefined}
    >
      <RiStackLine className="h-4 w-4 shrink-0 text-text-soft-400" aria-hidden="true" />
      <p className="min-w-0 flex-1">{text}</p>
      {group ? (
        <Button asChild emphasis="tertiary" size="sm">
          <Link to={group.to} relative="path">
            {formatMessage({ id: "app.pool.group.seeGroup" })}
          </Link>
        </Button>
      ) : null}
    </div>
  );
}

/**
 * The line, for a promise whose metadata names a group the app can read as one, or one the reader
 * holds with other copies of its request.
 */
export function PromiseGroupNote(props: {
  chainId: number;
  commitment: CommitmentReadModel;
  metadata: CommitmentMetadataV1 | null;
  viewer: Address | null;
}) {
  const intl = useIntl();
  const group = usePromiseGroupOf(props);
  const held = useHeldCopiesOf(props);
  if (!group && !held) return null;
  // The page's own record says how far this copy is; the list only says how many there are and
  // whether this one counts work, since the page's record keeps its requirements apart.
  const copy = held ? props.commitment : null;
  const due = copy ? promiseDueDetail(intl, copy.dueDate) : null;
  return (
    <PromiseGroupLine
      group={
        group
          ? {
              count: group.count,
              yours: group.yours,
              to: `../group/${encodeURIComponent(group.displayGroupId)}?copy=${props.commitment.commitmentId.toString()}`,
            }
          : null
      }
      held={
        held && copy
          ? {
              count: held.copies.length,
              label: [
                typeof due === "string" ? due : due?.text,
                copyProgressText(intl, {
                  ...copy,
                  countsWork: (held.copy.requirements?.length ?? 0) > 0,
                }),
              ]
                .filter(Boolean)
                .join(" · "),
            }
          : null
      }
    />
  );
}
