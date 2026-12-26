/**
 * Settlement workflow types
 *
 * The shapes the settlement workflow selectors read and return: the chain
 * plan, its rows and children, the step ladder, the blockers and the one act
 * the module accepts next. Kept apart from the selectors so each module stays
 * within the source-structure ceiling.
 *
 * @module modules/commitment-pooling/settlement-workflow-types
 */

import type { Address } from "../../types/domain";
import type { PoolFundingTransferBlock, PoolFundingTransferRefusal } from "./pool-funding";
import type { IndexedDisbursementState } from "./settlement";
import type { SettlementPayoutKind } from "./settlement-eligibility";

export type SettlementStepId =
  | "pay"
  | "create-plan"
  | "contributor-split"
  | "finalize-plan"
  | "prepare-payout"
  | "dispatch"
  | "acknowledgement";

/**
 * `pending` is the current step while something already in flight decides it: a transaction the
 * wallet is signing or the chain is confirming, a Safe proposal, or the first chain read. Nothing
 * blocks it, so it never reads as blocked.
 */
export type SettlementStepStatus = "done" | "current" | "pending" | "upcoming";

export type SettlementActionBlocker =
  | "wallet-disconnected"
  | "offline"
  | "missing-payer-steward"
  | "missing-operator"
  | "source-paused"
  | "payer-account-inactive"
  | "beneficiary-account-inactive"
  | "gardener-delivery-disabled"
  | "recognition-unready"
  | "chain-read-failed"
  | "funding-unread"
  | "funding-over-limit"
  // What Arbitrum or Celo would refuse apart from the Safe's limits, named as the funding read names it.
  | PoolFundingTransferRefusal;

export type SettlementPlanStatus = "DRAFT" | "PENDING" | "PARTIAL" | "COMPLETE" | "FAILED";

/** `getPayoutPlan` plus `payoutPlanStatus`, as the chain returns them. */
export interface SettlementChainPlan {
  payoutPlanId: bigint;
  payoutKind: SettlementPayoutKind;
  status: SettlementPlanStatus;
  finalized: boolean;
  source: Address | null;
  token: Address | null;
  declaredAmount: bigint;
  gardenRetainedAmount: bigint;
  contributorPayoutTotal: bigint;
  beneficiaryGarden: Address | null;
  beneficiaryRecipient: Address | null;
  beneficiaryAmount: bigint;
  beneficiaryDisbursementId: bigint | null;
  payablePayoutCount: number;
  preparedPayoutCount: number;
  confirmedPayoutCount: number;
  failedPayoutCount: number;
  cancelledPayoutCount: number;
}

/** One frozen contributor row (`contributorPayoutOf`). */
export interface SettlementChainRow {
  contributor: Address;
  recipient: Address;
  amount: bigint;
  recognitionWeightBps: number;
  paymentWeightBps: number;
  disbursementId: bigint | null;
}

/** One child disbursement (`getDisbursement`) with its acknowledgement flag. */
export interface SettlementChainDisbursement {
  disbursementId: bigint;
  kind: string;
  contributor: Address | null;
  recipient: Address;
  amount: bigint;
  state: IndexedDisbursementState;
  batchId: bigint | null;
  attempt: number;
  failureCode: number | null;
  cancelledFromState: "QUEUED" | "FAILED" | null;
  dispatchedAt: number | null;
  acknowledgmentPending: boolean;
  /** The command Celo dedupes on; null until the transfer is dispatched. */
  executionKey: `0x${string}` | null;
  /** The latest CCIP message carrying the command; null until the transfer is dispatched. */
  commandMessageId: `0x${string}` | null;
}

export interface SettlementWorkflowInput {
  kind: SettlementPayoutKind;
  plan: SettlementChainPlan | null;
  rows: readonly SettlementChainRow[];
  disbursements: readonly SettlementChainDisbursement[];
  /** Null while the chain has not answered yet. */
  gardenerDeliveryEnabled: boolean | null;
  sourcePaused: boolean | null;
  payerAccountActive: boolean | null;
  beneficiaryAccountActive: boolean | null;
  /** Null when not checked: the beneficiary shape, or a plan already exists. */
  recognitionReady: boolean | null;
  authority: {
    viewer?: Address;
    isPayerSteward: boolean;
    canDispatchOrRetry: boolean;
    canRequeueOrCancel: boolean;
  };
  isOnline: boolean;
  chainRead: "ready" | "pending" | "failed";
  isActing: boolean;
  /** A Safe proposal for the last act is out: nothing is offered until the chain shows it ran. */
  proposalPending: boolean;
  /** Why the paying Safe can't send this yet (`selectQueuedTransferBlock`). */
  transferBlock: (disbursement: SettlementChainDisbursement) => PoolFundingTransferBlock | null;
  /** Unix seconds; defaults to the wall clock. */
  now?: number;
  /** A dispatch Celo has no record of after this long reads as delayed. */
  delayAfterSeconds?: number;
  /**
   * What Celo's index holds for a command, by execution key: null when it holds nothing yet,
   * undefined when Celo's side couldn't be read.
   */
  celoExecution: (executionKey: `0x${string}`) => SettlementCeloExecution | null | undefined;
  /** Resend is offered only once Celo has had no record of a dispatch for this long. */
  resendAfterSeconds?: number;
  /** The module takes the whole payout as one call (`payCommitments`). */
  payInOneCall?: boolean;
  /**
   * Why the paying Safe can't send what is still to pay, checked before anything is queued.
   * Only read when `payInOneCall` holds.
   */
  paymentBlock?: PoolFundingTransferBlock | null;
}

/** Celo's record of one command, as the index holds it. */
export interface SettlementCeloExecution {
  /** `SUCCESS` when Celo paid, `FAILED` when it refused; the executor's enum as indexed. */
  status: string;
  /** Unix seconds. */
  executedAt: number;
  txHash: `0x${string}` | null;
  acknowledgmentSent: boolean;
}

export type SettlementNextAction =
  | { kind: "pay" }
  | { kind: "create-plan" }
  | { kind: "finalize-plan"; payoutPlanId: bigint }
  | { kind: "prepare-beneficiary"; payoutPlanId: bigint }
  | { kind: "prepare-contributor"; payoutPlanId: bigint; contributor: Address }
  | { kind: "dispatch"; disbursementId: bigint };

export interface SettlementStep {
  id: SettlementStepId;
  status: SettlementStepStatus;
  /** Why the current step cannot be taken yet; empty on done and upcoming steps. */
  blockers: SettlementActionBlocker[];
}

/**
 * Where one payout stands, in the order it moves: queued on Arbitrum, in transit to Celo, run on
 * Celo (paid or refused) with the answer on its way back, then confirmed or failed. An index that
 * hasn't caught up, or an answer that hasn't arrived, never reads as a failure.
 */
export type SettlementDisplayState =
  | "queued"
  | "in-transit"
  | "executed-confirming"
  | "refused-confirming"
  | "delivery-delayed"
  | "status-unknown"
  | "confirmed"
  | "failed"
  | "cancelled"
  | "unknown";

/**
 * Why Resend is or isn't offered for a dispatched payout. `no-celo-record` is the only reason it
 * is: Celo has had no record of the command for longer than delivery takes, and the same command
 * sent again cannot pay twice, because Celo ignores a command it has already run.
 */
export type SettlementResendReason = "no-celo-record" | "in-flight" | "celo-ran" | "celo-unread";

export interface SettlementDisbursementView {
  disbursement: SettlementChainDisbursement;
  display: SettlementDisplayState;
  /** Celo's record of the current command: null when none yet, undefined when unread or undispatched. */
  celo: SettlementCeloExecution | null | undefined;
  /** Set on a dispatched payout only. */
  resendReason: SettlementResendReason | null;
  retryable: boolean;
  actions: { dispatch: boolean; retry: boolean; requeue: boolean; cancel: boolean };
  /**
   * Why a dispatched transfer can't be resent yet, when the reader could otherwise
   * resend it. A queued transfer's dispatch is explained by the dispatch step.
   */
  retryBlocker: SettlementActionBlocker | null;
}

export interface SettlementWorkflow {
  /** A send or a Safe proposal is out, or the first read is running: the current step is pending. */
  inFlight: boolean;
  steps: SettlementStep[];
  currentStep: SettlementStepId | null;
  /** The one call the module accepts next, or null while the current step is blocked. */
  nextAction: SettlementNextAction | null;
  /** The current step's blockers, so a disabled control can say why. */
  blockers: SettlementActionBlocker[];
  disbursements: SettlementDisbursementView[];
  complete: boolean;
}
