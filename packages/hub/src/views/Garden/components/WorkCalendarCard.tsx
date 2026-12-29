/**
 * Garden → Activity's month calendar + selected day rail (Garden-Activity.dc.html):
 * kind filter chips above apply to both the calendar's per-day marks and the fixed-height
 * scroll-inside selected day rail beside it (or below the compact dot calendar on phones).
 */
import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import { IconButton } from "@green-goods/shared/components/IconButton";
import type { GardenWorkCalendar } from "@green-goods/shared/hooks/admin-ui/garden/useGardenWorkspaceController";
import type { ActivityFilter, GardenActivityEvent } from "@green-goods/shared/types/garden-detail";
import {
  RiArrowLeftSLine,
  RiArrowRightSLine,
  RiGroupLine,
  RiLeafLine,
  RiMedalLine,
} from "@remixicon/react";
import { useMemo, useState } from "react";
import { useIntl } from "react-intl";
import { AdminCard, AdminCardBody, AdminCardHeader, AdminCardTitle } from "@/components/AdminCard";
import { AdminFilterChip } from "@/components/AdminFilterChip";
import { ActivityDayRail } from "./ActivityDayRail";
import { buildActivityCalendarModel } from "./activityCalendarModel";
import { WorkCalendarGrid } from "./WorkCalendarGrid";
import { describeWorkCounts } from "./WorkCalendarMarks";

const ACTIVITY_FILTERS: readonly ActivityFilter[] = ["all", "work", "impact", "community"];

export interface WorkCalendarCardProps {
  calendar: GardenWorkCalendar;
  /** Unfiltered garden activity events so non-work kinds join the calendar and day rail. */
  activityEvents?: readonly GardenActivityEvent[];
  /** Active kind filter shared by calendar marks and selected day list. */
  activityFilter?: ActivityFilter;
  onActivityFilterChange?: (filter: ActivityFilter) => void;
  gardenId?: string;
  chainId?: number;
  onOpenEvent?: (href: string) => void;
}

function filterIcon(filter: ActivityFilter) {
  if (filter === "work") return RiLeafLine;
  if (filter === "impact") return RiMedalLine;
  if (filter === "community") return RiGroupLine;
  return undefined;
}

export function WorkCalendarCard({
  calendar,
  activityEvents,
  activityFilter = "all",
  onActivityFilterChange,
  gardenId,
  chainId,
  onOpenEvent,
}: WorkCalendarCardProps) {
  const intl = useIntl();
  const { formatMessage } = intl;
  const [pickedByMonth, setPickedByMonth] = useState<Record<string, string>>({});
  const monthLabel = intl.formatDate(calendar.monthDate, { month: "long", year: "numeric" });
  const zone =
    new Intl.DateTimeFormat(intl.locale, { timeZoneName: "short" })
      .formatToParts()
      .find((part) => part.type === "timeZoneName")?.value ?? "";
  const previousLabel = formatMessage({
    id: "hub.garden.calendar.previous",
    defaultMessage: "Previous Month",
  });
  const nextLabel = formatMessage({ id: "hub.garden.calendar.next", defaultMessage: "Next Month" });

  const combinedMode = onActivityFilterChange !== undefined;

  const model = useMemo(
    () =>
      combinedMode
        ? buildActivityCalendarModel({
            calendar,
            activityEvents: activityEvents ?? [],
            filter: activityFilter,
            gardenId,
            formatMessage,
          })
        : null,
    [combinedMode, calendar, activityEvents, activityFilter, gardenId, formatMessage]
  );

  const selectedDay = model
    ? (pickedByMonth[calendar.month] ?? calendar.openDay?.day ?? model.fallbackDay)
    : null;
  const selectedDaySummary = model && selectedDay ? model.byDay.get(selectedDay) : undefined;

  const kindWord =
    activityFilter === "all"
      ? ""
      : formatMessage({
          id: `app.garden.detail.activity.filter.${activityFilter}`,
        }).toLocaleLowerCase(intl.locale);

  const monthSummary = (() => {
    if (calendar.state !== "ready") {
      return formatMessage({
        id: "hub.garden.calendar.description",
        defaultMessage: "Work submitted to this garden, by day.",
      });
    }
    if (model) {
      if (model.monthTotal === 0) {
        return activityFilter === "all"
          ? formatMessage({
              id: "hub.garden.activity.monthEmpty",
              defaultMessage: "Nothing happened this month.",
            })
          : formatMessage(
              {
                id: "hub.garden.activity.monthEmptyFiltered",
                defaultMessage: "No {kind} events this month.",
              },
              { kind: kindWord }
            );
      }
      return activityFilter === "all"
        ? formatMessage(
            {
              id: "hub.garden.activity.monthSummary",
              defaultMessage:
                "{total, plural, one {# event} other {# events}} on {days, plural, one {# day} other {# days}} · times in {zone}",
            },
            { total: model.monthTotal, days: model.daysWithEvents, zone }
          )
        : formatMessage(
            {
              id: "hub.garden.activity.monthSummaryFiltered",
              defaultMessage:
                "{total, plural, one {# {kind} event} other {# {kind} events}} on {days, plural, one {# day} other {# days}} · times in {zone}",
            },
            { total: model.monthTotal, kind: kindWord, days: model.daysWithEvents, zone }
          );
    }
    if (!calendar.complete && calendar.counts.total === 0) {
      return formatMessage({
        id: "hub.garden.calendar.description",
        defaultMessage: "Work submitted to this garden, by day.",
      });
    }
    return calendar.counts.total === 0
      ? formatMessage({
          id: "hub.garden.calendar.summaryEmpty",
          defaultMessage: "Nothing submitted this month.",
        })
      : formatMessage(
          calendar.complete
            ? {
                id: "hub.garden.calendar.summary",
                defaultMessage: "{summary}, on {days, plural, one {# day} other {# days}}.",
              }
            : {
                id: "hub.garden.calendar.summaryPartial",
                defaultMessage:
                  "{summary}, on at least {days, plural, one {# day} other {# days}}.",
              },
          {
            // A cut month's totals are only a minimum.
            summary: describeWorkCounts(calendar.counts, intl, !calendar.complete),
            days: calendar.daysWithWork,
          }
        );
  })();

  const calendarCard = (
    <AdminCard
      density="none"
      data-component="WorkCalendarCard"
      className="flex flex-1 flex-col lg:min-h-[520px]"
    >
      <AdminCardHeader className="flex-wrap gap-3 sm:px-6 sm:pt-5 sm:pb-4">
        <div className="min-w-0">
          <AdminCardTitle as="h2" aria-live="polite">
            {monthLabel}
          </AdminCardTitle>
          <p className="mt-0.5 type-meta text-text-sub">{monthSummary}</p>
        </div>
        <div className="flex items-center gap-1.5">
          {calendar.isCurrentMonth ? null : (
            <Button
              type="button"
              size="compact"
              emphasis="tertiary"
              onClick={calendar.showCurrentMonth}
            >
              {formatMessage({ id: "hub.garden.calendar.thisMonth", defaultMessage: "This Month" })}
            </Button>
          )}
          <IconButton
            type="button"
            emphasis="secondary"
            size="sm"
            aria-label={previousLabel}
            title={previousLabel}
            icon={<RiArrowLeftSLine />}
            onClick={calendar.showPreviousMonth}
          />
          <IconButton
            type="button"
            emphasis="secondary"
            size="sm"
            aria-label={nextLabel}
            title={nextLabel}
            icon={<RiArrowRightSLine />}
            disabled={calendar.isCurrentMonth}
            onClick={calendar.showNextMonth}
          />
        </div>
      </AdminCardHeader>
      <AdminCardBody className="flex flex-1 flex-col gap-3 sm:p-6">
        {calendar.state === "loading" ? (
          <div
            role="status"
            aria-label={formatMessage({
              id: "hub.garden.calendar.loading",
              defaultMessage: "Reading this month's work",
            })}
            className="grid flex-1 grid-cols-7 gap-1.5"
            style={{ gridAutoRows: "minmax(56px, 1fr)" }}
          >
            {Array.from({ length: 35 }, (_, index) => (
              <span
                key={`cal-sk-${index}`}
                aria-hidden="true"
                className="admin-skeleton-bar rounded-md"
              />
            ))}
          </div>
        ) : calendar.state === "error" ? (
          <Alert
            variant="error"
            title={formatMessage({
              id: "hub.garden.calendar.error.title",
              defaultMessage: "This month could not be read",
            })}
          >
            <p>
              {formatMessage({
                id: "hub.garden.calendar.error.description",
                defaultMessage: "Nothing is shown, so no day reads as empty by mistake.",
              })}
            </p>
            <Button
              type="button"
              size="sm"
              emphasis="secondary"
              className="mt-2"
              onClick={() => void calendar.retry()}
            >
              {formatMessage({ id: "app.common.tryAgain", defaultMessage: "Try Again" })}
            </Button>
          </Alert>
        ) : calendar.state === "offline" ? (
          <Alert
            variant="info"
            title={formatMessage({
              id: "hub.garden.calendar.offline.title",
              defaultMessage: "You are offline",
            })}
          >
            {formatMessage({
              id: "hub.garden.calendar.offline.description",
              defaultMessage: "The calendar reads this month when you are back online.",
            })}
          </Alert>
        ) : (
          <>
            {calendar.stale ? (
              <Alert
                variant="info"
                title={formatMessage({
                  id: "hub.garden.calendar.offline.title",
                  defaultMessage: "You are offline",
                })}
              >
                {formatMessage({
                  id: "hub.garden.calendar.offline.description",
                  defaultMessage: "The calendar reads this month when you are back online.",
                })}
              </Alert>
            ) : null}
            {calendar.refreshFailed ? (
              <Alert
                variant="warning"
                title={formatMessage({
                  id: "hub.garden.calendar.refreshFailed.title",
                  defaultMessage: "This month could not be refreshed",
                })}
              >
                <p>
                  {formatMessage({
                    id: "hub.garden.calendar.refreshFailed.description",
                    defaultMessage:
                      "This is the last read. Counts and statuses may have changed, and days that look empty may now have submissions.",
                  })}
                </p>
                <Button
                  type="button"
                  size="sm"
                  emphasis="secondary"
                  className="mt-2"
                  loading={calendar.isFetching}
                  onClick={() => void calendar.retry()}
                >
                  {formatMessage({ id: "app.common.tryAgain", defaultMessage: "Try Again" })}
                </Button>
              </Alert>
            ) : null}
            {calendar.complete ? null : (
              <Alert
                variant="warning"
                title={formatMessage({
                  id: "hub.garden.calendar.partial.title",
                  defaultMessage: "This month is only partly read",
                })}
              >
                {formatMessage({
                  id: "hub.garden.calendar.partial.description",
                  defaultMessage:
                    "It holds more work than the calendar reads at once, so its latest days and its totals are short.",
                })}
              </Alert>
            )}
            <WorkCalendarGrid
              calendar={calendar}
              monthLabel={monthLabel}
              dayActivity={model?.byDay}
              selectedDay={selectedDay}
              onSelectDay={
                combinedMode
                  ? (day) => setPickedByMonth((prev) => ({ ...prev, [calendar.month]: day }))
                  : undefined
              }
            />
          </>
        )}
      </AdminCardBody>
    </AdminCard>
  );

  if (!combinedMode || !selectedDay) return calendarCard;

  return (
    <div className="garden-tab-shell" data-component="GardenActivityTab">
      <div
        role="group"
        aria-label={formatMessage({ id: "hub.garden.activity.showFilter", defaultMessage: "Show" })}
        className="flex items-center gap-2 overflow-x-auto admin-scroll-hidden"
      >
        {ACTIVITY_FILTERS.map((filter) => (
          <AdminFilterChip
            key={filter}
            label={formatMessage({ id: `app.garden.detail.activity.filter.${filter}` })}
            leadingIcon={filterIcon(filter)}
            selected={activityFilter === filter}
            onToggle={() => onActivityFilterChange(filter)}
          />
        ))}
      </div>

      <div className="garden-tab-layout garden-tab-layout--wide-rail">
        <div className="garden-tab-main">{calendarCard}</div>
        <aside className="garden-tab-rail relative flex min-h-0 flex-col lg:min-h-[320px]">
          <ActivityDayRail
            daySummary={selectedDaySummary}
            selectedDay={selectedDay}
            filter={activityFilter}
            chainId={chainId}
            onOpenEvent={onOpenEvent}
          />
        </aside>
      </div>
    </div>
  );
}
