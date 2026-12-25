import { DOMAIN_CONFIG } from "@green-goods/shared/config/domain";
import type { CommitmentReadModel } from "@green-goods/shared/modules/commitment-pooling/types-core";
import type { Action, Address, Domain } from "@green-goods/shared/types/domain";
import { parseActionUID } from "@green-goods/shared/utils/action/parsers";
import { toMs } from "@green-goods/shared/utils/garden-detail";

export type ImpactActionLike = Pick<Action, "id" | "title"> & { domain?: Domain | number | null };

export type ImpactRange = "30d" | "6m" | "all";

export interface ImpactApprovedWork {
  id: string;
  actionUID?: number;
  title?: string;
  createdAt: number;
  gardenerAddress?: Address;
  media?: string[];
}

interface MonthlyWorkPoint {
  key: string;
  label: string;
  value: number;
  isCurrent: boolean;
  heightPct: number;
}

interface MonthlyPromisePoint {
  key: string;
  label: string;
  offers: number;
  requests: number;
  total: number;
  offersHeightPx: number;
  requestsHeightPx: number;
}

interface DomainActionRow {
  key: string;
  title: string;
  gardeners: number;
  count: number;
  widthPct: number;
}

interface DomainWorkGroup {
  key: string;
  label: string;
  total: number;
  actions: DomainActionRow[];
}

export interface ImpactDerivedMetrics {
  approvedCount: number;
  approvedDelta: number | null;
  contributingGardeners: number;
  keptTotal: number;
  keptOffers: number;
  keptRequests: number;
  workMonths: MonthlyWorkPoint[];
  monthSpanLabel: string;
  promiseMonths: MonthlyPromisePoint[];
  domainGroups: DomainWorkGroup[];
  peopleInKeptPromises: {
    gaveHelp: number;
    receivedHelp: number;
    didBoth: number;
  };
  photoCount: number;
}

const DAY_MS = 86_400_000;
const RANGE_WINDOW_MS: Record<Exclude<ImpactRange, "all">, number> = {
  "30d": 30 * DAY_MS,
  "6m": 183 * DAY_MS,
};

function monthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function titleCaseMonth(label: string): string {
  return label ? label[0]!.toUpperCase() + label.slice(1) : label;
}

function promiseTimestampMs(commitment: CommitmentReadModel): number {
  if (commitment.acceptanceAt) return toMs(commitment.acceptanceAt);
  if (commitment.dueDate) return Number(commitment.dueDate) * 1000;
  return 0;
}

/**
 * Derives all Impact tab chart series, combined Work by Domain and Action
 * groupings, People in Kept Promises counts, and Evidence counts from data
 * already available on the workspace (Garden-Impact.dc.html).
 */
export function buildImpactMetrics({
  approvedWorks,
  actions,
  keptPromises,
  range,
  now,
  locale,
  formatMessage,
}: {
  approvedWorks: readonly ImpactApprovedWork[];
  actions: readonly ImpactActionLike[];
  keptPromises: readonly CommitmentReadModel[];
  range: ImpactRange;
  now: number;
  locale: string;
  formatMessage: (descriptor: { id: string; defaultMessage?: string }) => string;
}): ImpactDerivedMetrics {
  const rangeStart = range === "all" ? 0 : now - RANGE_WINDOW_MS[range];
  const prevStart = range === "all" ? 0 : rangeStart - RANGE_WINDOW_MS[range];

  const worksInRange =
    range === "all"
      ? approvedWorks
      : approvedWorks.filter((work) => toMs(work.createdAt) >= rangeStart);
  const worksInPrev =
    range === "all"
      ? []
      : approvedWorks.filter((work) => {
          const ts = toMs(work.createdAt);
          return ts >= prevStart && ts < rangeStart;
        });

  const promisesInRange =
    range === "all"
      ? keptPromises
      : keptPromises.filter((item) => {
          const ts = promiseTimestampMs(item);
          return ts === 0 || ts >= rangeStart;
        });

  const gardenerSet = new Set<string>();
  let photoCount = 0;
  for (const work of worksInRange) {
    if (work.gardenerAddress) gardenerSet.add(work.gardenerAddress.toLowerCase());
    photoCount += work.media?.length ?? 0;
  }

  let keptOffers = 0;
  let keptRequests = 0;
  const givers = new Set<string>();
  const receivers = new Set<string>();
  for (const item of promisesInRange) {
    if (item.direction === "REQUEST") keptRequests += 1;
    else keptOffers += 1;
    const provider = item.leadProvider?.toLowerCase();
    const other =
      item.direction === "REQUEST" ? item.creator?.toLowerCase() : item.counterparty?.toLowerCase();
    if (provider) givers.add(provider);
    if (other && other !== provider) receivers.add(other);
  }
  let didBoth = 0;
  for (const addr of givers) {
    if (receivers.has(addr)) didBoth += 1;
  }

  // Last 6 calendar months up to `now`
  const nowDate = new Date(now);
  const monthDates = Array.from(
    { length: 6 },
    (_, offset) => new Date(nowDate.getFullYear(), nowDate.getMonth() - (5 - offset), 1)
  );
  const monthFmt = new Intl.DateTimeFormat(locale, { month: "short" });
  const workCountsByMonth = new Map<string, number>();
  for (const work of approvedWorks) {
    const k = monthKey(new Date(toMs(work.createdAt)));
    workCountsByMonth.set(k, (workCountsByMonth.get(k) ?? 0) + 1);
  }
  const maxWorkMonth = Math.max(
    1,
    ...monthDates.map((d) => workCountsByMonth.get(monthKey(d)) ?? 0)
  );
  const workMonths: MonthlyWorkPoint[] = monthDates.map((d, index) => {
    const key = monthKey(d);
    const value = workCountsByMonth.get(key) ?? 0;
    return {
      key,
      label: titleCaseMonth(monthFmt.format(d)),
      value,
      isCurrent: index === monthDates.length - 1,
      heightPct: value > 0 ? Math.max(6, Math.round((value / maxWorkMonth) * 100)) : 0,
    };
  });

  const promiseCountsByMonth = new Map<string, { offers: number; requests: number }>();
  for (const item of keptPromises) {
    const ts = promiseTimestampMs(item);
    if (!ts) continue;
    const k = monthKey(new Date(ts));
    const entry = promiseCountsByMonth.get(k) ?? { offers: 0, requests: 0 };
    if (item.direction === "REQUEST") entry.requests += 1;
    else entry.offers += 1;
    promiseCountsByMonth.set(k, entry);
  }
  const maxPromiseMonth = Math.max(
    1,
    ...monthDates.map((d) => {
      const entry = promiseCountsByMonth.get(monthKey(d));
      return entry ? entry.offers + entry.requests : 0;
    })
  );
  const promiseMonths: MonthlyPromisePoint[] = monthDates.map((d) => {
    const key = monthKey(d);
    const entry = promiseCountsByMonth.get(key) ?? { offers: 0, requests: 0 };
    const total = entry.offers + entry.requests;
    return {
      key,
      label: titleCaseMonth(monthFmt.format(d)),
      offers: entry.offers,
      requests: entry.requests,
      total,
      offersHeightPx:
        entry.offers > 0 ? Math.max(8, Math.round((entry.offers / maxPromiseMonth) * 100)) : 0,
      requestsHeightPx:
        entry.requests > 0 ? Math.max(8, Math.round((entry.requests / maxPromiseMonth) * 100)) : 0,
    };
  });

  const firstMonth = monthDates[0]!;
  const lastMonth = monthDates[monthDates.length - 1]!;
  const monthSpanLabel = `${titleCaseMonth(monthFmt.format(firstMonth))} to ${titleCaseMonth(monthFmt.format(lastMonth))} ${lastMonth.getFullYear()}`;

  // Combined Work by Domain and Action
  const otherLabel = formatMessage({
    id: "hub.garden.impact.otherDomain",
    defaultMessage: "Other",
  });
  const untitledWork = formatMessage({
    id: "app.admin.work.untitledWork",
    defaultMessage: "Untitled Work",
  });

  const domainMap = new Map<
    string,
    {
      key: string;
      label: string;
      total: number;
      actions: Map<string, { key: string; title: string; count: number; gardeners: Set<string> }>;
    }
  >();
  let maxActionCount = 1;

  for (const work of worksInRange) {
    const action =
      work.actionUID !== undefined
        ? (actions.find((candidate) => parseActionUID(candidate.id) === work.actionUID) ?? null)
        : null;
    const domain = action?.domain ?? null;
    const domainConfig = domain === null ? undefined : DOMAIN_CONFIG[domain as Domain];
    const domainKey = domainConfig ? `domain-${domain}` : "domain-other";
    const domainLabel = domainConfig ? formatMessage({ id: domainConfig.labelId }) : otherLabel;
    const actionKey = action
      ? action.id
      : work.actionUID !== undefined
        ? `uid-${work.actionUID}`
        : "other";
    const actionTitle = action?.title ?? (work.title?.trim() || untitledWork);

    let group = domainMap.get(domainKey);
    if (!group) {
      group = { key: domainKey, label: domainLabel, total: 0, actions: new Map() };
      domainMap.set(domainKey, group);
    }
    group.total += 1;

    let actionEntry = group.actions.get(actionKey);
    if (!actionEntry) {
      actionEntry = { key: actionKey, title: actionTitle, count: 0, gardeners: new Set() };
      group.actions.set(actionKey, actionEntry);
    }
    actionEntry.count += 1;
    if (work.gardenerAddress) actionEntry.gardeners.add(work.gardenerAddress.toLowerCase());
    if (actionEntry.count > maxActionCount) maxActionCount = actionEntry.count;
  }

  const domainGroups: DomainWorkGroup[] = [...domainMap.values()]
    .sort((a, b) => b.total - a.total)
    .map((group) => ({
      key: group.key,
      label: group.label,
      total: group.total,
      actions: [...group.actions.values()]
        .sort((a, b) => b.count - a.count)
        .map((entry) => ({
          key: entry.key,
          title: entry.title,
          gardeners: entry.gardeners.size,
          count: entry.count,
          widthPct: Math.max(6, Math.round((entry.count / maxActionCount) * 100)),
        })),
    }));

  return {
    approvedCount: worksInRange.length,
    approvedDelta: range === "all" ? null : worksInRange.length - worksInPrev.length,
    contributingGardeners: gardenerSet.size,
    keptTotal: promisesInRange.length,
    keptOffers,
    keptRequests,
    workMonths,
    monthSpanLabel,
    promiseMonths,
    domainGroups,
    peopleInKeptPromises: {
      gaveHelp: givers.size,
      receivedHelp: receivers.size,
      didBoth,
    },
    photoCount,
  };
}
