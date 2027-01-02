/**
 * TransactionSender Abstraction Types
 *
 * Defines the common interface for sending contract transactions
 * across different auth modes (passkey, embedded, wallet).
 *
 * @module modules/transactions/types
 */

import type { Abi, Hex, TypedDataDefinition } from "viem";
import type { Address } from "../../types/domain";
import type { SmartAccountProfileId } from "../auth/account-profile";
import type {
  BatchBudget,
  BatchQuote,
  BatchCapability,
  BatchExecution,
  BatchOperations,
  BatchReference,
  BatchScope,
  BatchSendOptions,
} from "./batch-types";

/** What a caller names when it asks a sender whether it may group its own writes. */
export type AtomicBatchAction =
  | "pool-setup"
  | "commitment-creations"
  | "commitment-confirmations"
  | "commitment-cancellations"
  | "reward-edits"
  | "confirmer-edits"
  | "marketplace-approvals"
  | "proof-and-send"
  | "settlement-payouts";

/** A single contract call to execute */
export interface ContractCall {
  address: Address;
  /**
   * The address this call is for: its balance and fee quote authorize the
   * call, and no other address is asked to sign it. A wallet sender fills in
   * the address connected when the send starts for a call that names none.
   */
  account?: Address;
  abi: Abi;
  functionName: string;
  args: readonly unknown[];
  /** Authoritative execution chain; omitted calls use the primary application account. */
  chainId?: number;
  value?: bigint;
  /**
   * Gas to send over the estimate, in whole percent, for a call whose contract runs best-effort
   * work inside try/catch. An estimate stops at the first limit where the call succeeds, and the
   * call succeeds when that work runs out of gas and is caught, so a bare estimate can drop it.
   * A sender that sets the limit applies it; a wallet's own batch request (EIP-5792) cannot.
   */
  gasHeadroomPercent?: number;
  /** Minimum extra execution gas for this call's best-effort callbacks. */
  gasBuffer?: bigint;
}

export type BroadcastReference =
  | { kind: "transaction"; hash: Hex; chainId?: number; account?: Address }
  | { kind: "user-operation"; hash: Hex; chainId?: number };

export type BroadcastConfirmation =
  | { status: "confirmed"; transactionHash: Hex }
  | { status: "reverted" | "unresolved" };

/** Result of a transaction submission */
export interface TxResult {
  /** A UserOperation/proposal identity is not an execution transaction hash. */
  broadcastReference?: BroadcastReference;
  /** Opaque wallet identifiers have no execution receipt yet. */
  confirmation?: "pending";
  /**
   * What a pending result waits for. `safe-signers`: the wallet answered with a Safe proposal,
   * whose hash is the Safe's own (safeTxHash). It lands only once the Safe's owners approve it and
   * someone runs it, and the transaction that runs it has another hash.
   */
  awaiting?: "safe-signers";
  hash: Hex;
  sponsored: boolean;
}

export interface TransactionSendOptions {
  /** Reviewed budgets are mandatory on the explicit batch boundary, optional for legacy single sends. */
  batchBudget?: BatchBudget;
  assertOwnership?: () => void | Promise<void>;
  /**
   * Called once, immediately before the call can reach the network. A passkey
   * sender calls it after the prompt is approved and signed, with the
   * UserOperation's hash. A wallet approves and broadcasts in one step, so its
   * sender calls it just before asking. A failure before this runs never sent.
   */
  onBeforeBroadcast?: (reference?: BroadcastReference) => Promise<void>;
  onBroadcastReference?: (reference: BroadcastReference) => Promise<void>;
  onBroadcast?: (hash: Hex) => Promise<void>;
  /** Opaque batch identity, checkpointed before any receipt wait. */
  onBatchReference?: (reference: BatchReference) => Promise<void>;
  /**
   * How long to wait for the receipt once the network has the transaction. When
   * it passes, the send rejects with `ReceiptWaitLimitError`: the transaction went
   * out and may still land. The wallet and embedded senders wait 120 seconds
   * (`TX_RECEIPT_TIMEOUT_MS`) for a caller that names no limit: no receipt wait is
   * open-ended (PRD-1551). A passkey send keeps its own 120 second limit; given
   * this option, it ends with the same error when that limit passes, and without
   * it, with viem's timeout as before.
   */
  receiptWaitLimitMs?: number;
  /**
   * A cancellation before the request is issued can reject with `WalletRequestCancelledError`.
   * Stopping an outstanding request instead rejects with `WalletAnswerAbandonedError`. The
   * wallet may still hold the request: an answer that comes later is still
   * reported to `onBroadcastReference` and `onBroadcast`, so a caller that keeps
   * a record of its sends keeps this one too. Only the wallet sender asks a
   * wallet; the other senders ignore it.
   */
  signal?: AbortSignal;
  /**
   * Called when the wallet's answer waits on others rather than the network (`TxResult.awaiting`:
   * a Safe's signers), just before the send returns it as pending. A caller that keeps only the
   * hash learns here that the act has not landed.
   */
  onAwaiting?: (awaiting: NonNullable<TxResult["awaiting"]>) => void;
}

export interface AtomicBatchOptions extends BatchSendOptions {
  /** Called once the wallet has accepted the batch. Its receipt is still pending. */
  onAccepted?: () => Promise<void>;
  /** The batch is proven never to have gone out, whatever the error it rejects with says. */
  onNeverSent?: () => void;
}

/**
 * Unified interface for sending contract transactions.
 *
 * Each auth mode implements this interface with different underlying
 * mechanisms (UserOps, EIP-5792, direct wallet tx).
 */
export interface AccountTypedDataRequest {
  account: Address;
  chainId: number;
  data: TypedDataDefinition;
}

/** Viem permits bigint chain IDs; signing must still match the execution chain exactly. */
export function assertTypedDataChain(request: AccountTypedDataRequest): void {
  const domainChainId = request.data.domain?.chainId;
  if (
    !Number.isSafeInteger(request.chainId) ||
    request.chainId <= 0 ||
    (typeof domainChainId === "bigint"
      ? domainChainId !== BigInt(request.chainId)
      : domainChainId !== request.chainId)
  )
    throw new Error("typed-data-chain-mismatch");
}

export interface TransactionSender {
  batches?: BatchOperations;
  preflightBatch?(calls: readonly ContractCall[], budget: BatchBudget): Promise<BatchQuote>;
  /** Explicit opt-in batching; legacy eligibility and single-call contracts stay separate. */
  getBatchCapability?(scope: BatchScope): Promise<BatchCapability>;
  submitAtomicBatch?(
    calls: readonly ContractCall[],
    options?: BatchSendOptions
  ): Promise<BatchExecution>;
  reconcileBatch?(reference: BatchReference): Promise<BatchExecution>;
  /** Sign an order with the same account and chain as its subsequent transaction. */
  signTypedData?(request: AccountTypedDataRequest, options?: TransactionSendOptions): Promise<Hex>;
  assertOwnership?: (address: Address, chainId: number) => void | Promise<void>;
  /**
   * Refuses, before anything starts, an act this sender cannot sign now: a
   * wallet account whose wallet has not answered (PRD-1499). It asks the person
   * to reconnect, so call it only where a person started the act. Absent where
   * the sender can always sign.
   */
  assertReadyToSign?: () => void;
  /** Whether this sender can sign now, asked of nobody. Absent where it always can. */
  readyToSign?: () => boolean;
  reconcileBroadcast?: (reference: BroadcastReference) => Promise<BroadcastConfirmation>;
  /** Send a single contract call */
  sendContractCall(call: ContractCall, options?: TransactionSendOptions): Promise<TxResult>;

  /**
   * Whether this account can run several calls as one transaction on this chain
   * for `action`. Asking never prompts the person. A wallet answers for itself
   * (EIP-5792 atomic execution); a passkey also needs the action on the
   * enablement list, so no caller's flow changes until its rail is listed.
   */
  canSendAtomicBatch?(chainId: number, action?: AtomicBatchAction): Promise<boolean>;

  /**
   * Several calls, one approval, one transaction: all of them land or none do.
   * Only call it after `canSendAtomicBatch` said yes for the chain. A later
   * call here can rely on an earlier one having run.
   */
  sendAtomicBatch?(calls: ContractCall[], options?: AtomicBatchOptions): Promise<TxResult>;

  /**
   * Set on the sender a bundling sender hands one participant: every participant
   * whose call goes out in the same atomic request, in the order the calls go. A
   * call there lands with every earlier one or not at all, so it may rely on them.
   */
  readonly bundledWith?: readonly string[];

  /** Whether this sender supports gas sponsorship (paymaster) */
  readonly supportsSponsorship: boolean;

  /** Whether this sender supports batching multiple calls */
  readonly supportsBatching: boolean;

  /** The auth mode this sender handles */
  readonly authMode: "passkey" | "embedded" | "wallet";

  /**
   * The Kernel account a smart-account sender signs with, which batch listings are keyed by. An
   * email sign-in reports `authMode` "passkey" like a passkey does, so this, not the session's
   * passkey profile, is what tells the two apart. Null for a wallet or an unknown account.
   */
  readonly accountProfile?: SmartAccountProfileId | null;
}

export class TransactionReplacementError extends Error {
  readonly code: "transaction_cancelled" | "transaction_replaced";

  constructor(reason: "cancelled" | "replaced") {
    super(
      reason === "cancelled" ? "Transaction cancelled" : "Transaction replaced by a different call"
    );
    this.name = "TransactionReplacementError";
    this.code = reason === "cancelled" ? "transaction_cancelled" : "transaction_replaced";
  }
}

/** A receipt proved failure; retry must be an explicit decision. */
export class TransactionRevertedError extends Error {
  constructor(
    readonly hash: Hex,
    message = "Transaction reverted on chain. The action was not recorded."
  ) {
    super(message);
    this.name = "TransactionRevertedError";
  }
}

/**
 * The receipt did not come within the send's limit. The transaction went out and
 * may still land, so this is never a failure: what is on record confirms it later.
 */
export class ReceiptWaitLimitError extends Error {
  /** The transaction still confirming, when the wait was for one; a UserOperation's wait names none. */
  readonly hash?: Hex;

  constructor(
    readonly limitMs: number,
    options?: { cause?: unknown; hash?: Hex }
  ) {
    super(`No receipt within ${limitMs / 1000}s. The transaction may still land.`, options);
    this.name = "ReceiptWaitLimitError";
    if (options?.hash) this.hash = options.hash;
  }
}

const RECEIPT_WAIT_TIMEOUTS: ReadonlySet<string> = new Set([
  "WaitForTransactionReceiptTimeoutError",
  "WaitForUserOperationReceiptTimeoutError",
  "WaitForCallsStatusTimeoutError",
]);

/** Whether a wait for a receipt or a wallet batch's status ran out of its time (viem's timeout). */
export function isReceiptWaitTimeout(error: unknown): boolean {
  return error instanceof Error && RECEIPT_WAIT_TIMEOUTS.has(error.name);
}

/**
 * The limit, when a receipt wait given one ran out of it: viem's own timeout, for
 * a transaction or a UserOperation, becomes `ReceiptWaitLimitError`, naming the
 * transaction when there is one. Any other failure, or a wait with no limit,
 * passes through unchanged.
 */
export function asReceiptWaitLimit(
  error: unknown,
  limitMs: number | undefined,
  hash?: Hex
): unknown {
  return limitMs && isReceiptWaitTimeout(error)
    ? new ReceiptWaitLimitError(limitMs, { cause: error, ...(hash ? { hash } : {}) })
    : error;
}

/** Only the sender knows that no approval request reached the wallet. */
export class WalletRequestCancelledError extends Error {
  constructor() {
    super("User cancelled before requesting wallet approval.");
    this.name = "WalletRequestCancelledError";
  }
}

/** Once asked, the wallet can still answer after the person stops waiting. */
export class WalletAnswerAbandonedError extends Error {
  constructor() {
    super("Stopped waiting for the wallet's answer. The wallet may still hold the request.");
    this.name = "WalletAnswerAbandonedError";
  }
}

/** Submitted without a canonical execution receipt; never announce success or resend automatically. */
export class TransactionConfirmationPendingError extends Error {
  constructor(
    readonly submission?: TxResult,
    options?: ErrorOptions
  ) {
    super("transaction-confirmation-pending", options);
    this.name = "TransactionConfirmationPendingError";
  }
}

/** Identity of a submitted transaction, independent of the active screen. */
export function getTransactionScopeKey(account: Address, chainId: number): string {
  return `${chainId}:${account.toLowerCase()}`;
}
