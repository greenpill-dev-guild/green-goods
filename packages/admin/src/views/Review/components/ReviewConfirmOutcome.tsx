import { StatusBadge } from "@green-goods/shared/components/StatusBadge";
import type { ConfirmQueueRow } from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import { SEND_STAGE_WORDS } from "@green-goods/shared/modules/transactions/send-stage";
import { RiCheckLine } from "@remixicon/react";
import { useIntl } from "react-intl";
import { clockTime, exactTime, isoTime } from "@/views/Garden/Pool/poolTime";

/**
 * A row's outcome this visit, in place of its buttons, the way Waiting for
 * approval keeps its decisions: confirmed here with its time, queued on this
 * device, still confirming, waiting for a Safe's signers, or settled elsewhere.
 */
export function ConfirmOutcome({
  state,
}: {
  state: Exclude<ConfirmQueueRow["state"], { status: "waiting" }>;
}) {
  const intl = useIntl();
  const { formatMessage } = intl;
  if (state.status === "confirmed") {
    return (
      <span className="flex items-center gap-2" role="status">
        <time
          dateTime={isoTime(state.at)}
          title={exactTime(intl, state.at)}
          className="type-meta text-text-soft"
        >
          {clockTime(intl, state.at)}
        </time>
        <StatusBadge variant="success" size="sm" icon={<RiCheckLine className="h-3 w-3" />}>
          {formatMessage({
            id: "hub.review.confirm.outcome.confirmed",
            defaultMessage: "Confirmed",
          })}
        </StatusBadge>
      </span>
    );
  }
  // A send on its way, or a Safe's proposal, is kept and settled from the chain, so it is neither
  // confirmed nor queued here (PRD-957), in the shared send stage words.
  if (state.status === "safe-signers" || state.status === "still-confirming") {
    return (
      <StatusBadge variant="info" size="sm" showIcon={false}>
        {formatMessage(SEND_STAGE_WORDS[state.status].label)}
      </StatusBadge>
    );
  }
  return (
    <StatusBadge variant="neutral" size="sm" showIcon={false}>
      {state.status === "queued"
        ? formatMessage({
            id: "hub.review.confirm.outcome.queued",
            defaultMessage: "Queued on this device",
          })
        : formatMessage({
            id: "hub.garden.pool.approvals.gone",
            defaultMessage: "No longer waiting",
          })}
    </StatusBadge>
  );
}
