import type { Address } from "../../types/domain";
import type { CommandFeeReserve } from "./command-fee-reserve";

export type PoolFundingState = "unavailable" | "insufficient" | "low" | "healthy" | "no-demand";

export type SettlementReadiness = "ready" | "unavailable";

export type PoolFundingUnavailableReason =
  | "missing_account"
  | "inactive_account"
  | "missing_route"
  | "inactive_route"
  | "route_mismatch"
  | "balance_unreadable"
  | "ledger_unavailable"
  | "ledger_stale"
  | "ledger_inconsistent"
  | "fee_policy_unavailable";

export type SettlementUnavailableReason =
  | PoolFundingUnavailableReason
  | "source_paused"
  | "command_reserve_low"
  | "executor_paused"
  | "token_paused"
  | "fee_quote_unavailable"
  | "receiver_paid_fee"
  | "fee_policy_breach"
  | "source_unreadable"
  | "executor_unreadable"
  | "token_unreadable"
  | "allowance_unreadable"
  | "period_unreadable"
  | "caps_unreadable"
  | "roles_allowance_exhausted"
  | "roles_allowance_insufficient"
  | "period_allowance_exhausted"
  | "period_allowance_insufficient"
  | "transfer_cap_exceeded"
  | "batch_cap_exceeded"
  | "batch_size_exceeded"
  | "insufficient_authorized_balance"
  | "acknowledgment_reserve_low"
  | "acknowledgment_reserve_unreadable";

export interface PoolFundingBalanceRead {
  value: bigint;
  blockNumber: bigint;
  blockTimestamp: number;
  readAt: number;
}

export interface PoolFundingFeePolicy {
  maxFeeBps: number;
  maxFeeAmount: bigint;
}

export interface PoolFundingFeeQuote {
  id: string;
  amount: bigint;
  fee: bigint | null;
  senderPays: boolean | null;
  recipient: Address | null;
}

export interface PoolFundingExecution {
  executionKey: `0x${string}`;
  status: string;
  createdAt: number;
  acknowledgmentSent: boolean;
  /** The Celo transaction that ran the command; null when the index row didn't carry it. */
  txHash?: `0x${string}` | null;
}

export type PoolFundingDisbursementState =
  | "UNKNOWN"
  | "QUEUED"
  | "DISPATCHED"
  | "CONFIRMED"
  | "FAILED"
  | "CANCELLED";

export interface PoolFundingDisbursement {
  id: string;
  disbursementId: bigint;
  /**
   * The garden the disbursement is for. On a protocol funding transfer that is
   * the garden receiving it (`queueFunding(garden, …)`), which the recipient
   * account alone does not name.
   */
  garden?: Address | null;
  commitmentId: bigint | null;
  payoutPlanId: bigint | null;
  fundingId: bigint | null;
  batchId?: bigint | null;
  kind: string;
  source: Address;
  recipient: Address;
  amount: bigint;
  state: PoolFundingDisbursementState;
  executionKey: `0x${string}` | null;
  /**
   * Which send of the transfer the index has reached: a requeue starts the next attempt, with
   * its own command. Null when the index row didn't carry it.
   */
  attempt: number | null;
}

export interface PoolFundingPayoutRow {
  id: string;
  amount: bigint;
  recipient: Address;
  disbursementId: bigint | null;
}

export interface PoolFundingPayoutPlan {
  id: string;
  payoutPlanId: bigint;
  commitmentId: bigint;
  finalized: boolean;
  /** Payouts the plan pays, as the module counted them; its rows may be unread when 0 is not. */
  payablePayoutCount: number;
  rows: PoolFundingPayoutRow[];
}

export interface PoolFundingCommitment {
  id: string;
  commitmentId: bigint;
  state: string;
  considerationRail: string | null;
  considerationAmount: bigint | null;
  considerationPaid: boolean;
  consumedFundingId?: bigint | null;
}

export interface PoolFundingDeposit {
  id: string;
  fundingId: bigint;
  commitmentId: bigint | null;
  depositedAmount: bigint;
  state: string;
}

export interface PoolFundingObligationGroup {
  id: string;
  kind: "plan" | "funding" | "standalone" | "expected";
  commitmentId: bigint | null;
  netAmount: bigint;
  feeBuffer: bigint;
  inTransit: boolean;
}

export interface PoolFundingTransit {
  dispatched: bigint;
  executedAwaitingConfirmation: bigint;
  incoming: bigint;
}

export interface ZodiacAllowance {
  refill: bigint;
  maxRefill: bigint;
  period: bigint;
  balance: bigint;
  timestamp: bigint;
}

export interface PoolFundingLimits {
  rolesAllowanceRemaining: bigint | null;
  periodAllowanceRemaining: bigint | null;
  maxTransferAmount: bigint | null;
  maxBatchAmount: bigint | null;
  batchSizeLimit: number | null;
}

/** A limit one new transfer out of a Safe has to fit under. */
export type PoolFundingTransferLimit =
  | "transfer_cap"
  | "period_allowance"
  | "roles_allowance"
  | "balance";

/**
 * What a queued transfer would be refused for apart from the Safe's limits. Arbitrum
 * refuses a send its fee reserve can't pay for; Celo refuses an inactive route, a
 * paused executor or token, or a G$ fee over the executor's fee policy. The unreadable
 * ones say the read can't show one of those. Each keeps the name the Safe's settlement
 * readiness gives it.
 */
export type PoolFundingTransferRefusal = Extract<
  SettlementUnavailableReason,
  | "command_reserve_low"
  | "inactive_route"
  | "executor_paused"
  | "token_paused"
  | "executor_unreadable"
  | "token_unreadable"
  | "fee_policy_unavailable"
  | "fee_policy_breach"
>;

/**
 * Why a transfer can't go yet: something it would be refused for, a limit it is
 * over, or limits nobody could read.
 */
export type PoolFundingTransferBlock =
  | PoolFundingTransferRefusal
  | PoolFundingTransferLimit
  | "limits_unread";

/**
 * The Celo executor a dispatched transfer's command was recorded for, and whether
 * it is paused. A resend goes to that executor, which during a route change's grace
 * window can be the previous one rather than the executor the rest of the read
 * describes. Either is null when it couldn't be read.
 */
export interface PoolFundingCommandExecutor {
  executionKey: `0x${string}`;
  executor: Address | null;
  paused: boolean | null;
}

export interface PoolFundingReadinessInput {
  accountConfigured: boolean;
  accountActive: boolean;
  routeConfigured: boolean;
  routeActive: boolean;
  routeMatches: boolean;
  sourcePaused: boolean | null;
  executorPaused: boolean | null;
  tokenPaused: boolean | null;
}

export interface PoolFundingCalculationInput {
  safe: Address | null;
  routeAddresses?: {
    account: Address | null;
    indexed: Address | null;
    live: Address | null;
  };
  token: Address | null;
  balance: PoolFundingBalanceRead | null;
  ledgerReadAt: number | null;
  ledgerFresh: boolean;
  ledgerAvailable: boolean;
  feePolicy: PoolFundingFeePolicy | null;
  feeQuotes: PoolFundingFeeQuote[];
  commitments: PoolFundingCommitment[];
  payoutPlans: PoolFundingPayoutPlan[];
  fundings: PoolFundingDeposit[];
  disbursements: PoolFundingDisbursement[];
  executions: PoolFundingExecution[];
  readiness: PoolFundingReadinessInput;
  commandExecutors: PoolFundingCommandExecutor[];
  limits: PoolFundingLimits;
  /** What the Arbitrum module can spend sending payouts to Celo; null when it couldn't be read. */
  commandFeeReserve: CommandFeeReserve | null;
  nativeFeeBalance: bigint | null;
  acknowledgmentFeeReserveLow: boolean | null;
}

export interface PoolFundingSnapshot {
  safe: Address | null;
  routeAddresses: {
    account: Address | null;
    indexed: Address | null;
    live: Address | null;
  };
  token: Address | null;
  balance: PoolFundingBalanceRead | null;
  ledgerReadAt: number | null;
  committed: bigint | null;
  expected: bigint | null;
  authorizedFeeBuffer: bigint | null;
  expectedFeeBuffer: bigint | null;
  feeBuffer: bigint | null;
  quotedFees: bigint | null;
  feeQuotes: PoolFundingFeeQuote[];
  /** The Celo executor's fee ceiling, which each sent transfer's own quote has to fit under. */
  feePolicy: PoolFundingFeePolicy | null;
  /**
   * Whether the current Celo executor is paused, as read; null when it couldn't be read.
   * A resend goes to its command's recorded executor instead, in `commandExecutors`.
   */
  executorPaused: boolean | null;
  /** Each dispatched transfer's recorded executor, which is the one a resend goes to. */
  commandExecutors: PoolFundingCommandExecutor[];
  available: bigint | null;
  shortfall: bigint | null;
  suggestedTopUp: bigint | null;
  fundingState: PoolFundingState;
  fundingUnavailableReasons: PoolFundingUnavailableReason[];
  settlementReadiness: SettlementReadiness;
  settlementUnavailableReasons: SettlementUnavailableReason[];
  obligations: PoolFundingObligationGroup[];
  transit: PoolFundingTransit;
  /** Indexed settlement rows touching this Safe, retained for steward operations. */
  disbursements: PoolFundingDisbursement[];
  /** Indexed payout plans this Safe pays, retained to tell which kept promises have nothing left to send. */
  payoutPlans: PoolFundingPayoutPlan[];
  /** Indexed execution outcomes used to distinguish dispatch from acknowledgement pending. */
  executions: PoolFundingExecution[];
  limits: PoolFundingLimits;
  nativeFeeBalance: bigint | null;
}

export {
  calculateEffectiveZodiacAllowance,
  calculateKnownTransferFeeBuffer,
  calculateUnknownSplitFeeBuffer,
} from "./pool-funding-calculations";
export {
  selectBatchTransferBlock,
  selectExceededTransferLimit,
  selectPaymentTransferBlock,
  selectQueuedTransferBlock,
  selectTransferBlock,
  selectTransferLimitsRead,
} from "./pool-funding-readiness";
export { selectPoolFundingSnapshot } from "./pool-funding-selector";
