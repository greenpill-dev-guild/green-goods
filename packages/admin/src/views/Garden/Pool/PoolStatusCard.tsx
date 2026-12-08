import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import { StatusBadge } from "@green-goods/shared/components/StatusBadge";
import type { PoolConsoleController } from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import { useGoodDollarPrice } from "@green-goods/shared/hooks/blockchain/useGoodDollarPrice";
import { goodDollarWeiToUsdCents } from "@green-goods/shared/modules/wallet/good-dollar-price";
import { useRef, useState } from "react";
import { useIntl } from "react-intl";
import { AdminCard, AdminCardTitle } from "@/components/AdminCard";
import { PoolDetailsDialog } from "./PoolDetailsDialog";
import { formatGdollar } from "./poolFundingPresentation";
import { formatUsdSummary, poolStatusChip } from "./poolPresentation";

export interface PoolStatusCardProps {
  console: PoolConsoleController;
  onEditSettings: () => void;
  onPause: () => void;
  onClosePool: () => void;
  onCompostPool: () => void;
  onReopenPool: () => void;
  onReviewLive: () => void;
  onOpenFundingDetails?: () => void;
  protocolContext?: boolean;
}

/**
 * Compact Pool summary card on the Promises tab's right rail (Garden-Promises.dc.html):
 * - Not set up: lists what is missing before the pool opens, with Set Up Promises.
 * - Running / paused / closed / archived: shows status pill, available funding,
 *   promise limit, any paused notice, and "Pool Details" opening the Medium
 *   PoolDetailsDialog that joins live Pool Status and Pool Funding content.
 */
export function PoolStatusCard({
  console: pool,
  onEditSettings,
  onPause,
  onClosePool,
  onCompostPool,
  onReopenPool,
  onReviewLive,
  onOpenFundingDetails,
  protocolContext = false,
}: PoolStatusCardProps) {
  const { formatMessage, locale } = useIntl();
  const price = useGoodDollarPrice();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsButtonRef = useRef<HTMLButtonElement>(null);
  const { model, isOnline, funding } = pool;
  const chip = poolStatusChip(model.status, model.season !== null, formatMessage);
  const inSetup = model.status === "not-ready";
  const cap = pool.pool?.providerOpenCommitmentCap ?? 0n;

  const snapshot = funding.snapshot;
  const stale = (funding.isError || funding.hasStaleBalance) && snapshot !== null;
  const unavailable = stale || snapshot?.fundingState === "unavailable";
  const available = unavailable ? null : (snapshot?.available ?? null);
  const availableText =
    available !== null && price.state.status === "ready"
      ? formatUsdSummary(goodDollarWeiToUsdCents(available, price.state.price), locale)
      : formatGdollar(available, locale);
  const settlementReady = Boolean(snapshot?.safe) || snapshot?.settlementReadiness === "ready";

  const missingLabel = formatMessage({
    id: "hub.garden.pool.status.missing",
    defaultMessage: "Missing",
  });
  const readyLabel = formatMessage({
    id: "hub.garden.pool.status.readyShort",
    defaultMessage: "Ready",
  });

  return (
    <>
      <AdminCard
        variant="elevated"
        data-component="PoolStatusCard"
        className="flex flex-col gap-2 p-4 sm:px-6"
      >
        <div className="flex items-center justify-between gap-3">
          <AdminCardTitle as="h2">
            {formatMessage({ id: "hub.garden.pool.status.summaryTitle", defaultMessage: "Pool" })}
          </AdminCardTitle>
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {protocolContext ? (
              <StatusBadge variant="neutral" size="sm" showIcon={false}>
                {formatMessage({
                  id: "hub.garden.pool.status.protocol",
                  defaultMessage: "Protocol pool",
                })}
              </StatusBadge>
            ) : null}
            <StatusBadge variant={chip.variant} size="sm" showIcon={false}>
              {chip.label}
            </StatusBadge>
          </div>
        </div>

        {inSetup ? (
          <>
            <p className="type-body text-text-sub">
              {formatMessage({
                id: "hub.garden.pool.status.notReadyIntro",
                defaultMessage: "The pool opens once each of these is done.",
              })}
            </p>
            <FactList frame="inset">
              <FactRow
                label={formatMessage({
                  id: "hub.garden.pool.status.charter",
                  defaultMessage: "What this pool is for",
                })}
                value={
                  <span className={model.readiness.charter ? undefined : "text-warning-dark"}>
                    {model.readiness.charter ? readyLabel : missingLabel}
                  </span>
                }
              />
              <FactRow
                label={formatMessage({
                  id: "hub.garden.pool.status.cap",
                  defaultMessage: "Promise limit",
                })}
                value={
                  <span className={model.readiness.cap ? undefined : "text-warning-dark"}>
                    {model.readiness.cap ? readyLabel : missingLabel}
                  </span>
                }
              />
              <FactRow
                label={formatMessage({
                  id: "hub.garden.pool.status.settlementAccount",
                  defaultMessage: "Settlement account",
                })}
                value={
                  <span className={settlementReady ? undefined : "text-warning-dark"}>
                    {settlementReady ? readyLabel : missingLabel}
                  </span>
                }
              />
            </FactList>
          </>
        ) : (
          <>
            {model.status === "paused" ? (
              <Alert variant="warning">
                {pool.pauseReason.reason
                  ? formatMessage(
                      {
                        id: "hub.garden.pool.paused.withReason",
                        defaultMessage:
                          "Paused: “{reason}”. Members keep adding proof and recovering promises; making, claiming, and confirming wait.",
                      },
                      { reason: pool.pauseReason.reason.reason }
                    )
                  : formatMessage({
                      id: "hub.garden.pool.paused.noReason",
                      defaultMessage:
                        "Paused. Members keep adding proof and recovering promises; making, claiming, and confirming wait.",
                    })}
              </Alert>
            ) : null}

            <FactList frame="inset">
              <FactRow
                label={formatMessage({
                  id: "hub.garden.pool.funding.availablePromises",
                  defaultMessage: "Available for new promises",
                })}
                value={availableText}
              />
              <FactRow
                label={formatMessage({
                  id: "hub.garden.pool.status.cap",
                  defaultMessage: "Promise limit",
                })}
                value={formatMessage(
                  {
                    id: "hub.garden.pool.status.capValue",
                    defaultMessage: "{count} per person at once",
                  },
                  { count: cap.toString() }
                )}
              />
            </FactList>

            <Button
              ref={detailsButtonRef}
              type="button"
              emphasis="tertiary"
              size="compact"
              className="self-start"
              onClick={() => setDetailsOpen(true)}
            >
              {formatMessage({
                id: "hub.garden.pool.status.openDetails",
                defaultMessage: "Pool Details",
              })}
            </Button>
            {isOnline ? null : (
              <p className="type-meta text-warning-dark" role="status">
                {formatMessage({
                  id: "hub.garden.pool.offline",
                  defaultMessage:
                    "Needs a connection. Pool changes are sent right away, not queued.",
                })}
              </p>
            )}
          </>
        )}
      </AdminCard>

      {!inSetup ? (
        <PoolDetailsDialog
          open={detailsOpen}
          onOpenChange={setDetailsOpen}
          console={pool}
          protocolContext={protocolContext}
          returnFocusRef={detailsButtonRef}
          onEditSettings={onEditSettings}
          onPause={onPause}
          onClosePool={onClosePool}
          onCompostPool={onCompostPool}
          onReopenPool={onReopenPool}
          onReviewLive={onReviewLive}
          onOpenFundingDetails={onOpenFundingDetails ?? (() => undefined)}
        />
      ) : null}
    </>
  );
}
