import type { ItemRowTone } from "@green-goods/shared/components/Cards/ItemRow/ItemRow";
import type {
  GardenWorkCalendar,
  WorkCalendarDay,
  WorkCalendarStatus,
} from "@green-goods/shared/hooks/admin-ui/garden/useGardenWorkspaceController";
import type { Address } from "@green-goods/shared/types/domain";
import type { ActivityFilter, GardenActivityEvent } from "@green-goods/shared/types/garden-detail";
import { adminRoutes } from "@green-goods/shared/utils/navigation/admin-routes";
import { toWorkDisplayTitle } from "@green-goods/shared/utils/work/workTitles";

function toLocalDayKey(ms: number): string {
  const date = new Date(ms);
  if (!Number.isFinite(date.getTime())) return "";
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export type ActivityEventKind = Exclude<ActivityFilter, "all">;

export const ACTIVITY_KIND_ORDER: readonly ActivityEventKind[] = ["work", "impact", "community"];

export interface ActivityCalendarEvent {
  id: string;
  kind: ActivityEventKind;
  title: string;
  description: string;
  actorAddress?: Address;
  photo?: string;
  statusLabel?: string;
  statusTone?: ItemRowTone;
  timestamp: number;
  href?: string;
  actionUID?: number;
  hasGeneratedTitle?: boolean;
}

export interface ActivityCalendarDaySummary {
  day: string;
  cell: WorkCalendarDay;
  events: ActivityCalendarEvent[];
  countsByKind: Record<ActivityEventKind, number>;
}

const WORK_STATUS_TONE: Record<WorkCalendarStatus, ItemRowTone> = {
  approved: "success",
  pending: "warning",
  rejected: "error",
  unknown: "neutral",
};

const WORK_STATUS_LABEL_ID: Record<WorkCalendarStatus, { id: string; defaultMessage: string }> = {
  approved: { id: "hub.garden.calendar.status.approved", defaultMessage: "Approved" },
  pending: { id: "hub.garden.calendar.status.pending", defaultMessage: "Pending" },
  rejected: { id: "hub.garden.calendar.status.rejected", defaultMessage: "Rejected" },
  unknown: { id: "hub.garden.calendar.status.unknown", defaultMessage: "Status unread" },
};

/**
 * Combines the month calendar's work submissions with non-work garden activity
 * events (impact & community) and filters both the per-day kind counts and the
 * selected day's event list by `filter` (Garden-Activity.dc.html).
 */
export function buildActivityCalendarModel({
  calendar,
  activityEvents,
  filter,
  gardenId,
  formatMessage,
}: {
  calendar: GardenWorkCalendar;
  activityEvents: readonly GardenActivityEvent[];
  filter: ActivityFilter;
  gardenId?: string;
  formatMessage: (descriptor: { id: string; defaultMessage?: string }) => string;
}): {
  byDay: Map<string, ActivityCalendarDaySummary>;
  monthTotal: number;
  daysWithEvents: number;
  fallbackDay: string;
} {
  const extraByDay = new Map<string, ActivityCalendarEvent[]>();
  for (const event of activityEvents) {
    if (event.category === "work" || !event.timestamp) continue;
    const dayKey = toLocalDayKey(event.timestamp);
    if (!dayKey.startsWith(calendar.month)) continue;
    const mapped: ActivityCalendarEvent = {
      id: event.id,
      kind: event.category,
      title: event.title,
      description: event.description,
      actorAddress: event.actorAddress,
      photo: event.photo,
      statusLabel: event.statusLabel,
      statusTone: event.statusTone,
      timestamp: event.timestamp,
      href: event.href,
      actionUID: event.actionUID,
      hasGeneratedTitle: event.hasGeneratedTitle,
    };
    const existing = extraByDay.get(dayKey);
    if (existing) existing.push(mapped);
    else extraByDay.set(dayKey, [mapped]);
  }

  const byDay = new Map<string, ActivityCalendarDaySummary>();
  let monthTotal = 0;
  let daysWithEvents = 0;
  let todayKey: string | null = null;
  let latestActiveDay: string | null = null;
  let lastNonFutureDay: string | null = null;

  const untitledWork = formatMessage({
    id: "hub.garden.calendar.untitled",
    defaultMessage: "Untitled work",
  });
  const workSubmittedText = formatMessage({
    id: "app.garden.detail.activity.workSubmitted",
    defaultMessage: "Submitted work",
  });

  for (const week of calendar.weeks) {
    for (const cell of week) {
      if (!cell.inMonth) continue;
      if (cell.isToday) todayKey = cell.day;
      if (!cell.isFuture) lastNonFutureDay = cell.day;

      const workEvents: ActivityCalendarEvent[] = cell.isFuture
        ? []
        : cell.works.map((work) => {
            const status = calendar.statusOf(work);
            return {
              id: `work-${work.id}`,
              kind: "work",
              title: toWorkDisplayTitle(work.title, untitledWork),
              description: workSubmittedText,
              actorAddress: work.gardenerAddress,
              photo: work.media[0],
              statusLabel: formatMessage(WORK_STATUS_LABEL_ID[status]),
              statusTone: WORK_STATUS_TONE[status],
              timestamp: work.createdAt * 1000,
              href: gardenId
                ? adminRoutes.reviewWorkDetail(work.id, { gardenId, day: cell.day })
                : undefined,
              actionUID: work.actionUID,
              hasGeneratedTitle: !toWorkDisplayTitle(work.title, ""),
            };
          });

      const extras = cell.isFuture ? [] : (extraByDay.get(cell.day) ?? []);
      const allDayEvents = [...workEvents, ...extras].sort((a, b) => b.timestamp - a.timestamp);
      const filtered =
        filter === "all" ? allDayEvents : allDayEvents.filter((event) => event.kind === filter);

      const countsByKind: Record<ActivityEventKind, number> = {
        work: 0,
        impact: 0,
        community: 0,
      };
      for (const event of filtered) {
        countsByKind[event.kind] += 1;
      }

      if (filtered.length > 0) {
        monthTotal += filtered.length;
        daysWithEvents += 1;
        latestActiveDay = cell.day;
      }

      byDay.set(cell.day, {
        day: cell.day,
        cell,
        events: filtered,
        countsByKind,
      });
    }
  }

  const todaySummary = todayKey ? byDay.get(todayKey) : undefined;
  const fallbackDay =
    (todayKey && todaySummary && todaySummary.events.length > 0 ? todayKey : null) ??
    latestActiveDay ??
    todayKey ??
    lastNonFutureDay ??
    `${calendar.month}-01`;

  return { byDay, monthTotal, daysWithEvents, fallbackDay };
}
