import {
  ccipExplorerUrl,
  type SettlementDisbursementView,
} from "@green-goods/shared/modules/commitment-pooling/settlement-workflow";
import { getBlockExplorer } from "@green-goods/shared/utils/blockchain/chain-registry";
import type { IntlShape } from "react-intl";

type Message = { id: string; defaultMessage: string };

/** Celo's reasons for not paying a command, in the executor's `FailureCode` order. */
const FAILURE_REASONS: Record<number, Message> = {
  1: {
    id: "hub.garden.pool.settlement.failure.route-unavailable",
    defaultMessage: "the paying garden's Celo route isn't active",
  },
  2: {
    id: "hub.garden.pool.settlement.failure.invalid-recipient",
    defaultMessage: "Celo didn't accept the recipient",
  },
  3: {
    id: "hub.garden.pool.settlement.failure.batch-size",
    defaultMessage: "the batch was larger than Celo takes",
  },
  4: {
    id: "hub.garden.pool.settlement.failure.transfer-cap",
    defaultMessage: "the amount is over the Safe's per-transfer cap",
  },
  5: {
    id: "hub.garden.pool.settlement.failure.batch-amount",
    defaultMessage: "the batch total is over Celo's batch cap",
  },
  6: {
    id: "hub.garden.pool.settlement.failure.period-cap",
    defaultMessage: "the Safe's allowance for this period was used up",
  },
  7: {
    id: "hub.garden.pool.settlement.failure.route-rejected",
    defaultMessage: "the Safe's spending rules rejected the transfer",
  },
  8: {
    id: "hub.garden.pool.settlement.failure.route-reverted",
    defaultMessage: "the Safe's transfer reverted",
  },
  9: {
    id: "hub.garden.pool.settlement.failure.receiver-pays-fee",
    defaultMessage: "the token would have charged the recipient a fee",
  },
  10: {
    id: "hub.garden.pool.settlement.failure.fee-quote",
    defaultMessage: "the token's fee was over Celo's fee policy",
  },
  11: {
    id: "hub.garden.pool.settlement.failure.balance-delta",
    defaultMessage: "the balances didn't move by the amount sent",
  },
};

function failureReason(code: number | null, intl: IntlShape): string {
  const message = code === null ? undefined : FAILURE_REASONS[code];
  return intl.formatMessage(
    message ?? {
      id: "hub.garden.pool.settlement.failure.unknown",
      defaultMessage: "the reason isn't one this panel knows",
    }
  );
}

/**
 * One plain sentence on where a payout stands and what, if anything, to do. An index or an answer
 * that hasn't arrived yet is said as waiting, never as failure (PRD-1648).
 */
export function deliveryDetail(view: SettlementDisbursementView, intl: IntlShape): string | null {
  const { formatMessage } = intl;
  switch (view.display) {
    case "in-transit":
      return formatMessage({
        id: "hub.garden.pool.settlement.detail.in-transit",
        defaultMessage:
          "On its way to Celo. Delivery and the confirmation back usually take about 40 minutes.",
      });
    case "executed-confirming":
      return formatMessage({
        id: "hub.garden.pool.settlement.detail.executed-confirming",
        defaultMessage:
          "Celo paid this. The confirmation is on its way back to Arbitrum, so there is nothing to do.",
      });
    case "refused-confirming":
      return formatMessage({
        id: "hub.garden.pool.settlement.detail.refused-confirming",
        defaultMessage:
          "Celo didn't pay this, so nothing was paid. Once the answer reaches Arbitrum, its reason shows here and it can be sent again.",
      });
    case "delivery-delayed":
      return formatMessage({
        id: "hub.garden.pool.settlement.detail.delivery-delayed",
        defaultMessage:
          "Celo has no record of this yet. It can still arrive, so nothing has failed. Check the CCIP message for where it is.",
      });
    case "status-unknown":
      return formatMessage({
        id: "hub.garden.pool.settlement.detail.status-unknown",
        defaultMessage:
          "This was sent, but Celo's side couldn't be read right now. The status updates on its own.",
      });
    case "failed":
      return formatMessage(
        {
          id: "hub.garden.pool.settlement.detail.failed",
          defaultMessage:
            "Celo didn't pay this: {reason}. Nothing was paid. Requeue starts a new attempt once the cause is fixed.",
        },
        { reason: failureReason(view.disbursement.failureCode, intl) }
      );
    // Says nothing about payment: a payout closed without Celo's answer may have been paid there.
    case "cancelled":
      return formatMessage({
        id: "hub.garden.pool.settlement.detail.cancelled",
        defaultMessage: "Canceled for good. It can't be requeued or sent.",
      });
    default:
      return null;
  }
}

/**
 * Why Resend shows, in the steward's terms: Celo has had no record of the payout for longer than
 * delivery takes, and the same command can't pay twice.
 */
export function resendNote(view: SettlementDisbursementView, intl: IntlShape): string | null {
  if (view.resendReason !== "no-celo-record") return null;
  return intl.formatMessage({
    id: "hub.garden.pool.settlement.resend.safe",
    defaultMessage:
      "Celo still has no record of this payout hours after it was sent. Resending sends the same command, which can't pay twice: Celo ignores a command it has already run. It costs one more cross-chain fee.",
  });
}

export interface DeliveryLink {
  key: "source" | "ccip" | "celo";
  label: string;
  href: string;
}

/**
 * The payout's trail as far as it is known: the Arbitrum transaction that sent it, its CCIP message
 * and the Celo transaction that ran it. A link that isn't known yet is left out; nothing waits on it.
 */
export function deliveryLinks(
  view: SettlementDisbursementView,
  input: { sourceChainId: number; celoChainId: number; sourceTx: `0x${string}` | null },
  intl: IntlShape
): DeliveryLink[] {
  const links: DeliveryLink[] = [];
  if (input.sourceTx) {
    links.push({
      key: "source",
      label: intl.formatMessage({
        id: "hub.garden.pool.settlement.link.source",
        defaultMessage: "Arbitrum transaction",
      }),
      href: `${getBlockExplorer(input.sourceChainId)}/tx/${input.sourceTx}`,
    });
  }
  const messageId = view.disbursement.commandMessageId;
  if (messageId && view.disbursement.state !== "QUEUED") {
    links.push({
      key: "ccip",
      label: intl.formatMessage({
        id: "hub.garden.pool.settlement.link.ccip",
        defaultMessage: "CCIP message",
      }),
      href: ccipExplorerUrl(messageId),
    });
  }
  if (view.celo?.txHash) {
    links.push({
      key: "celo",
      label: intl.formatMessage({
        id: "hub.garden.pool.settlement.link.celo",
        defaultMessage: "Celo transaction",
      }),
      href: `${getBlockExplorer(input.celoChainId)}/tx/${view.celo.txHash}`,
    });
  }
  return links;
}
