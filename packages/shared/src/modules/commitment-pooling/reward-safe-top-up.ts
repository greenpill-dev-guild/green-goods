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
  REWARD_SAFE_TOP_UP_CHAIN_ID,
  type RewardSafeTopUpChain,
  type RewardSafeTopUpCheckOutcome,
  type RewardSafeTopUpErrorToast,
  type RewardSafeTopUpOutcome,
  type RewardSafeTopUpStage,
  resolveRewardSafeTopUpTarget,
  rewardSafeTxExplorerUrl,
} from "./reward-safe-top-up-read";

export {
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

function extractHashFromError(error: unknown): Hex | null {
  let current: unknown = error;
  for (let depth = 0; current && typeof current === "object" && depth < 5; depth++) {
    const hash = (current as { hash?: unknown; cause?: unknown }).hash;
    if (typeof hash === "string" && hash.startsWith("0x")) return hash as Hex;
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

function formatParsedError(error: unknown): {
  parsedError: ParsedContractError;
  toast: RewardSafeTopUpErrorToast;
} {
  const parsedError = parseContractError(error);
  return { parsedError, toast: formatErrorForToast(parsedError) };
}

/**
 * Checks the on-chain receipt status of a previously submitted top-up transaction
 * without sending a new transaction.
 */
export async function checkRewardSafeTopUpStatus(input: {
  chain: RewardSafeTopUpChain;
  transactionHash: Hex;
  chainId?: number;
}): Promise<RewardSafeTopUpCheckOutcome> {
  const chainId = input.chainId ?? REWARD_SAFE_TOP_UP_CHAIN_ID;
  const explorerUrl = rewardSafeTxExplorerUrl(input.transactionHash, chainId);
  try {
    const read = await input.chain.transactionReceipt(input.transactionHash);
    if (read.status === "confirmed") {
      return {
        status: "confirmed",
        transactionHash: read.transactionHash,
        explorerUrl: rewardSafeTxExplorerUrl(read.transactionHash, chainId),
      };
    }
    if (read.status === "reverted") {
      const { parsedError, toast } = formatParsedError(
        new TransactionRevertedError(read.transactionHash)
      );
      return {
        status: "reverted",
        transactionHash: read.transactionHash,
        explorerUrl: rewardSafeTxExplorerUrl(read.transactionHash, chainId),
        parsedError,
        toast,
      };
    }
    return { status: "pending", transactionHash: input.transactionHash, explorerUrl };
  } catch (error) {
    logger.warn("Reward Safe top-up receipt check failed", { error, chainId });
    const { parsedError, toast } = formatParsedError(error);
    return {
      status: "check-failed",
      transactionHash: input.transactionHash,
      explorerUrl,
      parsedError,
      toast,
    };
  }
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
    const explorerUrl = rewardSafeTxExplorerUrl(txHash, target.chainId);
    if (result.awaiting === "safe-signers" || awaitingSafeSigners) {
      return {
        status: "unconfirmed",
        transactionHash: txHash,
        explorerUrl,
        awaiting: "safe-signers",
        amount: input.amount,
        target,
      };
    }
    if (result.confirmation === "pending") {
      return {
        status: "unconfirmed",
        transactionHash: txHash,
        explorerUrl,
        amount: input.amount,
        target,
      };
    }
    return {
      status: "confirmed",
      transactionHash: txHash,
      explorerUrl,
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
      const hash = error.hash ?? broadcastHash;
      return {
        status: "reverted",
        transactionHash: hash,
        explorerUrl: hash ? rewardSafeTxExplorerUrl(hash, target.chainId) : null,
        ...formatParsedError(error),
      };
    }
    if (crossed && mayStillLand(error)) {
      const hash = extractHashFromError(error) ?? broadcastHash;
      return {
        status: "unconfirmed",
        transactionHash: hash,
        explorerUrl: hash ? rewardSafeTxExplorerUrl(hash, target.chainId) : null,
        amount: input.amount,
        target,
      };
    }
    if (broadcastHash && !(error instanceof TransactionReplacementError)) {
      return {
        status: "unconfirmed",
        transactionHash: broadcastHash,
        explorerUrl: rewardSafeTxExplorerUrl(broadcastHash, target.chainId),
        amount: input.amount,
        target,
      };
    }
    if (!broadcastHash && classifyTxError(error).kind === "reverted") {
      return {
        status: "reverted",
        transactionHash: null,
        explorerUrl: null,
        ...formatParsedError(error),
      };
    }
    return { status: "failed", ...formatParsedError(error) };
  }
}
