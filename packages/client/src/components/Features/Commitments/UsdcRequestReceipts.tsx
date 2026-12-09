import { FactRow } from "@green-goods/shared/components/Cards/FactRow";
import {
  type CommitmentDetail,
  type CommitmentReadModel,
  type RewardLeg,
  type RewardShareState,
  useRewardShareTransaction,
  useUsdcRequestReward,
} from "@green-goods/shared/commitment-pooling";
import { getChain } from "@green-goods/shared/utils/blockchain/contracts";
import { formatTokenAmount } from "@green-goods/shared/utils/blockchain/vaults";
import { useIntl } from "react-intl";
import { PromiseRewardPartFact } from "./PromiseRewardPartFact";

function RecipientReceipt({ leg, share }: { leg: RewardLeg; share: RewardShareState }) {
  const transaction = useRewardShareTransaction({
    chainId: leg.chainId,
    shareId: share.paidBy ? share.shareId : null,
  });
  return (
    <PromiseRewardPartFact
      recipient={share.recipient}
      leg={leg}
      amount={share.amount}
      network={getChain(leg.chainId)?.name ?? String(leg.chainId)}
      state={share.paidBy === undefined ? "unknown" : share.paidBy ? "paid" : "notPaidYet"}
      transactionHash={share.paidBy ? (transaction.data ?? undefined) : undefined}
    />
  );
}

export function UsdcRequestReceiptRows({
  reward,
  isReading = false,
}: {
  reward: {
    leg: RewardLeg;
    shares: readonly RewardShareState[];
    remaining: bigint | null;
    needsReconciliation?: boolean;
  };
  isReading?: boolean;
}) {
  const { formatMessage, locale } = useIntl();
  const { leg, shares, remaining, needsReconciliation } = reward;
  const left =
    remaining === null
      ? formatMessage({
          id: needsReconciliation
            ? "app.commitment.reward.receiptsDisagree"
            : isReading
              ? "app.commitment.reward.checkingReceipts"
              : "app.commitment.reward.receiptsUnavailable",
        })
      : formatMessage(
          { id: "app.commitment.reward.tokenAmount" },
          {
            amount: formatTokenAmount(remaining, leg.decimals, leg.decimals, locale),
            symbol: leg.symbol,
          }
        );
  return (
    <>
      {shares.map((share) => (
        <RecipientReceipt key={share.shareId} leg={leg} share={share} />
      ))}
      <FactRow label={formatMessage({ id: "app.commitment.reward.remaining" })} value={left} />
    </>
  );
}

export function UsdcRequestReceipts(props: {
  commitment: CommitmentReadModel;
  contributors: CommitmentDetail["contributors"];
  rewardVersion: number | undefined;
}) {
  const { formatMessage } = useIntl();
  const { reward, isReading } = useUsdcRequestReward(props);
  if (props.commitment.onchainState !== "FULFILLED") return null;
  if (reward) return <UsdcRequestReceiptRows reward={reward} />;
  return (
    <FactRow
      label={formatMessage({ id: "app.commitment.reward.remaining" })}
      value={formatMessage({
        id: isReading
          ? "app.commitment.reward.checkingReceipts"
          : "app.commitment.reward.receiptsUnavailable",
      })}
    />
  );
}
