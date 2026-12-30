import type { RewardSafeTopUpTarget } from "@green-goods/shared/commitment-pooling";
import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import type { Address } from "@green-goods/shared/types/domain";
import { useIntl } from "react-intl";
import { AdminTextField } from "@/components/AdminTextField";
import {
  formatUsdcAmount,
  formatUsdcInput,
  wrongNetworkMessage,
} from "./rewardSafeTopUpPresentation";
import { RewardSafeAddressLink } from "./RewardSafeTopUpStatusView";

export interface RewardSafeTopUpAmountStepProps {
  rewardTarget: RewardSafeTopUpTarget;
  account: Address | null;
  isOnline: boolean;
  isWrongNetwork: boolean;
  walletChainId: number | null;
  safeBalanceText: string;
  walletBalance: bigint | null;
  walletBalanceLoading: boolean;
  walletBalanceError: boolean;
  amountInput: string;
  fieldError?: string;
  onAmountChange: (value: string) => void;
}

/** First step of RewardSafeTopUpDialog: inspect registered Safe and enter USDC amount. */
export function RewardSafeTopUpAmountStep({
  rewardTarget,
  account,
  isOnline,
  isWrongNetwork,
  walletChainId,
  safeBalanceText,
  walletBalance,
  walletBalanceLoading,
  walletBalanceError,
  amountInput,
  fieldError,
  onAmountChange,
}: RewardSafeTopUpAmountStepProps) {
  const intl = useIntl();
  const { formatMessage, locale } = intl;
  const decimals = rewardTarget.token.decimals;

  const walletHelperText = !account
    ? undefined
    : walletBalance !== null
      ? formatMessage(
          {
            id: "hub.garden.pool.topUp.walletBalanceHelper",
            defaultMessage: "Wallet balance: {balance} USDC",
          },
          { balance: formatUsdcAmount(walletBalance, decimals, locale) }
        )
      : walletBalanceLoading
        ? formatMessage({
            id: "hub.garden.pool.topUp.walletBalanceChecking",
            defaultMessage: "Wallet balance: Checking...",
          })
        : formatMessage({
            id: "hub.garden.pool.topUp.walletBalanceUnavailable",
            defaultMessage: "Wallet balance: Unavailable",
          });

  const fieldDisabled = !account || !isOnline || isWrongNetwork;

  return (
    <div className="space-y-4">
      {!isOnline ? (
        <Alert variant="warning">
          {formatMessage({
            id: "hub.garden.pool.topUp.offline",
            defaultMessage:
              "Needs a connection. Reward Safe top-ups are sent right away, not queued.",
          })}
        </Alert>
      ) : null}

      {!account ? (
        <Alert variant="info">
          {formatMessage({
            id: "hub.garden.pool.topUp.connectWallet",
            defaultMessage: "Connect a wallet to top up this garden's reward Safe.",
          })}
        </Alert>
      ) : null}

      {account && isWrongNetwork ? (
        <Alert
          variant="warning"
          title={formatMessage({
            id: "hub.garden.pool.topUp.wrongNetworkTitle",
            defaultMessage: "Switch to Arbitrum One",
          })}
        >
          {wrongNetworkMessage(walletChainId, intl)}
        </Alert>
      ) : null}

      {account && walletBalanceError && !isWrongNetwork ? (
        <Alert variant="warning">
          {formatMessage({
            id: "hub.garden.pool.topUp.walletBalanceReadError",
            defaultMessage: "Couldn't read your wallet's USDC balance. Check again before sending.",
          })}
        </Alert>
      ) : null}

      <FactList frame="inset">
        <FactRow
          label={formatMessage({
            id: "hub.garden.pool.topUp.tokenAndNetwork",
            defaultMessage: "Asset and network",
          })}
          value={formatMessage({
            id: "hub.garden.pool.topUp.usdcArbitrum",
            defaultMessage: "Native USDC on Arbitrum One",
          })}
        />
        <FactRow
          label={formatMessage({
            id: "hub.garden.pool.topUp.toRewardSafe",
            defaultMessage: "To reward Safe",
          })}
          value={<RewardSafeAddressLink target={rewardTarget} />}
        />
        <FactRow
          label={formatMessage({
            id: "hub.garden.pool.topUp.currentSafeBalance",
            defaultMessage: "Current Safe balance",
          })}
          value={safeBalanceText}
        />
      </FactList>

      <AdminTextField
        id="reward-safe-top-up-amount"
        label={formatMessage({
          id: "hub.garden.pool.topUp.amountLabel",
          defaultMessage: "Amount (USDC)",
        })}
        required
        value={amountInput}
        onChange={(event) => onAmountChange(event.target.value)}
        placeholder="0.00"
        disabled={fieldDisabled}
        error={fieldError}
        helperText={walletHelperText}
        inputProps={{ inputMode: "decimal", autoComplete: "off" }}
        action={
          <Button
            type="button"
            emphasis="secondary"
            size="compact"
            disabled={fieldDisabled || walletBalance === null || walletBalance <= 0n}
            onClick={() => {
              if (walletBalance === null || walletBalance <= 0n) return;
              onAmountChange(formatUsdcInput(walletBalance, decimals));
            }}
          >
            {formatMessage({ id: "hub.garden.pool.topUp.max", defaultMessage: "Max" })}
          </Button>
        }
      />
    </div>
  );
}
