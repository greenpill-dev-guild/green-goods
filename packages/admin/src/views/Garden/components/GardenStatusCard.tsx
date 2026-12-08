import { Button } from "@green-goods/shared/components/Button";
import { StatusBadge } from "@green-goods/shared/components/StatusBadge";
import type { KarmaIntegrationStatusName } from "@green-goods/shared/hooks/garden/useKarmaIntegration";
import type { PoolConsoleStatus } from "@green-goods/shared/modules/commitment-pooling/pool-console";
import { adminRoutes } from "@green-goods/shared/utils/navigation/admin-routes";
import { useIntl } from "react-intl";
import { Link } from "react-router-dom";
import { AdminCard, AdminCardBody, AdminCardHeader, AdminCardTitle } from "@/components/AdminCard";
import { poolStatusChip } from "../Pool/poolPresentation";
import { KARMA_STATUS_PRESENTATION } from "./KarmaIntegrationPanel";

export interface GardenHealthPoolSummary {
  status: PoolConsoleStatus;
  hasSeason: boolean;
  openCount: number;
  pastDueCount: number;
  keptCount: number;
}

export interface GardenStatusCardProps {
  gardenId: string;
  treasuryBalance: string;
  endowmentPaused: boolean;
  canAccessCommunity: boolean;
  canManage: boolean;
  poolSummary?: GardenHealthPoolSummary | null;
  openJoining?: boolean;
  karmaStatus?: KarmaIntegrationStatusName | null;
}

export function GardenStatusCard({
  gardenId,
  treasuryBalance,
  endowmentPaused,
  canAccessCommunity,
  canManage,
  poolSummary,
  openJoining,
  karmaStatus,
}: GardenStatusCardProps) {
  const { formatMessage } = useIntl();
  const poolChip = poolSummary
    ? poolStatusChip(poolSummary.status, poolSummary.hasSeason, formatMessage)
    : null;
  const karmaPresentation = karmaStatus ? KARMA_STATUS_PRESENTATION[karmaStatus] : null;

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

        {canManage || poolSummary ? (
          <div className="flex flex-col gap-1 px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <span className="type-body font-semibold text-text-strong">
                {formatMessage({
                  id: "hub.garden.health.status.promisePool",
                  defaultMessage: "Promise Pool",
                })}
              </span>
              {poolChip ? (
                <StatusBadge variant={poolChip.variant} size="sm" showIcon={false}>
                  {poolChip.label}
                </StatusBadge>
              ) : poolSummary === null ? (
                <StatusBadge variant="neutral" size="sm" showIcon={false}>
                  {formatMessage({
                    id: "hub.garden.health.status.poolNotSetUp",
                    defaultMessage: "Not Set Up",
                  })}
                </StatusBadge>
              ) : null}
            </div>
            {poolSummary ? (
              <p className="type-meta text-text-sub">
                {formatMessage(
                  {
                    id: "hub.garden.health.status.poolSummary",
                    defaultMessage: "{open} open · {kept} kept",
                  },
                  { open: poolSummary.openCount, kept: poolSummary.keptCount }
                )}
              </p>
            ) : null}
            {canManage ? (
              <Button emphasis="tertiary" size="compact" className="self-start" asChild>
                <Link to={adminRoutes.gardenPool({ gardenId })}>
                  {formatMessage({
                    id: "hub.garden.health.status.openPromises",
                    defaultMessage: "Open Promises",
                  })}
                </Link>
              </Button>
            ) : null}
          </div>
        ) : null}

        {openJoining !== undefined ? (
          <div className="flex flex-col gap-1 px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <span className="type-body font-semibold text-text-strong">
                {formatMessage({
                  id: "hub.garden.health.status.joining",
                  defaultMessage: "Joining",
                })}
              </span>
              <StatusBadge variant={openJoining ? "success" : "neutral"} size="sm" showIcon={false}>
                {openJoining
                  ? formatMessage({
                      id: "hub.garden.health.status.joiningOpen",
                      defaultMessage: "Open",
                    })
                  : formatMessage({
                      id: "hub.garden.health.status.joiningInviteOnly",
                      defaultMessage: "Invite Only",
                    })}
              </StatusBadge>
            </div>
            <p className="type-meta text-text-sub">
              {openJoining
                ? formatMessage({
                    id: "hub.garden.health.status.joiningOpenDetail",
                    defaultMessage: "Anyone can join this garden.",
                  })
                : formatMessage({
                    id: "hub.garden.health.status.joiningInviteDetail",
                    defaultMessage: "Stewards invite or approve new members.",
                  })}
            </p>
          </div>
        ) : null}

        {karmaPresentation ? (
          <div className="flex flex-col gap-1 px-4 py-3">
            <div className="flex items-center justify-between gap-2">
              <span className="type-body font-semibold text-text-strong">
                {formatMessage({
                  id: "hub.garden.health.status.karmaGap",
                  defaultMessage: "Karma GAP",
                })}
              </span>
              <StatusBadge variant={karmaPresentation.variant} size="sm" showIcon={false}>
                {formatMessage({
                  id: karmaPresentation.badgeId,
                  defaultMessage: karmaPresentation.badgeDefault,
                })}
              </StatusBadge>
            </div>
            <p className="type-meta text-text-sub">
              {formatMessage({
                id: karmaPresentation.bodyId,
                defaultMessage: karmaPresentation.bodyDefault,
              })}
            </p>
          </div>
        ) : null}
      </AdminCardBody>
    </AdminCard>
  );
}
