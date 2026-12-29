import type {
  RetiredRewardSafeBalances,
  RewardSafeBalanceState,
} from "@green-goods/shared/commitment-pooling";
import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import { IconButton } from "@green-goods/shared/components/IconButton";
import { StatusBadge } from "@green-goods/shared/components/StatusBadge";
import type { PoolConsoleController } from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import type { Address } from "@green-goods/shared/types/domain";
import { useGoodDollarPrice } from "@green-goods/shared/hooks/blockchain/useGoodDollarPrice";
import { RiAlertLine, RiCheckLine, RiInformationLine, RiRefreshLine } from "@remixicon/react";
import { type RefObject, useState } from "react";
import { useIntl } from "react-intl";
import { ActPhaseLine } from "@/components/ActPhaseLine";
import { AdminDialog } from "@/components/AdminDialog";
import { buildPoolDetailsActions, buildPoolFundingFacts } from "./poolDetailsActions";
import {
  fundingReadIssueMessage,
  fundingStateMessage,
  fundingStateVariant,
  primaryUnavailableReason,
  readinessReasonMessage,
} from "./poolFundingPresentation";
import { poolStatusChip } from "./poolPresentation";
import { PoolRewardSafeSection } from "./PoolRewardSafeSection";

export interface PoolDetailsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  console: PoolConsoleController;
  protocolContext?: boolean;
  tone?: "garden" | "community";
  returnFocusRef?: RefObject<HTMLButtonElement | null>;
  onEditSettings: () => void;
  onPause: () => void;
  onClosePool: () => void;
  onCompostPool: () => void;
  onReopenPool: () => void;
  onReviewLive: () => void;
  onOpenFundingDetails: () => void;
  rewardSafe?: RewardSafeBalanceState;
  onTopUp?: () => void;
  /** The garden's earlier reward Safes and the USDC each still holds. */
  earlierRewardSafes?: RetiredRewardSafeBalances;
  /** Opens the move of one earlier Safe's USDC to the current Safe. */
  onMoveEarlierRewardSafe?: (safe: Address) => void;
}

/**
 * Medium (672px) Pool Details dialog (Dialog-Details.dc.html, kind="pool"):
 * joins the live Pool Status and Pool Funding summaries with Edit Pool, Pause… /
 * Resume Pool, Close / Archive / Reopen, and View Funding Details.
 */
export function PoolDetailsDialog({
  open,
  onOpenChange,
  console: pool,
  protocolContext = false,
  tone = "garden",
  returnFocusRef,
  onEditSettings,
  onPause,
  onClosePool,
  onCompostPool,
  onReopenPool,
  onReviewLive,
  onOpenFundingDetails,
  rewardSafe,
  onTopUp,
  earlierRewardSafes,
  onMoveEarlierRewardSafe,
}: PoolDetailsDialogProps) {
  const intl = useIntl();
  const { formatMessage, formatTime } = intl;
  const price = useGoodDollarPrice();
  const [refreshing, setRefreshing] = useState(false);
  const { model, isOnline, isActing, acts, funding } = pool;
  const chip = poolStatusChip(model.status, model.season !== null, formatMessage);
  const cap = pool.pool?.providerOpenCommitmentCap ?? 0n;
  const running = model.status === "open" || model.status === "paused";
  const actDisabled = !isOnline || isActing;
  const resumeHeld = pool.resumePhase.status !== "idle" && pool.resumePhase.status !== "failed";

  const snapshot = funding.snapshot;
  const stale = (funding.isError || funding.hasStaleBalance) && snapshot !== null;
  const readIssue = fundingReadIssueMessage(funding, intl);
  const derivedUnavailable = stale || snapshot?.fundingState === "unavailable";
  const fundingState = derivedUnavailable
    ? "unavailable"
    : (snapshot?.fundingState ?? "unavailable");
  const showFundingBadge = !funding.isLoading || snapshot !== null;
  const blockedBy =
    snapshot && (derivedUnavailable || snapshot.settlementReadiness !== "ready")
      ? primaryUnavailableReason(snapshot)
      : null;

  const fundingFacts = buildPoolFundingFacts({
    available: snapshot?.available,
    balance: snapshot?.balance?.value,
    committed: snapshot?.committed,
    settlementReady: snapshot?.settlementReadiness === "ready" && !stale,
    derivedUnavailable,
    priceState: price.state,
    intl,
  });

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await funding.refetch();
    } finally {
      setRefreshing(false);
    }
  };

  const closeAnd = (fn: () => void) => () => {
    onOpenChange(false);
    fn();
  };

  const actions = buildPoolDetailsActions({
    status: model.status,
    actDisabled,
    resumeHeld,
    formatMessage,
    onEditSettings: closeAnd(onEditSettings),
    onPause: closeAnd(onPause),
    onResume: () => void acts.resume().catch(() => undefined),
    onCompostPool: closeAnd(onCompostPool),
    onReopenPool: closeAnd(onReopenPool),
  });

  const charterValue = pool.charter.charter
    ? pool.charter.charter.purpose
    : pool.charter.isUnavailable
      ? formatMessage({
          id: "hub.garden.pool.status.charterUnavailable",
          defaultMessage: "The agreement could not be read right now.",
        })
      : null;
  const refreshLabel = formatMessage({
    id: "hub.garden.pool.funding.refresh",
    defaultMessage: "Refresh Pool Funding",
  });

  const dialogTitle = (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
      <span>
        {formatMessage({ id: "hub.garden.pool.details.title", defaultMessage: "Pool Details" })}
      </span>
      <StatusBadge variant={chip.variant} size="sm" showIcon={false}>
        {chip.label}
      </StatusBadge>
    </span>
  );

  return (
    <AdminDialog
      open={open}
      onOpenChange={onOpenChange}
      title={dialogTitle}
      description={formatMessage({
        id: "hub.garden.pool.details.subtitle",
        defaultMessage: "How promises are made and paid for in this garden",
      })}
      size="medium"
      tone={tone}
      bodyClassName="space-y-6"
      finalFocusRef={returnFocusRef}
      actions={actions}
    >
      {model.status === "paused" ? (
        <div className="space-y-2">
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
          <ActPhaseLine
            phase={pool.resumePhase}
            confirmed={formatMessage({
              id: "hub.garden.pool.act.resumed",
              defaultMessage: "Resumed. The pool reads open once the index shows it.",
            })}
          />
        </div>
      ) : null}

      <section className="space-y-2">
        <h2 className="type-title-sm font-semibold text-text-strong">
          {formatMessage({
            id: "hub.garden.pool.details.howItWorks",
            defaultMessage: "How This Pool Works",
          })}
        </h2>
        <FactList frame="inset">
          {charterValue ? (
            <FactRow
              label={formatMessage({
                id: "hub.garden.pool.status.charter",
                defaultMessage: "What this pool is for",
              })}
              value={charterValue}
            />
          ) : null}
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
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="type-title-sm font-semibold text-text-strong">
              {formatMessage({
                id: "hub.garden.pool.details.fundingTitle",
                defaultMessage: "Funding",
              })}
            </h2>
            {showFundingBadge ? (
              <StatusBadge
                variant={fundingStateVariant(fundingState)}
                size="sm"
                icon={
                  fundingState === "unavailable" ? (
                    <RiAlertLine className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : fundingState === "healthy" || fundingState === "no-demand" ? (
                    <RiCheckLine className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <RiInformationLine className="h-3.5 w-3.5" aria-hidden="true" />
                  )
                }
              >
                {fundingStateMessage(fundingState, intl)}
              </StatusBadge>
            ) : null}
          </div>
          <span className="inline-flex items-center gap-1 type-meta text-text-sub">
            {snapshot?.balance?.readAt
              ? `${stale ? formatMessage({ id: "hub.garden.pool.funding.lastRead", defaultMessage: "Last read" }) : formatMessage({ id: "hub.garden.pool.funding.readAt", defaultMessage: "Read" })} ${formatTime(snapshot.balance.readAt * 1_000, { hour: "numeric", minute: "2-digit" })}`
              : formatMessage({
                  id: "hub.garden.pool.funding.notRead",
                  defaultMessage: "No current balance read",
                })}
            <IconButton
              size="sm"
              aria-label={refreshLabel}
              title={refreshLabel}
              onClick={() => void handleRefresh()}
              loading={refreshing || funding.isRefetching}
              icon={<RiRefreshLine />}
            />
          </span>
        </div>
        <FactList frame="inset">
          {fundingFacts.map((fact) => (
            <FactRow key={fact.id} label={fact.label} value={fact.value} />
          ))}
        </FactList>
        {readIssue || blockedBy ? (
          <p className="type-meta text-text-sub">
            {readIssue ?? (blockedBy ? readinessReasonMessage(blockedBy, intl) : null)}
          </p>
        ) : null}
        {protocolContext ? (
          <p className="type-meta text-text-soft">
            {formatMessage({
              id: "hub.garden.pool.funding.protocolNote",
              defaultMessage:
                "Upstream treasury inflow is not recorded here; the Celo Safe balance is authoritative.",
            })}
          </p>
        ) : null}
        <Button
          type="button"
          emphasis="tertiary"
          size="compact"
          onClick={closeAnd(onOpenFundingDetails)}
        >
          {formatMessage({
            id: "hub.garden.pool.details.viewFundingDetails",
            defaultMessage: "View Funding Details",
          })}
        </Button>
      </section>

      {rewardSafe ? (
        <PoolRewardSafeSection
          rewardSafe={rewardSafe}
          onTopUp={onTopUp ? closeAnd(onTopUp) : undefined}
          earlierSafes={earlierRewardSafes}
          onMoveEarlier={
            onMoveEarlierRewardSafe
              ? (safe) => closeAnd(() => onMoveEarlierRewardSafe(safe))()
              : undefined
          }
        />
      ) : null}

      {running && !model.closure.allowed ? (
        <p className="type-meta text-text-soft" data-slot="close-blocked">
          {formatMessage(
            {
              id: "hub.garden.pool.close.blocked",
              defaultMessage:
                "{live, plural, one {# live promise} other {# live promises}} and {cycles, plural, one {# unfinished cycle} other {# unfinished cycles}} must be wound down before this pool can close.",
            },
            {
              live: (pool.pool?.liveCommitmentCount ?? 0n).toString(),
              cycles: (pool.pool?.nonTerminalCycleCount ?? 0n).toString(),
            }
          )}{" "}
          {(pool.pool?.liveCommitmentCount ?? 0n) > 0n ? (
            <Button
              type="button"
              emphasis="tertiary"
              size="compact"
              onClick={closeAnd(onReviewLive)}
            >
              {formatMessage({
                id: "hub.garden.pool.close.reviewLive",
                defaultMessage: "Review Live Promises",
              })}
            </Button>
          ) : null}
        </p>
      ) : null}

      {running && model.closure.allowed ? (
        <div>
          <Button
            type="button"
            emphasis="secondary"
            size="sm"
            onClick={closeAnd(onClosePool)}
            disabled={actDisabled}
          >
            {formatMessage({ id: "hub.garden.pool.act.closePool", defaultMessage: "Close Pool…" })}
          </Button>
        </div>
      ) : null}
      {isOnline ? null : (
        <p className="type-meta text-warning-dark" role="status">
          {formatMessage({
            id: "hub.garden.pool.offline",
            defaultMessage: "Needs a connection. Pool changes are sent right away, not queued.",
          })}
        </p>
      )}
    </AdminDialog>
  );
}
