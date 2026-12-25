import {
  useUsdcRequestPayment,
  type CommitmentDetail,
  type CommitmentReadModel,
} from "@green-goods/shared/commitment-pooling";
import { useState } from "react";
import { useIntl } from "react-intl";
import { RewardSafeTopUpModal } from "../RewardSafeTopUpDialog";
import { CommitmentUsdcShares } from "./CommitmentUsdcShares";
import { toastRewardPayOutcome, toastRewardSyncOutcome } from "./usdcShareToasts";

/** Independent USDC terms never open the Celo settlement workflow. */
export function CommitmentUsdcRequestPayment({
  commitment,
  contributors,
  rewardVersion,
  isOnline,
}: {
  commitment: CommitmentReadModel;
  contributors: CommitmentDetail["contributors"] | undefined;
  rewardVersion: number;
  isOnline: boolean;
}) {
  const { formatMessage } = useIntl();
  const [topUpOpen, setTopUpOpen] = useState(false);
  const { read, pay, selectedIds, select } = useUsdcRequestPayment({
    commitment,
    contributors,
    rewardVersion,
  });
  if (!read.terms) return null;
  const { leg, safe } = read.terms;
  const reward = read.reward;
  return (
    <>
      <CommitmentUsdcShares
        shares={reward?.shares ?? []}
        owed={pay.owed}
        symbol={leg.symbol}
        decimals={leg.decimals}
        payerAvailable={pay.payer !== null}
        safe={safe}
        beneficiarySafeMissing={false}
        splitFixed={reward ? true : null}
        payment={pay.payment}
        paymentReading={pay.paymentReading}
        paymentReadFailed={pay.paymentReadFailed}
        viewer={pay.account}
        isOnline={isOnline}
        readFailed={read.readFailed || (reward?.remaining === null && !reward.needsReconciliation)}
        isPaying={pay.isPaying}
        independent={{
          summary: {
            amount: leg.amount,
            chainId: leg.chainId,
            remaining: reward?.remaining,
            needsReconciliation: reward?.needsReconciliation,
          },
          selection: {
            ids: selectedIds,
            change: select,
            disabled: pay.isPaying || !isOnline || pay.readFailed,
          },
        }}
        onPay={async (intent) => toastRewardPayOutcome(await pay.payOwed(intent), formatMessage)}
        onSync={async () => toastRewardSyncOutcome(await pay.syncSigners(), formatMessage)}
        onRecheck={() => {
          void read.refetch();
          if (pay.owed.length) pay.recheckPayment();
        }}
        onTopUp={reward && safe && commitment.payerGarden ? () => setTopUpOpen(true) : undefined}
      />
      {topUpOpen && commitment.payerGarden ? (
        <RewardSafeTopUpModal
          open={topUpOpen}
          onOpenChange={setTopUpOpen}
          chainId={leg.chainId}
          garden={commitment.payerGarden}
        />
      ) : null}
    </>
  );
}
