/**
 * Sending a USDC top-up to a garden's reward Safe on Arbitrum One (PRD-1696)
 *
 * Plain ERC-20 `transfer` from the steward's wallet to the garden's registered reward Safe:
 * no approvals, no new contracts, and destination resolved strictly from the reward-Safe
 * registry. Keeps errors parsed through `parseContractError()` and `formatErrorForToast()`
 * and separates pending/unconfirmed hashes so a steward can check status without sending twice.
 *
 * @module modules/commitment-pooling/reward-safe-top-up
 */

import { type Abi, type Hex, maxUint256 } from "viem";
import type { Address } from "../../types/domain";
import { ERC20_TRANSFER_ABI } from "../../utils/blockchain/abis/erc20";
import {
  formatErrorForToast,
  type ParsedContractError,
  parseContractError,
} from "../../utils/errors/contract-errors";
import {
  classifyTxError,
  isCancelledTxError,
  mayStillLand,
} from "../../utils/errors/tx-error-classifier";
import { wrongWalletNetwork } from "../../utils/errors/wallet-network-refusal";
import { logger } from "../app/logger";
import { WalletChainMismatchError } from "../transactions/chain-guard";
import {
  TransactionReplacementError,
  TransactionRevertedError,
  type TransactionSender,
} from "../transactions/types";
import {
  type RewardSafeTopUpChain,
  type RewardSafeTopUpErrorToast,
  type RewardSafeTopUpOutcome,
  type RewardSafeTopUpStage,
  type RewardSafeTopUpTarget,
  resolveRewardSafeTopUpTarget,
  rewardSafeTxExplorerUrl,
} from "./reward-safe-top-up-read";

export {
  checkRewardSafeTopUpStatus,
  createRewardSafeTopUpChain,
  REWARD_SAFE_TOP_UP_CHAIN_ID,
  type RewardSafeTopUpChain,
  type RewardSafeTopUpCheckOutcome,
  type RewardSafeTopUpOutcome,
  type RewardSafeTopUpStage,
  type RewardSafeTopUpTarget,
  type RewardSafeTopUpUnavailableReason,
  resolveRewardSafeTopUpTarget,
  rewardSafeTxExplorerUrl,
  validateRewardSafeTopUpAmount,
} from "./reward-safe-top-up-read";

type ReplacementReason = "repriced" | "replaced" | "cancelled";

interface ReplacementInfo {
  reason: ReplacementReason | null;
  replacementHash: Hex | null;
  receiptStatus: "success" | "reverted" | null;
}

function asHex(value: unknown): Hex | null {
  return typeof value === "string" && /^0x[0-9a-fA-F]+$/.test(value) ? (value as Hex) : null;
}

function parseReceiptStatus(receipt: unknown): "success" | "reverted" | null {
  if (!receipt || typeof receipt !== "object") return null;
  const status = (receipt as { status?: unknown }).status;
  if (status === "success" || status === 1 || status === 1n || status === "0x1") return "success";
  if (status === "reverted" || status === 0 || status === 0n || status === "0x0") return "reverted";
  return null;
}

function extractReplacementInfo(error: unknown): ReplacementInfo | null {
  let current: unknown = error;
  for (let depth = 0; current && typeof current === "object" && depth < 5; depth++) {
    const candidate = current as {
      name?: unknown;
      code?: unknown;
      reason?: unknown;
      transaction?: { hash?: unknown } | null;
      replacement?: { hash?: unknown } | null;
      transactionReceipt?: { status?: unknown; transactionHash?: unknown } | null;
      receipt?: { status?: unknown; transactionHash?: unknown } | null;
      replacementHash?: unknown;
      cause?: unknown;
    };
    const rawReason = candidate.reason;
    const reason: ReplacementReason | null =
      rawReason === "repriced" || rawReason === "replaced" || rawReason === "cancelled"
        ? rawReason
        : candidate.code === "transaction_cancelled"
          ? "cancelled"
          : candidate.code === "transaction_replaced"
            ? "replaced"
            : null;
    if (
      current instanceof TransactionReplacementError ||
      candidate.name === "TransactionReplacementError" ||
      reason !== null
    ) {
      const receipt = candidate.transactionReceipt ?? candidate.receipt;
      const replacementTx = candidate.transaction ?? candidate.replacement;
      return {
        reason,
        replacementHash:
          asHex(receipt?.transactionHash) ??
          asHex(replacementTx?.hash) ??
          asHex(candidate.replacementHash),
        receiptStatus: parseReceiptStatus(receipt),
      };
    }
    current = candidate.cause;
  }
  return null;
}

function extractHashFromError(error: unknown): Hex | null {
  let current: unknown = error;
  for (let depth = 0; current && typeof current === "object" && depth < 5; depth++) {
    const hash = (current as { hash?: unknown; cause?: unknown }).hash;
    if (typeof hash === "string" && hash.startsWith("0x")) return hash as Hex;
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

function unconfirmedOutcome(
  transactionHash: Hex | null,
  amount: bigint,
  target: RewardSafeTopUpTarget,
  awaiting?: "safe-signers"
): RewardSafeTopUpOutcome {
  return {
    status: "unconfirmed",
    transactionHash,
    explorerUrl: transactionHash ? rewardSafeTxExplorerUrl(transactionHash, target.chainId) : null,
    ...(awaiting ? { awaiting } : {}),
    amount,
    target,
  };
}

function revertedOutcome(
  transactionHash: Hex | null,
  target: RewardSafeTopUpTarget,
  error: unknown
): RewardSafeTopUpOutcome {
  return {
    status: "reverted",
    transactionHash,
    explorerUrl: transactionHash ? rewardSafeTxExplorerUrl(transactionHash, target.chainId) : null,
    ...formatParsedError(error),
  };
}

function formatParsedError(error: unknown): {
  parsedError: ParsedContractError;
  toast: RewardSafeTopUpErrorToast;
} {
  const parsedError = parseContractError(error);
  return { parsedError, toast: formatErrorForToast(parsedError) };
}

/**
 * Sends a plain ERC-20 USDC `transfer` from the steward's wallet to the garden's
 * registered reward Safe on Arbitrum One.
 */
export async function sendRewardSafeTopUp(input: {
  sender: TransactionSender;
  chain: RewardSafeTopUpChain;
  chainId: number;
  garden: Address | null | undefined;
  account: Address;
  amount: bigint;
  /** Connected external wallet's chain ID, when known; rejects wrong network before asking. */
  walletChainId?: number | null;
  onStage?: (stage: RewardSafeTopUpStage) => void;
}): Promise<RewardSafeTopUpOutcome> {
  const resolved = resolveRewardSafeTopUpTarget(input.chainId, input.garden);
  if (resolved.status !== "ready") {
    return { status: "refused", reason: resolved.reason };
  }
  const { target } = resolved;
  if (input.amount <= 0n || input.amount > maxUint256) {
    return { status: "refused", reason: "invalid-amount" };
  }
  if (typeof input.walletChainId === "number" && input.walletChainId !== target.chainId) {
    const mismatch = new WalletChainMismatchError({
      targetChainId: target.chainId,
      walletChainId: input.walletChainId,
    });
    return {
      status: "wrong-network",
      targetChainId: target.chainId,
      walletChainId: input.walletChainId,
      ...formatParsedError(mismatch),
    };
  }

  let walletBalance: bigint;
  try {
    walletBalance = await input.chain.balance(target.token.address, input.account);
  } catch (error) {
    logger.warn("Reward Safe top-up balance preflight failed", {
      error,
      chainId: target.chainId,
    });
    return { status: "refused", reason: "balance-unreadable", ...formatParsedError(error) };
  }
  if (walletBalance < input.amount) {
    return {
      status: "refused",
      reason: "insufficient-balance",
      walletBalance,
      required: input.amount,
    };
  }

  const report = (stage: RewardSafeTopUpStage) => {
    try {
      input.onStage?.(stage);
    } catch {
      // A progress callback never alters or cancels a transfer.
    }
  };

  let crossed = false;
  let broadcastHash: Hex | null = null;
  let awaitingSafeSigners = false;

  try {
    const result = await input.sender.sendContractCall(
      {
        address: target.token.address,
        account: input.account,
        abi: ERC20_TRANSFER_ABI as unknown as Abi,
        functionName: "transfer",
        args: [target.safe, input.amount],
        chainId: target.chainId,
      },
      {
        onBeforeBroadcast: async () => {
          crossed = true;
          report({ status: "waiting-wallet" });
        },
        onBroadcastReference: async (reference) => {
          if (reference.kind !== "transaction") return;
          broadcastHash = reference.hash;
          report({
            status: "pending-tx",
            transactionHash: reference.hash,
            explorerUrl: rewardSafeTxExplorerUrl(reference.hash, target.chainId),
          });
        },
        onBroadcast: async (hash) => {
          broadcastHash = hash;
          report({
            status: "pending-tx",
            transactionHash: hash,
            explorerUrl: rewardSafeTxExplorerUrl(hash, target.chainId),
          });
        },
        onAwaiting: (awaiting) => {
          if (awaiting === "safe-signers") awaitingSafeSigners = true;
        },
      }
    );

    const txHash = (result.hash ?? broadcastHash) as Hex;
    if (result.awaiting === "safe-signers" || awaitingSafeSigners) {
      return unconfirmedOutcome(txHash, input.amount, target, "safe-signers");
    }
    if (result.confirmation === "pending") {
      return unconfirmedOutcome(txHash, input.amount, target);
    }
    return {
      status: "confirmed",
      transactionHash: txHash,
      explorerUrl: rewardSafeTxExplorerUrl(txHash, target.chainId),
      amount: input.amount,
      target,
    };
  } catch (error) {
    if (!broadcastHash && wrongWalletNetwork(error)) {
      return {
        status: "wrong-network",
        targetChainId: target.chainId,
        ...formatParsedError(error),
      };
    }
    if (!broadcastHash && isCancelledTxError(error)) {
      return { status: "declined", ...formatParsedError(error) };
    }
    if (error instanceof TransactionRevertedError) {
      return revertedOutcome(error.hash ?? broadcastHash, target, error);
    }
    const replacement = extractReplacementInfo(error);
    if (replacement) {
      if (replacement.reason === "repriced") {
        if (replacement.receiptStatus === "success" && replacement.replacementHash) {
          return {
            status: "confirmed",
            transactionHash: replacement.replacementHash,
            explorerUrl: rewardSafeTxExplorerUrl(replacement.replacementHash, target.chainId),
            amount: input.amount,
            target,
          };
        }
        if (replacement.receiptStatus === "reverted") {
          const hash = replacement.replacementHash ?? broadcastHash;
          return revertedOutcome(hash, target, hash ? new TransactionRevertedError(hash) : error);
        }
        return unconfirmedOutcome(
          replacement.replacementHash ?? broadcastHash,
          input.amount,
          target
        );
      }
      if (replacement.reason === "cancelled") {
        return { status: "declined", ...formatParsedError(error) };
      }
      return unconfirmedOutcome(broadcastHash ?? extractHashFromError(error), input.amount, target);
    }
    if (crossed && mayStillLand(error)) {
      return unconfirmedOutcome(extractHashFromError(error) ?? broadcastHash, input.amount, target);
    }
    if (broadcastHash) {
      return unconfirmedOutcome(broadcastHash, input.amount, target);
    }
    if (classifyTxError(error).kind === "reverted") {
      return revertedOutcome(null, target, error);
    }
    return { status: "failed", ...formatParsedError(error) };
  }
}
