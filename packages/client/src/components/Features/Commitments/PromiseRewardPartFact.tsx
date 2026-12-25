import { FactRow } from "@green-goods/shared/components/Cards/FactRow";
import type { RewardLeg } from "@green-goods/shared/commitment-pooling";
import type { Address } from "@green-goods/shared/types/domain";
import { truncateAddress } from "@green-goods/shared/utils/blockchain/address";
import { getBlockExplorer } from "@green-goods/shared/utils/blockchain/chain-registry";
import { formatTokenAmount } from "@green-goods/shared/utils/blockchain/vaults";
import { RiCoinsLine } from "@remixicon/react";
import { useIntl } from "react-intl";

export const PART_MESSAGE_ID = {
  afterKept: "app.commitment.reward.part.afterKept",
  notPaidYet: "app.commitment.reward.part.notPaidYet",
  paid: "app.commitment.reward.part.paid",
  unknown: "app.commitment.reward.part.goodDollars",
} as const;

/** A reward receipt row, given the delivery state and any observed transaction. */
export function PromiseRewardPartFact({
  leg,
  amount,
  network,
  state,
  recipient,
  transactionHash,
}: {
  leg: RewardLeg;
  amount: bigint;
  network: string;
  state: keyof typeof PART_MESSAGE_ID;
  recipient?: Address;
  transactionHash?: `0x${string}`;
}) {
  const { formatMessage, locale } = useIntl();
  const tokenAmount = formatMessage(
    { id: "app.commitment.reward.tokenAmount" },
    {
      amount: formatTokenAmount(
        amount,
        leg.decimals,
        leg.usdCentsAsSet === null ? leg.decimals : 2,
        locale
      ),
      symbol: leg.symbol,
    }
  );
  return (
    <FactRow
      data-component="PromiseRewardPart"
      icon={recipient ? undefined : <RiCoinsLine />}
      label={
        recipient ? (
          <span className="whitespace-nowrap" title={recipient}>
            {truncateAddress(recipient)}
          </span>
        ) : (
          formatMessage({ id: "app.commitment.reward.part.label" }, { symbol: leg.symbol })
        )
      }
      value={
        <>
          {formatMessage({ id: PART_MESSAGE_ID[state] }, { amount: tokenAmount, network })}
          {transactionHash ? (
            <a
              className="mt-1 block w-fit type-label text-primary-base underline"
              href={`${getBlockExplorer(leg.chainId)}/tx/${transactionHash}`}
              target="_blank"
              rel="noreferrer"
            >
              {formatMessage({ id: "app.commitment.reward.part.viewTransaction" })}
            </a>
          ) : null}
        </>
      }
    />
  );
}
