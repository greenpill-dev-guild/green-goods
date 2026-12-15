/**
 * Settlement payments
 *
 * A kept commitment's G$ payout as one steward call: `payCommitments` on the
 * settlement module creates the payout plan with the recognition default (or
 * the steward's split), finalizes it, prepares every payable payout and
 * dispatches them, grouping payouts into one CCIP message where the module's
 * batch limit allows (PRD-1647). The call is atomic and resumable: if anything
 * can't be paid nothing changes, and a payout already sent is never sent again.
 *
 * Until the module is upgraded to take that call, `readSettlementPaymentsSupport`
 * says so and the Hub keeps the step-by-step sequence.
 *
 * @module modules/commitment-pooling/settlement-payments
 */

import { estimateGas, getGasPrice, simulateContract } from "@wagmi/core";
import { BaseError, ContractFunctionRevertedError, encodeFunctionData, type Hex } from "viem";
import { getWagmiConfig } from "../../config/wallet-config";
import type { Address } from "../../types/domain";
import { SettlementModuleABI } from "../../utils/blockchain/contract-abis/settlement-module";
import { getNetworkContracts } from "../../utils/blockchain/contracts";
import { greenGoodsIndexer, type GraphQLReader } from "../data/graphql-client";
import type { BatchRail } from "../transactions/batch-enablement";
import type { BatchBudget } from "../transactions/batch-types";
import type { TransactionSender } from "../transactions/types";
import { queryRows } from "./data-core";
import {
  type PoolFundingSnapshot,
  type PoolFundingTransferBlock,
  selectPaymentTransferBlock,
  selectQueuedTransferBlock,
} from "./pool-funding";
import { hashRecognitionSnapshot, type RecognitionEntryInput } from "./settlement";
import type { CommitmentSettlementChainState } from "./data-settlement-chain";
import type { SettlementPayoutKind } from "./settlement-eligibility";
import { isSmartAccountAuthMode } from "../../types/auth";

const ZERO_HASH = `0x${"0".repeat(64)}` as Hex;

/** One kept commitment in a `payCommitments` call, as the module's ABI takes it. */
export interface CommitmentPaymentInput {
  commitmentId: bigint;
  /** Read only when the commitment has no payout plan yet. */
  recognitionEntries: readonly { contributor: Address; recognitionWeightBps: number }[];
  recognitionSnapshotHash: Hex;
  /** Empty keeps the recorded split; otherwise it replaces it before finalization. */
  payouts: readonly { contributor: Address; amount: bigint }[];
  gardenRetainedAmount: bigint;
  reasonCID: string;
}

/**
 * The payment for one commitment with the recognition-weighted default split, the shape a steward
 * pays without editing anything. A beneficiary plan carries no recognition vector.
 */
export function buildCommitmentPayment(input: {
  chainId: number;
  commitmentId: bigint;
  kind: SettlementPayoutKind;
  recognitionEntries: readonly RecognitionEntryInput[];
}): CommitmentPaymentInput {
  const beneficiary = input.kind === "GARDEN_BENEFICIARY";
  const entries = beneficiary ? [] : [...input.recognitionEntries];
  return {
    commitmentId: input.commitmentId,
    recognitionEntries: entries,
    recognitionSnapshotHash: beneficiary
      ? ZERO_HASH
      : hashRecognitionSnapshot({
          chainId: input.chainId,
          commitmentId: input.commitmentId,
          entries,
        }),
    payouts: [],
    gardenRetainedAmount: 0n,
    reasonCID: "",
  };
}

/** One payout a Pay would send, for its review and the paying Safe's limits. */
export interface PaymentLine {
  /** Null when the recipient isn't known before the plan exists. */
  recipient: Address | null;
  amount: bigint;
  /** The transfer the module already queued for this payout; null while none is prepared. */
  queued: { disbursementId: bigint; attempt: number } | null;
}

/**
 * What a Pay would send now, one line per payout. Before a plan exists the recognition weights
 * split the declared amount, as the module will; a payout already sent or batched is left out.
 */
export function selectPaymentLines(input: {
  chain: CommitmentSettlementChainState | null;
  kind: SettlementPayoutKind | null;
  declaredAmount: bigint | null;
  recognitionEntries: readonly RecognitionEntryInput[];
}): PaymentLine[] {
  const { chain, kind } = input;
  const plan = chain?.plan ?? null;
  const childOf = (disbursementId: bigint) =>
    chain?.disbursements.find((row) => row.disbursementId === disbursementId);
  const unsent = (disbursementId: bigint | null) => {
    if (!disbursementId) return true;
    const child = childOf(disbursementId);
    return child?.state === "QUEUED" && !child.batchId;
  };
  const queuedOf = (disbursementId: bigint | null): PaymentLine["queued"] => {
    const child = disbursementId ? childOf(disbursementId) : undefined;
    return child ? { disbursementId: child.disbursementId, attempt: child.attempt } : null;
  };
  if (plan) {
    if (kind === "GARDEN_BENEFICIARY") {
      return plan.beneficiaryAmount > 0n && unsent(plan.beneficiaryDisbursementId)
        ? [
            {
              recipient: plan.beneficiaryRecipient,
              amount: plan.beneficiaryAmount,
              queued: queuedOf(plan.beneficiaryDisbursementId),
            },
          ]
        : [];
    }
    return (chain?.rows ?? [])
      .filter((row) => row.amount > 0n && unsent(row.disbursementId))
      .map((row) => ({
        recipient: row.recipient,
        amount: row.amount,
        queued: queuedOf(row.disbursementId),
      }));
  }
  const declared = input.declaredAmount ?? 0n;
  if (declared === 0n) return [];
  if (kind === "GARDEN_BENEFICIARY") {
    return [
      { recipient: chain?.beneficiaryAccount?.account ?? null, amount: declared, queued: null },
    ];
  }
  return input.recognitionEntries
    .map((entry) => ({
      recipient: entry.contributor,
      amount: (declared * BigInt(entry.recognitionWeightBps)) / 10_000n,
      queued: null,
    }))
    .filter((line) => line.amount > 0n);
}

/**
 * What paying these payouts draws from the paying Safe: each amount, and the sender-paid G$ fees
 * Celo quoted for the ones already queued. A payout not prepared yet has no quote.
 */
export function selectPaymentDraw(
  funding: Parameters<typeof selectQueuedTransferBlock>[0],
  lines: readonly PaymentLine[]
): { amounts: bigint[]; fee: bigint } {
  const { snapshot } = funding;
  let fee = 0n;
  for (const line of lines) {
    const queued = line.queued;
    if (!queued || !snapshot) continue;
    const row = snapshot.disbursements.find(
      (entry) => entry.disbursementId === queued.disbursementId
    );
    fee += (row && snapshot.feeQuotes.find((entry) => entry.id === row.id)?.fee) ?? 0n;
  }
  return { amounts: lines.map((line) => line.amount), fee };
}

/**
 * Why the paying Safe can't send these payouts as one payment yet; null when a whole read fits. A
 * queued payout is checked as a dispatch checks it, fee policy included; all of them, with earlier
 * calls of a run and what was dispatched but not yet run on Celo, count against the Safe's limits.
 */
export function selectPaymentFundingBlock(
  funding: Parameters<typeof selectQueuedTransferBlock>[0] & {
    snapshot: Partial<Pick<PoolFundingSnapshot, "transit">> | null;
  },
  lines: readonly PaymentLine[],
  earlier: readonly ReturnType<typeof selectPaymentDraw>[] = []
): PoolFundingTransferBlock | null {
  for (const line of lines) {
    if (!line.queued) continue;
    const block = selectQueuedTransferBlock(funding, {
      disbursementId: line.queued.disbursementId,
      amount: line.amount,
      state: "QUEUED",
      attempt: line.queued.attempt,
      batchId: null,
    });
    if (block) return block;
  }
  const draws = [...earlier, selectPaymentDraw(funding, lines)];
  return selectPaymentTransferBlock(
    funding,
    draws.flatMap((draw) => draw.amounts),
    draws.reduce((sum, draw) => sum + draw.fee, 0n),
    funding.snapshot?.transit?.dispatched ?? 0n
  );
}

/**
 * What the steward's wallet would pay in Arbitrum gas for this payment, in wei, at the current gas
 * price. A passkey's payment is sponsored, so its caller doesn't ask. Throws when the chain would
 * refuse the call, which the review says instead of a fee.
 */
export async function estimatePaymentNetworkFee(input: {
  chainId: number;
  account: Address;
  payments: readonly CommitmentPaymentInput[];
}): Promise<bigint> {
  const config = getWagmiConfig();
  const [gas, gasPrice] = await Promise.all([
    estimateGas(config, {
      to: getNetworkContracts(input.chainId).settlementModule,
      data: encodeFunctionData({
        abi: SettlementModuleABI,
        functionName: "payCommitments",
        args: [input.payments],
      }),
      account: input.account,
      chainId: input.chainId,
    }),
    getGasPrice(config, { chainId: input.chainId }),
  ]);
  return BigInt(gas) * BigInt(gasPrice);
}

/**
 * How many payouts one call carries, counted across its promises: each payout is prepared and
 * dispatched inside the call, so gas grows with payouts, not promises. Sized from the 2 December
 * 2026 Arbitrum receipts: the four steps of one payout used 2.17M gas, and the one call composes
 * them for about a fifth less. A passkey's call also has to fit the bundler's 16M gas per
 * UserOperation with its own overhead; a wallet's fits Arbitrum's 32M per transaction with room
 * to spare. A promise with more payouts than this goes step by step. The first live payment run
 * confirms both before they are raised.
 */
export const SETTLEMENT_PAYOUTS_PER_CALL: Record<BatchRail, number> = {
  passkey: 5,
  wallet: 10,
};

/**
 * A passkey's ceilings for one sponsored payment call, on the chains they were sized for: one
 * call of up to five payouts, about 9M gas with the UserOperation's overhead. A wallet sends the
 * one call directly, since the contract does the batching, and sets its own limits in its prompt.
 */
const SETTLEMENT_PAYMENT_BUDGETS: Partial<Record<number, Partial<Record<BatchRail, BatchBudget>>>> =
  {
    42161: {
      passkey: {
        maxCalls: 1,
        maxCalldataBytes: 24_576,
        maxGas: "12000000",
        maxFeePerGas: "1000000000",
        maxFee: "3000000000000000",
        sponsorship: "required",
      },
    },
  };

export function settlementPaymentsBudget(rail: BatchRail, chainId: number): BatchBudget | null {
  return SETTLEMENT_PAYMENT_BUDGETS[chainId]?.[rail] ?? null;
}

/**
 * The ceilings a payment goes out under as a sponsored passkey batch, or null when it goes as a
 * plain call. A passkey answers from the enablement list itself; a wallet sends the one call
 * directly, since the contract already does the batching. Asking never prompts anyone.
 */
export async function settlementPaymentsSendBudget(
  sender: TransactionSender | null,
  chainId: number
): Promise<BatchBudget | null> {
  if (
    !isSmartAccountAuthMode(sender?.authMode) ||
    !sender?.sendAtomicBatch ||
    !sender.canSendAtomicBatch
  ) {
    return null;
  }
  const budget = settlementPaymentsBudget("passkey", chainId);
  if (!budget) return null;
  const able = await sender.canSendAtomicBatch(chainId, "settlement-payouts").catch(() => false);
  return able ? budget : null;
}

export type SettlementPaymentsSupport = "supported" | "unsupported";

/**
 * Whether the deployed module takes `payCommitments`. An empty list is the probe: the upgraded
 * module refuses it by name (`NoCommitmentPayments`) before anything else, while the module before
 * the upgrade has no such function and reverts without data. Any other failure is thrown, so a
 * caller that can't tell keeps the step-by-step sequence.
 */
export async function readSettlementPaymentsSupport(
  chainId: number
): Promise<SettlementPaymentsSupport> {
  try {
    await simulateContract(getWagmiConfig(), {
      address: getNetworkContracts(chainId).settlementModule,
      abi: SettlementModuleABI,
      functionName: "payCommitments",
      args: [[]],
      chainId,
    });
  } catch (error) {
    const revert =
      error instanceof BaseError
        ? error.walk((cause) => cause instanceof ContractFunctionRevertedError)
        : null;
    if (revert instanceof ContractFunctionRevertedError) {
      return revert.data?.errorName === "NoCommitmentPayments" ? "supported" : "unsupported";
    }
    throw error;
  }
  // An empty list can't succeed on either module; a probe that does is not one to trust.
  throw new Error("The settlement module accepted an empty payment list");
}

/** The Arbitrum transaction that sent one CCIP message, from the index. */
export interface SettlementMessageTx {
  messageId: Hex;
  txHash: Hex;
  /** The CCIP fee the module's reserve paid, in wei; null when the index row didn't carry it. */
  fee: bigint | null;
}

/** The sending transactions of these CCIP messages, as far as the index has caught up. */
export async function readSettlementMessageTxs(
  chainId: number,
  messageIds: readonly Hex[],
  reader: GraphQLReader = greenGoodsIndexer
): Promise<SettlementMessageTx[]> {
  if (messageIds.length === 0) return [];
  const query = `query SettlementMessageTxs($chainId: Int!, $messageIds: [String!]!) {
    SettlementMessage(where: { chainId: { _eq: $chainId }, messageId: { _in: $messageIds } }) {
      messageId txHash fee
    }
  }`;
  const rows = await queryRows(
    query,
    { chainId, messageIds: messageIds.map((id) => id.toLowerCase()) },
    "SettlementMessage",
    "readSettlementMessageTxs",
    reader
  );
  return rows.flatMap((row) => {
    const messageId = typeof row.messageId === "string" ? row.messageId.toLowerCase() : "";
    const txHash = typeof row.txHash === "string" ? row.txHash.toLowerCase() : "";
    if (!/^0x[0-9a-f]{64}$/.test(messageId) || !/^0x[0-9a-f]{64}$/.test(txHash)) return [];
    const fee = typeof row.fee === "string" || typeof row.fee === "number" ? BigInt(row.fee) : null;
    return [{ messageId: messageId as Hex, txHash: txHash as Hex, fee }];
  });
}
