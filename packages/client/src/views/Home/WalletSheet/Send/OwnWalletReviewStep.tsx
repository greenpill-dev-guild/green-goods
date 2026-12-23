import { Alert } from "@green-goods/shared/components/Alert";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import { SEND_STAGE_WORDS } from "@green-goods/shared/modules/transactions/send-stage";
import type { GoodDollarFeeQuote } from "@green-goods/shared/modules/wallet/good-dollar-fees";
import type { Address } from "@green-goods/shared/types/domain";
import type { ReactNode } from "react";
import { useIntl } from "react-intl";
import { OWN_WALLET_NETWORK } from "./ownWallet";

/** Everything a person checks before G$ leaves for their own wallet, and how the send is going. */
export function OwnWalletReviewStep({
  to,
  parsedAmount,
  amountLabel,
  feeQuote,
  isSending,
  confirming,
  failed,
  children,
}: {
  to: Address;
  parsedAmount: bigint;
  amountLabel: (amount: bigint) => string;
  feeQuote: GoodDollarFeeQuote | undefined;
  isSending: boolean;
  confirming: boolean;
  failed: boolean;
  /** What holds the send, such as a changed token fee. */
  children: ReactNode;
}) {
  const { formatMessage } = useIntl();
  return (
    <div className="space-y-4 p-4">
      <FactList>
        <FactRow
          label={formatMessage({ id: "app.ownWallet.amount" })}
          value={amountLabel(parsedAmount)}
        />
        {feeQuote ? (
          <>
            <FactRow
              label={formatMessage({ id: "app.celoWallet.fee.tokenFee" })}
              value={amountLabel(feeQuote.fee)}
            />
            {feeQuote.senderPays && feeQuote.fee > 0n ? (
              <FactRow
                label={formatMessage({ id: "app.celoWallet.fee.totalDebit" })}
                value={amountLabel(feeQuote.totalDebit)}
              />
            ) : null}
            <FactRow
              label={formatMessage({ id: "app.ownWallet.receives" })}
              value={amountLabel(feeQuote.recipientAmount)}
            />
          </>
        ) : null}
        <FactRow
          label={formatMessage({ id: "app.receive.network" })}
          value={OWN_WALLET_NETWORK.name}
        />
      </FactList>
      <div className="space-y-1 rounded-lg border border-stroke-soft-200 px-3 py-2">
        <p className="text-xs font-medium text-text-sub-600">
          {formatMessage({ id: "app.ownWallet.address" })}
        </p>
        <p className="break-all font-mono text-sm text-text-strong-950">{to}</p>
      </div>
      <Alert variant="warning">{formatMessage({ id: "app.ownWallet.checkAddress" })}</Alert>
      <p className="text-sm text-text-sub-600">{formatMessage({ id: "app.ownWallet.feeNote" })}</p>
      {children}
      {isSending ? (
        <p className="text-sm text-text-sub-600" role="status">
          {formatMessage(
            confirming ? SEND_STAGE_WORDS.confirming.label : { id: "app.send.sending" }
          )}
        </p>
      ) : null}
      {failed && !isSending ? (
        <Alert variant="warning">{formatMessage({ id: "app.celoWallet.sendFailed" })}</Alert>
      ) : null}
    </div>
  );
}
