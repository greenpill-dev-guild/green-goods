import type {
  PoolFundingSnapshot,
  PoolFundingState,
  SettlementUnavailableReason,
} from "@green-goods/shared/modules/commitment-pooling/pool-funding";
import type { Address } from "@green-goods/shared/types/domain";
import { formatTokenAmount } from "@green-goods/shared/utils/blockchain/vaults";
import type { IntlShape } from "react-intl";

export function formatGdollar(value: bigint | null, locale: string, detailed = false): string {
  return value === null
    ? "—"
    : `${formatTokenAmount(value, 18, detailed ? 18 : 2, locale, true)} G$`;
}

/**
 * The one reason the rail names when funding or settlement is unavailable:
 * the first funding reason, because settlement cannot run without funding,
 * then the first settlement reason. Null when nothing is in the way.
 */
export function primaryUnavailableReason(
  snapshot: Pick<PoolFundingSnapshot, "fundingUnavailableReasons" | "settlementUnavailableReasons">
): SettlementUnavailableReason | null {
  return snapshot.fundingUnavailableReasons[0] ?? snapshot.settlementUnavailableReasons[0] ?? null;
}

/** A cached snapshot remains visible, but cannot attest current readiness after a failed read. */
export function fundingReadIssueMessage(
  funding: { isError: boolean; hasStaleBalance: boolean },
  intl: IntlShape
): string | null {
  if (funding.isError) {
    return intl.formatMessage({
      id: "hub.garden.pool.funding.refreshFailed",
      defaultMessage: "The latest funding read failed. Refresh to check current availability.",
    });
  }
  if (funding.hasStaleBalance) {
    return intl.formatMessage({
      id: "hub.garden.pool.funding.balanceStale",
      defaultMessage: "The balance read is out of date. Refresh to check current availability.",
    });
  }
  return null;
}

export function shortAddress(address: Address): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function fundingStateVariant(
  state: PoolFundingState
): "success" | "warning" | "error" | "neutral" {
  if (state === "healthy" || state === "no-demand") return "success";
  if (state === "low") return "warning";
  if (state === "insufficient") return "error";
  return "neutral";
}

export function fundingStateMessage(state: PoolFundingState, intl: IntlShape): string {
  const messages: Record<PoolFundingState, { id: string; defaultMessage: string }> = {
    unavailable: {
      id: "hub.garden.pool.funding.state.unavailable",
      defaultMessage: "Funding unavailable",
    },
    insufficient: {
      id: "hub.garden.pool.funding.state.insufficient",
      defaultMessage: "Insufficient",
    },
    low: { id: "hub.garden.pool.funding.state.low", defaultMessage: "Low balance" },
    healthy: { id: "hub.garden.pool.funding.state.healthy", defaultMessage: "Healthy" },
    "no-demand": {
      id: "hub.garden.pool.funding.state.noDemand",
      defaultMessage: "No current demand",
    },
  };
  return intl.formatMessage(messages[state]);
}

export function readinessReasonMessage(
  reason: SettlementUnavailableReason,
  intl: IntlShape
): string {
  return intl.formatMessage(readinessReasonDescriptor(reason));
}

/** The words for a settlement readiness reason, wherever a view names one. */
export function readinessReasonDescriptor(reason: SettlementUnavailableReason): {
  id: string;
  defaultMessage: string;
} {
  const messages: Record<SettlementUnavailableReason, { id: string; defaultMessage: string }> = {
    missing_account: {
      id: "hub.garden.pool.funding.reason.missingAccount",
      defaultMessage: "No settlement Safe is configured.",
    },
    inactive_account: {
      id: "hub.garden.pool.funding.reason.inactiveAccount",
      defaultMessage: "The settlement account is inactive.",
    },
    missing_route: {
      id: "hub.garden.pool.funding.reason.missingRoute",
      defaultMessage: "No Celo settlement route is configured.",
    },
    inactive_route: {
      id: "hub.garden.pool.funding.reason.inactiveRoute",
      defaultMessage: "The Celo settlement route is inactive.",
    },
    route_mismatch: {
      id: "hub.garden.pool.funding.reason.routeMismatch",
      defaultMessage: "The indexed account and live Celo route do not agree.",
    },
    balance_unreadable: {
      id: "hub.garden.pool.funding.reason.balanceUnreadable",
      defaultMessage: "The current G$ balance could not be read.",
    },
    ledger_unavailable: {
      id: "hub.garden.pool.funding.reason.ledgerUnavailable",
      defaultMessage: "Settlement obligations could not be read.",
    },
    ledger_stale: {
      id: "hub.garden.pool.funding.reason.ledgerStale",
      defaultMessage: "Settlement obligations are too stale to calculate availability.",
    },
    ledger_inconsistent: {
      id: "hub.garden.pool.funding.reason.ledgerInconsistent",
      defaultMessage: "Settlement records are inconsistent and need review.",
    },
    fee_policy_unavailable: {
      id: "hub.garden.pool.funding.reason.feePolicyUnavailable",
      defaultMessage: "The sender-paid fee policy could not be read.",
    },
    source_paused: {
      id: "hub.garden.pool.funding.reason.sourcePaused",
      defaultMessage: "Settlement is paused on Arbitrum.",
    },
    command_reserve_low: {
      id: "hub.garden.pool.funding.reason.commandReserveLow",
      defaultMessage:
        "Green Goods' reserve for cross-chain fees is too low to send a payout. Ask the Green Goods team to top it up.",
    },
    executor_paused: {
      id: "hub.garden.pool.funding.reason.executorPaused",
      defaultMessage: "The Celo settlement executor is paused.",
    },
    token_paused: {
      id: "hub.garden.pool.funding.reason.tokenPaused",
      defaultMessage: "The G$ token is paused.",
    },
    source_unreadable: {
      id: "hub.garden.pool.funding.reason.sourceUnreadable",
      defaultMessage: "The Arbitrum settlement status could not be read.",
    },
    executor_unreadable: {
      id: "hub.garden.pool.funding.reason.executorUnreadable",
      defaultMessage: "The Celo executor status could not be read.",
    },
    token_unreadable: {
      id: "hub.garden.pool.funding.reason.tokenUnreadable",
      defaultMessage: "The G$ token status could not be read.",
    },
    fee_quote_unavailable: {
      id: "hub.garden.pool.funding.reason.feeQuoteUnavailable",
      defaultMessage: "One or more current G$ fee quotes could not be read.",
    },
    receiver_paid_fee: {
      id: "hub.garden.pool.funding.reason.receiverPaidFee",
      defaultMessage: "A recipient-paid G$ fee is not supported.",
    },
    fee_policy_breach: {
      id: "hub.garden.pool.funding.reason.feePolicyBreach",
      defaultMessage: "A current G$ fee quote exceeds the settlement policy.",
    },
    allowance_unreadable: {
      id: "hub.garden.pool.funding.reason.allowanceUnreadable",
      defaultMessage: "The Safe allowance could not be read.",
    },
    period_unreadable: {
      id: "hub.garden.pool.funding.reason.periodUnreadable",
      defaultMessage: "The settlement-period allowance could not be read.",
    },
    caps_unreadable: {
      id: "hub.garden.pool.funding.reason.capsUnreadable",
      defaultMessage: "The live settlement caps could not be read.",
    },
    roles_allowance_exhausted: {
      id: "hub.garden.pool.funding.reason.rolesAllowanceExhausted",
      defaultMessage: "The Safe allowance is exhausted.",
    },
    roles_allowance_insufficient: {
      id: "hub.garden.pool.funding.reason.rolesAllowanceInsufficient",
      defaultMessage: "The Safe allowance is below a pending settlement command.",
    },
    period_allowance_exhausted: {
      id: "hub.garden.pool.funding.reason.periodAllowanceExhausted",
      defaultMessage: "The settlement-period allowance is exhausted.",
    },
    period_allowance_insufficient: {
      id: "hub.garden.pool.funding.reason.periodAllowanceInsufficient",
      defaultMessage: "The remaining period allowance is below a pending settlement command.",
    },
    transfer_cap_exceeded: {
      id: "hub.garden.pool.funding.reason.transferCapExceeded",
      defaultMessage: "An obligation exceeds the per-transfer cap.",
    },
    batch_cap_exceeded: {
      id: "hub.garden.pool.funding.reason.batchCapExceeded",
      defaultMessage: "A settlement batch exceeds the batch cap.",
    },
    batch_size_exceeded: {
      id: "hub.garden.pool.funding.reason.batchSizeExceeded",
      defaultMessage: "A settlement batch exceeds the live batch-size limit.",
    },
    insufficient_authorized_balance: {
      id: "hub.garden.pool.funding.reason.insufficientAuthorizedBalance",
      defaultMessage: "The Safe balance cannot cover its authorized settlement obligations.",
    },
    acknowledgment_reserve_low: {
      id: "hub.garden.pool.funding.reason.acknowledgmentReserveLow",
      defaultMessage: "The Celo acknowledgment reserve needs replenishment.",
    },
    acknowledgment_reserve_unreadable: {
      id: "hub.garden.pool.funding.reason.acknowledgmentReserveUnreadable",
      defaultMessage: "The Celo acknowledgment reserve status could not be read.",
    },
  };
  return messages[reason];
}
