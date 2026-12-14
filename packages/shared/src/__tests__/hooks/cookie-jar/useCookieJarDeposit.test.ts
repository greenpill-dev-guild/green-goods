/**
 * @vitest-environment happy-dom
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { IntlProvider } from "react-intl";
import type { Address } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { queryKeys } from "../../../config/query-keys/registry";
import { useCampaignCookieJarDeposit } from "../../../hooks/cookie-jar/useCampaignCookieJar";
import { useCookieJarDeposit } from "../../../hooks/cookie-jar/useCookieJarDeposit";
import { isUnconfirmedTxError } from "../../../utils/errors/tx-error-classifier";

const mocks = vi.hoisted(() => ({
  userAddress: "0x1111111111111111111111111111111111111111" as Address | undefined,
  readContract: vi.fn(),
  sendContractTx: vi.fn(),
  handleError: vi.fn(),
  toastLoading: vi.fn(() => "deposit-toast"),
  toastSuccess: vi.fn(),
  toastDismiss: vi.fn(),
  toastInfo: vi.fn(),
  warn: vi.fn(),
  followUp: undefined as (() => void) | undefined,
}));

vi.mock("@wagmi/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@wagmi/core")>()),
  readContract: mocks.readContract,
  waitForTransactionReceipt: vi.fn(),
}));
vi.mock("../../../config/wallet-config", () => ({ getWagmiConfig: () => ({}) }));
vi.mock("../../../hooks/auth/useUser", () => ({
  useUser: () => ({ primaryAddress: mocks.userAddress }),
}));
vi.mock("../../../hooks/blockchain/useChainConfig", () => ({
  useCurrentChain: () => 11155111,
}));
vi.mock("../../../hooks/blockchain/useTransactionSender", () => ({
  useTransactionSender: () => ({ sendContractCall: mocks.sendContractTx }),
}));
vi.mock("../../../providers/Auth", () => ({
  useOptionalAuthContext: () => ({ authMode: "passkey" }),
}));
vi.mock("../../../hooks/utils/useTimeout", () => ({
  useProgressiveInvalidation: (invalidate: () => void) => {
    mocks.followUp = invalidate;
    return { start: vi.fn(), cancel: vi.fn() };
  },
}));
vi.mock("../../../utils/errors/mutation-error-handler", () => ({
  createMutationErrorHandler: () => mocks.handleError,
}));
vi.mock("../../../components/toast", () => ({
  toastService: {
    loading: mocks.toastLoading,
    success: mocks.toastSuccess,
    dismiss: mocks.toastDismiss,
    info: mocks.toastInfo,
  },
}));
vi.mock("../../../modules/app/logger", () => ({
  logger: { warn: mocks.warn },
}));

const GARDEN = "0x2222222222222222222222222222222222222222" as Address;
const JAR = "0x3333333333333333333333333333333333333333" as Address;
const TOKEN = "0x4444444444444444444444444444444444444444" as Address;
const TX_HASH = `0x${"a".repeat(64)}` as `0x${string}`;
const SENT = { hash: TX_HASH, sponsored: false };
const params = { jarAddress: JAR, assetAddress: TOKEN, amount: 10n };

function wrapperFor(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(
      IntlProvider,
      { locale: "en", messages: {} },
      createElement(QueryClientProvider, { client: queryClient }, children)
    );
  };
}

function renderMutation<TResult>(useHook: () => TResult) {
  // TEST-QUALITY: allow-local-query-setup - the exact client is spied on, and blank Intl context is intentional.
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
  });
  const invalidateQueries = vi.spyOn(queryClient, "invalidateQueries").mockResolvedValue();
  const hook = renderHook(useHook, {
    wrapper: wrapperFor(queryClient),
  });
  return { ...hook, invalidateQueries };
}

function renderDeposit() {
  return renderMutation(() => useCookieJarDeposit(GARDEN));
}

/** A read of the hold and the allowance follows every send. These are the jar's own refreshes. */
const jarRefreshes = (calls: unknown[][]) =>
  calls.filter(([filters]) => (filters as { queryKey: unknown[] }).queryKey[1] !== "batch");

describe("useCookieJarDeposit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.userAddress = "0x1111111111111111111111111111111111111111";
    mocks.sendContractTx.mockResolvedValue(SENT);
    mocks.readContract.mockImplementation(
      async (_config: unknown, request: { functionName: string }) =>
        request.functionName === "balanceOf" ? 20n : 0n
    );
  });

  it.each([
    ["garden", () => useCookieJarDeposit(GARDEN)],
    ["campaign", () => useCampaignCookieJarDeposit()],
  ] as const)(
    "guards one pending %s deposit against repeat sends and page unload",
    async (_scope, useDeposit) => {
      mocks.readContract.mockImplementation(async () => 20n);
      let finishDeposit!: (result: typeof SENT) => void;
      mocks.sendContractTx.mockImplementationOnce(
        () =>
          new Promise<typeof SENT>((resolve) => {
            finishDeposit = resolve;
          })
      );
      const { result } = renderMutation(useDeposit);
      let first!: Promise<unknown>;
      let second!: Promise<unknown>;
      act(() => {
        first = result.current.mutateAsync(params);
        second = result.current.mutateAsync(params);
      });
      await waitFor(() => expect(mocks.sendContractTx).toHaveBeenCalledOnce());
      const pendingUnload = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(pendingUnload);
      expect(pendingUnload.defaultPrevented).toBe(true);

      await act(async () => {
        finishDeposit(SENT);
        await Promise.all([first, second]);
      });
      expect(mocks.sendContractTx).toHaveBeenCalledOnce();
      expect(mocks.toastSuccess).toHaveBeenCalledOnce();
      const completedUnload = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(completedUnload);
      expect(completedUnload.defaultPrevented).toBe(false);
    }
  );

  it("approves the token before depositing and refreshes the jar after success", async () => {
    const { result, invalidateQueries } = renderDeposit();

    await act(async () => {
      await result.current.mutateAsync(params);
    });

    expect(mocks.readContract).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        address: TOKEN,
        functionName: "balanceOf",
        args: [mocks.userAddress],
      })
    );
    expect(mocks.sendContractTx).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        address: TOKEN,
        functionName: "approve",
        args: [JAR, 10n],
      })
    );
    expect(mocks.sendContractTx).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        address: JAR,
        functionName: "deposit",
        args: [10n],
      })
    );
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: queryKeys.cookieJar.jarDetail(JAR, 11155111),
    });
    expect(mocks.toastDismiss).toHaveBeenCalledWith("deposit-toast");
    expect(mocks.toastSuccess).toHaveBeenCalled();
  });

  it("does not request approval when allowance already covers the deposit", async () => {
    mocks.readContract.mockImplementation(
      async (_config: unknown, request: { functionName: string }) =>
        request.functionName === "balanceOf" ? 20n : 10n
    );
    const { result } = renderDeposit();

    await act(async () => {
      await result.current.mutateAsync(params);
    });

    expect(mocks.sendContractTx).toHaveBeenCalledTimes(1);
    expect(mocks.sendContractTx).toHaveBeenCalledWith(
      expect.objectContaining({ address: JAR, functionName: "deposit", args: [10n] })
    );
  });

  it("keeps delayed refreshes scoped to the deposited garden after navigation", async () => {
    let currentGarden = GARDEN;
    const { result, rerender, invalidateQueries } = renderMutation(() =>
      useCookieJarDeposit(currentGarden)
    );
    await act(async () => {
      await result.current.mutateAsync(params);
    });
    const initialRefreshes = jarRefreshes(invalidateQueries.mock.calls);
    invalidateQueries.mockClear();

    currentGarden = "0x5555555555555555555555555555555555555555";
    rerender();
    act(() => mocks.followUp?.());

    expect(jarRefreshes(invalidateQueries.mock.calls)).toEqual(initialRefreshes);
    expect(invalidateQueries).toHaveBeenCalled();
  });

  it.each([
    [
      "comes back with no receipt",
      () => mocks.sendContractTx.mockResolvedValueOnce({ ...SENT, confirmation: "pending" }),
    ],
    [
      "runs out of time waiting for one",
      () =>
        mocks.sendContractTx.mockRejectedValueOnce(
          Object.assign(new Error("Timed out"), { name: "WaitForUserOperationReceiptTimeoutError" })
        ),
    ],
  ])("reads neither done nor failed when a deposit %s", async (_case, arrange) => {
    mocks.readContract.mockImplementation(async () => 20n);
    arrange();
    const { result, invalidateQueries } = renderDeposit();

    await act(async () => {
      await expect(result.current.mutateAsync(params)).rejects.toSatisfy(isUnconfirmedTxError);
    });

    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    expect(mocks.handleError).not.toHaveBeenCalled();
    expect(mocks.toastInfo).toHaveBeenCalledOnce();
    expect(invalidateQueries).toHaveBeenCalled();
  });

  it("stops before the deposit when an approval has no receipt", async () => {
    mocks.sendContractTx.mockResolvedValueOnce({ ...SENT, confirmation: "pending" });
    const { result } = renderDeposit();

    await act(async () => {
      await expect(result.current.mutateAsync(params)).rejects.toSatisfy(isUnconfirmedTxError);
    });

    expect(mocks.sendContractTx).toHaveBeenCalledOnce();
  });

  it("rejects an insufficient balance before any transaction", async () => {
    mocks.readContract.mockResolvedValue(5n);
    const { result, invalidateQueries } = renderDeposit();

    await act(async () => {
      await expect(result.current.mutateAsync(params)).rejects.toThrow(
        "Insufficient token balance for deposit"
      );
    });

    expect(mocks.sendContractTx).not.toHaveBeenCalled();
    expect(jarRefreshes(invalidateQueries.mock.calls)).toEqual([]);
  });

  it("rejects a disconnected account before reading or sending", async () => {
    mocks.userAddress = undefined;
    const { result } = renderDeposit();

    await act(async () => {
      await expect(result.current.mutateAsync(params)).rejects.toThrow(
        "Connected account required"
      );
    });

    expect(mocks.readContract).not.toHaveBeenCalled();
    expect(mocks.sendContractTx).not.toHaveBeenCalled();
  });

  it("refreshes the member's campaign after a campaign jar deposit", async () => {
    mocks.readContract.mockImplementation(
      async (_config: unknown, request: { functionName: string }) =>
        request.functionName === "balanceOf" ? 20n : 10n
    );
    const { result, invalidateQueries } = renderMutation(() => useCampaignCookieJarDeposit());

    await act(async () => {
      await result.current.mutateAsync(params);
    });

    expect(mocks.sendContractTx).toHaveBeenCalledTimes(1);
    expect(mocks.sendContractTx).toHaveBeenCalledWith(
      expect.objectContaining({ address: JAR, functionName: "deposit", args: [10n] })
    );
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: queryKeys.cookieJar.campaign(JAR, mocks.userAddress, 11155111),
    });
  });
});
