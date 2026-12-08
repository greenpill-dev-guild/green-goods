import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import { StatTile } from "@green-goods/shared/components/Cards/StatTile";
import type { GardenRange } from "@green-goods/shared/types/garden-detail";
import { truncateAddress } from "@green-goods/shared/utils/blockchain/address";
import { useIntl } from "react-intl";
import { AdminCard } from "@/components/AdminCard";
import { AdminFilterChip } from "@/components/AdminFilterChip";
import { RANGE_OPTIONS } from "./gardenDetail.constants";
import type { GardenHealthPoolSummary } from "./GardenStatusCard";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface GardenHealthStatStripProps {
  selectedRange: GardenRange;
  onSelectRange: (range: GardenRange) => void;
  gardenHealthLabel: string;
  gardenerCount: number;
  memberCount?: number;
  approvedInRangeCount: number;
  impactVelocityDelta: number;
  pendingWorkCount: number;
  oldestPendingAt?: number | null;
  poolSummary?: GardenHealthPoolSummary | null;
}

export function GardenHealthStatStrip({
  selectedRange,
  onSelectRange,
  gardenHealthLabel,
  gardenerCount,
  memberCount,
  approvedInRangeCount,
  impactVelocityDelta,
  pendingWorkCount,
  oldestPendingAt = null,
  poolSummary,
}: GardenHealthStatStripProps) {
  const intl = useIntl();
  const { formatMessage } = intl;

  const oldestDays =
    pendingWorkCount > 0 && oldestPendingAt !== null
      ? Math.max(0, Math.floor((Date.now() - oldestPendingAt) / DAY_MS))
      : null;

  const waitingNote =
    pendingWorkCount === 0
      ? formatMessage({
          id: "hub.garden.pool.summary.note.nothingWaiting",
          defaultMessage: "Nothing waiting",
        })
      : oldestDays === null
        ? undefined
        : oldestDays === 0
          ? formatMessage({
              id: "hub.garden.health.stat.oldestToday",
              defaultMessage: "Oldest waiting today",
            })
          : formatMessage(
              {
                id: "hub.garden.health.stat.oldestDays",
                defaultMessage: "Oldest waiting {days, plural, one {# day} other {# days}}",
              },
              { days: oldestDays }
            );

  const openPromisesValue =
    poolSummary === undefined || poolSummary === null
      ? "—"
      : intl.formatNumber(poolSummary.openCount);
  const openPromisesNote =
    poolSummary === null
      ? formatMessage({
          id: "hub.garden.health.stat.noPool",
          defaultMessage: "No pool yet",
        })
      : poolSummary === undefined
        ? undefined
        : poolSummary.pastDueCount > 0
          ? formatMessage(
              {
                id: "hub.garden.health.stat.pastDueCount",
                defaultMessage: "{count} past due",
              },
              { count: poolSummary.pastDueCount }
            )
          : poolSummary.openCount > 0
            ? formatMessage({
                id: "hub.garden.pool.summary.note.offersAndRequests",
                defaultMessage: "Offers and requests",
              })
            : formatMessage({
                id: "hub.garden.pool.summary.note.noPromises",
                defaultMessage: "No promises yet",
              });

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {RANGE_OPTIONS.map((range) => (
          <AdminFilterChip
            key={range}
            label={formatMessage({ id: `app.garden.detail.range.${range}` })}
            selected={selectedRange === range}
            onToggle={() => onSelectRange(range)}
          />
        ))}
        <span className="ml-auto type-meta text-text-sub">{gardenHealthLabel}</span>
      </div>

      <AdminCard
        variant="elevated"
        density="none"
        className="overflow-hidden"
        aria-label={formatMessage({
          id: "hub.garden.health.metricsRegion",
          defaultMessage: "Key metrics",
        })}
      >
        <div
          className="grid grid-cols-1 divide-y divide-stroke-soft sm:grid-cols-2 lg:grid-cols-4 lg:divide-x lg:divide-y-0"
          aria-live="polite"
        >
          <div className="px-4 py-3 sm:px-6 sm:py-4">
            <StatTile
              label={formatMessage({ id: "app.garden.detail.keyMetrics.activeGardeners" })}
              value={intl.formatNumber(gardenerCount)}
              delta={
                memberCount !== undefined
                  ? formatMessage(
                      {
                        id: "hub.garden.impact.membersCount",
                        defaultMessage: "{count, plural, one {# member} other {# members}}",
                      },
                      { count: memberCount }
                    )
                  : undefined
              }
            />
          </div>
          <div className="px-4 py-3 sm:px-6 sm:py-4">
            <StatTile
              label={formatMessage({
                id: "hub.garden.health.stat.workApproved",
                defaultMessage: "Work Approved",
              })}
              value={intl.formatNumber(approvedInRangeCount)}
              delta={
                impactVelocityDelta === 0
                  ? formatMessage({ id: "app.garden.detail.metric.noDelta" })
                  : formatMessage(
                      {
                        id:
                          impactVelocityDelta > 0
                            ? "app.garden.detail.metric.deltaUp"
                            : "app.garden.detail.metric.deltaDown",
                      },
                      { count: Math.abs(impactVelocityDelta) }
                    )
              }
            />
          </div>
          <div className="px-4 py-3 sm:px-6 sm:py-4">
            <StatTile
              label={formatMessage({
                id: "hub.garden.health.stat.waitingReview",
                defaultMessage: "Waiting on Review",
              })}
              value={intl.formatNumber(pendingWorkCount)}
              delta={waitingNote}
            />
          </div>
          <div className="px-4 py-3 sm:px-6 sm:py-4">
            <StatTile
              label={formatMessage({
                id: "hub.garden.health.stat.openPromises",
                defaultMessage: "Open Promises",
              })}
              value={openPromisesValue}
              delta={openPromisesNote}
            />
          </div>
        </div>
      </AdminCard>
    </>
  );
}

export interface GardenAboutFactListProps {
  gardenId: string;
  domainLabels: string[];
  stewardCount?: number;
  memberCount?: number;
  gardenerCount: number;
  pendingWorkCount: number;
  assessmentCount30d: number;
  treasuryBalance: string;
}

export function GardenAboutFactList({
  gardenId,
  domainLabels,
  stewardCount,
  memberCount,
  gardenerCount,
  pendingWorkCount,
  assessmentCount30d,
  treasuryBalance,
}: GardenAboutFactListProps) {
  const intl = useIntl();
  const { formatMessage } = intl;

  return (
    <FactList frame="inset">
      {domainLabels.length > 0 ? (
        <FactRow
          label={formatMessage({
            id: "hub.garden.health.aboutDomains",
            defaultMessage: "Domains",
          })}
          value={domainLabels.join(", ")}
        />
      ) : null}
      {stewardCount !== undefined ? (
        <FactRow
          label={formatMessage({
            id: "hub.garden.health.aboutStewards",
            defaultMessage: "Stewards",
          })}
          value={intl.formatNumber(stewardCount)}
        />
      ) : null}
      <FactRow
        label={formatMessage({
          id: "hub.garden.health.aboutMembers",
          defaultMessage: "Members",
        })}
        value={intl.formatNumber(memberCount ?? gardenerCount)}
      />
      <FactRow
        label={formatMessage({ id: "app.garden.detail.keyMetrics.pendingWork" })}
        value={pendingWorkCount}
      />
      <FactRow
        label={formatMessage({ id: "app.garden.detail.keyMetrics.assessments30d" })}
        value={assessmentCount30d}
      />
      <FactRow
        label={formatMessage({ id: "app.garden.detail.keyMetrics.treasury" })}
        value={treasuryBalance}
      />
      {gardenId ? (
        <FactRow
          label={formatMessage({
            id: "hub.garden.health.aboutAddress",
            defaultMessage: "Address",
          })}
          value={truncateAddress(gardenId)}
        />
      ) : null}
    </FactList>
  );
}
