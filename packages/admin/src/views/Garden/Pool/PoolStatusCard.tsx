import {
  REWARD_SAFE_TOP_UP_CHAIN_ID,
  type RetiredRewardSafeBalances,
  type RewardSafeBalanceState,
  useRetiredRewardSafeBalances,
  useRewardSafeBalance,
} from "@green-goods/shared/commitment-pooling";
import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import { StatusBadge } from "@green-goods/shared/components/StatusBadge";
import type { PoolConsoleController } from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import { useGoodDollarPrice } from "@green-goods/shared/hooks/blockchain/useGoodDollarPrice";
import { goodDollarWeiToUsdCents } from "@green-goods/shared/modules/wallet/good-dollar-price";
import type { Address } from "@green-goods/shared/types/domain";
import { RiAlertLine, RiCheckLine, RiInformationLine } from "@remixicon/react";
import { type RefObject, useRef, useState } from "react";
import { useIntl } from "react-intl";
import { AdminCard, AdminCardTitle } from "@/components/AdminCard";
import { PoolDetailsDialog } from "./PoolDetailsDialog";
import type { PoolWriteTarget } from "./PoolTarget";
import { formatGdollar, fundingStateMessage, fundingStateVariant } from "./poolFundingPresentation";
import { formatUsdSummary, poolStatusChip } from "./poolPresentation";
import { formatUsdcAmount } from "./rewardSafeTopUpPresentation";
import { RewardSafeMoveModal } from "./RewardSafeMoveDialog";
import { RewardSafeTopUpDialog, RewardSafeTopUpModal } from "./RewardSafeTopUpDialog";

export interface PoolStatusCardProps {
  console: PoolConsoleController;
  onEditSettings: () => void;
  onPause: () => void;
  onClosePool: () => void;
  onCompostPool: () => void;
  onReopenPool: () => void;
  onReviewLive: () => void;
  onSetUp?: () => void;
  onOpenFundingDetails?: () => void;
  detailsButtonRef?: RefObject<HTMLButtonElement | null>;
  protocolContext?: boolean;
  target?: PoolWriteTarget;
  /** Optional override for tests and stories that supply a reward Safe balance without RPC reads. */
  rewardSafe?: RewardSafeBalanceState;
  /** Optional override, as `rewardSafe`, for the garden's earlier reward Safes. */
  earlierRewardSafes?: RetiredRewardSafeBalances;
}

/**
 * Compact Pool summary card on the Promises tab's right rail (Garden-Promises.dc.html):
 * - Not set up: lists what is missing before the pool opens, the setup note, and Set Up Promises.
 * - Running / paused / closed / archived: shows status pill, funding state badge, available
 *   funding, promise limit, state notes (paused/closed/archived), and "Pool Details" opening the
 *   Medium PoolDetailsDialog that joins live Pool Status and Pool Funding content.
 */
export function PoolStatusCard({
  console: pool,
  onEditSettings,
  onPause,
  onClosePool,
  onCompostPool,
  onReopenPool,
  onReviewLive,
  onSetUp,
  onOpenFundingDetails,
  detailsButtonRef: externalDetailsButtonRef,
  protocolContext = false,
  target,
  rewardSafe: externalRewardSafe,
  earlierRewardSafes: externalEarlierRewardSafes,
}: PoolStatusCardProps) {
  const intl = useIntl();
  const { formatMessage, locale } = intl;
  const price = useGoodDollarPrice();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [topUpOpen, setTopUpOpen] = useState(false);
  const [moveSafe, setMoveSafe] = useState<Address | null>(null);
  const internalDetailsButtonRef = useRef<HTMLButtonElement>(null);
  const detailsButtonRef = externalDetailsButtonRef ?? internalDetailsButtonRef;
  const topUpButtonRef = useRef<HTMLButtonElement>(null);
  const { model, isOnline, funding } = pool;
  const chip = poolStatusChip(model.status, model.season !== null, formatMessage);
  const inSetup = model.status === "not-ready";
  const showRewardSafe =
    !inSetup && (Boolean(externalRewardSafe) || pool.chainId === REWARD_SAFE_TOP_UP_CHAIN_ID);
  const liveRewardSafe = useRewardSafeBalance({
    chainId: pool.chainId,
    garden: pool.garden,
    enabled: showRewardSafe && !externalRewardSafe,
  });
  const rewardSafe = externalRewardSafe ?? liveRewardSafe;
  const liveEarlierRewardSafes = useRetiredRewardSafeBalances({
    chainId: pool.chainId,
    garden: pool.garden,
    enabled: showRewardSafe && !externalRewardSafe && !externalEarlierRewardSafes,
  });
  const earlierRewardSafes = externalEarlierRewardSafes ?? liveEarlierRewardSafes;
  const rewardSafeText = !rewardSafe.target
    ? formatMessage({
        id: "hub.garden.pool.topUp.notRegistered",
        defaultMessage: "Not registered",
      })
    : rewardSafe.balance !== null
      ? `${formatUsdcAmount(rewardSafe.balance, rewardSafe.target.token.decimals, locale)} USDC`
      : rewardSafe.isLoading
        ? formatMessage({ id: "hub.garden.pool.topUp.checking", defaultMessage: "Checking..." })
        : rewardSafe.isError
          ? formatMessage({
              id: "hub.garden.pool.topUp.unavailable",
              defaultMessage: "Unavailable",
            })
          : "--";
  const cap = pool.pool?.providerOpenCommitmentCap ?? 0n;

  const snapshot = funding.snapshot;
  const stale = (funding.isError || funding.hasStaleBalance) && snapshot !== null;
  const unavailable = stale || snapshot?.fundingState === "unavailable";
  const fundingState = unavailable ? "unavailable" : (snapshot?.fundingState ?? "unavailable");
  const showFundingBadge = !funding.isLoading || snapshot !== null;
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
            <p className="type-meta text-text-soft">
              {formatMessage({
                id: "hub.garden.pool.setup.note",
                defaultMessage:
                  "Setting up writes how this pool works and opens its first season, in four short steps. Your wallet will ask up to six times, fewer when it can take several changes at once.",
              })}
            </p>
            {onSetUp ? (
              <Button
                type="button"
                emphasis="tertiary"
                size="compact"
                className="self-start"
                onClick={onSetUp}
                disabled={!isOnline}
              >
                {formatMessage({
                  id: "hub.garden.pool.act.setUp",
                  defaultMessage: "Set Up Promises",
                })}
              </Button>
            ) : null}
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

            {model.status === "closed" ? (
              <p className="type-body text-text-sub">
                {formatMessage({
                  id: "hub.garden.pool.closed.note",
                  defaultMessage:
                    "The pool is closed. Its history stays with the garden. Archiving it keeps that history; reopening starts the next era.",
                })}
              </p>
            ) : null}

            {model.status === "composted" ? (
              <p className="type-body text-text-sub">
                {formatMessage({
                  id: "hub.garden.pool.composted.note",
                  defaultMessage:
                    "This pool is archived. Reopening preserves its history; members can't take part again until a season opens.",
                })}
              </p>
            ) : null}

            <FactList frame="inset">
              {showFundingBadge ? (
                <FactRow
                  label={formatMessage({
                    id: "hub.garden.pool.details.fundingTitle",
                    defaultMessage: "Funding",
                  })}
                  value={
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
                  }
                />
              ) : null}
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
              {showRewardSafe ? (
                <FactRow
                  label={formatMessage({
                    id: "hub.garden.pool.topUp.safeLabel",
                    defaultMessage: "Reward Safe (USDC)",
                  })}
                  value={rewardSafeText}
                />
              ) : null}
            </FactList>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                ref={detailsButtonRef}
                type="button"
                emphasis="tertiary"
                size="compact"
                onClick={() => setDetailsOpen(true)}
              >
                {formatMessage({
                  id: "hub.garden.pool.status.openDetails",
                  defaultMessage: "Pool Details",
                })}
              </Button>
              {showRewardSafe ? (
                <Button
                  ref={topUpButtonRef}
                  type="button"
                  emphasis="secondary"
                  size="compact"
                  onClick={() => setTopUpOpen(true)}
                >
                  {formatMessage({
                    id: "hub.garden.pool.topUp.action",
                    defaultMessage: "Top Up",
                  })}
                </Button>
              ) : null}
            </div>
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
          rewardSafe={showRewardSafe ? rewardSafe : undefined}
          onTopUp={showRewardSafe ? () => setTopUpOpen(true) : undefined}
          earlierRewardSafes={showRewardSafe ? earlierRewardSafes : undefined}
          onMoveEarlierRewardSafe={showRewardSafe ? setMoveSafe : undefined}
        />
      ) : null}

      {moveSafe && showRewardSafe ? (
        <RewardSafeMoveModal
          open
          onOpenChange={(open) => {
            if (!open) setMoveSafe(null);
          }}
          chainId={pool.chainId}
          garden={pool.garden}
          safe={moveSafe}
          target={target}
          tone={protocolContext ? "community" : "garden"}
          returnFocusRef={detailsButtonRef}
        />
      ) : null}

      {topUpOpen && showRewardSafe ? (
        rewardSafe.target ? (
          <RewardSafeTopUpModal
            open={topUpOpen}
            onOpenChange={setTopUpOpen}
            chainId={pool.chainId}
            garden={pool.garden}
            target={target}
            tone={protocolContext ? "community" : "garden"}
            returnFocusRef={topUpButtonRef}
          />
        ) : (
          <RewardSafeTopUpDialog
            open={topUpOpen}
            onOpenChange={setTopUpOpen}
            target={target}
            tone={protocolContext ? "community" : "garden"}
            returnFocusRef={topUpButtonRef}
            rewardTarget={null}
            unavailableReason={rewardSafe.unavailableReason}
            account={null}
            isOnline={isOnline}
            safeBalance={null}
            safeBalanceLoading={false}
            safeBalanceFetching={false}
            safeBalanceError={false}
            walletBalance={null}
            walletBalanceLoading={false}
            walletBalanceError={false}
            walletChainId={null}
            isWrongNetwork={false}
            isSwitchingNetwork={false}
            txState={{ status: "idle" }}
            isSending={false}
            isCheckingStatus={false}
            onSwitchNetwork={() => undefined}
            onSend={() => undefined}
            onCheckStatus={() => undefined}
            onReset={() => undefined}
          />
        )
      ) : null}
    </>
  );
}
