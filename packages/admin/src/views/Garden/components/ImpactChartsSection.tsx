import { StatTile } from "@green-goods/shared/components/Cards/StatTile";
import { StatusBadge } from "@green-goods/shared/components/StatusBadge";
import { useIntl } from "react-intl";
import { AdminCard, AdminCardBody, AdminCardHeader, AdminCardTitle } from "@/components/AdminCard";
import { AdminFilterChip } from "@/components/AdminFilterChip";
import { formatReviewTime } from "./GardenDetailHelpers";
import type { ImpactDerivedMetrics, ImpactRange } from "./impactPresentation";

const IMPACT_RANGES: readonly ImpactRange[] = ["30d", "6m", "all"];

export interface ImpactTotalsStripProps {
  range: ImpactRange;
  onRangeChange: (range: ImpactRange) => void;
  approvedDisplayCount: number;
  metrics: ImpactDerivedMetrics;
  gardenerCount: number;
  medianReviewLatencyMs: number | null;
}

export function ImpactTotalsStrip({
  range,
  onRangeChange,
  approvedDisplayCount,
  metrics,
  gardenerCount,
  medianReviewLatencyMs,
}: ImpactTotalsStripProps) {
  const intl = useIntl();
  const { formatMessage } = intl;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {IMPACT_RANGES.map((option) => (
          <AdminFilterChip
            key={option}
            label={formatMessage({ id: `hub.garden.impact.range.${option}` })}
            selected={range === option}
            onToggle={() => onRangeChange(option)}
          />
        ))}
        <span className="ml-auto type-meta text-text-sub">
          {formatMessage({
            id: "hub.garden.impact.approvedOnlyNote",
            defaultMessage: "Counts approved work only",
          })}
        </span>
      </div>

      <AdminCard
        variant="elevated"
        density="none"
        className="overflow-hidden"
        aria-label={formatMessage({
          id: "hub.garden.impact.totalsRegion",
          defaultMessage: "Impact totals",
        })}
      >
        <div className="grid grid-cols-1 divide-y divide-stroke-soft sm:grid-cols-2 lg:grid-cols-4 lg:divide-x lg:divide-y-0">
          <div className="px-4 py-3 sm:px-6 sm:py-4">
            <StatTile
              label={formatMessage({
                id: "hub.garden.impact.stat.approvedWork",
                defaultMessage: "Approved Work",
              })}
              value={intl.formatNumber(approvedDisplayCount)}
              delta={
                metrics.approvedDelta === null || metrics.approvedDelta === 0
                  ? formatMessage({ id: "app.garden.detail.metric.noDelta" })
                  : formatMessage(
                      {
                        id:
                          metrics.approvedDelta > 0
                            ? "app.garden.detail.metric.deltaUp"
                            : "app.garden.detail.metric.deltaDown",
                      },
                      { count: Math.abs(metrics.approvedDelta) }
                    )
              }
            />
          </div>
          <div className="px-4 py-3 sm:px-6 sm:py-4">
            <StatTile
              label={formatMessage({
                id: "hub.garden.impact.stat.gardenersContributing",
                defaultMessage: "Gardeners Contributing",
              })}
              value={intl.formatNumber(metrics.contributingGardeners)}
              delta={formatMessage(
                {
                  id: "hub.garden.impact.stat.gardenersOfTotal",
                  defaultMessage: "of {total} gardeners",
                },
                { total: gardenerCount }
              )}
            />
          </div>
          <div className="px-4 py-3 sm:px-6 sm:py-4">
            <StatTile
              label={formatMessage({
                id: "hub.garden.impact.stat.promisesKept",
                defaultMessage: "Promises Kept",
              })}
              value={intl.formatNumber(metrics.keptTotal)}
              delta={formatMessage(
                {
                  id: "hub.garden.impact.stat.promisesSplit",
                  defaultMessage:
                    "{offers, plural, one {# offer} other {# offers}}, {requests, plural, one {# request} other {# requests}}",
                },
                { offers: metrics.keptOffers, requests: metrics.keptRequests }
              )}
            />
          </div>
          <div className="px-4 py-3 sm:px-6 sm:py-4">
            <StatTile
              label={formatMessage({
                id: "hub.garden.impact.stat.medianReview",
                defaultMessage: "Median Review Time",
              })}
              value={formatReviewTime(medianReviewLatencyMs, formatMessage)}
              delta={formatMessage({
                id: "hub.garden.impact.stat.submittedToDecided",
                defaultMessage: "Submitted to decided",
              })}
            />
          </div>
        </div>
      </AdminCard>
    </>
  );
}

export interface ImpactChartsSectionProps {
  metrics: ImpactDerivedMetrics;
  approvedDisplayCount: number;
  domainLabels: string[];
}

export function ImpactChartsSection({
  metrics,
  approvedDisplayCount,
  domainLabels,
}: ImpactChartsSectionProps) {
  const { formatMessage } = useIntl();

  return (
    <>
      <AdminCard density="none">
        <AdminCardHeader className="sm:px-6">
          <AdminCardTitle as="h2">
            {formatMessage({
              id: "hub.garden.impact.workByMonth",
              defaultMessage: "Approved Work by Month",
            })}
          </AdminCardTitle>
          <span className="type-meta text-text-sub">{metrics.monthSpanLabel}</span>
        </AdminCardHeader>
        <AdminCardBody className="sm:p-6">
          <div
            role="img"
            aria-label={metrics.workMonths
              .map((month) => `${month.label} ${month.value}`)
              .join(", ")}
            className="grid h-44 grid-cols-6 items-end gap-3"
          >
            {metrics.workMonths.map((month) => (
              <div key={month.key} className="flex h-full flex-col items-center justify-end gap-1">
                <span className="type-label-sm font-medium tabular-nums text-text-strong">
                  {month.value}
                </span>
                <span
                  className={
                    month.isCurrent
                      ? "w-full max-w-18 rounded-t-sm bg-bg-soft"
                      : "w-full max-w-18 rounded-t-sm bg-text-sub"
                  }
                  style={{ height: `${Math.round((month.heightPct / 100) * 120)}px` }}
                />
                <span className="type-meta text-text-sub">{month.label}</span>
              </div>
            ))}
          </div>
        </AdminCardBody>
      </AdminCard>

      <AdminCard density="none">
        <AdminCardHeader className="flex-wrap gap-2 sm:px-6">
          <AdminCardTitle as="h2">
            {formatMessage({
              id: "hub.garden.impact.promisesByMonth",
              defaultMessage: "Promises Kept by Month",
            })}
          </AdminCardTitle>
          <div className="flex items-center gap-4 type-meta text-text-sub">
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="h-2.5 w-2.5 rounded-xs bg-text-sub" />
              {formatMessage({
                id: "hub.garden.impact.legendOffers",
                defaultMessage: "Offers",
              })}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="h-2.5 w-2.5 rounded-xs bg-text-soft" />
              {formatMessage({
                id: "hub.garden.impact.legendRequests",
                defaultMessage: "Requests",
              })}
            </span>
          </div>
        </AdminCardHeader>
        <AdminCardBody className="sm:p-6">
          <div
            role="img"
            aria-label={metrics.promiseMonths
              .map((month) => `${month.label} ${month.offers} and ${month.requests}`)
              .join(", ")}
            className="grid h-40 grid-cols-6 items-end gap-3"
          >
            {metrics.promiseMonths.map((month) => (
              <div key={month.key} className="flex h-full flex-col items-center justify-end gap-1">
                <span className="type-label-sm font-medium tabular-nums text-text-strong">
                  {month.total}
                </span>
                <span className="flex w-full max-w-18 flex-col gap-0.5">
                  {month.requestsHeightPx > 0 ? (
                    <span
                      className="w-full rounded-t-sm bg-text-soft"
                      style={{ height: `${month.requestsHeightPx}px` }}
                    />
                  ) : null}
                  {month.offersHeightPx > 0 ? (
                    <span
                      className="w-full bg-text-sub"
                      style={{ height: `${month.offersHeightPx}px` }}
                    />
                  ) : null}
                </span>
                <span className="type-meta text-text-sub">{month.label}</span>
              </div>
            ))}
          </div>
        </AdminCardBody>
      </AdminCard>

      <AdminCard density="none" data-testid="impact-work-by-domain-action">
        <AdminCardHeader className="flex-wrap gap-2 sm:px-6">
          <AdminCardTitle as="h2">
            {formatMessage({
              id: "hub.garden.impact.workByDomainAndAction",
              defaultMessage: "Work by Domain and Action",
            })}
          </AdminCardTitle>
          <span className="type-meta text-text-sub">
            {formatMessage(
              {
                id: "hub.garden.impact.approvedWorksCount",
                defaultMessage: "{count, plural, one {# approved work} other {# approved works}}",
              },
              { count: approvedDisplayCount }
            )}
          </span>
        </AdminCardHeader>
        <AdminCardBody className="space-y-4 sm:p-6">
          {metrics.domainGroups.length > 0 ? (
            metrics.domainGroups.map((group) => (
              <div key={group.key} className="flex flex-col">
                <div className="flex items-baseline justify-between gap-3 pb-1.5">
                  <span className="type-body font-semibold text-text-strong">{group.label}</span>
                  <span className="type-body font-semibold tabular-nums text-text-strong">
                    {group.total}
                  </span>
                </div>
                {group.actions.map((action) => (
                  <div
                    key={action.key}
                    className="grid min-h-12 grid-cols-[minmax(0,1fr)_minmax(5rem,1fr)_3rem] items-center gap-4 border-t border-stroke-soft py-1.5"
                  >
                    <div className="min-w-0">
                      <p
                        title={action.title}
                        className="truncate type-body font-medium text-text-strong"
                      >
                        {action.title}
                      </p>
                      <p className="type-meta text-text-sub">
                        {formatMessage(
                          {
                            id: "hub.garden.impact.gardenersCount",
                            defaultMessage: "{count, plural, one {# gardener} other {# gardeners}}",
                          },
                          { count: action.gardeners }
                        )}
                      </p>
                    </div>
                    <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-bg-weak">
                      <div
                        className="h-full rounded-full bg-text-sub"
                        style={{ width: `${action.widthPct}%` }}
                      />
                    </div>
                    <span className="text-right type-body font-medium tabular-nums text-text-strong">
                      {action.count}
                    </span>
                  </div>
                ))}
              </div>
            ))
          ) : (
            <div className="space-y-2">
              <p className="type-body text-text-sub">
                {formatMessage({
                  id: "app.garden.detail.activity.empty",
                  defaultMessage: "No activity yet",
                })}
              </p>
              {domainLabels.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {domainLabels.map((domainLabel) => (
                    <StatusBadge key={domainLabel} variant="neutral" size="sm" showIcon={false}>
                      {domainLabel}
                    </StatusBadge>
                  ))}
                </div>
              ) : null}
            </div>
          )}
        </AdminCardBody>
      </AdminCard>
    </>
  );
}
