/**
 * A month of days, Monday-first, each a button that selects its day in the Activity
 * rail (or opens its work when used standalone). Arrow keys move by day and week;
 * Home and End go to the week's ends. On phones, renders a compact 7-column month
 * grid with dots; on desktop, shows per-kind icon+count marks (Garden-Activity.dc.html).
 */
import {
  dateOfDay,
  type GardenWorkCalendar,
  type WorkCalendarDay,
} from "@green-goods/shared/hooks/admin-ui/garden/useGardenWorkspaceController";
import { useMediaQuery } from "@green-goods/shared/hooks/ui/useMediaQuery";
import { cn } from "@green-goods/shared/utils/styles/cn";
import { type KeyboardEvent, useRef, useState } from "react";
import { type IntlShape, useIntl } from "react-intl";
import { AdminListRow } from "@/components/AdminListRow";
import { ACTIVITY_KIND_ORDER, type ActivityCalendarDaySummary } from "./activityCalendarModel";
import { ActivityKindMarks, describeWorkCounts, StatusBar, StatusMarks } from "./WorkCalendarMarks";

const STEP: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

function opens(cell: WorkCalendarDay) {
  return cell.inMonth && !cell.isFuture;
}

function dayAriaLabel(
  cell: WorkCalendarDay,
  intl: IntlShape,
  activity?: ActivityCalendarDaySummary
) {
  const date = intl.formatDate(dateOfDay(cell.day), {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
  if (cell.isFuture) {
    return intl.formatMessage(
      { id: "hub.garden.calendar.day.future", defaultMessage: "{date}: still to come" },
      { date }
    );
  }
  if (activity) {
    const parts = ACTIVITY_KIND_ORDER.filter((kind) => activity.countsByKind[kind] > 0).map(
      (kind) =>
        `${intl.formatNumber(activity.countsByKind[kind])} ${intl
          .formatMessage({ id: `app.garden.detail.activity.filter.${kind}` })
          .toLocaleLowerCase(intl.locale)}`
    );
    const what =
      parts.length > 0
        ? parts.join(", ")
        : intl.formatMessage({
            id: "hub.garden.activity.dayEmptyTitle",
            defaultMessage: "Nothing happened this day",
          });
    return cell.isToday
      ? intl.formatMessage(
          { id: "hub.garden.calendar.day.today", defaultMessage: "{date}, today: {what}" },
          { date, what }
        )
      : `${date}: ${what}`;
  }
  const what =
    cell.coverage === "unread"
      ? intl.formatMessage({ id: "hub.garden.calendar.day.unread", defaultMessage: "not read" })
      : cell.counts.total === 0
        ? intl.formatMessage({
            id: "hub.garden.calendar.day.nothing",
            defaultMessage: "nothing submitted",
          })
        : describeWorkCounts(cell.counts, intl, cell.coverage === "partial");
  return cell.isToday
    ? intl.formatMessage(
        { id: "hub.garden.calendar.day.today", defaultMessage: "{date}, today: {what}" },
        { date, what }
      )
    : `${date}: ${what}`;
}

function dayTotal(cell: WorkCalendarDay, intl: IntlShape) {
  const total = intl.formatNumber(cell.counts.total);
  return cell.coverage === "partial"
    ? intl.formatMessage(
        { id: "hub.garden.calendar.day.atLeastCount", defaultMessage: "{count}+" },
        { count: total }
      )
    : total;
}

export interface WorkCalendarGridProps {
  calendar: GardenWorkCalendar;
  monthLabel: string;
  /** Per-day activity summary when rendered inside Garden → Activity. */
  dayActivity?: ReadonlyMap<string, ActivityCalendarDaySummary>;
  /** Currently selected day key (`YYYY-MM-DD`). */
  selectedDay?: string | null;
  /** Select a day cell. Falls back to `calendar.handleOpenDay`. */
  onSelectDay?: (day: string) => void;
}

export function WorkCalendarGrid({
  calendar,
  monthLabel,
  dayActivity,
  selectedDay,
  onSelectDay,
}: WorkCalendarGridProps) {
  const intl = useIntl();
  const isPhone = useMediaQuery("(max-width: 639px)");
  const { weeks, openDay, handleOpenDay } = calendar;
  const activeDay = selectedDay ?? openDay?.day ?? null;
  const pickDay = onSelectDay ?? handleOpenDay;
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const cells = weeks.flat();
  const openable = cells.filter(opens);
  const fallback =
    openable.find((cell) => cell.day === activeDay) ??
    openable.find((cell) => cell.isToday) ??
    openable.find((cell) => cell.works.length > 0) ??
    openable[0];
  const [focused, setFocused] = useState<string | undefined>(fallback?.day);
  const focusDay = openable.some((cell) => cell.day === focused) ? focused : fallback?.day;
  const maxTotal = Math.max(1, ...cells.map((cell) => cell.counts.total));
  const todayLabel = intl.formatMessage({
    id: "hub.garden.calendar.today",
    defaultMessage: "Today",
  });
  const notReadLabel = intl.formatMessage({
    id: "hub.garden.calendar.day.unreadShort",
    defaultMessage: "Not read",
  });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const from = (event.target as HTMLElement).dataset.day;
    if (!from || event.altKey || event.ctrlKey || event.metaKey) return;
    const index = openable.findIndex((cell) => cell.day === from);
    if (index < 0) return;
    let next: WorkCalendarDay | undefined;
    if (STEP[event.key] !== undefined) next = openable[index + STEP[event.key]];
    else if (event.key === "Home" || event.key === "End") {
      const week = (weeks.find((row) => row.some((cell) => cell.day === from)) ?? []).filter(opens);
      next = event.key === "Home" ? week[0] : week[week.length - 1];
    }
    if (!next) return;
    event.preventDefault();
    setFocused(next.day);
    buttons.current.get(next.day)?.focus();
  };

  return (
    <div className="flex flex-1 flex-col">
      {/* eslint-disable-next-line jsx-a11y/interactive-supports-focus -- roving-tabindex grid; focus lives on the day buttons */}
      <div
        role="grid"
        aria-label={intl.formatMessage(
          { id: "hub.garden.calendar.gridLabel", defaultMessage: "{month}, by day" },
          { month: monthLabel }
        )}
        onKeyDown={onKeyDown}
        className="flex flex-1 flex-col gap-1 sm:gap-1.5"
      >
        <div role="row" className="grid grid-cols-7 gap-1 sm:gap-1.5">
          {weeks[0]?.map((cell) => (
            <span
              key={cell.day}
              role="columnheader"
              className="px-1.5 type-label-sm font-medium text-text-soft sm:px-2"
            >
              {intl.formatDate(dateOfDay(cell.day), {
                weekday: isPhone ? "narrow" : "short",
              })}
            </span>
          ))}
        </div>
        {weeks.map((week) => (
          <div
            key={week[0]?.day}
            role="row"
            className="grid min-h-12 grid-cols-7 gap-1 sm:min-h-[72px] sm:flex-1 sm:gap-1.5"
          >
            {week.map((cell) => {
              const summary = dayActivity?.get(cell.day);
              const hasActivity = summary ? summary.events.length > 0 : cell.works.length > 0;
              return (
                <div key={cell.day} role="gridcell" className="flex min-w-0">
                  {cell.inMonth ? (
                    <AdminListRow
                      ref={(node) => {
                        if (node) buttons.current.set(cell.day, node);
                        else buttons.current.delete(cell.day);
                      }}
                      data-day={cell.day}
                      current={cell.day === activeDay}
                      tabIndex={cell.day === focusDay ? 0 : -1}
                      disabled={!opens(cell)}
                      aria-label={dayAriaLabel(cell, intl, summary)}
                      onFocus={() => setFocused(cell.day)}
                      onClick={() => pickDay(cell.day)}
                      className={cn(
                        "flex h-full w-full flex-col gap-1 rounded-md p-1.5 text-left disabled:cursor-default sm:rounded-(--gg-row-radius) sm:p-2",
                        hasActivity ? "bg-bg-weak" : "bg-transparent",
                        !opens(cell) && "border-transparent",
                        cell.isToday && "border-stroke-sub"
                      )}
                    >
                      <span aria-hidden className="flex items-center justify-between gap-1">
                        <span
                          className={cn(
                            "type-label-sm font-semibold tabular-nums",
                            opens(cell) ? "text-text-strong" : "text-text-disabled"
                          )}
                        >
                          {Number(cell.day.slice(8))}
                        </span>
                        {cell.isToday && !isPhone ? (
                          <span className="type-meta-sm text-text-sub">{todayLabel}</span>
                        ) : null}
                      </span>

                      {opens(cell) ? (
                        summary ? (
                          <ActivityKindMarks
                            countsByKind={summary.countsByKind}
                            mode={isPhone ? "dots" : "counts"}
                          />
                        ) : (
                          <span aria-hidden className="flex flex-1 flex-col gap-1">
                            {cell.coverage === "unread" ? (
                              <span className="type-meta text-text-soft">{notReadLabel}</span>
                            ) : cell.counts.total === 0 ? (
                              !isPhone ? (
                                <span className="type-meta text-text-soft">0</span>
                              ) : null
                            ) : isPhone ? (
                              <span className="h-1.5 w-1.5 rounded-full bg-text-sub" />
                            ) : (
                              <>
                                <span className="type-title-sm font-semibold tabular-nums text-text-strong">
                                  {dayTotal(cell, intl)}
                                </span>
                                <StatusMarks counts={cell.counts} className="type-meta-sm" />
                                <StatusBar
                                  counts={cell.counts}
                                  scale={cell.counts.total / maxTotal}
                                  className="mt-auto"
                                />
                              </>
                            )}
                          </span>
                        )
                      ) : null}
                    </AdminListRow>
                  ) : null}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
