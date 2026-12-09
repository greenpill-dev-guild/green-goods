import { act, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Hex } from "viem";
import { commitmentPoolingKeys } from "../../../config/query-keys/commitment-pooling";
import { useRewardSafeTopUp } from "../../../hooks/commitment-pooling/useRewardSafeTopUp";
import { logger } from "../../../modules/app/logger";
import {
  clearPendingRewardSafeTopUps,
  REWARD_SAFE_TOP_UP_STORAGE_PREFIX,
  rewardSafeTopUpScopeKey,
} from "../../../modules/commitment-pooling/reward-safe-top-up-state";
import {
  ReceiptWaitLimitError,
  TransactionRevertedError,
  type TransactionSender,
  type TxResult,
} from "../../../modules/transactions/types";
import type { Address } from "../../../types/domain";
import { createTestQueryClient } from "../../test-utils/query-client";
import { renderHookWithQueryClient } from "../../test-utils/query-client-render";

const REGISTERED_GARDEN = "0xA2DF8Eb73444A3f3cf9b8E3749313C7471d7D5E3" as Address;
const UNREGISTERED_GARDEN = "0x000000000000000000000000000000000000dEaD" as Address;
const STEWARD = "0xf401f34378384713222d1d21f63359cc4e8a858a" as Address;
const TX_HASH = `0x${"b2".repeat(32)}` as Hex;

const state = vi.hoisted(() => ({
  account: "0xf401f34378384713222d1d21f63359cc4e8a858a" as Address | null,
  authMode: "wallet" as "wallet" | "passkey" | null,
  walletChainId: 42161 as number | undefined,
  isOnline: true,
  sender: null as TransactionSender | null,
  balance: vi.fn<(token: Address, owner: Address) => Promise<bigint>>(),
  transactionReceipt: vi.fn(),
  ensureWagmiWalletChain: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
}));

vi.mock("wagmi", () => ({
  useConfig: () => ({ chains: [] }),
  useAccount: () => ({ chainId: state.walletChainId }),
}));
vi.mock("../../../hooks/app/useOnlineStatus", () => ({ useOnlineStatus: () => state.isOnline }));
vi.mock("../../../hooks/auth/useUser", () => ({ useUser: () => ({ authMode: state.authMode }) }));
vi.mock("../../../hooks/auth/usePrimaryAddress", () => ({
  usePrimaryAddress: () => state.account,
}));
vi.mock("../../../hooks/blockchain/useTransactionSender", () => ({
  useTransactionSender: () => state.sender,
}));
vi.mock("../../../modules/transactions/chain-guard", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../modules/transactions/chain-guard")>();
  return {
    ...actual,
    ensureWagmiWalletChain: (...args: unknown[]) => state.ensureWagmiWalletChain(...args),
  };
});
vi.mock("../../../components/toast", () => ({
  toastService: {
    success: (...args: unknown[]) => state.toastSuccess(...args),
    error: (...args: unknown[]) => state.toastError(...args),
    info: (...args: unknown[]) => state.toastInfo(...args),
  },
}));
vi.mock("../../../modules/commitment-pooling/reward-safe-top-up-read", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../../modules/commitment-pooling/reward-safe-top-up-read")
    >();
  return {
    ...actual,
    createRewardSafeTopUpChain: () => ({
      balance: state.balance,
      transactionReceipt: state.transactionReceipt,
    }),
  };
});

function mockSender(sendContractCall: TransactionSender["sendContractCall"]): TransactionSender {
  return {
    authMode: "wallet",
    supportsSponsorship: false,
    supportsBatching: false,
    sendContractCall: vi.fn(sendContractCall),
  };
}

beforeEach(() => {
  sessionStorage.clear();
  clearPendingRewardSafeTopUps();
  state.account = STEWARD;
  state.authMode = "wallet";
  state.walletChainId = 42161;
  state.isOnline = true;
  state.balance
    .mockReset()
    .mockImplementation(async (_token, owner) =>
      owner.toLowerCase() === STEWARD.toLowerCase() ? 500_000_000n : 120_000_000n
    );
  state.transactionReceipt.mockReset().mockResolvedValue({ status: "pending" });
  state.ensureWagmiWalletChain.mockReset().mockResolvedValue(undefined);
  state.toastSuccess.mockReset();
  state.toastError.mockReset();
  state.toastInfo.mockReset();
  state.sender = mockSender(async (_call, options) => {
    await options?.onBeforeBroadcast?.();
    await options?.onBroadcast?.(TX_HASH);
    return { hash: TX_HASH, sponsored: false };
  });
});

describe("useRewardSafeTopUp", () => {
  it("reads Safe and wallet USDC balances, sends top-up, and invalidates queries on confirmation", async () => {
    const queryClient = createTestQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHookWithQueryClient(
      () => useRewardSafeTopUp({ chainId: 42161, garden: REGISTERED_GARDEN }),
      { queryClient }
    );

    await waitFor(() => {
      expect(result.current.safeBalance).toBe(120_000_000n);
      expect(result.current.walletBalance).toBe(500_000_000n);
    });

    await act(async () => {
      const outcome = await result.current.sendTopUp(40_000_000n);
      expect(outcome.status).toBe("confirmed");
    });

    expect(result.current.txState.status).toBe("confirmed");
    expect(state.toastSuccess).toHaveBeenCalledTimes(1);
    expect(invalidateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: commitmentPoolingKeys.rewardSafeBalance(
          42161,
          result.current.target!.safe,
          result.current.target!.token.address
        ),
      })
    );
  });

  it("handles declined signature without storing a pending submission", async () => {
    state.sender = mockSender(async () => {
      throw Object.assign(new Error("User rejected the request."), { code: 4001 });
    });
    const { result } = renderHookWithQueryClient(() =>
      useRewardSafeTopUp({ chainId: 42161, garden: REGISTERED_GARDEN })
    );

    await act(async () => {
      const outcome = await result.current.sendTopUp(20_000_000n);
      expect(outcome.status).toBe("declined");
    });

    expect(result.current.txState.status).toBe("declined");
    expect(result.current.hasPendingSubmission).toBe(false);
    expect(result.current.canSend).toBe(true);
  });

  it("handles reverted transaction and shows an error toast", async () => {
    state.sender = mockSender(async () => {
      throw new TransactionRevertedError(TX_HASH);
    });
    const { result } = renderHookWithQueryClient(() =>
      useRewardSafeTopUp({ chainId: 42161, garden: REGISTERED_GARDEN })
    );

    await act(async () => {
      const outcome = await result.current.sendTopUp(20_000_000n);
      expect(outcome.status).toBe("reverted");
    });

    expect(result.current.txState.status).toBe("reverted");
    expect(state.toastError).toHaveBeenCalledTimes(1);
  });

  it("retains unconfirmed hash across remount, blocks duplicate sends, and confirms via checkStatus", async () => {
    const sendFn = vi.fn<TransactionSender["sendContractCall"]>(async (_call, options) => {
      await options?.onBeforeBroadcast?.();
      await options?.onBroadcast?.(TX_HASH);
      throw new ReceiptWaitLimitError(60_000, { hash: TX_HASH });
    });
    state.sender = mockSender(sendFn);
    state.transactionReceipt
      .mockResolvedValueOnce({ status: "pending" })
      .mockResolvedValueOnce({ status: "confirmed", transactionHash: TX_HASH });

    const first = renderHookWithQueryClient(() =>
      useRewardSafeTopUp({ chainId: 42161, garden: REGISTERED_GARDEN })
    );

    await act(async () => {
      const outcome = await first.result.current.sendTopUp(30_000_000n);
      expect(outcome.status).toBe("unconfirmed");
    });
    expect(first.result.current.hasPendingSubmission).toBe(true);
    expect(first.result.current.canSend).toBe(false);

    // Duplicate send while pending is refused without touching the wallet.
    await act(async () => {
      const duplicate = await first.result.current.sendTopUp(30_000_000n);
      expect(duplicate).toEqual({ status: "already-pending", transactionHash: TX_HASH });
    });
    expect(sendFn).toHaveBeenCalledTimes(1);

    // Reopening the dialog restores the unconfirmed hash and still blocks a second send.
    first.unmount();
    const reopened = renderHookWithQueryClient(() =>
      useRewardSafeTopUp({ chainId: 42161, garden: REGISTERED_GARDEN })
    );
    expect(reopened.result.current.txState).toMatchObject({
      status: "unconfirmed",
      transactionHash: TX_HASH,
    });
    expect(reopened.result.current.canSend).toBe(false);

    // First status check stays pending; second check confirms and invalidates Safe balance.
    await act(async () => {
      expect((await reopened.result.current.checkStatus())?.status).toBe("pending");
    });
    expect(reopened.result.current.txState.status).toBe("unconfirmed");

    await act(async () => {
      expect((await reopened.result.current.checkStatus())?.status).toBe("confirmed");
    });
    expect(reopened.result.current.txState.status).toBe("confirmed");
    expect(reopened.result.current.hasPendingSubmission).toBe(false);
    expect(sendFn).toHaveBeenCalledTimes(1);
  });

  it("blocks concurrent double-click sends while awaiting wallet signature", async () => {
    let resolveSend!: (value: TxResult) => void;
    const sendFn = vi.fn<TransactionSender["sendContractCall"]>(
      () => new Promise<TxResult>((resolve) => (resolveSend = resolve))
    );
    state.sender = mockSender(sendFn);

    const { result } = renderHookWithQueryClient(() =>
      useRewardSafeTopUp({ chainId: 42161, garden: REGISTERED_GARDEN })
    );

    let firstPromise!: ReturnType<typeof result.current.sendTopUp>;
    act(() => {
      firstPromise = result.current.sendTopUp(15_000_000n);
    });
    await waitFor(() => expect(sendFn).toHaveBeenCalledTimes(1));

    await act(async () => {
      const secondOutcome = await result.current.sendTopUp(15_000_000n);
      expect(secondOutcome).toEqual({ status: "already-pending", transactionHash: null });
    });
    expect(sendFn).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSend({ hash: TX_HASH, sponsored: false });
      await firstPromise;
    });
    expect(result.current.txState.status).toBe("confirmed");
  });

  it("reports no registered Safe, wrong network switch flow, and insufficient balance", async () => {
    const unregistered = renderHookWithQueryClient(() =>
      useRewardSafeTopUp({ chainId: 42161, garden: UNREGISTERED_GARDEN })
    );
    expect(unregistered.result.current.hasRegisteredSafe).toBe(false);
    expect(unregistered.result.current.unavailableReason).toBe("no-registered-safe");
    expect(unregistered.result.current.canSend).toBe(false);
    unregistered.unmount();

    state.walletChainId = 42220;
    const wrongNet = renderHookWithQueryClient(() =>
      useRewardSafeTopUp({ chainId: 42161, garden: REGISTERED_GARDEN })
    );
    expect(wrongNet.result.current.isWrongNetwork).toBe(true);
    expect(wrongNet.result.current.canSend).toBe(false);
    await act(async () => {
      expect(await wrongNet.result.current.switchToArbitrum()).toBe(true);
    });
    expect(state.ensureWagmiWalletChain).toHaveBeenCalledWith(expect.anything(), 42161, "write");
    wrongNet.unmount();

    state.walletChainId = 42161;
    state.balance.mockResolvedValue(1_000_000n);
    const lowBalance = renderHookWithQueryClient(() =>
      useRewardSafeTopUp({ chainId: 42161, garden: REGISTERED_GARDEN })
    );
    await act(async () => {
      const outcome = await lowBalance.result.current.sendTopUp(50_000_000n);
      expect(outcome).toMatchObject({ status: "refused", reason: "insufficient-balance" });
    });
  });

  it("persists pending record in sessionStorage across reload, blocks duplicate send, and clears on confirmed check", async () => {
    const scopeKey = rewardSafeTopUpScopeKey(42161, REGISTERED_GARDEN, STEWARD)!;
    const storageKey = `${REWARD_SAFE_TOP_UP_STORAGE_PREFIX}${scopeKey}`;
    const sendFn = vi.fn<TransactionSender["sendContractCall"]>(async (_call, options) => {
      await options?.onBeforeBroadcast?.();
      await options?.onBroadcast?.(TX_HASH);
      throw new ReceiptWaitLimitError(60_000, { hash: TX_HASH });
    });
    state.sender = mockSender(sendFn);
    state.transactionReceipt.mockResolvedValueOnce({
      status: "confirmed",
      transactionHash: TX_HASH,
    });

    const first = renderHookWithQueryClient(() =>
      useRewardSafeTopUp({ chainId: 42161, garden: REGISTERED_GARDEN })
    );
    await act(async () => {
      await first.result.current.sendTopUp(30_000_000n);
    });

    const raw = sessionStorage.getItem(storageKey);
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw!)).toMatchObject({
      scopeKey,
      status: "unconfirmed",
      transactionHash: TX_HASH,
      amount: "30000000",
    });

    // Simulate reload: unmount and remount fresh hook instance reading from sessionStorage.
    first.unmount();
    const reloaded = renderHookWithQueryClient(() =>
      useRewardSafeTopUp({ chainId: 42161, garden: REGISTERED_GARDEN })
    );
    expect(reloaded.result.current.txState).toMatchObject({
      status: "unconfirmed",
      transactionHash: TX_HASH,
      amount: 30_000_000n,
    });
    expect(reloaded.result.current.canSend).toBe(false);

    // Explicit clear is refused when a transaction hash exists; duplicate send is blocked.
    act(() => {
      reloaded.result.current.clearUnconfirmed();
    });
    expect(reloaded.result.current.txState.status).toBe("unconfirmed");
    await act(async () => {
      const dup = await reloaded.result.current.sendTopUp(30_000_000n);
      expect(dup).toEqual({ status: "already-pending", transactionHash: TX_HASH });
    });
    expect(sendFn).toHaveBeenCalledTimes(1);

    // Confirmed status check clears the persisted record.
    await act(async () => {
      expect((await reloaded.result.current.checkStatus())?.status).toBe("confirmed");
    });
    expect(sessionStorage.getItem(storageKey)).toBeNull();
  });

  it("restores a wallet-prompt reload without a hash as unconfirmed and allows explicit clear", async () => {
    const scopeKey = rewardSafeTopUpScopeKey(42161, REGISTERED_GARDEN, STEWARD)!;
    const storageKey = `${REWARD_SAFE_TOP_UP_STORAGE_PREFIX}${scopeKey}`;
    sessionStorage.setItem(
      storageKey,
      JSON.stringify({
        scopeKey,
        status: "waiting-wallet",
        transactionHash: null,
        amount: "25000000",
        timestamp: Date.now(),
      })
    );

    const { result } = renderHookWithQueryClient(() =>
      useRewardSafeTopUp({ chainId: 42161, garden: REGISTERED_GARDEN })
    );
    expect(result.current.txState).toEqual({
      status: "unconfirmed",
      amount: 25_000_000n,
      transactionHash: null,
      explorerUrl: null,
    });
    expect(result.current.canSend).toBe(false);

    act(() => {
      result.current.clearUnconfirmed();
    });
    expect(result.current.txState).toEqual({ status: "idle" });
    expect(result.current.canSend).toBe(true);
    expect(sessionStorage.getItem(storageKey)).toBeNull();
  });

  it("ignores corrupt sessionStorage values, logs a warning, and keeps a pending record through sign-out", () => {
    const warnSpy = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const scopeKey = rewardSafeTopUpScopeKey(42161, REGISTERED_GARDEN, STEWARD)!;
    const storageKey = `${REWARD_SAFE_TOP_UP_STORAGE_PREFIX}${scopeKey}`;

    sessionStorage.setItem(storageKey, "{not-valid-json");
    const first = renderHookWithQueryClient(() =>
      useRewardSafeTopUp({ chainId: 42161, garden: REGISTERED_GARDEN })
    );
    expect(first.result.current.txState).toEqual({ status: "idle" });
    expect(warnSpy).toHaveBeenCalled();
    expect(sessionStorage.getItem(storageKey)).toBeNull();
    first.unmount();

    // Persist a valid pending record, sign out and back in, and verify it still blocks a send.
    sessionStorage.setItem(
      storageKey,
      JSON.stringify({
        scopeKey,
        status: "unconfirmed",
        transactionHash: TX_HASH,
        amount: "10000000",
        timestamp: Date.now(),
      })
    );
    const mounted = renderHookWithQueryClient(() =>
      useRewardSafeTopUp({ chainId: 42161, garden: REGISTERED_GARDEN })
    );
    expect(mounted.result.current.txState.status).toBe("unconfirmed");

    const steward = state.account;
    state.account = null;
    mounted.rerender();
    expect(mounted.result.current.txState).toEqual({ status: "idle" });
    expect(sessionStorage.getItem(storageKey)).not.toBeNull();

    state.account = steward;
    mounted.rerender();
    expect(mounted.result.current.txState.status).toBe("unconfirmed");
    expect(mounted.result.current.canSend).toBe(false);
    warnSpy.mockRestore();
  });
});
