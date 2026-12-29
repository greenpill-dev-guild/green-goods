import type {
  RetiredRewardSafeBalances,
  RewardSafeBalanceState,
} from "@green-goods/shared/commitment-pooling";
import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import { IconButton } from "@green-goods/shared/components/IconButton";
import type { Address } from "@green-goods/shared/types/domain";
import { RiRefreshLine } from "@remixicon/react";
import { useState } from "react";
import { useIntl } from "react-intl";
import { formatUsdcAmount, unavailableReasonMessage } from "./rewardSafeTopUpPresentation";
import { RewardSafeAddressLink } from "./RewardSafeTopUpStatusView";

export interface PoolRewardSafeSectionProps {
  rewardSafe: RewardSafeBalanceState;
  onTopUp?: () => void;
  /** The garden's earlier Safes and the USDC each still holds. */
  earlierSafes?: RetiredRewardSafeBalances;
  /** Opens the move of one earlier Safe's USDC to the current Safe. */
  onMoveEarlier?: (safe: Address) => void;
}

/**
 * Reward Safe (USDC) section inside PoolDetailsDialog: displays the garden's registered Arbitrum
 * One reward Safe address, live USDC balance with refresh button, and "Top Up" trigger (or explains
 * why top-up is unavailable when no Safe is registered). A garden whose signing rule changed has
 * an earlier Safe too; while one still holds USDC, a notice offers to move it to the current Safe.
 */
export function PoolRewardSafeSection({
  rewardSafe,
  onTopUp,
  earlierSafes,
  onMoveEarlier,
}: PoolRewardSafeSectionProps) {
  const intl = useIntl();
  const { formatMessage, locale } = intl;
  const [refreshing, setRefreshing] = useState(false);

  const refreshLabel = formatMessage({
    id: "hub.garden.pool.topUp.refreshBalance",
    defaultMessage: "Refresh reward Safe balance",
  });

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([rewardSafe.refetch(), earlierSafes?.refetch()]);
    } finally {
      setRefreshing(false);
    }
  };

  const balanceText =
    rewardSafe.target && rewardSafe.balance !== null
      ? `${formatUsdcAmount(rewardSafe.balance, rewardSafe.target.token.decimals, locale)} USDC`
      : rewardSafe.isLoading
        ? formatMessage({ id: "hub.garden.pool.topUp.checking", defaultMessage: "Checking..." })
        : rewardSafe.isError
          ? formatMessage({
              id: "hub.garden.pool.topUp.unavailable",
              defaultMessage: "Unavailable",
            })
          : "--";

  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <h2 className="type-title-sm font-semibold text-text-strong">
          {formatMessage({
            id: "hub.garden.pool.topUp.safeSectionTitle",
            defaultMessage: "Reward Safe (USDC)",
          })}
        </h2>
        {rewardSafe.target ? (
          <IconButton
            size="sm"
            aria-label={refreshLabel}
            title={refreshLabel}
            onClick={() => void handleRefresh()}
            loading={refreshing || rewardSafe.isFetching}
            icon={<RiRefreshLine />}
          />
        ) : null}
      </div>

      {rewardSafe.target ? (
        <>
          <FactList frame="inset">
            <FactRow
              label={formatMessage({
                id: "hub.garden.pool.topUp.arbitrumSafe",
                defaultMessage: "Arbitrum Safe",
              })}
              value={<RewardSafeAddressLink target={rewardSafe.target} />}
            />
            <FactRow
              label={formatMessage({
                id: "hub.garden.pool.topUp.usdcBalance",
                defaultMessage: "USDC balance",
              })}
              value={balanceText}
            />
          </FactList>
          {onTopUp ? (
            <Button type="button" emphasis="secondary" size="compact" onClick={onTopUp}>
              {formatMessage({ id: "hub.garden.pool.topUp.action", defaultMessage: "Top Up" })}
            </Button>
          ) : null}
          {earlierSafes?.isError ? (
            <Alert
              variant="error"
              action={
                <Button
                  type="button"
                  emphasis="secondary"
                  size="compact"
                  onClick={() => void earlierSafes.refetch()}
                >
                  {formatMessage({
                    id: "hub.garden.pool.safeShares.checkAgain",
                    defaultMessage: "Check Again",
                  })}
                </Button>
              }
            >
              {formatMessage({
                id: "hub.garden.pool.rewardSafeMove.earlierReadError",
                defaultMessage:
                  "Couldn't read the garden's earlier Safe, so USDC left in it may not show here.",
              })}
            </Alert>
          ) : null}
          {(earlierSafes?.safes ?? []).map(({ safe, balance }) =>
            balance !== null && balance > 0n ? (
              <Alert
                key={safe}
                variant="warning"
                title={formatMessage({
                  id: "hub.garden.pool.rewardSafeMove.earlierTitle",
                  defaultMessage: "USDC in the garden's earlier Safe",
                })}
                action={
                  onMoveEarlier ? (
                    <Button
                      type="button"
                      emphasis="secondary"
                      size="compact"
                      onClick={() => onMoveEarlier(safe)}
                    >
                      {formatMessage({
                        id: "hub.garden.pool.rewardSafeMove.open",
                        defaultMessage: "Move to Current Safe",
                      })}
                    </Button>
                  ) : undefined
                }
              >
                {formatMessage(
                  {
                    id: "hub.garden.pool.rewardSafeMove.earlierBody",
                    defaultMessage:
                      "{amount} is still in the Safe this garden used before. Rewards are paid only from the current Safe, so a steward moves it there.",
                  },
                  {
                    amount: `${formatUsdcAmount(balance, earlierSafes?.decimals ?? 6, locale)} USDC`,
                  }
                )}
              </Alert>
            ) : null
          )}
        </>
      ) : (
        <Alert
          variant="info"
          title={formatMessage({
            id: "hub.garden.pool.topUp.unavailableTitle",
            defaultMessage: "Reward Safe top-up unavailable",
          })}
        >
          {unavailableReasonMessage(rewardSafe.unavailableReason, intl)}
        </Alert>
      )}
    </section>
  );
}
