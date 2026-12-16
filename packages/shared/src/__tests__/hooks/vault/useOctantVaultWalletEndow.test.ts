/**
 * useOctantVaultWalletEndow Hook Tests
 *
 * Covers the fund-moving deposit mutation: the approve-reset → approve → deposit
 * ordering, the pre-flight balance gate, and the post-approval slippage guard
 * (which must fail closed when the fresh preview reads zero).
 *
 * @vitest-environment happy-dom
 */

import { act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ENABLED_BATCHES } from "../../../modules/transactions/batch-enablement";
import type { BatchOperations } from "../../../modules/transactions/batch-types";
import type { TransactionSender } from "../../../modules/transactions/types";
import type { OctantVaultWalletEndowPreparedTransaction } from "../../../modules/vault-crowdfunding";
import type { Address } from "../../../types/domain";
import { renderHookWithProviders } from "../../test-utils/render-helpers";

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

const OWNER = "0x1111111111111111111111111111111111111111" as Address;
const VAULT = "0xaC8F844CEA2Fd75B7A5514f11974895B334fd9A5" as Address;
const ASSET = "0x2222222222222222222222222222222222222222" as Address;
const OCTANT_CHAIN_ID = 1;
const AMOUNT = 1_000n;
const LARGE = 10n ** 30n;

const mockSendContractCall = vi.fn();
const mockReadContract = vi.fn();
const mockErrorHandler = vi.fn();
const toastService = {
  loading: vi.fn(() => "toast-id"),
  dismiss: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
};

const mockUser: { authMode: string; primaryAddress: string | null } = {
  authMode: "wallet",
  primaryAddress: OWNER,
};

let mockTransactionSender: {
  sendContractCall: typeof mockSendContractCall;
  authMode: string;
  batches?: BatchOperations;
  getBatchCapability?: TransactionSender["getBatchCapability"];
} | null = null;

vi.mock("../../../hooks/auth/useUser", () => ({ useUser: () => mockUser }));
vi.mock("../../../hooks/blockchain/useTransactionSender", () => ({
  useTransactionSender: () => mockTransactionSender,
}));
vi.mock("@wagmi/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@wagmi/core")>()),
  readContract: (...args: unknown[]) => mockReadContract(...args),
}));
vi.mock("../../../config/wallet-config", () => ({ getWagmiConfig: () => ({}) }));
vi.mock("../../../components/toast", () => ({ toastService }));
vi.mock("../../../utils/errors/mutation-error-handler", () => ({
  createMutationErrorHandler: () => mockErrorHandler,
}));

const { useOctantVaultWalletEndow } = await import(
  "../../../hooks/vault/useOctantVaultWalletEndow"
);

function makeTransaction(
  overrides: Partial<OctantVaultWalletEndowPreparedTransaction> = {}
): OctantVaultWalletEndowPreparedTransaction {
  return {
    intentKind: "wallet_endow",
    paymentMethod: "wallet",
    chainId: OCTANT_CHAIN_ID,
    vaultAddress: VAULT,
    assetAddress: ASSET,
    assetSymbol: "WETH",
    assetDecimals: 18,
    amount: AMOUNT,
    receiver: {
      intentKind: "wallet_endow",
      paymentMethod: "wallet",
      receiverKind: "connected_wallet",
      receiverCustody: "connected_wallet",
      receiverAddress: OWNER,
    },
    ...overrides,
  };
}

// Route reads by contract function name so the hook's conditional branches don't
// make the mock order brittle. previewDeposit is read twice (pre-approval, then
// fresh); allowance up to twice (initial, then refreshed after approve).
function setupReads(opts: {
  maxDeposit?: bigint;
  balance?: bigint;
  previews?: bigint[];
  allowances?: bigint[];
}) {
  const maxDeposit = opts.maxDeposit ?? LARGE;
  const balance = opts.balance ?? AMOUNT;
  const previewQueue = [...(opts.previews ?? [AMOUNT, AMOUNT])];
  const allowanceQueue = [...(opts.allowances ?? [AMOUNT])];
  mockReadContract.mockImplementation((_config: unknown, params: { functionName: string }) => {
    switch (params.functionName) {
      case "maxDeposit":
        return Promise.resolve(maxDeposit);
      case "balanceOf":
        return Promise.resolve(balance);
      case "previewDeposit":
        return Promise.resolve(previewQueue.shift() ?? 0n);
      case "allowance":
        return Promise.resolve(allowanceQueue.shift() ?? 0n);
      default:
        return Promise.resolve(0n);
    }
  });
}

const depositPolicy = vi.hoisted(() => ({ enabled: true }));

vi.mock("../../../config/app", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../config/app")>()),
  get ENDOWMENT_DEPOSITS_ENABLED() {
    return depositPolicy.enabled;
  },
}));

describe("hooks/vault/useOctantVaultWalletEndow", () => {
  beforeEach(() => {
    depositPolicy.enabled = true;
    vi.clearAllMocks();
    mockUser.authMode = "wallet";
    mockUser.primaryAddress = OWNER;
    mockSendContractCall.mockResolvedValue({ hash: "0xabc", sponsored: false });
    mockTransactionSender = { sendContractCall: mockSendContractCall, authMode: "wallet" };
  });

  it("refuses a prepared endowment before asking the wallet to sign while deposits are paused", async () => {
    depositPolicy.enabled = false;
    const { result } = renderHookWithProviders(() =>
      useOctantVaultWalletEndow({ errorMode: "inline" })
    );

    await act(async () => {
      await expect(result.current.mutateAsync(makeTransaction())).rejects.toThrow(
        "New endowment deposits are paused"
      );
    });

    expect(mockSendContractCall).not.toHaveBeenCalled();
  });

  it("resets a partial allowance to zero, re-approves the amount, then deposits — in order", async () => {
    // Existing allowance is non-zero but below the amount → must reset to 0 first
    // (USDT-style tokens reject a non-zero→non-zero approve), then approve the
    // full amount, then deposit. Refreshed allowance covers the amount.
    setupReads({ allowances: [AMOUNT / 2n, AMOUNT], previews: [AMOUNT, AMOUNT] });

    const { result } = renderHookWithProviders(() => useOctantVaultWalletEndow());

    await act(async () => {
      await result.current.mutateAsync(makeTransaction());
    });

    const calls = mockSendContractCall.mock.calls.map((c) => c[0]);
    expect(calls).toHaveLength(3);
    expect(calls[0]).toMatchObject({
      address: ASSET,
      functionName: "approve",
      args: [VAULT, 0n],
      chainId: OCTANT_CHAIN_ID,
    });
    expect(calls[1]).toMatchObject({
      address: ASSET,
      functionName: "approve",
      args: [VAULT, AMOUNT],
      chainId: OCTANT_CHAIN_ID,
    });
    expect(calls[2]).toMatchObject({
      address: VAULT,
      functionName: "deposit",
      args: [AMOUNT, OWNER],
      chainId: OCTANT_CHAIN_ID,
    });
  });

  it("settles a deposit past its receipt limit as submitted, never as failed", async () => {
    // It went out and may still land: a failure here would offer to deposit again (PRD-1551).
    setupReads({});
    const { ReceiptWaitLimitError } = await import("../../../modules/transactions/types");
    mockSendContractCall.mockRejectedValueOnce(
      new ReceiptWaitLimitError(120_000, { hash: `0x${"de".repeat(32)}` })
    );

    const { result } = renderHookWithProviders(() => useOctantVaultWalletEndow());
    let hash: unknown;
    await act(async () => {
      hash = await result.current.mutateAsync(makeTransaction());
    });

    expect(hash).toBe(`0x${"de".repeat(32)}`);
    expect(toastService.info).toHaveBeenCalledOnce();
    expect(toastService.success).not.toHaveBeenCalled();
    expect(mockErrorHandler).not.toHaveBeenCalled();
  });

  it("rejects with insufficientBalance before any approval when the wallet holds too little WETH", async () => {
    setupReads({ balance: AMOUNT - 1n });

    const { result } = renderHookWithProviders(() => useOctantVaultWalletEndow());

    await act(async () => {
      await expect(result.current.mutateAsync(makeTransaction())).rejects.toMatchObject({
        reason: "insufficientBalance",
      });
    });

    // Pre-flight gate must fire before any signature is requested.
    expect(mockSendContractCall).not.toHaveBeenCalled();
  });

  it("fails closed as slippage when the post-approval preview reads zero", async () => {
    // Allowance already covers the amount (approval skipped). The pre-approval
    // preview is positive but the fresh preview reads 0n — the guard must abort,
    // not deposit blind. Regression lock for the freshShares-vs-expectedShares fix.
    setupReads({ allowances: [AMOUNT], previews: [AMOUNT, 0n] });

    const { result } = renderHookWithProviders(() => useOctantVaultWalletEndow());

    await act(async () => {
      await expect(result.current.mutateAsync(makeTransaction())).rejects.toMatchObject({
        reason: "slippage",
      });
    });

    expect(mockSendContractCall).not.toHaveBeenCalled();
  });

  it("rejects a non-mainnet chain before any read or signature", async () => {
    setupReads({});

    const { result } = renderHookWithProviders(() => useOctantVaultWalletEndow());

    await act(async () => {
      await expect(result.current.mutateAsync(makeTransaction({ chainId: 42161 }))).rejects.toThrow(
        /Ethereum mainnet/i
      );
    });

    expect(mockReadContract).not.toHaveBeenCalled();
    expect(mockSendContractCall).not.toHaveBeenCalled();
  });
});

describe("Octant atomic checkout guard", () => {
  const weth = "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2" as Address;
  const list = vi.fn<BatchOperations["list"]>(async () => []);
  const execute = vi.fn<BatchOperations["execute"]>();
  const capability = vi.fn<NonNullable<TransactionSender["getBatchCapability"]>>(async (scope) => ({
    ...scope,
    atomic: "supported",
  }));
  const transaction = () =>
    makeTransaction({ assetAddress: weth, atomic: true, wrapAmount: AMOUNT / 2n });
  beforeEach(() => {
    vi.clearAllMocks();
    mockUser.authMode = "wallet";
    mockUser.primaryAddress = OWNER;
    list.mockResolvedValue([]);
    capability.mockImplementation(async (scope) => ({ ...scope, atomic: "supported" }));
    mockTransactionSender = {
      authMode: "wallet",
      sendContractCall: mockSendContractCall,
      getBatchCapability: capability,
      batches: { list, execute } as unknown as BatchOperations,
    };
    setupReads({ balance: AMOUNT / 2n, allowances: [0n], previews: [AMOUNT, AMOUNT] });
  });

  it("refuses the unlisted rail without probing or falling back to individual sends", async () => {
    const { result } = renderHookWithProviders(() => useOctantVaultWalletEndow());
    await act(async () => {
      await expect(result.current.mutateAsync(transaction())).rejects.toThrow(
        "batch-capability-unsupported"
      );
    });
    expect(capability).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(mockSendContractCall).not.toHaveBeenCalled();
  });

  it("rejects a changed shortfall before a signature", async () => {
    const { result } = renderHookWithProviders(() => useOctantVaultWalletEndow());
    await act(async () => {
      await expect(
        result.current.mutateAsync({ ...transaction(), wrapAmount: 1n })
      ).rejects.toThrow("batch-intent-changed");
    });
    expect(execute).not.toHaveBeenCalled();
    expect(mockSendContractCall).not.toHaveBeenCalled();
  });

  it("stops a plain-wallet retry while a previous batch still holds the vault", async () => {
    list.mockResolvedValue([
      { prepared: { domain: `vault-deposit:${VAULT.toLowerCase()}` }, status: "unresolved" },
    ] as never);
    const { result } = renderHookWithProviders(() => useOctantVaultWalletEndow());
    await act(async () => {
      await expect(result.current.mutateAsync(makeTransaction())).rejects.toMatchObject({
        name: "TransactionConfirmationPendingError",
      });
    });
    expect(mockSendContractCall).not.toHaveBeenCalled();
  });

  it.each([
    "supported",
    "unsupported",
    "unknown",
  ] as const)("rechecks the listed wallet capability (%s) and never splits the reviewed request", async (atomic) => {
    // Only this test installs the provisional listing; product rollout stays unchanged.
    const listing = {
      action: "vault-deposit",
      rail: "wallet",
      profile: "eip-5792",
      chainId: 1,
      asset: weth,
    } as const;
    const entries = ENABLED_BATCHES as (typeof listing)[];
    entries.push(listing);
    capability.mockImplementation(async (scope) => ({ ...scope, atomic }));
    execute.mockImplementation(async (prepared, options) => {
      await options.preflight(
        prepared,
        prepared.items.map((item) => item.id)
      );
      return { status: "unresolved" } as Awaited<ReturnType<BatchOperations["execute"]>>;
    });
    try {
      const { result } = renderHookWithProviders(() => useOctantVaultWalletEndow());
      await act(async () => {
        await expect(result.current.mutateAsync(transaction())).rejects.toMatchObject(
          atomic === "supported"
            ? { name: "TransactionConfirmationPendingError" }
            : { message: "batch-capability-unsupported" }
        );
      });
      expect(execute).toHaveBeenCalledTimes(atomic === "supported" ? 1 : 0);
      if (atomic === "supported")
        expect(execute.mock.calls[0][0].items.map((item) => item.id)).toEqual([
          "wrap",
          "approve",
          "deposit",
        ]);
      expect(mockSendContractCall).not.toHaveBeenCalled();
    } finally {
      entries.splice(entries.indexOf(listing), 1);
    }
  });
});
