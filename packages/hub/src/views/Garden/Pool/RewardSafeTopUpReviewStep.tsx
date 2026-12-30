import type {
  RewardSafeTopUpState,
  RewardSafeTopUpTarget,
} from "@green-goods/shared/commitment-pooling";
import { Alert } from "@green-goods/shared/components/Alert";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import type { Address } from "@green-goods/shared/types/domain";
import { getChainName } from "@green-goods/shared/config/chains";
import { useIntl } from "react-intl";
import { shortAddress } from "./poolFundingPresentation";
import { formatUsdcAmount, wrongNetworkMessage } from "./rewardSafeTopUpPresentation";
import { RewardSafeAddressLink, RewardSafeTxLink } from "./RewardSafeTopUpStatusView";

export interface RewardSafeTopUpReviewStepProps {
  rewardTarget: RewardSafeTopUpTarget;
  account: Address | null;
  amount: bigint | null;
  amountText: string;
  safeBalance: bigint | null;
  isOnline: boolean;
  isWrongNetwork: boolean;
  walletChainId: number | null;
  txState: RewardSafeTopUpState;
}

/** Pre-signature review summary: source wallet, native USDC on Arbitrum One, and registered Safe. */
export function RewardSafeTopUpReviewStep({
  rewardTarget,
  account,
  amount,
  amountText,
  safeBalance,
  isOnline,
  isWrongNetwork,
  walletChainId,
  txState,
}: RewardSafeTopUpReviewStepProps) {
  const intl = useIntl();
  const { formatMessage, locale } = intl;
  const networkName = getChainName(rewardTarget.chainId);

  return (
    <div className="space-y-4">
      {txState.status === "declined" ? (
        <Alert
          variant="warning"
          title={formatMessage({
            id: "hub.garden.pool.topUp.declinedTitle",
            defaultMessage: "Signature declined",
          })}
        >
          {formatMessage({
            id: "hub.garden.pool.topUp.declinedBody",
            defaultMessage: "You declined the request in your wallet. Nothing was sent.",
          })}
        </Alert>
      ) : null}

      {txState.status === "reverted" ? (
        <Alert
          variant="error"
          title={
            txState.title ||
            formatMessage({
              id: "hub.garden.pool.topUp.revertedTitle",
              defaultMessage: "Transaction reverted",
            })
          }
        >
          <div className="space-y-2">
            <p>{txState.message}</p>
            {txState.transactionHash && txState.explorerUrl ? (
              <div>
                <RewardSafeTxLink hash={txState.transactionHash} url={txState.explorerUrl} />
              </div>
            ) : null}
          </div>
        </Alert>
      ) : null}

      {txState.status === "failed" ? (
        <Alert
          variant="error"
          title={
            txState.title ||
            formatMessage({
              id: "hub.garden.pool.topUp.failedTitle",
              defaultMessage: "Top-up failed",
            })
          }
        >
          {txState.message}
        </Alert>
      ) : null}

      {isWrongNetwork ? (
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

      {!isOnline ? (
        <Alert variant="warning">
          {formatMessage({
            id: "hub.garden.pool.topUp.offline",
            defaultMessage:
              "Needs a connection. Reward Safe top-ups are sent right away, not queued.",
          })}
        </Alert>
      ) : null}

      <FactList frame="inset">
        <FactRow
          label={formatMessage({ id: "hub.garden.pool.topUp.amount", defaultMessage: "Amount" })}
          value={`${amountText} USDC`}
        />
        <FactRow
          label={formatMessage({ id: "hub.garden.pool.topUp.asset", defaultMessage: "Asset" })}
          value={formatMessage({
            id: "hub.garden.pool.topUp.nativeUsdc",
            defaultMessage: "Native USDC",
          })}
        />
        <FactRow
          label={formatMessage({ id: "hub.garden.pool.topUp.network", defaultMessage: "Network" })}
          value={networkName}
        />
        <FactRow
          label={formatMessage({
            id: "hub.garden.pool.topUp.fromWallet",
            defaultMessage: "From wallet",
          })}
          value={account ? <span title={account}>{shortAddress(account)}</span> : "--"}
        />
        <FactRow
          label={formatMessage({
            id: "hub.garden.pool.topUp.toRewardSafe",
            defaultMessage: "To reward Safe",
          })}
          value={<RewardSafeAddressLink target={rewardTarget} />}
        />
        {safeBalance !== null && amount !== null ? (
          <FactRow
            label={formatMessage({
              id: "hub.garden.pool.topUp.balanceAfter",
              defaultMessage: "Safe balance after deposit",
            })}
            value={`${formatUsdcAmount(safeBalance + amount, rewardTarget.token.decimals, locale)} USDC`}
          />
        ) : null}
      </FactList>

      <p className="type-meta text-text-sub">
        {formatMessage({
          id: "hub.garden.pool.topUp.reviewNote",
          defaultMessage:
            "Sends a standard ERC-20 transfer from your wallet to the garden's registered reward Safe. No token approval is needed.",
        })}
      </p>
    </div>
  );
}
