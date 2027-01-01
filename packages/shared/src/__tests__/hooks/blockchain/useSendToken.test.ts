/**
 * useSendToken Hook Tests
 * @vitest-environment happy-dom
 */

import type { QueryClient } from "@tanstack/react-query";
import { act, waitFor } from "@testing-library/react";
import { RpcRequestError } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tokensKeys } from "../../../config/query-keys/tokens";
import type { AuthMode } from "../../../types/auth";
import type { Address } from "../../../types/domain";
import { createTestQueryClient } from "../../test-utils/query-client";
import { renderHookWithQueryClient } from "../../test-utils/query-client-render";
import { registerTelemetrySink } from "../../../modules/app/telemetry-sink";

const ACCOUNT = "0x1111111111111111111111111111111111111111" as Address;
const RECIPIENT = "0x2222222222222222222222222222222222222222" as Address;
const TOKEN_ADDR = "0x3333333333333333333333333333333333333333" as Address;
const CHAIN = 42161;
const BALANCE_REFETCH_DELAY_MS = 3000;

const mockSendContractCall = vi.fn();
const mockReadContract = vi.fn();
const mockAddRecent = vi.fn();
const mockWaitForReceipt = vi.fn();
const mockClientForChain = vi.fn();
const mockHandleError = vi.fn();
let mockPrimaryAddress: string | null = ACCOUNT;
const mockSender = { sendContractCall: mockSendContractCall };
let mockAuthMode: AuthMode = "passkey";

vi.mock("../../../hooks/auth/useUser", () => ({
  useUser: () => ({ primaryAddress: mockPrimaryAddress, authMode: mockAuthMode }),
}));
vi.mock("../../../providers/Auth", () => ({
  useOptionalAuthContext: () => ({ authMode: mockAuthMode }),
}));
vi.mock("../../../hooks/blockchain/useChainConfig", () => ({
  useCurrentChain: () => CHAIN,
}));

vi.mock("../../../hooks/blockchain/useTransactionSender", () => ({
  useTransactionSender: () => mockSender,
}));
vi.mock("../../../hooks/blockchain/useRecentRecipients", () => ({
  addRecentRecipient: (...args: unknown[]) => mockAddRecent(...args),
}));
vi.mock("../../../config/pimlico", () => ({
  createPublicClientForChain: (chainId: number) => {
    mockClientForChain(chainId);
    return {
      readContract: (...args: unknown[]) => mockReadContract(...args),
      waitForTransactionReceipt: (...args: unknown[]) => mockWaitForReceipt(...args),
    };
  },
}));
vi.mock("../../../components/toast", () => ({
  toastService: {
    loading: vi.fn(() => "toast-id"),
    success: vi.fn(),
    info: vi.fn(),
    dismiss: vi.fn(),
    error: vi.fn(),
  },
}));
vi.mock("../../../utils/errors/mutation-error-handler", () => ({
  createMutationErrorHandler: () => mockHandleError,
}));
vi.mock("react-intl", () => ({
  useIntl: () => ({ formatMessage: ({ id }: { id: string }) => id }),
}));

const { mayStillLand } = await import("../../../utils/errors/tx-error-classifier");
const { useSendToken } = await import("../../../hooks/blockchain/useSendToken");
const { toastService } = await import("../../../components/toast");
const {
  ReceiptWaitLimitError,
  TransactionReplacementError,
  TransactionRevertedError,
  WalletAnswerAbandonedError,
  WalletRequestCancelledError,
} = await import("../../../modules/transactions/types");

const TOKEN = {
  chainId: CHAIN,
  symbol: "GOODS",
  label: "Green Goods",
  address: TOKEN_ADDR,
  decimals: 18,
  confersGovernance: true,
  supported: true,
  balance: 1000n,
  errored: false,
};

let queryClient: QueryClient;
// biome-ignore lint/suspicious/noExplicitAny: test fixture token shape
const SEND_PARAMS = { token: TOKEN as any, to: RECIPIENT, amount: 100n, note: "hi" };
const BALANCES_KEY = tokensKeys.balances(ACCOUNT.toLowerCase(), CHAIN);

function renderSendToken(client: QueryClient = createTestQueryClient()) {
  queryClient = client;
  return renderHookWithQueryClient(() => useSendToken(), { queryClient: client });
}

function beforeUnloadCalls(spy: ReturnType<typeof vi.spyOn>) {
  return spy.mock.calls.filter(
    (call: Parameters<Window["addEventListener"]>) => call[0] === "beforeunload"
  );
}

/** A wallet request that stays open until the test settles it. */
function deferredHandoff() {
  let resolve!: (value: { hash: string; sponsored: boolean }) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<{ hash: string; sponsored: boolean }>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  mockSendContractCall.mockReturnValueOnce(promise);
  return { resolve, reject };
}

describe("hooks/blockchain/useSendToken", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrimaryAddress = ACCOUNT;
    mockAuthMode = "passkey";
    mockSendContractCall.mockResolvedValue({ hash: "0xhash", sponsored: true });
    mockReadContract.mockImplementation(({ functionName }: { functionName: string }) =>
      Promise.resolve(functionName === "getFees" ? [10n, true] : 1000n)
    );
    mockWaitForReceipt.mockResolvedValue({ status: "success" });
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends an ERC-20 transfer with the right args and records the recipient", async () => {
    const { result } = renderSendToken();
    await result.current.mutateAsync(SEND_PARAMS);

    expect(mockSendContractCall).toHaveBeenCalledTimes(1);
    const call = mockSendContractCall.mock.calls[0][0];
    expect(call.functionName).toBe("transfer");
    expect(call.args).toEqual([RECIPIENT, 100n]);
    expect(call.address).toBe(TOKEN_ADDR);
    expect(mockAddRecent).toHaveBeenCalledWith(RECIPIENT, "hi");
  });

  it("rejects and does not send when the balance is insufficient", async () => {
    mockReadContract.mockResolvedValue(50n);
    const { result } = renderSendToken();
    await expect(
      // biome-ignore lint/suspicious/noExplicitAny: test fixture token shape
      result.current.mutateAsync({ token: TOKEN as any, to: RECIPIENT, amount: 100n })
    ).rejects.toThrow(/insufficient/i);
    expect(mockSendContractCall).not.toHaveBeenCalled();
  });

  it("records each send's start and ending, with no address or note (PRD-1553)", async () => {
    const captured: Array<[string, Record<string, unknown>]> = [];
    const unregister = registerTelemetrySink({
      capture: (event, properties) => {
        if (event.startsWith("send_act_")) captured.push([event, properties]);
      },
    });
    try {
      const { result } = renderSendToken();
      await result.current.mutateAsync(SEND_PARAMS);
      mockReadContract.mockResolvedValue(50n);
      await expect(result.current.mutateAsync(SEND_PARAMS)).rejects.toThrow(/insufficient/i);

      expect(captured.map(([event, { act, outcome }]) => [event, act, outcome])).toEqual([
        ["send_act_started", "token_send", undefined],
        ["send_act_ended", "token_send", "confirmed"],
        ["send_act_started", "token_send", undefined],
        ["send_act_ended", "token_send", "failed"],
      ]);
      expect(captured[1]![1]).toMatchObject({ chain_id: CHAIN });
      const sent = JSON.stringify(captured).toLowerCase();
      for (const address of [ACCOUNT, RECIPIENT, TOKEN_ADDR])
        expect(sent).not.toContain(address.toLowerCase());
      expect(sent).not.toContain('"hi"');
    } finally {
      unregister();
    }
  });

  it("rejects a zero amount", async () => {
    const { result } = renderSendToken();
    await expect(
      // biome-ignore lint/suspicious/noExplicitAny: test fixture token shape
      result.current.mutateAsync({ token: TOKEN as any, to: RECIPIENT, amount: 0n })
    ).rejects.toThrow();
    expect(mockSendContractCall).not.toHaveBeenCalled();
  });

  it("rejects an unsupported token", async () => {
    const { result } = renderSendToken();
    await expect(
      result.current.mutateAsync({
        // biome-ignore lint/suspicious/noExplicitAny: test fixture token shape
        token: { ...TOKEN, supported: false } as any,
        to: RECIPIENT,
        amount: 100n,
      })
    ).rejects.toThrow();
    expect(mockSendContractCall).not.toHaveBeenCalled();
  });

  describe("leave-page guard across the wallet handoff", () => {
    let addSpy: ReturnType<typeof vi.spyOn>;
    let removeSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      addSpy = vi.spyOn(window, "addEventListener");
      removeSpy = vi.spyOn(window, "removeEventListener");
    });

    afterEach(() => {
      addSpy.mockRestore();
      removeSpy.mockRestore();
    });

    it("does not warn about leaving while an external wallet signs, then refreshes balances", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      mockAuthMode = "wallet";
      const client = createTestQueryClient();
      const invalidate = vi.spyOn(client, "invalidateQueries");
      const handoff = deferredHandoff();
      const { result } = renderSendToken(client);

      let send!: Promise<unknown>;
      act(() => {
        send = result.current.mutateAsync(SEND_PARAMS);
      });
      await waitFor(() => expect(mockSendContractCall).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(result.current.isPending).toBe(true));

      // The wallet owns the request now; navigating to it is not lost work.
      expect(beforeUnloadCalls(addSpy)).toHaveLength(0);

      await act(async () => {
        handoff.resolve({ hash: "0xhash", sponsored: false });
        await send;
      });

      // Read-after-write: balances refetch now and again once the RPC catches up.
      expect(invalidate).toHaveBeenCalledWith({ queryKey: BALANCES_KEY });
      invalidate.mockClear();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(BALANCE_REFETCH_DELAY_MS);
      });
      expect(invalidate).toHaveBeenCalledWith({ queryKey: BALANCES_KEY });
      expect(beforeUnloadCalls(addSpy)).toHaveLength(0);
    });

    it("keeps the guard while an in-page signer is pending and removes it once settled", async () => {
      mockAuthMode = "passkey";
      const handoff = deferredHandoff();
      const { result } = renderSendToken();

      let send!: Promise<unknown>;
      act(() => {
        send = result.current.mutateAsync(SEND_PARAMS);
      });
      await waitFor(() => expect(result.current.isPending).toBe(true));

      expect(beforeUnloadCalls(addSpy)).toHaveLength(1);
      expect(beforeUnloadCalls(removeSpy)).toHaveLength(0);

      await act(async () => {
        handoff.resolve({ hash: "0xhash", sponsored: true });
        await send;
      });

      expect(beforeUnloadCalls(removeSpy)).toHaveLength(1);
      expect(result.current.isPending).toBe(false);
    });

    it.each([
      [
        "rejects in the wallet",
        Object.assign(new Error("User rejected the request"), { code: 4001 }),
      ],
      ["fails on-chain", new Error("Transaction reverted on-chain")],
    ])("recovers when the user %s: no refetch, no guard left, and a retry sends again", async (_label, failure) => {
      mockAuthMode = "wallet";
      const client = createTestQueryClient();
      const invalidate = vi.spyOn(client, "invalidateQueries");
      const handoff = deferredHandoff();
      const { result } = renderSendToken(client);

      let send!: Promise<unknown>;
      act(() => {
        send = result.current.mutateAsync(SEND_PARAMS).catch((error: unknown) => error);
      });
      await waitFor(() => expect(result.current.isPending).toBe(true));

      let outcome: unknown;
      await act(async () => {
        handoff.reject(failure);
        outcome = await send;
      });

      expect(outcome).toBe(failure);
      expect(toastService.dismiss).toHaveBeenCalledWith("toast-id");
      expect(mockHandleError).toHaveBeenCalledWith(
        failure,
        expect.objectContaining({
          metadata: { chainId: CHAIN, token: "GOODS" },
          showToast: true,
        })
      );
      expect(invalidate).not.toHaveBeenCalled();
      expect(mockAddRecent).not.toHaveBeenCalled();
      expect(beforeUnloadCalls(addSpy)).toHaveLength(0);
      await waitFor(() => expect(result.current.isPending).toBe(false));

      // The lock released with the failure, so the next attempt reaches the wallet again.
      await act(async () => {
        await result.current.mutateAsync(SEND_PARAMS);
      });

      expect(mockSendContractCall).toHaveBeenCalledTimes(2);
      expect(invalidate).toHaveBeenCalledWith({ queryKey: BALANCES_KEY });
    });

    it("removes the in-page guard when the send fails", async () => {
      mockAuthMode = "passkey";
      const handoff = deferredHandoff();
      const { result } = renderSendToken();

      let send!: Promise<unknown>;
      act(() => {
        send = result.current.mutateAsync(SEND_PARAMS).catch(() => undefined);
      });
      await waitFor(() => expect(beforeUnloadCalls(addSpy)).toHaveLength(1));

      await act(async () => {
        handoff.reject(new Error("Transaction reverted on-chain"));
        await send;
      });

      expect(beforeUnloadCalls(removeSpy)).toHaveLength(1);
    });
  });
});

const CELO_TOKEN = {
  ...TOKEN,
  chainId: 42220,
  symbol: "G$",
  confersGovernance: false,
  address: "0x62B8B11039FcfE5aB0C56E502b1C372A3d2a9c7A" as Address,
};
const reviewedFee = {
  amount: 100n,
  fee: 10n,
  senderPays: true,
  totalDebit: 110n,
  recipientAmount: 100n,
};

describe("Celo send safety", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrimaryAddress = ACCOUNT;
    mockSendContractCall.mockResolvedValue({ hash: `0x${"a".repeat(64)}`, sponsored: true });
    mockReadContract.mockImplementation(({ functionName }: { functionName: string }) =>
      Promise.resolve(functionName === "getFees" ? [10n, true] : 1000n)
    );
    mockWaitForReceipt.mockResolvedValue({ status: "success" });
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  });
  const input = { token: CELO_TOKEN, to: RECIPIENT, amount: 100n, reviewedFee };

  it("reads, sends, confirms and invalidates only the selected Celo chain", async () => {
    const { result } = renderSendToken();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await expect(result.current.mutateAsync(input)).resolves.toMatchObject({
      account: ACCOUNT.toLowerCase(),
    });
    expect(mockSendContractCall).toHaveBeenCalledOnce();
    expect(mockClientForChain.mock.calls.every(([chain]) => chain === 42220)).toBe(true);
    expect(mockSendContractCall).toHaveBeenCalledWith(
      expect.objectContaining({ chainId: 42220 }),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
    expect(mockWaitForReceipt).not.toHaveBeenCalled();
    expect(invalidate.mock.calls).toContainEqual([
      { queryKey: ["greengoods", "tokens", "celoBalance", ACCOUNT.toLowerCase(), 42220] },
    ]);
    expect(invalidate.mock.calls).not.toContainEqual([{ queryKey: ["greengoods", "tokens"] }]);
  });

  it("records a pending Celo send its receipt proves included as confirmed (PRD-1553)", async () => {
    const endings: unknown[] = [];
    const unregister = registerTelemetrySink({
      capture: (event, properties) => {
        if (event === "send_act_ended") endings.push(properties.outcome);
      },
    });
    try {
      const hash = `0x${"a".repeat(64)}`;
      mockSendContractCall.mockResolvedValueOnce({
        hash,
        sponsored: false,
        confirmation: "pending",
      });
      mockWaitForReceipt.mockResolvedValueOnce({ status: "success", transactionHash: hash });
      const { result } = renderSendToken();
      await result.current.mutateAsync(input);

      expect(mockWaitForReceipt).toHaveBeenCalledOnce();
      expect(endings).toEqual(["confirmed"]);
    } finally {
      unregister();
    }
  });

  it("requires balance for amount plus sender-paid fee", async () => {
    mockReadContract.mockImplementation(({ functionName }: { functionName: string }) =>
      Promise.resolve(functionName === "getFees" ? [10n, true] : 105n)
    );
    const { result } = renderSendToken();
    await expect(result.current.mutateAsync(input)).rejects.toThrow(/insufficient/i);
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(mockHandleError).toHaveBeenCalled();
    expect(mockSendContractCall).not.toHaveBeenCalled();
  });

  it("blocks missing review and a changed fee before signing", async () => {
    const { result } = renderSendToken();
    await expect(result.current.mutateAsync({ ...input, reviewedFee: undefined })).rejects.toThrow(
      /fee/i
    );
    await expect(
      result.current.mutateAsync({ ...input, reviewedFee: { ...reviewedFee, fee: 9n } })
    ).rejects.toThrow(/fee/i);
    expect(mockSendContractCall).not.toHaveBeenCalled();
  });

  it.each(["getFees", "balanceOf"])("blocks a failed %s read", async (failedRead) => {
    mockReadContract.mockImplementation(({ functionName }: { functionName: string }) =>
      functionName === failedRead
        ? Promise.reject(new Error("unavailable"))
        : Promise.resolve(functionName === "getFees" ? [10n, true] : 1000n)
    );
    const { result } = renderSendToken();
    await expect(result.current.mutateAsync(input)).rejects.toThrow();
    expect(mockSendContractCall).not.toHaveBeenCalled();
  });

  it("rejects an account change while the balance read is pending", async () => {
    let finishBalance!: (balance: bigint) => void;
    mockReadContract.mockImplementation(({ functionName }: { functionName: string }) =>
      functionName === "getFees"
        ? Promise.resolve([10n, true])
        : new Promise<bigint>((resolve) => {
            finishBalance = resolve;
          })
    );
    const { result, rerender } = renderSendToken();
    const pending = result.current.mutateAsync(input);
    const failure = expect(pending).rejects.toThrow(/session changed/i);
    await waitFor(() => expect(finishBalance).toBeDefined());
    mockPrimaryAddress = RECIPIENT;
    rerender();
    finishBalance(1000n);
    await failure;
    expect(mockSendContractCall).not.toHaveBeenCalled();
  });

  it("never queues an offline send", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    const { result } = renderSendToken();
    await expect(result.current.mutateAsync(input)).rejects.toThrow(/online/i);
    expect(mockSendContractCall).not.toHaveBeenCalled();
  });

  it("does not claim success or invalidate balance for reverted inclusion", async () => {
    mockSendContractCall.mockRejectedValue(
      new TransactionRevertedError(`0x${"a".repeat(64)}`, "Transaction reverted on-chain")
    );
    const { result } = renderSendToken();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await expect(result.current.mutateAsync(input)).rejects.toThrow(/revert/i);
    expect(mockAddRecent).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
  });

  it.each([
    "cancelled",
    "replaced",
  ] as const)("does not report a %s transaction as confirmed", async (reason) => {
    mockSendContractCall.mockRejectedValue(new TransactionReplacementError(reason));
    const { result } = renderSendToken();
    await expect(result.current.mutateAsync(input)).rejects.toThrow(/cancelled|replaced/i);
    expect(mockAddRecent).not.toHaveBeenCalled();
  });
  it("accepts repricing and returns the confirmed replacement hash", async () => {
    const hash = `0x${"b".repeat(64)}`;
    mockSendContractCall.mockResolvedValue({ hash, sponsored: false });
    const { result } = renderSendToken();
    await expect(result.current.mutateAsync(input)).resolves.toMatchObject({ hash });
    expect(mockWaitForReceipt).not.toHaveBeenCalled();
  });

  it("accepts a confirmed Celo send when a separate public RPC wait would fail", async () => {
    mockWaitForReceipt.mockRejectedValue(new Error("Public RPC unavailable"));
    const { result } = renderSendToken();
    await expect(result.current.mutateAsync(input)).resolves.toMatchObject({
      hash: `0x${"a".repeat(64)}`,
    });
    expect(mockWaitForReceipt).not.toHaveBeenCalled();
  });

  it("allows registry-supported non-G$ Celo tokens without a G$ fee quote", async () => {
    const token = { ...CELO_TOKEN, symbol: "USDC", address: TOKEN_ADDR };
    const { result } = renderSendToken();
    await expect(
      result.current.mutateAsync({ token, to: RECIPIENT, amount: 100n })
    ).resolves.toMatchObject({ account: ACCOUNT.toLowerCase() });
    expect(mockSendContractCall).toHaveBeenCalledWith(
      expect.objectContaining({ chainId: 42220 }),
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
  });

  it.each([
    "aborted",
    "before-request",
    "rejected",
    "accepted",
    "cancelled",
    "replaced",
  ])("clears a wallet hold only after known failure (%s)", async (state) => {
    Object.assign(mockSender, { authMode: "wallet" });
    const hold = { record: vi.fn(), clear: vi.fn() };
    const error =
      state === "before-request"
        ? new WalletRequestCancelledError()
        : state === "cancelled" || state === "replaced"
          ? new TransactionReplacementError(state)
          : state === "aborted"
            ? new DOMException("Lost response", "AbortError")
            : Object.assign(new Error("Rejected"), { code: 4001 });
    try {
      mockSendContractCall.mockImplementationOnce(async (_call, options) => {
        await options.onBeforeBroadcast();
        if (["accepted", "cancelled", "replaced"].includes(state))
          await options.onBroadcastReference({ kind: "transaction", hash: "0xhash" });
        throw error;
      });
      const { result } = renderSendToken();
      await expect(result.current.mutateAsync({ ...input, hold })).rejects.toBe(error);
      if (state === "before-request") {
        await waitFor(() => expect(result.current.error).toBe(error));
        expect(result.current.notice).toBeNull();
        expect(mayStillLand(error)).toBe(false);
      }
      expect(hold.record).toHaveBeenCalled();
      expect(hold.clear).toHaveBeenCalledTimes(
        ["before-request", "rejected", "cancelled", "replaced"].includes(state) ? 1 : 0
      );
    } finally {
      Reflect.deleteProperty(mockSender, "authMode");
    }
  });

  it("allows an explicit retry after rejection and does not retry automatically", async () => {
    mockSendContractCall.mockRejectedValueOnce(new Error("User rejected"));
    const { result } = renderSendToken();
    await expect(result.current.mutateAsync(input)).rejects.toThrow(/rejected/i);
    expect(mockSendContractCall).toHaveBeenCalledTimes(1);
    await result.current.mutateAsync(input);
    expect(mockSendContractCall).toHaveBeenCalledTimes(2);
  });

  // PRD-1551: a wallet that has not answered, and endings that may still land.
  it("after 20 seconds on the wallet says to open it, and Cancel ends the send stopped", async () => {
    Object.assign(mockSender, { authMode: "wallet" });
    try {
      mockSendContractCall.mockImplementationOnce(
        async (
          _call: unknown,
          options: { signal: AbortSignal; onBeforeBroadcast: () => Promise<void> }
        ) => {
          // As a wallet sender does: the intent, then the wallet is asked.
          await options.onBeforeBroadcast();
          return new Promise((_resolve, reject) => {
            options.signal.addEventListener(
              "abort",
              () => reject(new WalletAnswerAbandonedError()),
              { once: true }
            );
          });
        }
      );
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { result } = renderSendToken();
      let sent!: Promise<unknown>;
      act(() => {
        sent = result.current.mutateAsync(SEND_PARAMS).catch(() => undefined);
      });
      await waitFor(() => expect(mockSendContractCall).toHaveBeenCalledOnce());
      await waitFor(() => expect(result.current.notice).toBe("wallet"));

      act(() => {
        vi.advanceTimersByTime(20_000);
      });
      await waitFor(() => expect(result.current.notice).toBe("wallet-slow"));

      await act(async () => {
        result.current.cancelWalletWait();
        await sent;
      });
      await waitFor(() => expect(result.current.notice).toBe("stopped"));
      expect(toastService.success).not.toHaveBeenCalled();

      // The wallet sends it after all: it went out, so it reads as still confirming.
      const { onBroadcast, onBroadcastReference } = mockSendContractCall.mock.calls[0]![1] as {
        onBroadcast: (hash: string) => Promise<void>;
        onBroadcastReference: (reference: unknown) => Promise<void>;
      };
      await act(async () => {
        await onBroadcastReference({ kind: "transaction", hash: "0xlate" });
        await onBroadcast("0xlate");
      });
      await waitFor(() => expect(result.current.notice).toBe("still-confirming"));
      expect(toastService.info).toHaveBeenCalledWith({
        title: "app.sendStage.stillConfirming",
        message: "app.sendStage.stillConfirming.detail",
      });
    } finally {
      delete (mockSender as { authMode?: string }).authMode;
    }
  });

  it("never lets a cancelled send's late answer relabel a later send", async () => {
    Object.assign(mockSender, { authMode: "wallet" });
    try {
      // Each send waits on the wallet until it is cancelled, as a wallet sender does.
      const waitUntilCancelled = async (_call: unknown, options: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          options.signal.addEventListener("abort", () => reject(new WalletAnswerAbandonedError()), {
            once: true,
          });
        });
      mockSendContractCall
        .mockImplementationOnce(waitUntilCancelled)
        .mockImplementationOnce(waitUntilCancelled);
      const { result } = renderSendToken();
      for (const send of [0, 1]) {
        let sent!: Promise<unknown>;
        act(() => {
          sent = result.current.mutateAsync(SEND_PARAMS).catch(() => undefined);
        });
        await waitFor(() => expect(mockSendContractCall).toHaveBeenCalledTimes(send + 1));
        await act(async () => {
          result.current.cancelWalletWait();
          await sent;
        });
      }
      await waitFor(() => expect(result.current.notice).toBe("stopped"));

      // The first send's wallet answers now: that send went out, the second did not.
      const { onBroadcast } = mockSendContractCall.mock.calls[0]![1] as {
        onBroadcast: (hash: string) => Promise<void>;
      };
      await act(async () => {
        await onBroadcast("0xlate");
      });
      expect(toastService.info).toHaveBeenCalledWith({
        title: "app.sendStage.stillConfirming",
        message: "app.sendStage.stillConfirming.detail",
      });
      expect(result.current.notice).toBe("stopped");
    } finally {
      delete (mockSender as { authMode?: string }).authMode;
    }
  });

  it("says to confirm in the wallet while it is asked, then confirming once the network has it", async () => {
    Object.assign(mockSender, { authMode: "wallet" });
    try {
      let accepted!: () => Promise<void>;
      let land!: () => void;
      mockSendContractCall.mockImplementationOnce(
        async (
          _call: unknown,
          options: {
            onBeforeBroadcast: () => Promise<void>;
            onBroadcastReference: (reference: unknown) => Promise<void>;
          }
        ) => {
          await options.onBeforeBroadcast();
          accepted = () => options.onBroadcastReference({ kind: "transaction", hash: "0xhash" });
          await new Promise<void>((resolve) => {
            land = resolve;
          });
          return { hash: "0xhash", sponsored: false };
        }
      );
      const { result } = renderSendToken();
      let sent!: Promise<unknown>;
      act(() => {
        sent = result.current.mutateAsync(SEND_PARAMS);
      });
      await waitFor(() => expect(result.current.notice).toBe("wallet"));
      await act(async () => {
        await accepted();
      });
      await waitFor(() => expect(result.current.notice).toBe("confirming"));
      await act(async () => {
        land();
        await sent;
      });
      await waitFor(() => expect(result.current.notice).toBeNull());
    } finally {
      delete (mockSender as { authMode?: string }).authMode;
    }
  });

  it.each([
    [
      "a wallet identifier without a receipt is still confirming",
      () =>
        mockSendContractCall.mockResolvedValueOnce({
          hash: "0x1234",
          sponsored: false,
          confirmation: "pending",
        }),
      "still-confirming",
    ],
    [
      "still confirming when its receipt outlasts the limit",
      () => mockSendContractCall.mockRejectedValueOnce(new ReceiptWaitLimitError(120_000)),
      "still-confirming",
    ],
    [
      "waiting for a Safe's signers, told so rather than sent",
      () =>
        mockSendContractCall.mockResolvedValueOnce({
          hash: "0xhash",
          sponsored: false,
          confirmation: "pending",
          awaiting: "safe-signers",
        }),
      "safe-signers",
    ],
  ])("ends a send %s, never as failed", async (_case, answer, notice) => {
    answer();
    const { result } = renderSendToken();
    await act(async () => {
      await result.current.mutateAsync(SEND_PARAMS).catch(() => undefined);
    });

    await waitFor(() => expect(result.current.notice).toBe(notice));
    expect(toastService.success).not.toHaveBeenCalled();
    if (notice === "safe-signers")
      expect(toastService.info).toHaveBeenCalledWith({
        title: "app.sendStage.safeSigners",
        message: "app.sendStage.safeSigners.detail",
      });
  });

  it("says when Green Goods' gas sponsor refused the send, and still counts it failed", async () => {
    mockSendContractCall.mockRejectedValueOnce(
      new RpcRequestError({
        body: { jsonrpc: "2.0", id: 1, method: "pm_getPaymasterStubData", params: [] },
        error: { code: -32602, message: "sponsorshipPolicy is not for this chain" },
        url: "https://paymaster.example/rpc",
      })
    );
    const { result } = renderSendToken();
    await act(async () => {
      await result.current.mutateAsync(SEND_PARAMS).catch(() => undefined);
    });

    await waitFor(() => expect(result.current.notice).toBe("fee-not-covered"));
    expect(result.current.isError).toBe(true);
    expect(mockHandleError).toHaveBeenCalledOnce();
  });

  it("turns slow while a wallet's network switch waits, before the send is asked", async () => {
    Object.assign(mockSender, { authMode: "wallet" });
    try {
      // The wallet sender is still asking to switch network: no intent, no answer.
      mockSendContractCall.mockImplementationOnce(() => new Promise(() => undefined));
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { result } = renderSendToken();
      act(() => {
        void result.current.mutateAsync(SEND_PARAMS).catch(() => undefined);
      });
      await waitFor(() => expect(mockSendContractCall).toHaveBeenCalledOnce());
      act(() => {
        vi.advanceTimersByTime(20_000);
      });
      await waitFor(() => expect(result.current.notice).toBe("wallet-slow"));
    } finally {
      delete (mockSender as { authMode?: string }).authMode;
    }
  });

  it("refreshes the balance after a send still confirming, which may still pay", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockSendContractCall.mockRejectedValueOnce(new ReceiptWaitLimitError(120_000));
    const client = createTestQueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { result } = renderSendToken(client);
    await act(async () => {
      await result.current.mutateAsync(SEND_PARAMS).catch(() => undefined);
    });
    await act(async () => {
      vi.advanceTimersByTime(3_000);
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: BALANCES_KEY });
  });
});
