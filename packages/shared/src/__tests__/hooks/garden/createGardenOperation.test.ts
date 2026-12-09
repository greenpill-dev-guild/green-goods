/**
 * createGardenOperation Tests
 *
 * Tests the factory function that creates garden member operations
 * (add/remove gardeners, stewards, etc.) with transaction simulation,
 * optimistic updates, error tracking, and toast notifications.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

// ============================================
// Mocks
// ============================================

const mockFetchHatsModuleAddress = vi.fn();
vi.mock("../../../utils/blockchain/garden-hats", () => ({
  fetchHatsModuleAddress: (...args: unknown[]) => mockFetchHatsModuleAddress(...args),
}));

const mockSimulateTransaction = vi.fn();
vi.mock("../../../utils/blockchain/simulation", () => ({
  simulateTransaction: (...args: unknown[]) => mockSimulateTransaction(...args),
}));

const mockReadGardenRoleHat = vi.fn();
vi.mock("../../../utils/blockchain/garden-role-reads", () => ({
  readGardenRoleHat: (...args: unknown[]) => mockReadGardenRoleHat(...args),
}));

const mockParseContractError = vi.fn();
vi.mock("../../../utils/errors/contract-errors", () => ({
  parseContractError: (error: unknown) => mockParseContractError(error),
}));

vi.mock("../../../utils/blockchain/abis", () => ({
  HATS_MODULE_ABI: [{ type: "function", name: "grantRole" }],
}));

vi.mock("../../../utils/blockchain/garden-roles", () => ({
  GARDEN_ROLE_IDS: {
    gardener: 1n,
    steward: 2n,
    evaluator: 3n,
    owner: 4n,
    funder: 5n,
    community: 6n,
  },
}));

vi.mock("../../../components/toast", () => ({
  toastService: {
    error: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock("../../../modules/app/analytics-events", () => ({
  trackAdminMemberAddStarted: vi.fn(),
  trackAdminMemberAddSuccess: vi.fn(),
  trackAdminMemberAddFailed: vi.fn(),
  trackAdminMemberRemoveStarted: vi.fn(),
  trackAdminMemberRemoveSuccess: vi.fn(),
  trackAdminMemberRemoveFailed: vi.fn(),
}));

// ============================================
// Import after mocks
// ============================================

import { HttpRequestError } from "viem";
import { toastService } from "../../../components/toast";
import {
  createGardenOperation,
  GARDEN_OPERATIONS,
  type GardenOperationConfig,
} from "../../../hooks/garden/createGardenOperation";
import {
  trackAdminMemberAddFailed,
  trackAdminMemberAddStarted,
  trackAdminMemberAddSuccess,
} from "../../../modules/app/analytics-events";
import { WalletSender } from "../../../modules/transactions/wallet-sender";
import type { Address } from "../../../types/domain";
import { MOCK_TX_HASH } from "../../test-utils/mock-factories";
import { createFakeWagmiDeps } from "../../test-utils/transaction-fakes";

// ============================================
// Test Helpers
// ============================================

const GARDEN_ID = "0x1111111111111111111111111111111111111111" as Address;
const TARGET_ADDRESS = "0x2222222222222222222222222222222222222222" as Address;
const HATS_MODULE = "0x3333333333333333333333333333333333333333";
const USER_ADDRESS = "0x4444444444444444444444444444444444444444" as `0x${string}`;
const CHAIN_ID = 11155111;
const TX_HASH = "0xabcdef" as `0x${string}`;

function createConfig(overrides: Partial<GardenOperationConfig> = {}): GardenOperationConfig {
  return {
    memberType: "gardener",
    operationType: "add",
    messages: {
      loading: "Adding gardener...",
      success: "Gardener added",
      error: "Failed to add gardener",
    },
    ...overrides,
  };
}

function createMockSender() {
  return {
    sendContractCall: vi.fn().mockResolvedValue({ hash: TX_HASH, sponsored: true }),
    supportsSponsorship: true,
    supportsBatching: false,
    authMode: "passkey",
  } as any;
}

function createMockExecuteWithToast() {
  return vi.fn(async (action: () => Promise<any>) => {
    return await action();
  });
}

// ============================================
// Tests
// ============================================

describe("createGardenOperation", () => {
  const mockSetIsLoading = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchHatsModuleAddress.mockResolvedValue(HATS_MODULE);
    mockSimulateTransaction.mockResolvedValue({ success: true });
    mockReadGardenRoleHat.mockResolvedValue(false);
    mockParseContractError.mockReturnValue({
      name: "ContractError",
      message: "Something went wrong",
      action: undefined,
    });
  });

  // ------------------------------------------
  // Successful operation
  // ------------------------------------------

  describe("successful operation", () => {
    it.each([
      "owner",
      "steward",
      "gardener",
    ] as const)("reserves callback gas only for the %s role when adding or removing", async (memberType) => {
      const sender = createMockSender();
      for (const operationType of ["add", "remove"] as const) {
        const operation = createGardenOperation(
          GARDEN_ID,
          createConfig({ memberType, operationType }),
          sender,
          USER_ADDRESS,
          CHAIN_ID,
          createMockExecuteWithToast(),
          mockSetIsLoading
        );
        expect((await operation(TARGET_ADDRESS)).success).toBe(true);
        const call = sender.sendContractCall.mock.calls.at(-1)[0];
        expect(call.gasBuffer).toBe(memberType === "gardener" ? undefined : 1_000_000n);
      }
    });
    it("returns success with tx hash", async () => {
      const sender = createMockSender();
      const executeWithToast = createMockExecuteWithToast();
      const config = createConfig();

      const operation = createGardenOperation(
        GARDEN_ID,
        config,
        sender,
        USER_ADDRESS,
        CHAIN_ID,
        executeWithToast,
        mockSetIsLoading
      );

      const result = await operation(TARGET_ADDRESS);

      expect(result.success).toBe(true);
      expect(result.hash).toBe(TX_HASH);
    });

    it("suppresses member analytics for privacy-sensitive queue operations", async () => {
      const operation = createGardenOperation(
        GARDEN_ID,
        createConfig(),
        createMockSender(),
        USER_ADDRESS,
        CHAIN_ID,
        createMockExecuteWithToast(),
        mockSetIsLoading
      );

      await operation(TARGET_ADDRESS, { trackMemberAnalytics: false });

      expect(trackAdminMemberAddStarted).not.toHaveBeenCalled();
      expect(trackAdminMemberAddSuccess).not.toHaveBeenCalled();
      expect(trackAdminMemberAddFailed).not.toHaveBeenCalled();
    });

    it("calls simulation before transaction", async () => {
      const sender = createMockSender();
      const executeWithToast = createMockExecuteWithToast();

      const operation = createGardenOperation(
        GARDEN_ID,
        createConfig(),
        sender,
        USER_ADDRESS,
        CHAIN_ID,
        executeWithToast,
        mockSetIsLoading
      );

      await operation(TARGET_ADDRESS);

      expect(mockSimulateTransaction).toHaveBeenCalledWith(
        HATS_MODULE,
        expect.any(Array),
        "grantRole",
        [GARDEN_ID, TARGET_ADDRESS, 1n],
        USER_ADDRESS,
        CHAIN_ID
      );
    });

    it.each([
      "add",
      "remove",
    ] as const)("sends %s through the auth-mode-aware sender with role gas headroom", async (operationType) => {
      const sender = createMockSender();
      const executeWithToast = createMockExecuteWithToast();

      const operation = createGardenOperation(
        GARDEN_ID,
        createConfig({ operationType }),
        sender,
        USER_ADDRESS,
        CHAIN_ID,
        executeWithToast,
        mockSetIsLoading
      );

      await operation(TARGET_ADDRESS);

      expect(sender.sendContractCall).toHaveBeenCalledWith(
        expect.objectContaining({
          chainId: CHAIN_ID,
          account: USER_ADDRESS,
          functionName: operationType === "add" ? "grantRole" : "revokeRole",
          gasHeadroomPercent: 10,
        }),
        expect.objectContaining({ assertOwnership: expect.any(Function) })
      );
    });

    it("refuses a queued role write after its account changes", async () => {
      const sender = createMockSender();
      sender.assertOwnership = vi.fn().mockRejectedValue(new Error("submission-ownership-changed"));
      const optimistic = vi.fn();
      const operation = createGardenOperation(
        GARDEN_ID,
        createConfig(),
        sender,
        USER_ADDRESS,
        CHAIN_ID,
        createMockExecuteWithToast(),
        mockSetIsLoading,
        optimistic
      );
      expect((await operation(TARGET_ADDRESS)).success).toBe(false);
      expect(sender.assertOwnership).toHaveBeenCalledWith(USER_ADDRESS, CHAIN_ID);
      expect(optimistic).not.toHaveBeenCalled();
      expect(sender.sendContractCall).not.toHaveBeenCalled();
    });

    it("manages loading state", async () => {
      const sender = createMockSender();
      const executeWithToast = createMockExecuteWithToast();

      const operation = createGardenOperation(
        GARDEN_ID,
        createConfig(),
        sender,
        USER_ADDRESS,
        CHAIN_ID,
        executeWithToast,
        mockSetIsLoading
      );

      await operation(TARGET_ADDRESS);

      // Loading set to true at start, false in finally
      expect(mockSetIsLoading).toHaveBeenCalledWith(true);
      expect(mockSetIsLoading).toHaveBeenCalledWith(false);
    });

    it("calls optimistic update callback", async () => {
      const sender = createMockSender();
      const executeWithToast = createMockExecuteWithToast();
      const onOptimisticUpdate = vi.fn();

      const operation = createGardenOperation(
        GARDEN_ID,
        createConfig(),
        sender,
        USER_ADDRESS,
        CHAIN_ID,
        executeWithToast,
        mockSetIsLoading,
        onOptimisticUpdate
      );

      await operation(TARGET_ADDRESS);

      expect(onOptimisticUpdate).toHaveBeenCalledWith({
        memberType: "gardener",
        operationType: "add",
        targetAddress: TARGET_ADDRESS,
      });
    });

    it("uses revokeRole for remove operations", async () => {
      const sender = createMockSender();
      const executeWithToast = createMockExecuteWithToast();

      const operation = createGardenOperation(
        GARDEN_ID,
        createConfig({ operationType: "remove" }),
        sender,
        USER_ADDRESS,
        CHAIN_ID,
        executeWithToast,
        mockSetIsLoading
      );

      await operation(TARGET_ADDRESS);

      expect(mockSimulateTransaction).toHaveBeenCalledWith(
        HATS_MODULE,
        expect.any(Array),
        "revokeRole",
        expect.any(Array),
        USER_ADDRESS,
        CHAIN_ID
      );
      // Only adds can be no-ops worth guarding; removals skip the role read.
      expect(mockReadGardenRoleHat).not.toHaveBeenCalled();
    });
  });

  // ------------------------------------------
  // Role pre-flight (adds)
  // ------------------------------------------

  describe("role pre-flight", () => {
    it("never asks the wallet when the target already holds the role", async () => {
      mockReadGardenRoleHat.mockResolvedValue(true);
      const sender = createMockSender();
      const onOptimisticUpdate = vi.fn();
      const config = createConfig();
      config.messages.alreadyHeld = (address) => `${address} is already a Gardener.`;

      const operation = createGardenOperation(
        GARDEN_ID,
        config,
        sender,
        USER_ADDRESS,
        CHAIN_ID,
        createMockExecuteWithToast(),
        mockSetIsLoading,
        onOptimisticUpdate
      );

      const result = await operation(TARGET_ADDRESS);

      expect(result).toEqual({ success: true, alreadyHeld: true });
      // Exact hat membership, read from the module the grant would call.
      expect(mockReadGardenRoleHat).toHaveBeenCalledWith(
        GARDEN_ID,
        TARGET_ADDRESS,
        "gardener",
        CHAIN_ID,
        HATS_MODULE
      );
      expect(mockSimulateTransaction).not.toHaveBeenCalled();
      expect(sender.sendContractCall).not.toHaveBeenCalled();
      expect(trackAdminMemberAddStarted).not.toHaveBeenCalled();
      // The cached roster catches up with the chain, and the steward hears why
      // no wallet prompt appeared.
      expect(onOptimisticUpdate).toHaveBeenCalledWith({
        memberType: "gardener",
        operationType: "add",
        targetAddress: TARGET_ADDRESS,
      });
      expect(toastService.info).toHaveBeenCalledWith({
        message: `${TARGET_ADDRESS} is already a Gardener.`,
      });
      expect(mockSetIsLoading).toHaveBeenLastCalledWith(false);
    });

    it("fails open to the normal add when the role read errors", async () => {
      mockReadGardenRoleHat.mockRejectedValue(new Error("RPC unavailable"));
      const sender = createMockSender();

      const operation = createGardenOperation(
        GARDEN_ID,
        createConfig(),
        sender,
        USER_ADDRESS,
        CHAIN_ID,
        createMockExecuteWithToast(),
        mockSetIsLoading
      );

      const result = await operation(TARGET_ADDRESS);

      expect(result.success).toBe(true);
      expect(result.hash).toBe(TX_HASH);
      expect(mockSimulateTransaction).toHaveBeenCalled();
      expect(sender.sendContractCall).toHaveBeenCalled();
    });
  });

  // ------------------------------------------
  // Failure cases
  // ------------------------------------------

  describe("failure cases", () => {
    it("returns error when wallet not connected", async () => {
      const operation = createGardenOperation(
        GARDEN_ID,
        createConfig(),
        null as any,
        undefined as any,
        CHAIN_ID,
        vi.fn(),
        mockSetIsLoading
      );

      const result = await operation(TARGET_ADDRESS);

      expect(result.success).toBe(false);
      expect(result.error?.name).toBe("WalletNotConnected");
      // Nothing was sent, so nothing can land.
      expect(result.error?.cannotLand).toBe(true);
    });

    it("returns error when hats module not found", async () => {
      mockFetchHatsModuleAddress.mockResolvedValue(null);

      const operation = createGardenOperation(
        GARDEN_ID,
        createConfig(),
        createMockSender(),
        USER_ADDRESS,
        CHAIN_ID,
        createMockExecuteWithToast(),
        mockSetIsLoading
      );

      const result = await operation(TARGET_ADDRESS);

      expect(result.success).toBe(false);
      expect(result.error?.name).toBe("HatsModuleNotConfigured");
      expect(result.error?.cannotLand).toBe(true);
    });

    it("returns error when simulation fails", async () => {
      mockSimulateTransaction.mockResolvedValue({
        success: false,
        error: { name: "SimulationFailed", message: "Reverted" },
      });

      const operation = createGardenOperation(
        GARDEN_ID,
        createConfig(),
        createMockSender(),
        USER_ADDRESS,
        CHAIN_ID,
        createMockExecuteWithToast(),
        mockSetIsLoading
      );

      const result = await operation(TARGET_ADDRESS);

      expect(result.success).toBe(false);
      expect(result.error?.name).toBe("SimulationFailed");
      expect(result.error?.cannotLand).toBe(true);
    });

    it("returns parsed error when transaction throws", async () => {
      const sender = createMockSender();
      sender.sendContractCall.mockRejectedValue(new Error("Tx reverted"));

      const executeWithToast = vi.fn(async (action: () => Promise<any>) => {
        return await action();
      });

      const operation = createGardenOperation(
        GARDEN_ID,
        createConfig(),
        sender,
        USER_ADDRESS,
        CHAIN_ID,
        executeWithToast,
        mockSetIsLoading
      );

      const result = await operation(TARGET_ADDRESS);

      expect(result.success).toBe(false);
      expect(mockParseContractError).toHaveBeenCalled();
    });

    it("returns optimistic update metadata when a transaction throws after optimistic apply", async () => {
      const sender = createMockSender();
      sender.sendContractCall.mockRejectedValue(new Error("Tx reverted"));
      const onOptimisticUpdate = vi.fn();

      const operation = createGardenOperation(
        GARDEN_ID,
        createConfig({ operationType: "remove" }),
        sender,
        USER_ADDRESS,
        CHAIN_ID,
        createMockExecuteWithToast(),
        mockSetIsLoading,
        onOptimisticUpdate
      );

      const result = await operation(TARGET_ADDRESS);

      expect(onOptimisticUpdate).toHaveBeenCalledWith({
        memberType: "gardener",
        operationType: "remove",
        targetAddress: TARGET_ADDRESS,
      });
      expect(result.success).toBe(false);
      expect(result.optimisticUpdate).toEqual({
        memberType: "gardener",
        operationType: "remove",
        targetAddress: TARGET_ADDRESS,
      });
    });

    it("marks only a failed send that cannot land: one that went out may still land", async () => {
      // A real wallet sender, with only the wallet and the RPC behind its receipt wait stubbed.
      const wallet = createFakeWagmiDeps();
      wallet.getAccount = () => ({ address: USER_ADDRESS });
      const estimateGas = vi.fn(async () => 2_300_000n);
      const remove = createGardenOperation(
        GARDEN_ID,
        createConfig({ operationType: "remove" }),
        new WalletSender(wallet.config, wallet.writeContractAsync, undefined, {
          ...wallet,
          estimateGas,
        }),
        USER_ADDRESS,
        CHAIN_ID,
        createMockExecuteWithToast(),
        mockSetIsLoading
      );

      // The removal went out, then the RPC answered its receipt poll with a 503.
      wallet.waitForTransactionReceipt.mockRejectedValueOnce(
        new HttpRequestError({
          url: "https://rpc.test",
          status: 503,
          body: { method: "eth_getTransactionReceipt", params: [MOCK_TX_HASH] },
        })
      );
      const lost = await remove(TARGET_ADDRESS);
      expect(lost.success).toBe(false);
      expect(lost.error).not.toHaveProperty("cannotLand");
      expect(wallet.writeContractAsync).toHaveBeenCalledWith(
        expect.objectContaining({ gas: 2_530_000n })
      );

      // Its receipt showed a revert.
      wallet.waitForTransactionReceipt.mockResolvedValueOnce({ status: "reverted" });
      expect((await remove(TARGET_ADDRESS)).error?.cannotLand).toBe(true);

      // The wallet would not change network, so nothing reached it.
      wallet.ensureWalletChain.mockRejectedValueOnce(new Error("Network switch rejected"));
      expect((await remove(TARGET_ADDRESS)).error?.cannotLand).toBe(true);
      expect(wallet.writeContractAsync).toHaveBeenCalledTimes(2);

      // A gas quote failure happens before any wallet prompt, so no retry can duplicate a send.
      estimateGas.mockRejectedValueOnce(new Error("Gas reader unavailable"));
      expect((await remove(TARGET_ADDRESS)).error?.cannotLand).toBe(true);
      expect(wallet.writeContractAsync).toHaveBeenCalledTimes(2);
    });

    it("notifies onBroadcast once when the sender reports broadcast reference and hash", async () => {
      const sender = createMockSender();
      const onBroadcast = vi.fn();
      sender.sendContractCall.mockImplementation(
        async (
          _call: unknown,
          opts?: { onBroadcastReference?: () => Promise<void>; onBroadcast?: () => Promise<void> }
        ) => {
          await opts?.onBroadcastReference?.();
          await opts?.onBroadcast?.();
          return { hash: TX_HASH, sponsored: false };
        }
      );

      const operation = createGardenOperation(
        GARDEN_ID,
        createConfig({ memberType: "gardener", operationType: "remove" }),
        sender,
        USER_ADDRESS,
        CHAIN_ID,
        createMockExecuteWithToast(),
        mockSetIsLoading
      );

      const result = await operation(TARGET_ADDRESS, { onBroadcast });
      expect(result.success).toBe(true);
      expect(onBroadcast).toHaveBeenCalledTimes(1);
    });
  });
});

// ============================================
// Pre-defined operations
// ============================================

describe("GARDEN_OPERATIONS", () => {
  it("defines all role add/remove pairs", () => {
    expect(GARDEN_OPERATIONS.addGardener).toEqual({
      memberType: "gardener",
      operationType: "add",
    });
    expect(GARDEN_OPERATIONS.removeGardener).toEqual({
      memberType: "gardener",
      operationType: "remove",
    });
    expect(GARDEN_OPERATIONS.addSteward).toEqual({
      memberType: "steward",
      operationType: "add",
    });
    expect(GARDEN_OPERATIONS.removeSteward).toEqual({
      memberType: "steward",
      operationType: "remove",
    });
    expect(GARDEN_OPERATIONS.addEvaluator).toEqual({
      memberType: "evaluator",
      operationType: "add",
    });
    expect(GARDEN_OPERATIONS.removeEvaluator).toEqual({
      memberType: "evaluator",
      operationType: "remove",
    });
  });

  it("includes owner, funder, and community roles", () => {
    expect(GARDEN_OPERATIONS.addOwner.memberType).toBe("owner");
    expect(GARDEN_OPERATIONS.addFunder.memberType).toBe("funder");
    expect(GARDEN_OPERATIONS.addCommunity.memberType).toBe("community");
  });
});
