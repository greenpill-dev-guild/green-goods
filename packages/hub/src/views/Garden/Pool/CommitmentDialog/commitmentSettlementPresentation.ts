import type { Address } from "@green-goods/shared/types/domain";
import type {
  SettlementActionBlocker,
  SettlementDisplayState,
  SettlementEligibilityBlocker,
  SettlementNextAction,
  SettlementPayoutKind,
  SettlementPlanStatus,
  SettlementStep,
  SettlementStepId,
} from "@green-goods/shared/modules/commitment-pooling/settlement-workflow";
import type { IntlShape } from "react-intl";
import { readinessReasonDescriptor } from "../poolFundingPresentation";

type Message = { id: string; defaultMessage: string };

export function payoutKindLabel(kind: SettlementPayoutKind, intl: IntlShape): string {
  return intl.formatMessage(
    kind === "GARDEN_BENEFICIARY"
      ? {
          id: "hub.garden.pool.settlement.kind.beneficiary",
          defaultMessage: "Garden beneficiary payout",
        }
      : {
          id: "hub.garden.pool.settlement.kind.contributor",
          defaultMessage: "Contributor consideration",
        }
  );
}

const STEP_LABELS: Record<SettlementStepId, Message> = {
  pay: {
    id: "hub.garden.pool.settlement.step.pay",
    defaultMessage: "Pay from the garden's Celo Safe",
  },
  "create-plan": {
    id: "hub.garden.pool.settlement.step.create-plan",
    defaultMessage: "Create payout plan",
  },
  "contributor-split": {
    id: "hub.garden.pool.settlement.step.contributor-split",
    defaultMessage: "Contributor split (default from recognition)",
  },
  "finalize-plan": {
    id: "hub.garden.pool.settlement.step.finalize-plan",
    defaultMessage: "Finalize payout plan",
  },
  "prepare-payout": {
    id: "hub.garden.pool.settlement.step.prepare-payout",
    defaultMessage: "Prepare payout",
  },
  dispatch: {
    id: "hub.garden.pool.settlement.step.dispatch",
    defaultMessage: "Dispatch to Celo",
  },
  acknowledgement: {
    id: "hub.garden.pool.settlement.step.acknowledgement",
    defaultMessage: "Celo acknowledgment",
  },
};

export function stepLabel(id: SettlementStepId, intl: IntlShape): string {
  return intl.formatMessage(STEP_LABELS[id]);
}

export type StepChip = { label: string; variant: "success" | "warning" | "info" | "neutral" };

export function stepChip(step: SettlementStep, intl: IntlShape): StepChip {
  if (step.status === "done") {
    return {
      label: intl.formatMessage({
        id: "hub.garden.pool.settlement.stepStatus.done",
        defaultMessage: "Done",
      }),
      variant: "success",
    };
  }
  // In flight is never blocked: a send confirming, a Safe proposal, Celo's delivery.
  if (step.status === "pending") {
    return {
      label: intl.formatMessage({
        id: "hub.garden.pool.settlement.stepStatus.pending",
        defaultMessage: "Processing",
      }),
      variant: "info",
    };
  }
  if (step.status === "current" && step.blockers.length > 0) {
    return {
      label: intl.formatMessage({
        id: "hub.garden.pool.settlement.stepStatus.blocked",
        defaultMessage: "Blocked",
      }),
      variant: "warning",
    };
  }
  if (step.status === "current") {
    return {
      label: intl.formatMessage({
        id: "hub.garden.pool.settlement.stepStatus.current",
        defaultMessage: "Next",
      }),
      variant: "neutral",
    };
  }
  return {
    label: intl.formatMessage({
      id: "hub.garden.pool.settlement.stepStatus.upcoming",
      defaultMessage: "Later",
    }),
    variant: "neutral",
  };
}

const PLAN_STATUS_LABELS: Record<SettlementPlanStatus, Message> = {
  DRAFT: { id: "hub.garden.pool.settlement.planStatus.DRAFT", defaultMessage: "Draft" },
  PENDING: { id: "hub.garden.pool.settlement.planStatus.PENDING", defaultMessage: "Pending" },
  PARTIAL: { id: "hub.garden.pool.settlement.planStatus.PARTIAL", defaultMessage: "Partial" },
  COMPLETE: {
    id: "hub.garden.pool.settlement.planStatus.COMPLETE",
    defaultMessage: "Complete",
  },
  FAILED: { id: "hub.garden.pool.settlement.planStatus.FAILED", defaultMessage: "Failed" },
};

export function planStatusLabel(status: SettlementPlanStatus, intl: IntlShape): string {
  return intl.formatMessage(PLAN_STATUS_LABELS[status]);
}

const DISPLAY_LABELS: Record<
  SettlementDisplayState,
  Message & { variant: "success" | "warning" | "error" | "info" | "neutral" }
> = {
  queued: {
    id: "hub.garden.pool.settlement.display.queued",
    defaultMessage: "Queued",
    variant: "neutral",
  },
  "in-transit": {
    id: "hub.garden.pool.settlement.display.in-transit",
    defaultMessage: "In transit to Celo",
    variant: "info",
  },
  "executed-confirming": {
    id: "hub.garden.pool.settlement.display.executed-confirming",
    defaultMessage: "Paid on Celo, confirming",
    variant: "info",
  },
  "refused-confirming": {
    id: "hub.garden.pool.settlement.display.refused-confirming",
    defaultMessage: "Not paid on Celo, confirming",
    variant: "warning",
  },
  "delivery-delayed": {
    id: "hub.garden.pool.settlement.display.delivery-delayed",
    defaultMessage: "Taking longer than usual",
    variant: "warning",
  },
  "status-unknown": {
    id: "hub.garden.pool.settlement.display.status-unknown",
    defaultMessage: "Status not read yet",
    variant: "neutral",
  },
  confirmed: {
    id: "hub.garden.pool.settlement.display.confirmed",
    defaultMessage: "Payout confirmed",
    variant: "success",
  },
  failed: {
    id: "hub.garden.pool.settlement.display.failed",
    defaultMessage: "Failed",
    variant: "error",
  },
  cancelled: {
    id: "hub.garden.pool.settlement.display.cancelled",
    defaultMessage: "Canceled",
    variant: "neutral",
  },
  unknown: {
    id: "hub.garden.pool.settlement.display.unknown",
    defaultMessage: "Unknown",
    variant: "neutral",
  },
};

export function displayChip(state: SettlementDisplayState, intl: IntlShape) {
  const { variant, ...message } = DISPLAY_LABELS[state];
  return { label: intl.formatMessage(message), variant };
}

const BLOCKER_MESSAGES: Record<SettlementActionBlocker, Message> = {
  "wallet-disconnected": {
    id: "hub.garden.pool.settlement.blocker.wallet-disconnected",
    defaultMessage: "Connect a wallet to act.",
  },
  offline: {
    id: "hub.garden.pool.settlement.blocker.offline",
    defaultMessage: "Needs a connection. Settlement steps are sent right away, not queued.",
  },
  "missing-payer-steward": {
    id: "hub.garden.pool.settlement.blocker.missing-payer-steward",
    defaultMessage: "Only a steward or owner of the paying garden can run the payout plan.",
  },
  "missing-operator": {
    id: "hub.garden.pool.settlement.blocker.missing-dispatch-authority",
    defaultMessage:
      "Only the settlement owner, the paying garden's stewards or the dispatcher can move disbursements.",
  },
  "source-paused": {
    id: "hub.garden.pool.settlement.blocker.source-paused",
    defaultMessage: "Settlement is paused on Arbitrum.",
  },
  "payer-account-inactive": {
    id: "hub.garden.pool.settlement.blocker.payer-account-inactive",
    defaultMessage: "The paying garden has no active settlement account.",
  },
  "beneficiary-account-inactive": {
    id: "hub.garden.pool.settlement.blocker.beneficiary-account-inactive",
    defaultMessage: "The receiving garden has no active settlement account.",
  },
  "gardener-delivery-disabled": {
    id: "hub.garden.pool.settlement.blocker.gardener-delivery-disabled",
    defaultMessage:
      "Gardener delivery is off. Contributor payouts cannot be prepared until the settlement owner enables it.",
  },
  "recognition-unready": {
    id: "hub.garden.pool.settlement.blocker.recognition-unready",
    defaultMessage: "The module did not accept the recognition vector for this roster.",
  },
  "chain-read-failed": {
    id: "hub.garden.pool.settlement.blocker.chain-read-failed",
    defaultMessage: "The settlement module could not be read.",
  },
  "funding-unread": {
    id: "hub.garden.pool.settlement.blocker.funding-unread",
    defaultMessage:
      "The paying garden's Celo Safe balance and limits haven't been read, so nothing can be dispatched yet.",
  },
  "funding-over-limit": {
    id: "hub.garden.pool.settlement.blocker.funding-over-limit",
    defaultMessage:
      "This is more than the paying garden's Celo Safe can send right now. Add funds or wait for its allowance to reset.",
  },
  // What Arbitrum or Celo would refuse a transfer for, in the words the funding facts use.
  command_reserve_low: readinessReasonDescriptor("command_reserve_low"),
  inactive_route: readinessReasonDescriptor("inactive_route"),
  executor_paused: readinessReasonDescriptor("executor_paused"),
  token_paused: readinessReasonDescriptor("token_paused"),
  executor_unreadable: readinessReasonDescriptor("executor_unreadable"),
  token_unreadable: readinessReasonDescriptor("token_unreadable"),
  fee_policy_unavailable: readinessReasonDescriptor("fee_policy_unavailable"),
  fee_policy_breach: readinessReasonDescriptor("fee_policy_breach"),
};

export function blockerMessage(blocker: SettlementActionBlocker, intl: IntlShape): string {
  return intl.formatMessage(BLOCKER_MESSAGES[blocker]);
}

const ELIGIBILITY_MESSAGES: Record<SettlementEligibilityBlocker, Message> = {
  "pooling-unavailable": {
    id: "hub.garden.pool.settlement.ineligible.pooling-unavailable",
    defaultMessage: "Commitment pooling is not available on this chain.",
  },
  "not-fulfilled": {
    id: "hub.garden.pool.settlement.ineligible.not-fulfilled",
    defaultMessage: "The promise is not kept yet.",
  },
  "no-celo-consideration": {
    id: "hub.garden.pool.settlement.ineligible.no-celo-consideration",
    defaultMessage: "No Celo G$ consideration is declared on this promise.",
  },
  "payer-garden-unknown": {
    id: "hub.garden.pool.settlement.ineligible.payer-garden-unknown",
    defaultMessage: "The paying garden is not set on this promise.",
  },
};

export function eligibilityMessage(blocker: SettlementEligibilityBlocker, intl: IntlShape): string {
  return intl.formatMessage(ELIGIBILITY_MESSAGES[blocker]);
}

export function actionLabel(
  action: SettlementNextAction,
  intl: IntlShape,
  who: (address: Address) => string
): string {
  switch (action.kind) {
    case "pay":
      return intl.formatMessage({
        id: "hub.garden.pool.settlement.act.pay",
        defaultMessage: "Pay…",
      });
    case "create-plan":
      return intl.formatMessage({
        id: "hub.garden.pool.settlement.act.create-plan",
        defaultMessage: "Create Payout Plan…",
      });
    case "finalize-plan":
      return intl.formatMessage({
        id: "hub.garden.pool.settlement.act.finalize-plan",
        defaultMessage: "Finalize Payout Plan…",
      });
    case "prepare-beneficiary":
      return intl.formatMessage({
        id: "hub.garden.pool.settlement.act.prepare-beneficiary",
        defaultMessage: "Prepare Garden Payout…",
      });
    case "prepare-contributor":
      return intl.formatMessage(
        {
          id: "hub.garden.pool.settlement.act.prepare-contributor",
          defaultMessage: "Prepare Payout for {who}…",
        },
        { who: who(action.contributor) }
      );
    case "dispatch":
      return intl.formatMessage({
        id: "hub.garden.pool.settlement.act.dispatch",
        defaultMessage: "Dispatch…",
      });
  }
}

/** The step a review dialog describes, in the imperative the sequence uses. */
export function actionStep(action: SettlementNextAction, intl: IntlShape): string {
  switch (action.kind) {
    case "pay":
      return stepLabel("pay", intl);
    case "create-plan":
      return stepLabel("create-plan", intl);
    case "finalize-plan":
      return stepLabel("finalize-plan", intl);
    case "prepare-beneficiary":
    case "prepare-contributor":
      return stepLabel("prepare-payout", intl);
    case "dispatch":
      return stepLabel("dispatch", intl);
  }
}
