/**
 * Read-side target resolution, amount validation, explorer links, and chain reader
 * for garden reward Safe USDC top-ups on Arbitrum One (PRD-1696).
 *
 * Destination Safes are resolved strictly from `42161-reward-safes.json` through
 * `getGardenRewardSafe`, and the USDC contract strictly from `rewardUsdcToken`.
 *
 * @module modules/commitment-pooling/reward-safe-top-up-read
 */

import { type Hex, maxUint256, parseUnits } from "viem";
import { arbitrum } from "viem/chains";
import { createPublicClientForChain } from "../../config/pimlico";
import type { Address } from "../../types/domain";
import { getBlockExplorer } from "../../utils/blockchain/chain-registry";
import { getGardenRewardSafe } from "../../utils/blockchain/contracts";
import {
  formatErrorForToast,
  type ParsedContractError,
  parseContractError,
} from "../../utils/errors/contract-errors";
import { logger } from "../app/logger";
import { TransactionRevertedError } from "../transactions/types";
import { rewardUsdcToken } from "./reward-legs";
import { createRewardPayChain } from "./reward-safe-chain";

/** Only Arbitrum One supports garden reward Safe USDC top-ups (PRD-1696). */
export const REWARD_SAFE_TOP_UP_CHAIN_ID = arbitrum.id;

export interface RewardSafeTopUpToken {
  address: Address;
  symbol: "USDC";
  decimals: number;
}

export interface RewardSafeTopUpTarget {
  chainId: typeof REWARD_SAFE_TOP_UP_CHAIN_ID;
  safe: Address;
  gate: Address;
  signerHat: bigint;
  token: RewardSafeTopUpToken;
}

export type RewardSafeTopUpUnavailableReason =
  | "unsupported-chain"
  | "no-registered-safe"
  | "token-unavailable";

export type RewardSafeTopUpResolution =
  | { status: "ready"; target: RewardSafeTopUpTarget }
  | { status: "unavailable"; reason: RewardSafeTopUpUnavailableReason };

export type RewardSafeTopUpAmountError =
  | "empty"
  | "invalid-format"
  | "too-many-decimals"
  | "not-positive"
  | "insufficient-balance";

export type RewardSafeTopUpAmountValidation =
  | { valid: true; amount: bigint }
  | { valid: false; reason: RewardSafeTopUpAmountError; amount?: bigint };

type RewardSafeTopUpReceiptRead =
  | { status: "confirmed"; transactionHash: Hex }
  | { status: "reverted"; transactionHash: Hex }
  | { status: "pending" };

/** Chain reads needed for reward-Safe top-up preflight, balance refresh, and receipt checks. */
export interface RewardSafeTopUpChain {
  balance(token: Address, owner: Address): Promise<bigint>;
  transactionReceipt(hash: Hex): Promise<RewardSafeTopUpReceiptRead>;
}

/** Live stage callbacks reported while a top-up send is in flight. */
export type RewardSafeTopUpStage =
  | { status: "waiting-wallet" }
  | { status: "pending-tx"; transactionHash: Hex; explorerUrl: string };

export interface RewardSafeTopUpErrorToast {
  title: string;
  message: string;
}

type RewardSafeTopUpRefusal =
  | RewardSafeTopUpUnavailableReason
  | "invalid-amount"
  | "insufficient-balance"
  | "balance-unreadable";

export type RewardSafeTopUpOutcome =
  | {
      status: "confirmed";
      transactionHash: Hex;
      explorerUrl: string;
      amount: bigint;
      target: RewardSafeTopUpTarget;
    }
  | {
      status: "unconfirmed";
      transactionHash: Hex | null;
      explorerUrl: string | null;
      awaiting?: "safe-signers";
      amount: bigint;
      target: RewardSafeTopUpTarget;
    }
  | {
      status: "declined";
      parsedError: ParsedContractError;
      toast: RewardSafeTopUpErrorToast;
    }
  | {
      status: "wrong-network";
      targetChainId: number;
      walletChainId?: number;
      parsedError: ParsedContractError;
      toast: RewardSafeTopUpErrorToast;
    }
  | {
      status: "reverted";
      transactionHash: Hex | null;
      explorerUrl: string | null;
      parsedError: ParsedContractError;
      toast: RewardSafeTopUpErrorToast;
    }
  | {
      status: "refused";
      reason: RewardSafeTopUpRefusal;
      walletBalance?: bigint;
      required?: bigint;
      parsedError?: ParsedContractError;
      toast?: RewardSafeTopUpErrorToast;
    }
  | {
      status: "failed";
      parsedError: ParsedContractError;
      toast: RewardSafeTopUpErrorToast;
    };

export type RewardSafeTopUpCheckOutcome =
  | { status: "confirmed"; transactionHash: Hex; explorerUrl: string }
  | {
      status: "reverted";
      transactionHash: Hex;
      explorerUrl: string;
      parsedError: ParsedContractError;
      toast: RewardSafeTopUpErrorToast;
    }
  | { status: "pending"; transactionHash: Hex; explorerUrl: string }
  | {
      status: "check-failed";
      transactionHash: Hex;
      explorerUrl: string;
      parsedError: ParsedContractError;
      toast: RewardSafeTopUpErrorToast;
    };

/** Receipt URL on the configured Arbitrum block explorer (Arbiscan). */
export function rewardSafeTxExplorerUrl(
  transactionHash: Hex,
  chainId: number = REWARD_SAFE_TOP_UP_CHAIN_ID
): string {
  return `${getBlockExplorer(chainId)}/tx/${transactionHash}`;
}

/** Address URL on the configured Arbitrum block explorer (Arbiscan). */
export function rewardSafeAddressExplorerUrl(
  address: Address,
  chainId: number = REWARD_SAFE_TOP_UP_CHAIN_ID
): string {
  return `${getBlockExplorer(chainId)}/address/${address}`;
}

/**
 * Resolves the fixed destination Safe and native USDC token for a garden on Arbitrum One.
 * Destination comes strictly from `42161-reward-safes.json` via `getGardenRewardSafe`.
 */
export function resolveRewardSafeTopUpTarget(
  chainId: number,
  garden: Address | null | undefined
): RewardSafeTopUpResolution {
  if (chainId !== REWARD_SAFE_TOP_UP_CHAIN_ID) {
    return { status: "unavailable", reason: "unsupported-chain" };
  }
  const rewardSafe = getGardenRewardSafe(REWARD_SAFE_TOP_UP_CHAIN_ID, garden);
  if (!rewardSafe) {
    return { status: "unavailable", reason: "no-registered-safe" };
  }
  const usdc = rewardUsdcToken(REWARD_SAFE_TOP_UP_CHAIN_ID);
  if (!usdc || usdc.symbol !== "USDC") {
    return { status: "unavailable", reason: "token-unavailable" };
  }
  return {
    status: "ready",
    target: {
      chainId: REWARD_SAFE_TOP_UP_CHAIN_ID,
      safe: rewardSafe.safe,
      gate: rewardSafe.gate,
      signerHat: rewardSafe.signerHat,
      token: {
        address: usdc.address,
        symbol: "USDC",
        decimals: usdc.decimals,
      },
    },
  };
}

/**
 * Validates a human-entered USDC amount string: positive, at most `decimals` (6)
 * fractional digits, within `uint256`, and within `walletBalance` when known.
 */
export function validateRewardSafeTopUpAmount(
  input: string,
  options: { decimals?: number; walletBalance?: bigint | null } = {}
): RewardSafeTopUpAmountValidation {
  const decimals = options.decimals ?? 6;
  const trimmed = input.trim();
  if (!trimmed) return { valid: false, reason: "empty" };
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(trimmed)) {
    return { valid: false, reason: "invalid-format" };
  }
  const dot = trimmed.indexOf(".");
  if (dot !== -1 && trimmed.length - dot - 1 > decimals) {
    return { valid: false, reason: "too-many-decimals" };
  }
  const normalized = trimmed.startsWith(".") ? `0${trimmed}` : trimmed;
  let amount: bigint;
  try {
    amount = parseUnits(normalized, decimals);
  } catch {
    return { valid: false, reason: "invalid-format" };
  }
  if (amount <= 0n) return { valid: false, reason: "not-positive" };
  if (amount > maxUint256) return { valid: false, reason: "invalid-format" };
  if (typeof options.walletBalance === "bigint" && amount > options.walletBalance) {
    return { valid: false, reason: "insufficient-balance", amount };
  }
  return { valid: true, amount };
}

function isReceiptNotFoundError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; current && typeof current === "object" && depth < 5; depth++) {
    const candidate = current as { name?: unknown; cause?: unknown };
    if (
      candidate.name === "TransactionReceiptNotFoundError" ||
      candidate.name === "TransactionNotFoundError"
    ) {
      return true;
    }
    current = candidate.cause;
  }
  return false;
}

/** Default Arbitrum One reader built over the shared reward-safe chain and public client. */
export function createRewardSafeTopUpChain(
  chainId: number = REWARD_SAFE_TOP_UP_CHAIN_ID
): RewardSafeTopUpChain {
  const payChain = createRewardPayChain(chainId);
  return {
    balance: (token, owner) => payChain.balance(token, owner),
    transactionReceipt: async (hash) => {
      const client = createPublicClientForChain(chainId);
      try {
        const receipt = await client.getTransactionReceipt({ hash });
        const confirmedHash = (receipt.transactionHash ?? hash) as Hex;
        return receipt.status === "success"
          ? { status: "confirmed", transactionHash: confirmedHash }
          : { status: "reverted", transactionHash: confirmedHash };
      } catch (error) {
        if (isReceiptNotFoundError(error)) {
          return { status: "pending" };
        }
        throw error;
      }
    },
  };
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
      const parsedError = parseContractError(new TransactionRevertedError(read.transactionHash));
      return {
        status: "reverted",
        transactionHash: read.transactionHash,
        explorerUrl: rewardSafeTxExplorerUrl(read.transactionHash, chainId),
        parsedError,
        toast: formatErrorForToast(parsedError),
      };
    }
    return { status: "pending", transactionHash: input.transactionHash, explorerUrl };
  } catch (error) {
    logger.warn("Reward Safe top-up receipt check failed", { error, chainId });
    const parsedError = parseContractError(error);
    return {
      status: "check-failed",
      transactionHash: input.transactionHash,
      explorerUrl,
      parsedError,
      toast: formatErrorForToast(parsedError),
    };
  }
}
