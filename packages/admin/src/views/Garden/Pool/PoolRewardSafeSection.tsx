import type { RewardSafeBalanceState } from "@green-goods/shared/commitment-pooling";
import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import { IconButton } from "@green-goods/shared/components/IconButton";
import { RiRefreshLine } from "@remixicon/react";
import { useState } from "react";
import { useIntl } from "react-intl";
import { formatUsdcAmount, unavailableReasonMessage } from "./rewardSafeTopUpPresentation";
import { RewardSafeAddressLink } from "./RewardSafeTopUpStatusView";

export interface PoolRewardSafeSectionProps {
  rewardSafe: RewardSafeBalanceState;
  onTopUp?: () => void;
}

/**
 * Reward Safe (USDC) section inside PoolDetailsDialog: displays the garden's registered Arbitrum
 * One reward Safe address, live USDC balance with refresh button, and "Top Up" trigger (or explains
 * why top-up is unavailable when no Safe is registered).
 */
export function PoolRewardSafeSection({ rewardSafe, onTopUp }: PoolRewardSafeSectionProps) {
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
      await rewardSafe.refetch();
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
