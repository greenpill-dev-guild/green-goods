import { Button } from "@green-goods/shared/components/Button";
import { ItemRow } from "@green-goods/shared/components/Cards/ItemRow/ItemRow";
import { EmptyState } from "@green-goods/shared/components/ListPrimitives";
import { useActionsByUID } from "@green-goods/shared/hooks/action/useAction";
import { dateOfDay } from "@green-goods/shared/hooks/admin-ui/garden/useGardenWorkspaceController";
import { useAddressDisplayName } from "@green-goods/shared/hooks/ens/useAddressDisplayName";
import { useMediaQuery } from "@green-goods/shared/hooks/ui/useMediaQuery";
import { resolveIPFSUrl } from "@green-goods/shared/modules/data/ipfs/resolve";
import type { ActivityFilter } from "@green-goods/shared/types/garden-detail";
import { findActionByUID } from "@green-goods/shared/utils/action/parsers";
import { RiGroupLine, RiLeafLine, RiMedalLine, RiTimeLine } from "@remixicon/react";
import { useState } from "react";
import { useIntl } from "react-intl";
import { localizeWorkActivityTitle } from "@/components/Action/actionDisplay";
import { AdminCard, AdminCardBody, AdminCardHeader, AdminCardTitle } from "@/components/AdminCard";
import type { ActivityCalendarDaySummary, ActivityCalendarEvent } from "./activityCalendarModel";

const PHONE_DAY_LIMIT = 10;

export interface ActivityDayRailProps {
  daySummary: ActivityCalendarDaySummary | undefined;
  selectedDay: string;
  filter: ActivityFilter;
  chainId?: number;
  onOpenEvent?: (href: string) => void;
}

function DayEventRow({
  event,
  title,
  onOpen,
}: {
  event: ActivityCalendarEvent;
  title: string;
  onOpen?: () => void;
}) {
  const intl = useIntl();
  const actor = useAddressDisplayName(event.actorAddress, { list: true });
  const Icon =
    event.kind === "work" ? RiLeafLine : event.kind === "community" ? RiGroupLine : RiMedalLine;
  const timeText = event.timestamp
    ? intl.formatTime(event.timestamp, { hour: "numeric", minute: "2-digit" })
    : "";
  const detailText = actor.display ? `${actor.display} · ${event.description}` : event.description;

  return (
    <ItemRow
      title={title}
      onOpen={onOpen}
      lead={
        event.kind === "work" && event.photo
          ? { kind: "photo", src: resolveIPFSUrl(event.photo) }
          : { kind: "icon", icon: <Icon /> }
      }
      status={
        event.statusLabel
          ? { label: event.statusLabel, tone: event.statusTone ?? "neutral" }
          : undefined
      }
      details={
        timeText
          ? [
              detailText,
              {
                text: timeText,
                tone: "soft",
                dateTime: new Date(event.timestamp).toISOString(),
                title: intl.formatDate(event.timestamp, {
                  dateStyle: "medium",
                  timeStyle: "short",
                }),
              },
            ]
          : [detailText]
      }
    />
  );
}

/**
 * Selected day rail for Garden → Activity (Garden-Activity.dc.html, DL-217):
 * fixed-height scroll-inside card on desktop beside the month calendar; stacks
 * under the small month grid on phones with 10 rows before "Show All N".
 */
export function ActivityDayRail({
  daySummary,
  selectedDay,
  filter,
  chainId,
  onOpenEvent,
}: ActivityDayRailProps) {
  const intl = useIntl();
  const { formatMessage } = intl;
  const isPhone = useMediaQuery("(max-width: 639px)");
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const events = daySummary?.events ?? [];
  const isToday = daySummary?.cell.isToday ?? false;
  const currentKey = `${selectedDay}:${filter}`;
  const showAll = expandedKey === currentKey;
  const visibleEvents =
    isPhone && !showAll && events.length > PHONE_DAY_LIMIT
      ? events.slice(0, PHONE_DAY_LIMIT)
      : events;

  const actions = useActionsByUID(
    visibleEvents.flatMap((event) => (event.actionUID === undefined ? [] : [event.actionUID])),
    chainId
  );

  const dateObj = dateOfDay(selectedDay);
  const dayHeading = intl.formatDate(dateObj, {
    weekday: "long",
    month: "short",
    day: "numeric",
  });
  const kindWord =
    filter === "all"
      ? ""
      : formatMessage({ id: `app.garden.detail.activity.filter.${filter}` }).toLocaleLowerCase(
          intl.locale
        );
  const countSummary =
    filter === "all"
      ? formatMessage(
          {
            id: "hub.garden.activity.dayMeta",
            defaultMessage: "{count, plural, =0 {No events} one {# event} other {# events}}",
          },
          { count: events.length }
        )
      : formatMessage(
          {
            id: "hub.garden.activity.dayMetaFiltered",
            defaultMessage:
              "{count, plural, =0 {No {kind} events} one {# {kind} event} other {# {kind} events}}",
          },
          { count: events.length, kind: kindWord }
        );
  const dayMeta = isToday
    ? formatMessage(
        { id: "hub.garden.activity.dayMetaToday", defaultMessage: "Today · {summary}" },
        { summary: countSummary }
      )
    : countSummary;

  const formatTitle = (event: ActivityCalendarEvent) =>
    event.kind === "work"
      ? localizeWorkActivityTitle(
          event.title,
          findActionByUID(actions, event.actionUID ?? null),
          intl,
          event.hasGeneratedTitle
        )
      : event.title;

  return (
    <AdminCard
      variant="elevated"
      density="none"
      scrollable
      data-component="ActivityDayRail"
      aria-label={formatMessage({
        id: "hub.garden.activity.selectedDayRegion",
        defaultMessage: "Selected day",
      })}
      className="min-h-0 lg:absolute lg:inset-0"
    >
      <AdminCardHeader className="flex-col items-start gap-0.5 sm:px-6 sm:pt-5 sm:pb-3">
        <AdminCardTitle as="h2" aria-live="polite">
          {dayHeading}
        </AdminCardTitle>
        <p className="type-meta text-text-sub">{dayMeta}</p>
      </AdminCardHeader>

      <AdminCardBody scrollable className="flex flex-col gap-2">
        {events.length === 0 ? (
          <div className="flex min-h-48 flex-1 items-center justify-center">
            <EmptyState
              icon={<RiTimeLine className="h-6 w-6" />}
              title={
                filter === "all"
                  ? formatMessage({
                      id: "hub.garden.activity.dayEmptyTitle",
                      defaultMessage: "Nothing happened this day",
                    })
                  : formatMessage(
                      {
                        id: "hub.garden.activity.dayEmptyTitleFiltered",
                        defaultMessage: "No {kind} events this day",
                      },
                      { kind: kindWord }
                    )
              }
              description={formatMessage({
                id: "hub.garden.activity.dayEmptyLine",
                defaultMessage: "Days with activity show their counts in the calendar.",
              })}
            />
          </div>
        ) : (
          <>
            <ul
              aria-label={formatMessage(
                { id: "hub.garden.activity.dayListLabel", defaultMessage: "Events on {date}" },
                { date: dayHeading }
              )}
              className="flex flex-col gap-2"
            >
              {visibleEvents.map((event) => (
                <li key={event.id}>
                  <DayEventRow
                    event={event}
                    title={formatTitle(event)}
                    onOpen={event.href && onOpenEvent ? () => onOpenEvent(event.href!) : undefined}
                  />
                </li>
              ))}
            </ul>
            {isPhone && !showAll && events.length > PHONE_DAY_LIMIT ? (
              <div className="flex justify-center pt-1">
                <Button
                  type="button"
                  emphasis="secondary"
                  size="sm"
                  onClick={() => setExpandedKey(currentKey)}
                >
                  {formatMessage(
                    { id: "hub.garden.activity.showAllDay", defaultMessage: "Show All {count}" },
                    { count: events.length }
                  )}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </AdminCardBody>
    </AdminCard>
  );
}
