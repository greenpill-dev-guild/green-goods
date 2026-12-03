import { AddressDisplay } from "@green-goods/shared/components/AddressDisplay";
import { useCommitmentReason } from "@green-goods/shared/hooks/commitment-pooling/useCommitmentReason";
import type { CommitmentDialogController } from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import { useIntl } from "react-intl";
import { AdminCardTitle } from "@/components/AdminCard";
import { EventTime } from "../EventTime";
import { timelineTime, zoneName } from "../poolTime";
import { eventLabel } from "./commitmentDialogPresentation";

function DisputeReason({ cid }: { cid: string }) {
  const { formatMessage } = useIntl();
  const { reason, isLoading, isUnavailable } = useCommitmentReason(cid);
  let text: string;
  if (reason)
    text = formatMessage({ id: "app.commitment.history.reason" }, { reason: reason.reason });
  else if (isLoading) text = formatMessage({ id: "app.commitment.history.reasonLoading" });
  else if (isUnavailable) text = formatMessage({ id: "app.commitment.history.reasonUnavailable" });
  else return null;
  return (
    <span className="block whitespace-normal break-words type-meta text-text-soft">{text}</span>
  );
}

/**
 * Everything that has happened to the record, newest first, in member words.
 * Each event reads in the viewer's own time (PRD-1025 D3): "Today, 3:42 PM",
 * then its date and time, the year only when it isn't this one, with the
 * full moment on hover and to a screen reader, and one "Times in" label for
 * the section.
 */
export function CommitmentTimeline({ events }: { events: CommitmentDialogController["events"] }) {
  const intl = useIntl();
  const { formatMessage } = intl;
  const now = Date.now();

  return (
    <section
      className="space-y-1"
      aria-label={formatMessage({
        id: "hub.garden.pool.commitment.timeline",
        defaultMessage: "Timeline",
      })}
    >
      <div className="flex items-baseline justify-between gap-2">
        <AdminCardTitle as="h4">
          {formatMessage({
            id: "hub.garden.pool.commitment.timeline",
            defaultMessage: "Timeline",
          })}
        </AdminCardTitle>
        {events.length > 0 ? (
          <span className="type-meta text-text-soft">
            {formatMessage(
              { id: "hub.garden.pool.time.zone", defaultMessage: "Times in {zone}" },
              { zone: zoneName(intl, now) }
            )}
          </span>
        ) : null}
      </div>
      {events.length === 0 ? (
        <p className="type-meta text-text-soft">
          {formatMessage({
            id: "hub.garden.pool.commitment.timelineEmpty",
            defaultMessage: "Nothing recorded yet.",
          })}
        </p>
      ) : (
        <ol className="divide-y divide-stroke-soft type-body">
          {events.map((event) => {
            const ms = event.timestamp * 1000;
            return (
              <li
                key={event.id}
                data-event-id={event.id}
                className="flex justify-between gap-2 py-1.5"
              >
                <span className="min-w-0 text-text-strong">
                  {eventLabel(event, formatMessage)}
                  {(event.eventType === "DISPUTED" || event.eventType === "DISPUTE_RESOLVED") &&
                  event.data ? (
                    <DisputeReason cid={event.data} />
                  ) : null}
                </span>
                {/* Who acted, by name, then when. A long name gives way, whole in its title. */}
                <span className="flex min-w-0 max-w-[60%] items-center gap-1.5 type-meta text-text-soft">
                  {event.actor ? (
                    <AddressDisplay
                      address={event.actor}
                      interactive={false}
                      className="min-w-0 truncate type-meta"
                    />
                  ) : null}
                  {event.actor ? <span aria-hidden="true">·</span> : null}
                  {event.timestamp > 0 ? (
                    <span className="shrink-0">
                      <EventTime ms={ms}>{timelineTime(intl, ms, now)}</EventTime>
                    </span>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
