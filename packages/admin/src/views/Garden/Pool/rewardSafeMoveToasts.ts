/**
 * What the Hub tells a steward once their step towards moving a retired reward Safe's USDC to the
 * garden's current Safe ends: the signer update that comes first, their approval, or the move.
 */
import type { RewardSafeSweepOutcome } from "@green-goods/shared/commitment-pooling";
import { toastService } from "@green-goods/shared/components/Toast/toast.service";
import type { IntlShape } from "react-intl";
import { toastRewardSyncOutcome } from "./CommitmentDialog/usdcShareToasts";
import { formatUsdcAmount } from "./rewardSafeTopUpPresentation";

/** Tells the steward how their move ended. A declined signature needs no word. */
export function toastRewardSafeMoveOutcome(
  outcome: RewardSafeSweepOutcome,
  context: { formatMessage: IntlShape["formatMessage"]; locale: string; decimals: number }
) {
  const { formatMessage, locale, decimals } = context;
  if (outcome.status === "moved") {
    toastService.success({
      title: formatMessage({
        id: "hub.garden.pool.rewardSafeMove.toast.moved",
        defaultMessage: "USDC moved to the current Safe",
      }),
      message: `${formatUsdcAmount(outcome.amount, decimals, locale)} USDC`,
    });
  } else if (outcome.status === "unconfirmed") {
    toastService.info({
      title: formatMessage({
        id: "hub.garden.pool.rewardSafeMove.toast.unconfirmed",
        defaultMessage: "Move sent, not confirmed yet",
      }),
      message: formatMessage({
        id: "hub.garden.pool.rewardSafeMove.toast.unconfirmedHint",
        defaultMessage: "The balances update once it lands. Check before moving again.",
      }),
    });
  } else if (outcome.status === "approved" || outcome.status === "awaiting-owners") {
    toastService.info({
      title: formatMessage({
        id: "hub.garden.pool.rewardSafeMove.toast.approved",
        defaultMessage: "You've approved the move",
      }),
      message: formatMessage(
        {
          id: "hub.garden.pool.rewardSafeMove.approvals",
          defaultMessage:
            "{approvals} of {threshold} signers of the earlier Safe have approved this move.",
        },
        { approvals: outcome.approvals, threshold: outcome.threshold }
      ),
    });
  } else if (outcome.status === "signers-pending") {
    toastService.info({
      title: formatMessage({
        id: "hub.garden.pool.safeShares.toast.syncUnconfirmed",
        defaultMessage: "Update sent, not confirmed yet",
      }),
      message: formatMessage({
        id: "hub.garden.pool.rewardSafeMove.toast.signersPendingHint",
        defaultMessage: "Press Move again once it lands.",
      }),
    });
  } else if (outcome.status === "signers-not-updated") {
    toastRewardSyncOutcome(outcome.sync, formatMessage);
  } else if (outcome.status === "unsponsored") {
    toastService.error({
      title: formatMessage({
        id: "hub.garden.pool.safeShares.toast.unsponsored",
        defaultMessage: "Green Goods couldn't cover the network fee for this step",
      }),
      message: formatMessage({
        id: "hub.garden.pool.safeShares.toast.unsponsoredHint",
        defaultMessage:
          "Nothing was sent. Try again later, and tell the Green Goods team if it keeps happening.",
      }),
    });
  } else if (outcome.status === "refused-before-asking" && outcome.refusal === "balance-changed") {
    toastService.info({
      title: formatMessage({
        id: "hub.garden.pool.rewardSafeMove.toast.balanceChanged",
        defaultMessage: "The earlier Safe's balance changed. Check it before moving.",
      }),
    });
  } else if (
    outcome.status === "refused-before-asking" &&
    outcome.refusal === "approvals-changed"
  ) {
    toastService.info({
      title: formatMessage({
        id: "hub.garden.pool.safeShares.toast.approvalsChanged",
        defaultMessage: "The Safe's approvals changed. Check the payment again.",
      }),
    });
  } else if (
    outcome.status === "refused-before-asking" &&
    outcome.refusal === "another-steward-seated"
  ) {
    toastService.info({
      title: formatMessage({
        id: "hub.garden.pool.rewardSafeMove.toast.otherSteward",
        defaultMessage: "Another steward has a seat on the earlier Safe, so they move it",
      }),
    });
  } else if (outcome.status === "refused-before-asking" && outcome.refusal === "not-a-steward") {
    toastService.error({
      title: formatMessage({
        id: "hub.garden.pool.rewardSafeMove.notSteward",
        defaultMessage: "Only a steward of this garden can move USDC out of its earlier Safe.",
      }),
    });
  } else if (outcome.status !== "not-moved" || outcome.miss !== "declined") {
    toastService.error({
      title: formatMessage({
        id: "hub.garden.pool.rewardSafeMove.toast.failed",
        defaultMessage: "The USDC wasn't moved",
      }),
    });
  }
}
