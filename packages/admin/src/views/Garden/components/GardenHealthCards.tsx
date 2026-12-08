import { Button } from "@green-goods/shared/components/Button";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import { StatTile } from "@green-goods/shared/components/Cards/StatTile";
import { StatusBadge } from "@green-goods/shared/components/StatusBadge";
import type { GardenRange } from "@green-goods/shared/types/garden-detail";
import { truncateAddress } from "@green-goods/shared/utils/blockchain/address";
import { adminRoutes } from "@green-goods/shared/utils/navigation/admin-routes";
import { useIntl } from "react-intl";
import { Link } from "react-router-dom";
import { AdminCard, AdminCardBody, AdminCardHeader, AdminCardTitle } from "@/components/AdminCard";
import { AdminFilterChip } from "@/components/AdminFilterChip";
import { formatReviewTime } from "./GardenDetailHelpers";
import { RANGE_OPTIONS } from "./gardenDetail.constants";

export interface GardenHealthStatStripProps {
  selectedRange: GardenRange;
  onSelectRange: (range: GardenRange) => void;
  gardenHealthLabel: string;
  gardenerCount: number;
  memberCount?: number;
  approvedInRangeCount: number;
  impactVelocityDelta: number;
  lastActivityValue: string;
  pendingWorkCount: number;
  medianReviewLatencyMs: number | null;
}

export function GardenHealthStatStrip({
  selectedRange,
  onSelectRange,
  gardenHealthLabel,
  gardenerCount,
  memberCount,
  approvedInRangeCount,
  impactVelocityDelta,
  lastActivityValue,
  pendingWorkCount,
  medianReviewLatencyMs,
}: GardenHealthStatStripProps) {
  const intl = useIntl();
  const { formatMessage } = intl;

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
              label={formatMessage({ id: "app.garden.detail.metric.lastActivity" })}
              value={lastActivityValue}
              delta={
                pendingWorkCount > 0
                  ? `${intl.formatNumber(pendingWorkCount)} ${formatMessage({
                      id: "hub.garden.health.stat.waitingReview",
                      defaultMessage: "Waiting on Review",
                    }).toLocaleLowerCase(intl.locale)}`
                  : undefined
              }
            />
          </div>
          <div className="px-4 py-3 sm:px-6 sm:py-4">
            <StatTile
              label={formatMessage({ id: "app.garden.detail.metric.executionThroughput" })}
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

export interface GardenStatusCardProps {
  gardenId: string;
  treasuryBalance: string;
  endowmentPaused: boolean;
  canAccessCommunity: boolean;
  canManage: boolean;
}

export function GardenStatusCard({
  gardenId,
  treasuryBalance,
  endowmentPaused,
  canAccessCommunity,
  canManage,
}: GardenStatusCardProps) {
  const { formatMessage } = useIntl();

  return (
    <AdminCard density="none" data-component="GardenStatusCard">
      <AdminCardHeader>
        <AdminCardTitle as="h2">
          {formatMessage({
            id: "hub.garden.health.statusTitle",
            defaultMessage: "Garden Status",
          })}
        </AdminCardTitle>
      </AdminCardHeader>
      <AdminCardBody className="divide-y divide-stroke-soft p-0">
        <div className="flex flex-col gap-1 px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <span className="type-body font-semibold text-text-strong">
              {formatMessage({
                id: "hub.garden.health.status.endowment",
                defaultMessage: "Endowment",
              })}
            </span>
            <StatusBadge
              variant={endowmentPaused ? "warning" : "neutral"}
              size="sm"
              showIcon={false}
            >
              {endowmentPaused
                ? formatMessage({
                    id: "hub.garden.health.status.depositsPaused",
                    defaultMessage: "Deposits Paused",
                  })
                : treasuryBalance}
            </StatusBadge>
          </div>
          {endowmentPaused ? (
            <p className="type-meta text-text-sub">
              {formatMessage({
                id: "hub.garden.health.status.depositsPausedDetail",
                defaultMessage: "New deposits are paused. Existing positions are unchanged.",
              })}
            </p>
          ) : null}
          {canAccessCommunity ? (
            <Button emphasis="tertiary" size="compact" className="self-start" asChild>
              <Link to={adminRoutes.communityEndowment({ gardenId })}>
                {formatMessage({
                  id: "hub.garden.health.status.openEndowment",
                  defaultMessage: "Open Endowment",
                })}
              </Link>
            </Button>
          ) : null}
        </div>
        {canManage ? (
          <div className="flex flex-col gap-1 px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <span className="type-body font-semibold text-text-strong">
                {formatMessage({
                  id: "hub.garden.pool.tab",
                  defaultMessage: "Promises",
                })}
              </span>
            </div>
            <Button emphasis="tertiary" size="compact" className="self-start" asChild>
              <Link to={adminRoutes.gardenPool({ gardenId })}>
                {formatMessage({
                  id: "hub.garden.health.status.openPromises",
                  defaultMessage: "Open Promises",
                })}
              </Link>
            </Button>
          </div>
        ) : null}
      </AdminCardBody>
    </AdminCard>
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
