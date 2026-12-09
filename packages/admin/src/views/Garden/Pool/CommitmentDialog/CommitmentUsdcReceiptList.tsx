import type { RewardLeg, RewardShareState } from "@green-goods/shared/commitment-pooling";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import { getChainName } from "@green-goods/shared/config/chains";
import type { Address } from "@green-goods/shared/types/domain";
import { formatTokenAmount } from "@green-goods/shared/utils/blockchain/vaults";
import { useIntl } from "react-intl";
import { AdminCheckbox } from "@/components/AdminCheckbox";
import { shortAddress } from "../poolFundingPresentation";

interface ReceiptListProps {
  shares?: readonly RewardShareState[];
  safe: Address | null;
  symbol: string;
  decimals: number;
  readFailed?: boolean;
  selection?: {
    ids: readonly string[];
    change: (id: string, checked: boolean) => void;
    disabled: boolean;
  };
  summary?: Pick<RewardLeg, "chainId" | "amount"> & {
    remaining?: bigint | null;
    needsReconciliation?: boolean;
  };
}

/** The declared reward and, once the split is fixed, its recipient receipts. */
export function CommitmentUsdcReceiptList({
  shares,
  safe,
  symbol,
  decimals,
  readFailed,
  selection,
  summary,
}: ReceiptListProps) {
  const { formatMessage, locale } = useIntl();
  const amountText = (amount: bigint) =>
    formatMessage(
      { id: "app.commitment.reward.tokenAmount", defaultMessage: "{amount} {symbol}" },
      { amount: formatTokenAmount(amount, decimals, summary ? decimals : 2, locale), symbol }
    );
  const remainingText = summary?.needsReconciliation
    ? formatMessage({ id: "app.commitment.reward.receiptsDisagree" })
    : typeof summary?.remaining === "bigint"
      ? amountText(summary.remaining)
      : null;
  const shareValue = (share: RewardShareState) => {
    const amount = amountText(share.amount);
    if (share.paidBy) {
      return share.paidBy.toLowerCase() === safe?.toLowerCase()
        ? formatMessage(
            {
              id: "hub.garden.pool.safeShares.sharePaidByGarden",
              defaultMessage: "{amount}, paid by the garden",
            },
            { amount }
          )
        : formatMessage(
            { id: "hub.garden.pool.safeShares.sharePaid", defaultMessage: "{amount}, paid" },
            { amount }
          );
    }
    if (summary?.needsReconciliation && share.paidBy === undefined) {
      return formatMessage(
        {
          id: "hub.garden.pool.safeShares.receiptUnconfirmed",
          defaultMessage: "{amount}, receipt unconfirmed",
        },
        { amount }
      );
    }
    return share.paidBy === undefined
      ? formatMessage(
          { id: "hub.garden.pool.safeShares.shareChecking", defaultMessage: "{amount}, checking" },
          { amount }
        )
      : formatMessage(
          { id: "hub.garden.pool.safeShares.shareOwed", defaultMessage: "{amount}, not paid yet" },
          { amount }
        );
  };
  return (
    <FactList>
      {summary ? (
        <>
          <FactRow
            label={formatMessage({
              id: "hub.garden.pool.safeShares.rewardTotal",
              defaultMessage: "Reward total",
            })}
            value={amountText(summary.amount)}
          />
          <FactRow
            label={formatMessage({ id: "app.receive.network", defaultMessage: "Network" })}
            value={getChainName(summary.chainId)}
          />
          {safe ? (
            <FactRow
              label={formatMessage({
                id: "hub.garden.pool.safeShares.payingSafe",
                defaultMessage: "Paying Safe",
              })}
              value={shortAddress(safe)}
              valueTitle={safe}
            />
          ) : null}
        </>
      ) : null}
      {shares?.map((share) => (
        <FactRow
          key={share.shareId}
          label={<span title={share.recipient}>{shortAddress(share.recipient)}</span>}
          value={readFailed && !summary ? amountText(share.amount) : shareValue(share)}
          action={
            selection && share.paidBy === null ? (
              <>
                <span id={`select-${share.shareId}`} className="sr-only">
                  {formatMessage(
                    { id: "hub.garden.pool.safeShares.selectShare" },
                    { amount: amountText(share.amount), recipient: share.recipient }
                  )}
                </span>
                <AdminCheckbox
                  aria-labelledby={`select-${share.shareId}`}
                  checked={selection.ids.includes(share.shareId)}
                  disabled={selection.disabled}
                  onChange={(event) => selection.change(share.shareId, event.target.checked)}
                />
              </>
            ) : undefined
          }
        />
      ))}
      {remainingText !== null ? (
        <FactRow
          label={formatMessage({
            id: "app.commitment.reward.remaining",
            defaultMessage: "Left to pay",
          })}
          value={remainingText}
        />
      ) : null}
    </FactList>
  );
}
