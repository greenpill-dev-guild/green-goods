/**
 * useOctantVaultRedeem Hook Tests
 * @vitest-environment happy-dom
 */

import { act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../../i18n/en.json";
import es from "../../../i18n/es.json";
import pt from "../../../i18n/pt.json";
import type { Address } from "../../../types/domain";
import { createTestQueryClient } from "../../test-utils/query-client";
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
const OTHER = "0x2222222222222222222222222222222222222222" as Address;
const VAULT = "0xaC8F844CEA2Fd75B7A5514f11974895B334fd9A5" as Address;
const OCTANT_CHAIN_ID = 1;

const mockSendContractCall = vi.fn();
const mockReadContract = vi.fn();
const mockErrorHandler = vi.fn();
const toastService = {
  loading: vi.fn(() => "toast-id"),
  dismiss: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
};

const mockUser: { authMode: string; primaryAddress: string | null } = {
  authMode: "wallet",
  primaryAddress: OWNER,
};

let mockTransactionSender: {
  sendContractCall: typeof mockSendContractCall;
  authMode: string;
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

const { useOctantVaultRedeem } = await import("../../../hooks/vault/useOctantVaultWithdraw");
const { WithdrawalCheckFailedError } = await import("../../../utils/errors/unsent-failures");
const { logger } = await import("../../../modules/app/logger");
const { classifyTxError } = await import("../../../utils/errors/tx-error-classifier");
const { parseContractError } = await import("../../../utils/errors/contract-errors");

describe("hooks/vault/useOctantVaultRedeem", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUser.authMode = "wallet";
    mockUser.primaryAddress = OWNER;
    mockSendContractCall.mockResolvedValue({ hash: "0xabc", sponsored: false });
    mockTransactionSender = { sendContractCall: mockSendContractCall, authMode: "wallet" };
  });

  it("pre-checks maxRedeem with chainId, then sends redeem and invalidates positions", async () => {
    mockReadContract.mockResolvedValueOnce(1_000n); // maxRedeem
    const queryClient = createTestQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    const { result } = renderHookWithProviders(() => useOctantVaultRedeem(), { queryClient });

    await act(async () => {
      await result.current.mutateAsync({
        chainId: OCTANT_CHAIN_ID,
        vaultAddress: VAULT,
        shares: 400n,
      });
    });

    expect(mockReadContract).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        address: VAULT,
        functionName: "maxRedeem",
        args: [OWNER, 100n, []],
        chainId: OCTANT_CHAIN_ID,
      })
    );
    expect(mockSendContractCall).toHaveBeenCalledWith(
      expect.objectContaining({
        address: VAULT,
        functionName: "redeem",
        args: [400n, OWNER, OWNER, 100n, []],
        chainId: OCTANT_CHAIN_ID,
      })
    );
    expect(invalidateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        queryKey: ["greengoods", "vaults", "octantPositions", OWNER.toLowerCase(), OCTANT_CHAIN_ID],
      })
    );
  });

  it("falls back to the TokenizedStrategy redeem overload when multistrategy maxRedeem is unavailable", async () => {
    mockReadContract.mockRejectedValueOnce(new Error("selector unavailable"));
    mockReadContract.mockResolvedValueOnce(1_000n);
    const { result } = renderHookWithProviders(() => useOctantVaultRedeem());

    await act(async () => {
      await result.current.mutateAsync({
        chainId: OCTANT_CHAIN_ID,
        vaultAddress: VAULT,
        shares: 400n,
      });
    });

    expect(mockReadContract).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({
        functionName: "maxRedeem",
        args: [OWNER, 100n, []],
        chainId: OCTANT_CHAIN_ID,
      })
    );
    expect(mockReadContract).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.objectContaining({
        functionName: "maxRedeem",
        args: [OWNER, 100n],
        chainId: OCTANT_CHAIN_ID,
      })
    );
    expect(mockSendContractCall).toHaveBeenCalledWith(
      expect.objectContaining({
        address: VAULT,
        functionName: "redeem",
        args: [400n, OWNER, OWNER, 100n],
        chainId: OCTANT_CHAIN_ID,
      })
    );
  });

  it("falls back to the plain ERC-4626 redeem overload when maxLoss overloads are unavailable", async () => {
    mockReadContract.mockRejectedValueOnce(new Error("multistrategy selector unavailable"));
    mockReadContract.mockRejectedValueOnce(new Error("tokenized selector unavailable"));
    mockReadContract.mockResolvedValueOnce(1_000n);

    const { result } = renderHookWithProviders(() => useOctantVaultRedeem());

    await act(async () => {
      await result.current.mutateAsync({
        chainId: OCTANT_CHAIN_ID,
        vaultAddress: VAULT,
        shares: 400n,
      });
    });

    expect(mockReadContract).toHaveBeenNthCalledWith(
      3,
      expect.anything(),
      expect.objectContaining({
        functionName: "maxRedeem",
        args: [OWNER],
        chainId: OCTANT_CHAIN_ID,
      })
    );
    expect(mockSendContractCall).toHaveBeenCalledWith(
      expect.objectContaining({
        address: VAULT,
        functionName: "redeem",
        args: [400n, OWNER, OWNER],
        chainId: OCTANT_CHAIN_ID,
      })
    );
  });

  // The error view shows these words as they are, so they say withdraw: Redeem belongs to vouchers.
  it.each([
    [100n, "Withdrawal exceeds the available share balance"],
    [0n, "Vault is not accepting withdrawals right now"],
  ])("rejects before signing when maxRedeem is %s", async (maxRedeem, message) => {
    mockReadContract.mockResolvedValueOnce(maxRedeem);
    const { result } = renderHookWithProviders(() => useOctantVaultRedeem());

    await act(async () => {
      await expect(
        result.current.mutateAsync({ chainId: OCTANT_CHAIN_ID, vaultAddress: VAULT, shares: 400n })
      ).rejects.toThrow(message);
    });
    expect(mockSendContractCall).not.toHaveBeenCalled();
  });

  it("says withdrawals could not be checked, never unavailable, when no redeem shape answers", async () => {
    // Each supported redeem shape is tried once, and none answers.
    for (let shape = 0; shape < 3; shape++)
      mockReadContract.mockRejectedValueOnce(new Error("rpc down"));
    const loggerError = vi.spyOn(logger, "error").mockImplementation(() => {});
    const { result } = renderHookWithProviders(() => useOctantVaultRedeem());

    await act(async () => {
      await expect(
        result.current.mutateAsync({ chainId: OCTANT_CHAIN_ID, vaultAddress: VAULT, shares: 400n })
      ).rejects.toBeInstanceOf(WithdrawalCheckFailedError);
    });
    expect(mockReadContract).toHaveBeenCalledTimes(3);
    expect(mockSendContractCall).not.toHaveBeenCalled();
    expect(loggerError).toHaveBeenCalledWith(
      expect.stringContaining("maxRedeem read failed"),
      expect.objectContaining({ vaultAddress: VAULT })
    );
    expect(mockErrorHandler).toHaveBeenCalledWith(
      expect.any(WithdrawalCheckFailedError),
      expect.anything()
    );
    loggerError.mockRestore();
  });

  // The form shows this error's translated copy, never the English message, and the toast path
  // names the same keys.
  it("gives an unchecked withdrawal copy that exists in every language", () => {
    const error = new WithdrawalCheckFailedError({ cause: new Error("rpc down") });
    const view = classifyTxError(error);
    expect(view.rawMessage).toBe("");
    const parsed = parseContractError(error);
    expect(parsed).toMatchObject({ name: "WithdrawalCheckFailed", recoverable: true });
    expect([parsed.titleKey, parsed.messageKey]).toEqual([view.titleKey, view.messageKey]);
    for (const catalog of [en, es, pt] as Record<string, string>[]) {
      expect(catalog[view.titleKey]).toEqual(expect.any(String));
      expect(catalog[view.messageKey]).toEqual(expect.any(String));
    }
    expect((en as Record<string, string>)[view.messageKey]).toBe(error.message);
  });

  it("rejects a non-mainnet chain before any read", async () => {
    const { result } = renderHookWithProviders(() => useOctantVaultRedeem());

    await act(async () => {
      await expect(
        result.current.mutateAsync({ chainId: 42161, vaultAddress: VAULT, shares: 400n })
      ).rejects.toThrow(/Ethereum mainnet/i);
    });
    expect(mockReadContract).not.toHaveBeenCalled();
    expect(mockSendContractCall).not.toHaveBeenCalled();
  });

  it("rejects when the session is not a connected wallet", async () => {
    mockUser.authMode = "passkey";
    mockTransactionSender = { sendContractCall: mockSendContractCall, authMode: "passkey" };
    const { result } = renderHookWithProviders(() => useOctantVaultRedeem());

    await act(async () => {
      await expect(
        result.current.mutateAsync({ chainId: OCTANT_CHAIN_ID, vaultAddress: VAULT, shares: 400n })
      ).rejects.toThrow(/connected wallet/i);
    });
    expect(mockSendContractCall).not.toHaveBeenCalled();
  });

  it("rejects when the owner is not the connected wallet", async () => {
    const { result } = renderHookWithProviders(() => useOctantVaultRedeem());

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          chainId: OCTANT_CHAIN_ID,
          vaultAddress: VAULT,
          shares: 400n,
          owner: OTHER,
        })
      ).rejects.toThrow(/connected wallet/i);
    });
    expect(mockSendContractCall).not.toHaveBeenCalled();
  });
});
