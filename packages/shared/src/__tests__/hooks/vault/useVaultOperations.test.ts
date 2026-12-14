/**
 * useVaultOperations Hook Tests
 * @vitest-environment happy-dom
 */

import type { QueryClient } from "@tanstack/react-query";
import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestQueryClient } from "../../test-utils/query-client";
import { renderHookWithProviders } from "../../test-utils/render-helpers";
import { registerTelemetrySink } from "../../../modules/app/telemetry-sink";

// Mock matchMedia before any module imports that touch theme system
Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

const TEST_CHAIN_ID = 11155111;
const TEST_PRIMARY_ADDRESS = "0x1111111111111111111111111111111111111111";
const TEST_GARDEN = "0x2222222222222222222222222222222222222222";
const TEST_ASSET = "0x3333333333333333333333333333333333333333";
const TEST_VAULT = "0x4444444444444444444444444444444444444444";
const TEST_OCTANT_MODULE = "0x5555555555555555555555555555555555555555";
const TEST_OCTANT_CHAIN_ID = 1;
const MAINNET_WETH_ADDRESS = "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2";

const mockSendContractCall = vi.fn();
const mockReadContract = vi.fn();
const mockCreateMutationErrorHandler = vi.fn();
const mockErrorHandler = vi.fn();
const toastService = {
  loading: vi.fn(() => "toast-id"),
  dismiss: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
};

const mockUser: { authMode: string; smartAccountClient: unknown; primaryAddress: string } = {
  authMode: "wallet",
  smartAccountClient: null,
  primaryAddress: TEST_PRIMARY_ADDRESS,
};

let mockTransactionSender: {
  sendContractCall: typeof mockSendContractCall;
  supportsSponsorship: boolean;
  supportsBatching: boolean;
  authMode: string;
} | null = null;
const queryClients = new Set<QueryClient>();

vi.mock("../../../hooks/blockchain/useTransactionSender", () => ({
  useTransactionSender: () => mockTransactionSender,
}));

vi.mock("@wagmi/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@wagmi/core")>()),
  readContract: (...args: unknown[]) => mockReadContract(...args),
  waitForTransactionReceipt: vi.fn().mockResolvedValue({ status: "success" }),
}));

vi.mock("../../../config/wallet-config", () => ({ getWagmiConfig: () => ({}) }));

vi.mock("../../../hooks/blockchain/useChainConfig", () => ({
  useCurrentChain: () => TEST_CHAIN_ID,
}));

vi.mock("../../../hooks/auth/useUser", () => ({
  useUser: () => mockUser,
}));

vi.mock("../../../utils/blockchain/contracts", () => ({
  getNetworkContracts: () => ({
    octantModule: TEST_OCTANT_MODULE,
  }),
}));

vi.mock("../../../components/toast", () => ({
  toastService,
}));

vi.mock("../../../utils/errors/mutation-error-handler", () => ({
  createMutationErrorHandler: (...args: unknown[]) => mockCreateMutationErrorHandler(...args),
}));

function trackedQueryClient() {
  const queryClient = createTestQueryClient();
  queryClients.add(queryClient);
  return queryClient;
}

const operationsModule = await import("../../../hooks/vault/useVaultOperations");
const { isUnconfirmedTxError, mayStillLand } = await import(
  "../../../utils/errors/tx-error-classifier"
);
const { parseContractError } = await import("../../../utils/errors/contract-errors");
const { useTxErrorMessages } = await import("../../../hooks/utils/useTxErrorMessages");
const { ReceiptWaitLimitError, TransactionConfirmationPendingError, TransactionRevertedError } =
  await import("../../../modules/transactions/types");
const {
  useVaultDeposit,
  useOctantVaultWalletEndow,
  useWrapEthToWeth,
  useVaultWithdraw,
  useHarvest,
  useEmergencyPause,
  useEnableAutoAllocate,
} = operationsModule;

vi.mock("../../../config/app", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../config/app")>()),
  ENDOWMENT_DEPOSITS_ENABLED: true,
}));

describe("hooks/vault/useVaultOperations", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCreateMutationErrorHandler.mockReturnValue(mockErrorHandler);
    mockUser.authMode = "wallet";
    mockUser.smartAccountClient = null;
    mockUser.primaryAddress = TEST_PRIMARY_ADDRESS;
    mockSendContractCall.mockResolvedValue({
      hash: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      sponsored: false,
    });
    mockTransactionSender = {
      sendContractCall: mockSendContractCall,
      supportsSponsorship: false,
      supportsBatching: false,
      authMode: "wallet",
    };
  });

  afterEach(() => {
    queryClients.forEach((queryClient) => queryClient.clear());
    queryClients.clear();
  });

  it("runs two-step deposit flow (approve -> deposit) when allowance is insufficient", async () => {
    // Read sequence (no minSharesOut -> early slippage check skipped):
    // 1) maxDeposit, 2) preApprovalPreview, 3) allowance, 4) refreshed allowance, 5) post-approval previewDeposit
    mockReadContract
      .mockResolvedValueOnce(100n) // maxDeposit
      .mockResolvedValueOnce(10n) // preApprovalPreview
      .mockResolvedValueOnce(0n) // allowance (insufficient)
      .mockResolvedValueOnce(10n) // refreshed allowance
      .mockResolvedValueOnce(10n); // post-approval previewDeposit

    const queryClient = trackedQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const { result } = renderHookWithProviders(() => useVaultDeposit(), { queryClient });

    await act(async () => {
      await result.current.mutateAsync({
        gardenAddress: TEST_GARDEN as `0x${string}`,
        assetAddress: TEST_ASSET as `0x${string}`,
        vaultAddress: TEST_VAULT as `0x${string}`,
        amount: 10n,
      });
    });

    // readContract: maxDeposit + preApprovalPreview + allowance + refreshed allowance + post-approval previewDeposit
    expect(mockReadContract).toHaveBeenCalledTimes(5);
    expect(mockReadContract).toHaveBeenNthCalledWith(
      3,
      expect.anything(),
      expect.objectContaining({
        address: TEST_ASSET,
        functionName: "allowance",
        args: [TEST_PRIMARY_ADDRESS, TEST_VAULT],
      })
    );
    expect(mockSendContractCall).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        address: TEST_ASSET,
        functionName: "approve",
      })
    );
    expect(mockSendContractCall).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        address: TEST_VAULT,
        functionName: "deposit",
      })
    );
    expect(invalidateSpy).toHaveBeenCalled();
  }, 20_000);

  describe("a deposit nobody can confirm", () => {
    const deposit = {
      gardenAddress: TEST_GARDEN as `0x${string}`,
      assetAddress: TEST_ASSET as `0x${string}`,
      vaultAddress: TEST_VAULT as `0x${string}`,
      amount: 10n,
    };
    const PENDING = { hash: `0x${"a".repeat(64)}`, sponsored: false, confirmation: "pending" };
    const allowanceCovers = () =>
      mockReadContract
        .mockResolvedValueOnce(100n) // maxDeposit
        .mockResolvedValueOnce(10n) // preview
        .mockResolvedValueOnce(10n) // allowance
        .mockResolvedValueOnce(10n); // preview again

    it.each([
      ["comes back with no receipt", () => mockSendContractCall.mockResolvedValueOnce(PENDING)],
      [
        "runs out of time waiting for one",
        () =>
          mockSendContractCall.mockRejectedValueOnce(
            Object.assign(new Error("Timed out"), { name: "WaitForTransactionReceiptTimeoutError" })
          ),
      ],
    ])("reads neither done nor failed when it %s", async (_case, arrange) => {
      allowanceCovers();
      arrange();
      const queryClient = trackedQueryClient();
      const invalidate = vi.spyOn(queryClient, "invalidateQueries");
      const { result } = renderHookWithProviders(() => useVaultDeposit(), { queryClient });

      await act(async () => {
        await expect(result.current.mutateAsync(deposit)).rejects.toSatisfy(isUnconfirmedTxError);
      });

      expect(toastService.success).not.toHaveBeenCalled();
      expect(toastService.error).not.toHaveBeenCalled();
      expect(mockErrorHandler).not.toHaveBeenCalled();
      expect(toastService.info).toHaveBeenCalledOnce();
      // It may have landed, so what the forms read straight from the chain is worth reading again.
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ["balance"] });
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ["readContract"] });
    });

    it("records a deposit that may still land as confirming, a withdraw as confirmed (PRD-1553)", async () => {
      const captured: Array<[string, Record<string, unknown>]> = [];
      const unregister = registerTelemetrySink({
        capture: (event, properties) => {
          if (event.startsWith("send_act_")) captured.push([event, properties]);
        },
      });
      try {
        allowanceCovers();
        mockSendContractCall.mockRejectedValueOnce(
          Object.assign(new Error("Timed out"), { name: "WaitForTransactionReceiptTimeoutError" })
        );
        const deposits = renderHookWithProviders(() => useVaultDeposit(), {
          queryClient: trackedQueryClient(),
        });
        await act(async () => {
          await expect(deposits.result.current.mutateAsync(deposit)).rejects.toSatisfy(
            isUnconfirmedTxError
          );
        });
        mockReadContract.mockResolvedValueOnce(100n); // maxWithdraw
        const withdrawals = renderHookWithProviders(() => useVaultWithdraw(), {
          queryClient: trackedQueryClient(),
        });
        await act(async () => {
          await withdrawals.result.current.mutateAsync({ ...deposit, amount: 5n });
        });

        expect(captured.map(([event, { act, outcome }]) => [event, act, outcome])).toEqual([
          ["send_act_started", "vault_deposit", undefined],
          ["send_act_ended", "vault_deposit", "confirming"],
          ["send_act_started", "vault_withdraw", undefined],
          ["send_act_ended", "vault_withdraw", "confirmed"],
        ]);
        const sent = JSON.stringify(captured).toLowerCase();
        for (const address of [TEST_PRIMARY_ADDRESS, TEST_GARDEN, TEST_ASSET, TEST_VAULT])
          expect(sent).not.toContain(address);
      } finally {
        unregister();
      }
    });

    it("stops before the deposit when an approval has no receipt", async () => {
      mockReadContract
        .mockResolvedValueOnce(100n) // maxDeposit
        .mockResolvedValueOnce(10n) // preview
        .mockResolvedValueOnce(0n); // allowance
      mockSendContractCall.mockResolvedValueOnce(PENDING);
      const { result } = renderHookWithProviders(() => useVaultDeposit(), {
        queryClient: trackedQueryClient(),
      });

      await act(async () => {
        await expect(result.current.mutateAsync(deposit)).rejects.toSatisfy(isUnconfirmedTxError);
      });

      expect(mockSendContractCall).toHaveBeenCalledOnce();
      expect(toastService.error).not.toHaveBeenCalled();
    });

    it("gives a form the wording, not a raw error", () => {
      const { result } = renderHookWithProviders(() =>
        useTxErrorMessages(new TransactionConfirmationPendingError())
      );

      expect(result.current.view.severity).toBe("warning");
      expect(result.current.message).toMatch(/could still go through/);
    });

    it("leaves the message to the form when errors show inline", async () => {
      allowanceCovers();
      mockSendContractCall.mockResolvedValueOnce(PENDING);
      const { result } = renderHookWithProviders(() => useVaultDeposit({ errorMode: "inline" }), {
        queryClient: trackedQueryClient(),
      });

      await act(async () => {
        await expect(result.current.mutateAsync(deposit)).rejects.toSatisfy(isUnconfirmedTxError);
      });

      expect(toastService.info).not.toHaveBeenCalled();
    });
  });

  it("skips approve when allowance is already sufficient", async () => {
    // Read sequence (no minSharesOut -> early slippage check skipped):
    // maxDeposit, preApprovalPreview, allowance (sufficient), post-approval previewDeposit
    mockReadContract
      .mockResolvedValueOnce(100n) // maxDeposit
      .mockResolvedValueOnce(10n) // preApprovalPreview
      .mockResolvedValueOnce(100n) // allowance (sufficient)
      .mockResolvedValueOnce(10n); // post-approval previewDeposit

    const queryClient = trackedQueryClient();

    const { result } = renderHookWithProviders(() => useVaultDeposit(), { queryClient });

    await act(async () => {
      await result.current.mutateAsync({
        gardenAddress: TEST_GARDEN as `0x${string}`,
        assetAddress: TEST_ASSET as `0x${string}`,
        vaultAddress: TEST_VAULT as `0x${string}`,
        amount: 10n,
      });
    });

    expect(mockSendContractCall).toHaveBeenCalledTimes(1);
    expect(mockSendContractCall).toHaveBeenCalledWith(
      expect.objectContaining({
        functionName: "deposit",
      })
    );
  });

  it("runs Octant Wallet Endow on the prepared transaction chain, not the app default chain", async () => {
    mockReadContract
      .mockResolvedValueOnce(100n) // maxDeposit
      .mockResolvedValueOnce(10n) // balanceOf (>= amount, passes pre-flight)
      .mockResolvedValueOnce(10n) // preApprovalPreview
      .mockResolvedValueOnce(0n) // allowance (insufficient)
      .mockResolvedValueOnce(10n) // refreshed allowance
      .mockResolvedValueOnce(10n); // post-approval previewDeposit

    const queryClient = trackedQueryClient();

    const { result } = renderHookWithProviders(() => useOctantVaultWalletEndow(), { queryClient });

    await act(async () => {
      await result.current.mutateAsync({
        intentKind: "wallet_endow",
        paymentMethod: "wallet",
        chainId: TEST_OCTANT_CHAIN_ID,
        vaultAddress: TEST_VAULT as `0x${string}`,
        assetAddress: TEST_ASSET as `0x${string}`,
        assetSymbol: "WETH",
        assetDecimals: 18,
        amount: 10n,
        receiver: {
          intentKind: "wallet_endow",
          paymentMethod: "wallet",
          receiverKind: "connected_wallet",
          receiverCustody: "connected_wallet",
          receiverAddress: TEST_PRIMARY_ADDRESS as `0x${string}`,
        },
      });
    });

    expect(mockReadContract).toHaveBeenCalledTimes(6);
    for (const call of mockReadContract.mock.calls) {
      expect(call[1]).toEqual(expect.objectContaining({ chainId: TEST_OCTANT_CHAIN_ID }));
    }
    expect(mockSendContractCall).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        chainId: TEST_OCTANT_CHAIN_ID,
        address: TEST_ASSET,
        functionName: "approve",
      })
    );
    expect(mockSendContractCall).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        chainId: TEST_OCTANT_CHAIN_ID,
        address: TEST_VAULT,
        functionName: "deposit",
        args: [10n, TEST_PRIMARY_ADDRESS],
      })
    );
  });

  it("emits Octant Wallet Endow lifecycle steps for approval, deposit, and success", async () => {
    const lifecycleSteps: string[] = [];
    mockReadContract
      .mockResolvedValueOnce(100n) // maxDeposit
      .mockResolvedValueOnce(10n) // balanceOf (>= amount, passes pre-flight)
      .mockResolvedValueOnce(10n) // preApprovalPreview
      .mockResolvedValueOnce(0n) // allowance (insufficient)
      .mockResolvedValueOnce(10n) // refreshed allowance
      .mockResolvedValueOnce(10n); // post-approval previewDeposit

    const queryClient = trackedQueryClient();

    const { result } = renderHookWithProviders(
      () =>
        useOctantVaultWalletEndow({
          onLifecycleStep: (step) => lifecycleSteps.push(step),
        }),
      { queryClient }
    );

    await act(async () => {
      await result.current.mutateAsync({
        intentKind: "wallet_endow",
        paymentMethod: "wallet",
        chainId: TEST_OCTANT_CHAIN_ID,
        vaultAddress: TEST_VAULT as `0x${string}`,
        assetAddress: TEST_ASSET as `0x${string}`,
        assetSymbol: "WETH",
        assetDecimals: 18,
        amount: 10n,
        receiver: {
          intentKind: "wallet_endow",
          paymentMethod: "wallet",
          receiverKind: "connected_wallet",
          receiverCustody: "connected_wallet",
          receiverAddress: TEST_PRIMARY_ADDRESS as `0x${string}`,
        },
      });
    });

    expect(lifecycleSteps).toEqual(["approval", "approvalComplete", "deposit", "success"]);
  });

  it("emits the approval reset lifecycle step when existing allowance must be cleared", async () => {
    const lifecycleSteps: string[] = [];
    mockReadContract
      .mockResolvedValueOnce(100n) // maxDeposit
      .mockResolvedValueOnce(10n) // balanceOf (>= amount, passes pre-flight)
      .mockResolvedValueOnce(10n) // preApprovalPreview
      .mockResolvedValueOnce(5n) // allowance (nonzero but insufficient)
      .mockResolvedValueOnce(10n) // refreshed allowance
      .mockResolvedValueOnce(10n); // post-approval previewDeposit

    const queryClient = trackedQueryClient();

    const { result } = renderHookWithProviders(
      () =>
        useOctantVaultWalletEndow({
          onLifecycleStep: (step) => lifecycleSteps.push(step),
        }),
      { queryClient }
    );

    await act(async () => {
      await result.current.mutateAsync({
        intentKind: "wallet_endow",
        paymentMethod: "wallet",
        chainId: TEST_OCTANT_CHAIN_ID,
        vaultAddress: TEST_VAULT as `0x${string}`,
        assetAddress: TEST_ASSET as `0x${string}`,
        assetSymbol: "WETH",
        assetDecimals: 18,
        amount: 10n,
        receiver: {
          intentKind: "wallet_endow",
          paymentMethod: "wallet",
          receiverKind: "connected_wallet",
          receiverCustody: "connected_wallet",
          receiverAddress: TEST_PRIMARY_ADDRESS as `0x${string}`,
        },
      });
    });

    expect(lifecycleSteps).toEqual([
      "approvalReset",
      "approval",
      "approvalComplete",
      "deposit",
      "success",
    ]);
    expect(mockSendContractCall).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        address: TEST_ASSET,
        functionName: "approve",
        args: [TEST_VAULT, 0n],
      })
    );
    expect(mockSendContractCall).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        address: TEST_ASSET,
        functionName: "approve",
        args: [TEST_VAULT, 10n],
      })
    );
    expect(mockSendContractCall).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        address: TEST_VAULT,
        functionName: "deposit",
        args: [10n, TEST_PRIMARY_ADDRESS],
      })
    );
  });

  it("emits approval completion before a post-approval slippage failure", async () => {
    const lifecycleSteps: string[] = [];
    mockReadContract
      .mockResolvedValueOnce(100n) // maxDeposit
      .mockResolvedValueOnce(10n) // balanceOf (>= amount, passes pre-flight)
      .mockResolvedValueOnce(100n) // preApprovalPreview
      .mockResolvedValueOnce(0n) // allowance (insufficient)
      .mockResolvedValueOnce(10n) // refreshed allowance
      .mockResolvedValueOnce(98n); // post-approval previewDeposit (< 99% min shares)

    const queryClient = trackedQueryClient();

    const { result } = renderHookWithProviders(
      () =>
        useOctantVaultWalletEndow({
          errorMode: "inline",
          onLifecycleStep: (step) => lifecycleSteps.push(step),
        }),
      { queryClient }
    );

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          intentKind: "wallet_endow",
          paymentMethod: "wallet",
          chainId: TEST_OCTANT_CHAIN_ID,
          vaultAddress: TEST_VAULT as `0x${string}`,
          assetAddress: TEST_ASSET as `0x${string}`,
          assetSymbol: "WETH",
          assetDecimals: 18,
          amount: 10n,
          receiver: {
            intentKind: "wallet_endow",
            paymentMethod: "wallet",
            receiverKind: "connected_wallet",
            receiverCustody: "connected_wallet",
            receiverAddress: TEST_PRIMARY_ADDRESS as `0x${string}`,
          },
        })
      ).rejects.toThrow(/exchange rate moved unfavorably/i);
    });

    expect(lifecycleSteps).toEqual(["approval", "approvalComplete", "error"]);
    expect(mockSendContractCall).toHaveBeenCalledTimes(1);
    expect(mockSendContractCall).toHaveBeenCalledWith(
      expect.objectContaining({
        address: TEST_ASSET,
        functionName: "approve",
        args: [TEST_VAULT, 10n],
      })
    );
  });

  it("blocks Octant Wallet Endow before approving when the wallet holds insufficient WETH", async () => {
    mockReadContract
      .mockResolvedValueOnce(100n) // maxDeposit
      .mockResolvedValueOnce(5n); // balanceOf (< amount → insufficient WETH)

    const queryClient = trackedQueryClient();

    const { result } = renderHookWithProviders(
      () => useOctantVaultWalletEndow({ errorMode: "inline" }),
      { queryClient }
    );

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          intentKind: "wallet_endow",
          paymentMethod: "wallet",
          chainId: TEST_OCTANT_CHAIN_ID,
          vaultAddress: TEST_VAULT as `0x${string}`,
          assetAddress: TEST_ASSET as `0x${string}`,
          assetSymbol: "WETH",
          assetDecimals: 18,
          amount: 10n,
          receiver: {
            intentKind: "wallet_endow",
            paymentMethod: "wallet",
            receiverKind: "connected_wallet",
            receiverCustody: "connected_wallet",
            receiverAddress: TEST_PRIMARY_ADDRESS as `0x${string}`,
          },
        })
      ).rejects.toThrow(/needs more WETH/i);
    });

    // Stops at maxDeposit + balanceOf; never previews, approves, or deposits.
    expect(mockReadContract).toHaveBeenCalledTimes(2);
    expect(mockSendContractCall).not.toHaveBeenCalled();
  });

  it("emits Octant Wallet Endow error lifecycle step on failure", async () => {
    const lifecycleSteps: string[] = [];
    mockReadContract
      .mockResolvedValueOnce(100n) // maxDeposit
      .mockResolvedValueOnce(5n); // balanceOf (< amount -> insufficient WETH)

    const queryClient = trackedQueryClient();

    const { result } = renderHookWithProviders(
      () =>
        useOctantVaultWalletEndow({
          errorMode: "inline",
          onLifecycleStep: (step) => lifecycleSteps.push(step),
        }),
      { queryClient }
    );

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          intentKind: "wallet_endow",
          paymentMethod: "wallet",
          chainId: TEST_OCTANT_CHAIN_ID,
          vaultAddress: TEST_VAULT as `0x${string}`,
          assetAddress: TEST_ASSET as `0x${string}`,
          assetSymbol: "WETH",
          assetDecimals: 18,
          amount: 10n,
          receiver: {
            intentKind: "wallet_endow",
            paymentMethod: "wallet",
            receiverKind: "connected_wallet",
            receiverCustody: "connected_wallet",
            receiverAddress: TEST_PRIMARY_ADDRESS as `0x${string}`,
          },
        })
      ).rejects.toThrow(/needs more WETH/i);
    });

    expect(lifecycleSteps).toEqual(["error"]);
  });

  const sentHash = `0x${"de".repeat(32)}` as const;
  it.each([
    [
      "past its receipt limit, naming no transaction",
      new ReceiptWaitLimitError(120_000),
      { rejects: true },
    ],
    [
      "past its receipt limit",
      new ReceiptWaitLimitError(120_000, { hash: sentHash }),
      { resolves: sentHash },
    ],
    [
      "proposed to a Safe",
      { hash: sentHash, sponsored: false, confirmation: "pending", awaiting: "safe-signers" },
      { resolves: null },
    ],
  ])(
    "records an Endow deposit %s as confirming, not failed (PRD-1553)",
    async (_case, answer, settles) => {
      const endings: unknown[] = [];
      const unregister = registerTelemetrySink({
        capture: (event, properties) => {
          if (event === "send_act_ended") endings.push(properties.outcome);
        },
      });
      try {
        mockReadContract
          .mockResolvedValueOnce(100n) // maxDeposit
          .mockResolvedValueOnce(10n) // balanceOf
          .mockResolvedValueOnce(10n) // preApprovalPreview
          .mockResolvedValueOnce(10n) // allowance (enough, so no approval)
          .mockResolvedValueOnce(10n); // post-approval previewDeposit
        if (answer instanceof Error) mockSendContractCall.mockRejectedValueOnce(answer);
        else mockSendContractCall.mockResolvedValueOnce(answer);
        const { result } = renderHookWithProviders(
          () => useOctantVaultWalletEndow({ errorMode: "inline" }),
          { queryClient: trackedQueryClient() }
        );

        let settled: { resolved: unknown } | { rejected: unknown } | undefined;
        await act(async () => {
          // A deposit naming no transaction still rejects; the others settle as submitted.
          settled = await result.current
            .mutateAsync({
              intentKind: "wallet_endow",
              paymentMethod: "wallet",
              chainId: TEST_OCTANT_CHAIN_ID,
              vaultAddress: TEST_VAULT as `0x${string}`,
              assetAddress: TEST_ASSET as `0x${string}`,
              assetSymbol: "WETH",
              assetDecimals: 18,
              amount: 10n,
              receiver: {
                intentKind: "wallet_endow",
                paymentMethod: "wallet",
                receiverKind: "connected_wallet",
                receiverCustody: "connected_wallet",
                receiverAddress: TEST_PRIMARY_ADDRESS as `0x${string}`,
              },
            })
            .then(
              (resolved) => ({ resolved }),
              (rejected: unknown) => ({ rejected })
            );
        });

        // How each case settles is the contract checkout reads (PRD-1570).
        if ("rejects" in settles) expect(settled).toHaveProperty("rejected");
        else expect(settled).toEqual({ resolved: settles.resolves });
        expect(endings).toEqual(["confirming"]);
      } finally {
        unregister();
      }
    }
  );

  const endowIntent = () =>
    ({
      intentKind: "wallet_endow",
      paymentMethod: "wallet",
      chainId: TEST_OCTANT_CHAIN_ID,
      vaultAddress: TEST_VAULT as `0x${string}`,
      assetAddress: TEST_ASSET as `0x${string}`,
      assetSymbol: "WETH",
      assetDecimals: 18,
      amount: 10n,
      receiver: {
        intentKind: "wallet_endow",
        paymentMethod: "wallet",
        receiverKind: "connected_wallet",
        receiverCustody: "connected_wallet",
        receiverAddress: TEST_PRIMARY_ADDRESS as `0x${string}`,
      },
    }) as const;

  /** Runs an Endow whose approval ends as `approval` does, in one error mode. */
  async function endowWithApproval(
    errorMode: "inline" | "auto",
    approval: { resolves: unknown } | { rejects: unknown }
  ) {
    const endings: unknown[] = [];
    const unregister = registerTelemetrySink({
      capture: (event, properties) => {
        if (event === "send_act_ended") endings.push(properties.outcome);
      },
    });
    try {
      mockReadContract
        .mockResolvedValueOnce(100n) // maxDeposit
        .mockResolvedValueOnce(10n) // balanceOf
        .mockResolvedValueOnce(10n) // preApprovalPreview
        .mockResolvedValueOnce(0n); // allowance (none, so it approves)
      if ("resolves" in approval) mockSendContractCall.mockResolvedValueOnce(approval.resolves);
      else mockSendContractCall.mockRejectedValueOnce(approval.rejects);
      const { result } = renderHookWithProviders(() => useOctantVaultWalletEndow({ errorMode }), {
        queryClient: trackedQueryClient(),
      });
      let thrown: unknown;
      await act(async () => {
        thrown = await result.current.mutateAsync(endowIntent()).catch((error: unknown) => error);
      });
      return { thrown, endings };
    } finally {
      unregister();
    }
  }

  it.each([
    [
      "a Safe only proposed",
      {
        resolves: {
          hash: sentHash,
          sponsored: false,
          confirmation: "pending",
          awaiting: "safe-signers",
        },
      },
      "SafeProposalPending",
    ],
    [
      "past its receipt limit",
      { rejects: new ReceiptWaitLimitError(120_000, { hash: sentHash }) },
      "SendStillConfirming",
    ],
  ] as const)(
    "says an Endow approval %s may still land, in both error modes, and ends confirming (PRD-1570)",
    async (_case, approval, parsedName) => {
      for (const errorMode of ["inline", "auto"] as const) {
        vi.clearAllMocks();
        const { thrown, endings } = await endowWithApproval(errorMode, approval);

        // The stage error keeps the send as its cause, so it reads as one that may still land.
        expect(thrown).toMatchObject({ name: "VaultDepositStageError", stage: "approval" });
        expect(mayStillLand(thrown)).toBe(true);
        // A Safe proposal says the Safe's owners hold it, even through the stage error.
        expect(parseContractError(thrown).name).toBe(parsedName);
        expect(endings).toEqual(["confirming"]);
        // Neither mode shows "Approval failed"; the handler says it may still land.
        expect(toastService.error).not.toHaveBeenCalled();
        expect(mockErrorHandler).toHaveBeenCalledWith(
          thrown,
          expect.objectContaining({ showToast: true })
        );
        // The deposit waits for an allowance that is not there yet.
        expect(mockSendContractCall).toHaveBeenCalledOnce();
      }
    }
  );

  it("keeps the failure message for an Endow approval that reverted (PRD-1570)", async () => {
    const { thrown, endings } = await endowWithApproval("auto", {
      rejects: new TransactionRevertedError(sentHash),
    });

    expect(mayStillLand(thrown)).toBe(false);
    expect(endings).toEqual(["failed"]);
    expect(toastService.error).toHaveBeenCalledOnce();
    expect(mockErrorHandler).toHaveBeenCalledWith(
      thrown,
      expect.objectContaining({ showToast: false })
    );
  });

  it("wraps ETH into canonical mainnet WETH before the existing vault deposit path", async () => {
    const queryClient = trackedQueryClient();

    const { result } = renderHookWithProviders(() => useWrapEthToWeth({ errorMode: "inline" }), {
      queryClient,
    });

    await act(async () => {
      await result.current.mutateAsync({
        chainId: TEST_OCTANT_CHAIN_ID,
        wethAddress: MAINNET_WETH_ADDRESS as `0x${string}`,
        amount: 10n,
      });
    });

    expect(mockSendContractCall).toHaveBeenCalledWith(
      expect.objectContaining({
        chainId: TEST_OCTANT_CHAIN_ID,
        address: MAINNET_WETH_ADDRESS,
        functionName: "deposit",
        args: [],
        value: 10n,
      })
    );
  });

  it("rejects non-canonical WETH targets before sending wrap value", async () => {
    const queryClient = trackedQueryClient();

    const { result } = renderHookWithProviders(() => useWrapEthToWeth({ errorMode: "inline" }), {
      queryClient,
    });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          chainId: TEST_OCTANT_CHAIN_ID,
          wethAddress: TEST_ASSET as `0x${string}`,
          amount: 10n,
        })
      ).rejects.toThrow("canonical Ethereum mainnet WETH");
    });

    expect(mockSendContractCall).not.toHaveBeenCalled();
  });

  it("rejects Octant Wallet Endow when the restored auth mode is not wallet", async () => {
    mockUser.authMode = "passkey";
    mockTransactionSender = {
      sendContractCall: mockSendContractCall,
      supportsSponsorship: true,
      supportsBatching: false,
      authMode: "passkey",
    };

    const queryClient = trackedQueryClient();

    const { result } = renderHookWithProviders(
      () => useOctantVaultWalletEndow({ errorMode: "inline" }),
      { queryClient }
    );

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          intentKind: "wallet_endow",
          paymentMethod: "wallet",
          chainId: TEST_OCTANT_CHAIN_ID,
          vaultAddress: TEST_VAULT as `0x${string}`,
          assetAddress: TEST_ASSET as `0x${string}`,
          assetSymbol: "WETH",
          assetDecimals: 18,
          amount: 10n,
          receiver: {
            intentKind: "wallet_endow",
            paymentMethod: "wallet",
            receiverKind: "connected_wallet",
            receiverCustody: "connected_wallet",
            receiverAddress: TEST_PRIMARY_ADDRESS as `0x${string}`,
          },
        })
      ).rejects.toThrow("Octant Wallet Endow requires a connected wallet");
    });

    expect(mockReadContract).not.toHaveBeenCalled();
    expect(mockSendContractCall).not.toHaveBeenCalled();
  });

  it("detects slippage when exchange rate moves during approval", async () => {
    // Read sequence: maxDeposit, preApprovalPreview (high), allowance (sufficient), post-approval previewDeposit (low)
    mockReadContract
      .mockResolvedValueOnce(100n) // maxDeposit
      .mockResolvedValueOnce(100n) // preApprovalPreview: 100 shares expected
      .mockResolvedValueOnce(100n) // allowance (sufficient)
      .mockResolvedValueOnce(90n); // post-approval: only 90 shares (>1% drop from 100)

    const queryClient = trackedQueryClient();

    const { result } = renderHookWithProviders(() => useVaultDeposit(), { queryClient });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          gardenAddress: TEST_GARDEN as `0x${string}`,
          assetAddress: TEST_ASSET as `0x${string}`,
          vaultAddress: TEST_VAULT as `0x${string}`,
          amount: 10n,
        })
      ).rejects.toThrow("Exchange rate moved unfavorably during approval");
    });

    // Should not have sent deposit tx
    expect(mockSendContractCall).not.toHaveBeenCalled();
  });

  it("runs single-step withdraw flow using withdraw", async () => {
    // maxWithdraw pre-check
    mockReadContract.mockResolvedValueOnce(100n);

    const queryClient = trackedQueryClient();

    const { result } = renderHookWithProviders(() => useVaultWithdraw(), { queryClient });

    await act(async () => {
      await result.current.mutateAsync({
        gardenAddress: TEST_GARDEN as `0x${string}`,
        assetAddress: TEST_ASSET as `0x${string}`,
        vaultAddress: TEST_VAULT as `0x${string}`,
        amount: 5n,
      });
    });

    expect(mockSendContractCall).toHaveBeenCalledWith(
      expect.objectContaining({
        address: TEST_VAULT,
        functionName: "withdraw",
      })
    );
  });

  it("withdraws with a 1% default maxLoss when caller omits maxLossBps", async () => {
    // Default slippage protection: 100 bps (1%) keeps users from being silently
    // haircut to zero under price-oracle distress. Audit finding #2.
    mockReadContract.mockResolvedValueOnce(100n); // maxWithdraw

    const queryClient = trackedQueryClient();

    const { result } = renderHookWithProviders(() => useVaultWithdraw(), { queryClient });

    await act(async () => {
      await result.current.mutateAsync({
        gardenAddress: TEST_GARDEN as `0x${string}`,
        assetAddress: TEST_ASSET as `0x${string}`,
        vaultAddress: TEST_VAULT as `0x${string}`,
        amount: 5n,
      });
    });

    // maxWithdraw precheck and the withdraw call must both use the safe default,
    // not VAULT_MAX_BPS (10000 = permissive 100% loss).
    expect(mockReadContract).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        functionName: "maxWithdraw",
        args: [TEST_PRIMARY_ADDRESS, 100n, []],
      })
    );
    expect(mockSendContractCall).toHaveBeenCalledWith(
      expect.objectContaining({
        functionName: "withdraw",
        args: [5n, TEST_PRIMARY_ADDRESS, TEST_PRIMARY_ADDRESS, 100n, []],
      })
    );
  });

  it("threads caller-provided maxLossBps through both maxWithdraw precheck and withdraw call", async () => {
    mockReadContract.mockResolvedValueOnce(100n); // maxWithdraw

    const queryClient = trackedQueryClient();

    const { result } = renderHookWithProviders(() => useVaultWithdraw(), { queryClient });

    await act(async () => {
      await result.current.mutateAsync({
        gardenAddress: TEST_GARDEN as `0x${string}`,
        assetAddress: TEST_ASSET as `0x${string}`,
        vaultAddress: TEST_VAULT as `0x${string}`,
        amount: 5n,
        maxLossBps: 50n,
      });
    });

    expect(mockReadContract).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        functionName: "maxWithdraw",
        args: [TEST_PRIMARY_ADDRESS, 50n, []],
      })
    );
    expect(mockSendContractCall).toHaveBeenCalledWith(
      expect.objectContaining({
        functionName: "withdraw",
        args: [5n, TEST_PRIMARY_ADDRESS, TEST_PRIMARY_ADDRESS, 50n, []],
      })
    );
  });

  it("clamps withdraw amount to maxWithdraw when within tolerance", async () => {
    const maxWithdraw = 1_000_000_000_000_000_000n;

    // maxWithdraw pre-check returns the limit
    mockReadContract.mockResolvedValueOnce(maxWithdraw);

    const queryClient = trackedQueryClient();

    const { result } = renderHookWithProviders(() => useVaultWithdraw(), { queryClient });

    // Withdraw exactly at the maxWithdraw limit should succeed
    await act(async () => {
      await result.current.mutateAsync({
        gardenAddress: TEST_GARDEN as `0x${string}`,
        assetAddress: TEST_ASSET as `0x${string}`,
        vaultAddress: TEST_VAULT as `0x${string}`,
        amount: maxWithdraw,
      });
    });

    expect(mockSendContractCall).toHaveBeenCalledWith(
      expect.objectContaining({
        functionName: "withdraw",
      })
    );
  });

  it("rejects withdraw amount above maxWithdraw", async () => {
    const maxWithdraw = 1_000_000_000_000_000_000n;

    // maxWithdraw pre-check returns the limit
    mockReadContract.mockResolvedValueOnce(maxWithdraw);

    const queryClient = trackedQueryClient();

    const { result } = renderHookWithProviders(() => useVaultWithdraw(), { queryClient });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          gardenAddress: TEST_GARDEN as `0x${string}`,
          assetAddress: TEST_ASSET as `0x${string}`,
          vaultAddress: TEST_VAULT as `0x${string}`,
          amount: maxWithdraw + 1n,
        })
      ).rejects.toThrow("Withdrawal amount exceeds the available balance");
    });

    expect(mockSendContractCall).not.toHaveBeenCalled();
  });

  it("calls OctantModule.harvest for harvest mutation", async () => {
    const queryClient = trackedQueryClient();

    const { result } = renderHookWithProviders(() => useHarvest(), { queryClient });

    await act(async () => {
      await result.current.mutateAsync({
        gardenAddress: TEST_GARDEN as `0x${string}`,
        assetAddress: TEST_ASSET as `0x${string}`,
      });
    });

    expect(mockSendContractCall).toHaveBeenCalledWith(
      expect.objectContaining({
        address: TEST_OCTANT_MODULE,
        functionName: "harvest",
      })
    );
  });

  it("calls OctantModule.emergencyPause for emergency mutation", async () => {
    const queryClient = trackedQueryClient();

    const { result } = renderHookWithProviders(() => useEmergencyPause(), { queryClient });

    await act(async () => {
      await result.current.mutateAsync({
        gardenAddress: TEST_GARDEN as `0x${string}`,
        assetAddress: TEST_ASSET as `0x${string}`,
      });
    });

    expect(mockSendContractCall).toHaveBeenCalledWith(
      expect.objectContaining({
        address: TEST_OCTANT_MODULE,
        functionName: "emergencyPause",
      })
    );
  });

  it("calls OctantModule.enableAutoAllocate for recovery mutation", async () => {
    mockReadContract.mockResolvedValueOnce(TEST_PRIMARY_ADDRESS);

    const queryClient = trackedQueryClient();

    const { result } = renderHookWithProviders(() => useEnableAutoAllocate(), { queryClient });

    await act(async () => {
      await result.current.mutateAsync({
        gardenAddress: TEST_GARDEN as `0x${string}`,
        assetAddress: TEST_ASSET as `0x${string}`,
      });
    });

    expect(mockReadContract).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        address: TEST_OCTANT_MODULE,
        functionName: "owner",
      })
    );
    expect(mockSendContractCall).toHaveBeenCalledWith(
      expect.objectContaining({
        address: TEST_OCTANT_MODULE,
        functionName: "enableAutoAllocate",
      })
    );
  });

  it("invalidates readContracts queries on enableAutoAllocate success", async () => {
    mockReadContract.mockResolvedValueOnce(TEST_PRIMARY_ADDRESS);

    const queryClient = trackedQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const { result } = renderHookWithProviders(() => useEnableAutoAllocate(), { queryClient });

    await act(async () => {
      await result.current.mutateAsync({
        gardenAddress: TEST_GARDEN as `0x${string}`,
        assetAddress: TEST_ASSET as `0x${string}`,
      });
    });

    // Should invalidate both indexed vault queries AND wagmi contract reads
    const predicateCalls = invalidateSpy.mock.calls.filter(
      (call) => call[0] && typeof call[0] === "object" && "predicate" in call[0]
    );
    expect(predicateCalls.length).toBeGreaterThan(0);
  });

  it("rejects enableAutoAllocate when caller is not module owner", async () => {
    mockReadContract.mockResolvedValueOnce("0x9999999999999999999999999999999999999999");

    const queryClient = trackedQueryClient();

    const { result } = renderHookWithProviders(() => useEnableAutoAllocate(), { queryClient });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          gardenAddress: TEST_GARDEN as `0x${string}`,
          assetAddress: TEST_ASSET as `0x${string}`,
        })
      ).rejects.toThrow("Only the OctantModule owner can enable auto-allocate");
    });

    expect(mockSendContractCall).not.toHaveBeenCalled();
  });

  it("routes through sender when authMode is passkey", async () => {
    const mockPasskeySendContractCall = vi.fn().mockResolvedValue({
      hash: "0x1111111111111111111111111111111111111111111111111111111111111111",
      sponsored: true,
    });
    mockTransactionSender = {
      sendContractCall: mockPasskeySendContractCall,
      supportsSponsorship: true,
      supportsBatching: false,
      authMode: "passkey",
    };
    mockUser.authMode = "passkey";
    mockUser.smartAccountClient = {
      account: { address: TEST_PRIMARY_ADDRESS },
      chain: { id: TEST_CHAIN_ID },
    };

    // Read sequence (no minSharesOut -> early slippage check skipped):
    // maxDeposit, preApprovalPreview, allowance (sufficient), post-approval previewDeposit
    mockReadContract
      .mockResolvedValueOnce(100n) // maxDeposit
      .mockResolvedValueOnce(10n) // preApprovalPreview
      .mockResolvedValueOnce(100n) // allowance (sufficient)
      .mockResolvedValueOnce(10n); // post-approval previewDeposit

    const queryClient = trackedQueryClient();

    const { result } = renderHookWithProviders(() => useVaultDeposit(), { queryClient });

    await act(async () => {
      await result.current.mutateAsync({
        gardenAddress: TEST_GARDEN as `0x${string}`,
        assetAddress: TEST_ASSET as `0x${string}`,
        vaultAddress: TEST_VAULT as `0x${string}`,
        amount: 10n,
      });
    });

    // The wallet-level mock should NOT have been called
    expect(mockSendContractCall).not.toHaveBeenCalled();
    // The passkey sender should have been called for the deposit
    expect(mockPasskeySendContractCall).toHaveBeenCalledWith(
      expect.objectContaining({
        address: TEST_VAULT,
        functionName: "deposit",
      })
    );
  });

  it("uses createMutationErrorHandler when a mutation fails", async () => {
    mockReadContract.mockRejectedValueOnce(new Error("boom"));

    const queryClient = trackedQueryClient();

    const { result } = renderHookWithProviders(() => useVaultDeposit(), { queryClient });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          gardenAddress: TEST_GARDEN as `0x${string}`,
          assetAddress: TEST_ASSET as `0x${string}`,
          vaultAddress: TEST_VAULT as `0x${string}`,
          amount: 10n,
        })
      ).rejects.toThrow("boom");
    });

    expect(mockErrorHandler).toHaveBeenCalled();
  });

  it("logs VaultDepositStageError diagnostics through error handler in toast mode", async () => {
    // maxDeposit returns 0 → triggers diagnostic reads
    mockReadContract
      .mockResolvedValueOnce(0n) // maxDeposit = 0
      .mockResolvedValueOnce(true) // isShutdown = true
      .mockResolvedValueOnce(0n) // depositLimit
      .mockResolvedValueOnce(0n); // totalAssets

    const queryClient = trackedQueryClient();

    const { result } = renderHookWithProviders(() => useVaultDeposit(), { queryClient });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          gardenAddress: TEST_GARDEN as `0x${string}`,
          assetAddress: TEST_ASSET as `0x${string}`,
          vaultAddress: TEST_VAULT as `0x${string}`,
          amount: 10n,
        })
      ).rejects.toThrow();
    });

    // Toast should be shown (default errorMode = "auto" → showErrorToast = true)
    expect(toastService.error).toHaveBeenCalled();
    // Error handler should ALSO be called with diagnostics metadata
    expect(mockErrorHandler).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        metadata: expect.objectContaining({
          vaultAddress: TEST_VAULT,
          isShutdown: "true",
        }),
        showToast: false,
      })
    );
  });

  it("passes showToast=false to error handler in inline mode", async () => {
    mockReadContract.mockRejectedValueOnce(new Error("boom"));

    const queryClient = trackedQueryClient();

    const { result } = renderHookWithProviders(() => useVaultDeposit({ errorMode: "inline" }), {
      queryClient,
    });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          gardenAddress: TEST_GARDEN as `0x${string}`,
          assetAddress: TEST_ASSET as `0x${string}`,
          vaultAddress: TEST_VAULT as `0x${string}`,
          amount: 10n,
        })
      ).rejects.toThrow("boom");
    });

    expect(mockErrorHandler).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ showToast: false })
    );
  });
});
