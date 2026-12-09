import { describe, expect, it, vi } from "vitest";
import type { Hex } from "viem";
import {
  checkRewardSafeTopUpStatus,
  REWARD_SAFE_TOP_UP_CHAIN_ID,
  resolveRewardSafeTopUpTarget,
  type RewardSafeTopUpChain,
  type RewardSafeTopUpStage,
  rewardSafeTxExplorerUrl,
  sendRewardSafeTopUp,
  validateRewardSafeTopUpAmount,
} from "../../../modules/commitment-pooling/reward-safe-top-up";
import { rewardUsdcToken } from "../../../modules/commitment-pooling/reward-legs";
import { WalletChainMismatchError } from "../../../modules/transactions/chain-guard";
import {
  ReceiptWaitLimitError,
  TransactionReplacementError,
  TransactionRevertedError,
  type TransactionSender,
} from "../../../modules/transactions/types";
import type { Address } from "../../../types/domain";
import { getGardenRewardSafe } from "../../../utils/blockchain/contracts";

// Registered Arbitrum One garden from packages/contracts/deployments/42161-reward-safes.json.
const REGISTERED_GARDEN = "0xA2DF8Eb73444A3f3cf9b8E3749313C7471d7D5E3" as Address;
const UNREGISTERED_GARDEN = "0x000000000000000000000000000000000000dEaD" as Address;
const STEWARD = "0xf401f34378384713222d1d21f63359cc4e8a858a" as Address;
const TX_HASH = `0x${"a1".repeat(32)}` as Hex;
const ARBITRUM_USDC = rewardUsdcToken(REWARD_SAFE_TOP_UP_CHAIN_ID)!;
const REGISTERED_SAFE = getGardenRewardSafe(REWARD_SAFE_TOP_UP_CHAIN_ID, REGISTERED_GARDEN)!;

function mockChain(overrides: Partial<RewardSafeTopUpChain> = {}): RewardSafeTopUpChain {
  return {
    balance: vi.fn(async () => 250_000_000n),
    transactionReceipt: vi.fn(async () => ({ status: "pending" as const })),
    ...overrides,
  };
}

function mockSender(sendImpl: TransactionSender["sendContractCall"]): TransactionSender {
  return {
    authMode: "wallet",
    supportsSponsorship: false,
    supportsBatching: false,
    sendContractCall: vi.fn(sendImpl),
  };
}

describe("resolveRewardSafeTopUpTarget", () => {
  it("resolves a garden's registered Arbitrum One reward Safe and configured USDC token", () => {
    const result = resolveRewardSafeTopUpTarget(REWARD_SAFE_TOP_UP_CHAIN_ID, REGISTERED_GARDEN);
    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.target.chainId).toBe(42161);
    expect(result.target.safe.toLowerCase()).toBe(REGISTERED_SAFE.safe.toLowerCase());
    expect(result.target.token.address.toLowerCase()).toBe(ARBITRUM_USDC.address.toLowerCase());
    expect(result.target.token.symbol).toBe("USDC");
    expect(result.target.token.decimals).toBe(6);
  });

  it("refuses unregistered gardens and non-Arbitrum chains", () => {
    expect(resolveRewardSafeTopUpTarget(42161, UNREGISTERED_GARDEN)).toEqual({
      status: "unavailable",
      reason: "no-registered-safe",
    });
    expect(resolveRewardSafeTopUpTarget(42220, REGISTERED_GARDEN)).toEqual({
      status: "unavailable",
      reason: "unsupported-chain",
    });
  });
});

describe("validateRewardSafeTopUpAmount", () => {
  it("validates positive USDC amounts, 6 decimals, and wallet balance ceiling", () => {
    expect(validateRewardSafeTopUpAmount("", { decimals: 6, walletBalance: 100_000_000n })).toEqual(
      { valid: false, reason: "empty" }
    );
    expect(
      validateRewardSafeTopUpAmount("abc", { decimals: 6, walletBalance: 100_000_000n })
    ).toEqual({ valid: false, reason: "invalid-format" });
    expect(
      validateRewardSafeTopUpAmount("-5", { decimals: 6, walletBalance: 100_000_000n })
    ).toEqual({ valid: false, reason: "invalid-format" });
    expect(
      validateRewardSafeTopUpAmount("0", { decimals: 6, walletBalance: 100_000_000n })
    ).toEqual({ valid: false, reason: "not-positive" });
    expect(
      validateRewardSafeTopUpAmount("1.1234567", { decimals: 6, walletBalance: 100_000_000n })
    ).toEqual({ valid: false, reason: "too-many-decimals" });
    expect(
      validateRewardSafeTopUpAmount("100.000001", { decimals: 6, walletBalance: 100_000_000n })
    ).toEqual({ valid: false, reason: "insufficient-balance", amount: 100_000_001n });
    expect(
      validateRewardSafeTopUpAmount("100.000000", { decimals: 6, walletBalance: 100_000_000n })
    ).toEqual({ valid: true, amount: 100_000_000n });
    expect(
      validateRewardSafeTopUpAmount(".5", { decimals: 6, walletBalance: 100_000_000n })
    ).toEqual({ valid: true, amount: 500_000n });
  });
});

describe("sendRewardSafeTopUp", () => {
  it("sends a plain ERC-20 transfer to the registered Safe and reports stages", async () => {
    const stages: RewardSafeTopUpStage[] = [];
    const chain = mockChain();
    const sender = mockSender(async (call, options) => {
      expect(call.chainId).toBe(42161);
      expect(call.address.toLowerCase()).toBe(ARBITRUM_USDC.address.toLowerCase());
      expect(call.account).toBe(STEWARD);
      expect(call.functionName).toBe("transfer");
      expect((call.args[0] as string).toLowerCase()).toBe(REGISTERED_SAFE.safe.toLowerCase());
      expect(call.args[1]).toBe(50_000_000n);
      await options?.onBeforeBroadcast?.();
      await options?.onBroadcast?.(TX_HASH);
      return { hash: TX_HASH, sponsored: false };
    });

    const outcome = await sendRewardSafeTopUp({
      sender,
      chain,
      chainId: 42161,
      garden: REGISTERED_GARDEN,
      account: STEWARD,
      amount: 50_000_000n,
      walletChainId: 42161,
      onStage: (stage) => stages.push(stage),
    });

    expect(outcome.status).toBe("confirmed");
    if (outcome.status !== "confirmed") return;
    expect(outcome.transactionHash).toBe(TX_HASH);
    expect(outcome.explorerUrl).toBe(rewardSafeTxExplorerUrl(TX_HASH, 42161));
    expect(outcome.target.safe.toLowerCase()).toBe(REGISTERED_SAFE.safe.toLowerCase());
    expect(stages).toEqual([
      { status: "waiting-wallet" },
      {
        status: "pending-tx",
        transactionHash: TX_HASH,
        explorerUrl: rewardSafeTxExplorerUrl(TX_HASH),
      },
    ]);
  });

  it("refuses before calling wallet when garden has no registered Safe", async () => {
    const sender = mockSender(async () => ({ hash: TX_HASH, sponsored: false }));
    const outcome = await sendRewardSafeTopUp({
      sender,
      chain: mockChain(),
      chainId: 42161,
      garden: UNREGISTERED_GARDEN,
      account: STEWARD,
      amount: 10_000_000n,
      walletChainId: 42161,
    });
    expect(outcome).toEqual({ status: "refused", reason: "no-registered-safe" });
    expect(sender.sendContractCall).not.toHaveBeenCalled();
  });

  it("refuses before calling wallet when wallet USDC balance is insufficient", async () => {
    const sender = mockSender(async () => ({ hash: TX_HASH, sponsored: false }));
    const outcome = await sendRewardSafeTopUp({
      sender,
      chain: mockChain({ balance: vi.fn(async () => 5_000_000n) }),
      chainId: 42161,
      garden: REGISTERED_GARDEN,
      account: STEWARD,
      amount: 10_000_000n,
      walletChainId: 42161,
    });
    expect(outcome.status).toBe("refused");
    if (outcome.status !== "refused") return;
    expect(outcome.reason).toBe("insufficient-balance");
    expect(outcome.walletBalance).toBe(5_000_000n);
    expect(outcome.required).toBe(10_000_000n);
    expect(sender.sendContractCall).not.toHaveBeenCalled();
  });

  it("reports wrong-network when wallet is not on Arbitrum One or raises WalletChainMismatchError", async () => {
    const sender = mockSender(async () => ({ hash: TX_HASH, sponsored: false }));
    const preflightWrong = await sendRewardSafeTopUp({
      sender,
      chain: mockChain(),
      chainId: 42161,
      garden: REGISTERED_GARDEN,
      account: STEWARD,
      amount: 10_000_000n,
      walletChainId: 42220,
    });
    expect(preflightWrong.status).toBe("wrong-network");
    expect(sender.sendContractCall).not.toHaveBeenCalled();

    const mismatchSender = mockSender(async () => {
      throw new WalletChainMismatchError({ targetChainId: 42161, walletChainId: 10 });
    });
    const runtimeWrong = await sendRewardSafeTopUp({
      sender: mismatchSender,
      chain: mockChain(),
      chainId: 42161,
      garden: REGISTERED_GARDEN,
      account: STEWARD,
      amount: 10_000_000n,
      walletChainId: 42161,
    });
    expect(runtimeWrong.status).toBe("wrong-network");
  });

  it("classifies declined wallet signature without a transaction hash", async () => {
    const sender = mockSender(async () => {
      throw Object.assign(new Error("User rejected the request."), { code: 4001 });
    });
    const outcome = await sendRewardSafeTopUp({
      sender,
      chain: mockChain(),
      chainId: 42161,
      garden: REGISTERED_GARDEN,
      account: STEWARD,
      amount: 10_000_000n,
      walletChainId: 42161,
    });
    expect(outcome.status).toBe("declined");
  });

  it("classifies reverted transactions with the submitted hash and Arbiscan link", async () => {
    const sender = mockSender(async () => {
      throw new TransactionRevertedError(TX_HASH);
    });
    const outcome = await sendRewardSafeTopUp({
      sender,
      chain: mockChain(),
      chainId: 42161,
      garden: REGISTERED_GARDEN,
      account: STEWARD,
      amount: 10_000_000n,
      walletChainId: 42161,
    });
    expect(outcome.status).toBe("reverted");
    if (outcome.status !== "reverted") return;
    expect(outcome.transactionHash).toBe(TX_HASH);
    expect(outcome.explorerUrl).toBe(rewardSafeTxExplorerUrl(TX_HASH, 42161));
  });

  it("keeps the submitted hash on unconfirmed wait limit and allows checking status until confirmed", async () => {
    const sender = mockSender(async (_call, options) => {
      await options?.onBeforeBroadcast?.();
      await options?.onBroadcast?.(TX_HASH);
      throw new ReceiptWaitLimitError(60_000, { hash: TX_HASH });
    });
    const receiptMock = vi
      .fn<RewardSafeTopUpChain["transactionReceipt"]>()
      .mockResolvedValueOnce({ status: "pending" })
      .mockResolvedValueOnce({ status: "confirmed", transactionHash: TX_HASH });
    const chain = mockChain({ transactionReceipt: receiptMock });

    const outcome = await sendRewardSafeTopUp({
      sender,
      chain,
      chainId: 42161,
      garden: REGISTERED_GARDEN,
      account: STEWARD,
      amount: 25_000_000n,
      walletChainId: 42161,
    });

    expect(outcome.status).toBe("unconfirmed");
    if (outcome.status !== "unconfirmed") return;
    expect(outcome.transactionHash).toBe(TX_HASH);
    expect(outcome.explorerUrl).toBe(rewardSafeTxExplorerUrl(TX_HASH, 42161));

    const firstCheck = await checkRewardSafeTopUpStatus({ chain, transactionHash: TX_HASH });
    expect(firstCheck.status).toBe("pending");

    const secondCheck = await checkRewardSafeTopUpStatus({ chain, transactionHash: TX_HASH });
    expect(secondCheck).toEqual({
      status: "confirmed",
      transactionHash: TX_HASH,
      explorerUrl: rewardSafeTxExplorerUrl(TX_HASH, 42161),
    });
    expect(sender.sendContractCall).toHaveBeenCalledTimes(1);
  });

  it("treats a repriced replacement with a successful receipt as confirmed using the replacement hash", async () => {
    const REPLACEMENT_HASH = `0x${"f9".repeat(32)}` as Hex;
    const sender = mockSender(async (_call, options) => {
      await options?.onBeforeBroadcast?.();
      await options?.onBroadcast?.(TX_HASH);
      throw Object.assign(new Error("Transaction was replaced"), {
        name: "TransactionReplacementError",
        reason: "repriced",
        transaction: { hash: REPLACEMENT_HASH },
        transactionReceipt: { status: "success", transactionHash: REPLACEMENT_HASH },
      });
    });

    const outcome = await sendRewardSafeTopUp({
      sender,
      chain: mockChain(),
      chainId: 42161,
      garden: REGISTERED_GARDEN,
      account: STEWARD,
      amount: 25_000_000n,
      walletChainId: 42161,
    });

    expect(outcome.status).toBe("confirmed");
    if (outcome.status !== "confirmed") return;
    expect(outcome.transactionHash).toBe(REPLACEMENT_HASH);
    expect(outcome.explorerUrl).toBe(rewardSafeTxExplorerUrl(REPLACEMENT_HASH, 42161));
  });

  it("treats a cancelled replacement as declined", async () => {
    const sender = mockSender(async (_call, options) => {
      await options?.onBeforeBroadcast?.();
      await options?.onBroadcast?.(TX_HASH);
      throw new TransactionReplacementError("cancelled");
    });

    const outcome = await sendRewardSafeTopUp({
      sender,
      chain: mockChain(),
      chainId: 42161,
      garden: REGISTERED_GARDEN,
      account: STEWARD,
      amount: 25_000_000n,
      walletChainId: 42161,
    });

    expect(outcome.status).toBe("declined");
  });

  it("keeps the original hash unconfirmed when replaced by a different call or unknown replacement", async () => {
    const OTHER_HASH = `0x${"e8".repeat(32)}` as Hex;
    const replacedSender = mockSender(async (_call, options) => {
      await options?.onBeforeBroadcast?.();
      await options?.onBroadcast?.(TX_HASH);
      throw Object.assign(new TransactionReplacementError("replaced"), {
        reason: "replaced",
        transaction: { hash: OTHER_HASH },
        transactionReceipt: { status: "success", transactionHash: OTHER_HASH },
      });
    });

    const replacedOutcome = await sendRewardSafeTopUp({
      sender: replacedSender,
      chain: mockChain(),
      chainId: 42161,
      garden: REGISTERED_GARDEN,
      account: STEWARD,
      amount: 25_000_000n,
      walletChainId: 42161,
    });

    expect(replacedOutcome.status).toBe("unconfirmed");
    if (replacedOutcome.status !== "unconfirmed") return;
    expect(replacedOutcome.transactionHash).toBe(TX_HASH);
    expect(replacedOutcome.explorerUrl).toBe(rewardSafeTxExplorerUrl(TX_HASH, 42161));

    const unknownReasonSender = mockSender(async (_call, options) => {
      await options?.onBeforeBroadcast?.();
      await options?.onBroadcast?.(TX_HASH);
      throw Object.assign(new Error("Replaced"), {
        name: "TransactionReplacementError",
        reason: "unknown-reason",
      });
    });

    const unknownOutcome = await sendRewardSafeTopUp({
      sender: unknownReasonSender,
      chain: mockChain(),
      chainId: 42161,
      garden: REGISTERED_GARDEN,
      account: STEWARD,
      amount: 25_000_000n,
      walletChainId: 42161,
    });

    expect(unknownOutcome.status).toBe("unconfirmed");
    if (unknownOutcome.status !== "unconfirmed") return;
    expect(unknownOutcome.transactionHash).toBe(TX_HASH);
  });
});
