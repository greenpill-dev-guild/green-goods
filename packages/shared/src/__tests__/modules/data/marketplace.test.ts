/**
 * Marketplace Data Functions Tests
 *
 * Tests for on-chain read functions and event log queries
 * for the HypercertMarketplaceAdapter and HypercertsModule contracts.
 */

import type { Address } from "viem";
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";

// We mock the dependencies before importing the module under test
vi.mock("../../../config/pimlico", () => ({
  createPublicClientForChain: vi.fn(),
}));

vi.mock("../../../utils/blockchain/contracts", () => ({
  getNetworkContracts: vi.fn(),
}));

vi.mock("../../../modules/app/logger", () => ({
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));

import { createPublicClientForChain } from "../../../config/pimlico";
import { logger } from "../../../modules/app/logger";
import { getRegisteredOrders, getTradeHistory } from "../../../modules/data/marketplace";
import { getNetworkContracts } from "../../../utils/blockchain/contracts";

// ============================================
// Test Constants
// ============================================

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as Address;
const MOCK_ADAPTER_ADDRESS = "0xAdapterAddress000000000000000000000000000" as Address;
const MOCK_MODULE_ADDRESS = "0xModuleAddress0000000000000000000000000000" as Address;
const MOCK_GARDEN_ADDRESS = "0xGardenAddress0000000000000000000000000000" as Address;
const MOCK_SELLER_ADDRESS = "0xSellerAddress0000000000000000000000000000" as Address;
const MOCK_CURRENCY_ADDRESS = "0xCurrencyAddress00000000000000000000000000" as Address;
const MOCK_RECIPIENT_ADDRESS = "0xRecipientAddr0000000000000000000000000000" as Address;
const CHAIN_ID = 11155111;

// ============================================
// Test Helpers
// ============================================

function createMockContracts(overrides: Partial<Record<string, string>> = {}) {
  return {
    marketplaceAdapter: MOCK_ADAPTER_ADDRESS,
    hypercertsModule: MOCK_MODULE_ADDRESS,
    gardenToken: "0x1111111111111111111111111111111111111111",
    actionRegistry: "0x2222222222222222222222222222222222222222",
    ...overrides,
  };
}

function createMockPublicClient() {
  return {
    readContract: vi.fn(),
    getLogs: vi.fn(),
    getBlock: vi.fn(),
    multicall: vi.fn(),
  };
}

// ============================================
// getRegisteredOrders Tests
// ============================================

describe("getRegisteredOrders", () => {
  let mockClient: ReturnType<typeof createMockPublicClient>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockClient = createMockPublicClient();
    (createPublicClientForChain as Mock).mockReturnValue(mockClient);
    (getNetworkContracts as Mock).mockReturnValue(createMockContracts());
  });

  it("returns empty array when marketplaceAdapter is zero address", async () => {
    (getNetworkContracts as Mock).mockReturnValue(
      createMockContracts({ marketplaceAdapter: ZERO_ADDRESS })
    );

    const result = await getRegisteredOrders(MOCK_GARDEN_ADDRESS, CHAIN_ID);
    expect(result).toEqual([]);
    expect(mockClient.readContract).not.toHaveBeenCalled();
  });

  it("returns empty array when hypercertsModule is zero address", async () => {
    (getNetworkContracts as Mock).mockReturnValue(
      createMockContracts({ hypercertsModule: ZERO_ADDRESS })
    );

    const result = await getRegisteredOrders(MOCK_GARDEN_ADDRESS, CHAIN_ID);
    expect(result).toEqual([]);
  });

  it("returns empty array when garden has no hypercerts", async () => {
    mockClient.readContract.mockResolvedValueOnce([]); // getGardenHypercerts returns empty

    const result = await getRegisteredOrders(MOCK_GARDEN_ADDRESS, CHAIN_ID);
    expect(result).toEqual([]);
  });

  it("queries activeOrders for each hypercert ID and returns matching orders", async () => {
    // getGardenHypercerts returns two hypercert IDs
    mockClient.readContract.mockResolvedValueOnce([42n, 43n]);

    // multicall: activeOrders returns order IDs [1n, 0n] (second has no active order)
    mockClient.multicall.mockResolvedValueOnce([
      { result: 1n, status: "success" },
      { result: 0n, status: "success" },
    ]);

    // multicall: orders(1) returns order details
    mockClient.multicall.mockResolvedValueOnce([
      {
        result: [
          42n, // hypercertId
          "0x", // encodedMakerAsk
          "0x", // signature
          10000000000000n, // pricePerUnit
          1n, // minUnitAmount
          2n ** 256n - 1n, // maxUnitAmount
          MOCK_SELLER_ADDRESS, // seller
          MOCK_CURRENCY_ADDRESS, // currency
          1711929600n, // endTime
          true, // active
        ],
        status: "success",
      },
    ]);

    const result = await getRegisteredOrders(MOCK_GARDEN_ADDRESS, CHAIN_ID);
    expect(result).toHaveLength(1);
    expect(result[0].orderId).toBe(1);
    expect(result[0].hypercertId).toBe(42n);
    expect(result[0].active).toBe(true);
    expect(result[0].seller).toBe(MOCK_SELLER_ADDRESS);
  });

  it("logs a failed read and passes it on, so it is not taken for an empty list", async () => {
    mockClient.readContract.mockRejectedValueOnce(new Error("RPC timeout"));

    await expect(getRegisteredOrders(MOCK_GARDEN_ADDRESS, CHAIN_ID)).rejects.toThrow("RPC timeout");
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining("Failed to fetch registered orders"),
      expect.objectContaining({ source: "getRegisteredOrders" })
    );
  });
});

// ============================================
// getTradeHistory Tests
// ============================================

describe("getTradeHistory", () => {
  let mockClient: ReturnType<typeof createMockPublicClient>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockClient = createMockPublicClient();
    (createPublicClientForChain as Mock).mockReturnValue(mockClient);
    (getNetworkContracts as Mock).mockReturnValue(createMockContracts());
  });

  it("returns empty array when marketplaceAdapter is zero address", async () => {
    (getNetworkContracts as Mock).mockReturnValue(
      createMockContracts({ marketplaceAdapter: ZERO_ADDRESS })
    );

    const result = await getTradeHistory(42n, CHAIN_ID);
    expect(result).toEqual([]);
  });

  it("parses FractionPurchased event logs into FractionTrade objects", async () => {
    mockClient.getLogs.mockResolvedValueOnce([
      {
        args: {
          orderId: 1n,
          hypercertId: 42n,
          recipient: MOCK_RECIPIENT_ADDRESS,
          units: 500n,
          payment: 5000000000000000n,
        },
        blockNumber: 100n,
        transactionHash: "0xabc123" as `0x${string}`,
      },
    ]);

    // getBlock for timestamp
    mockClient.getBlock = vi.fn().mockResolvedValueOnce({ timestamp: 1704067200n });

    const result = await getTradeHistory(42n, CHAIN_ID);
    expect(result).toHaveLength(1);
    expect(result[0].orderId).toBe(1);
    expect(result[0].hypercertId).toBe(42n);
    expect(result[0].recipient).toBe(MOCK_RECIPIENT_ADDRESS);
    expect(result[0].units).toBe(500n);
    expect(result[0].payment).toBe(5000000000000000n);
    expect(result[0].txHash).toBe("0xabc123");
  });

  it("returns empty array when no events found", async () => {
    mockClient.getLogs.mockResolvedValueOnce([]);

    const result = await getTradeHistory(42n, CHAIN_ID);
    expect(result).toEqual([]);
  });

  it("logs a failed read and passes it on, so it is not taken for an empty history", async () => {
    mockClient.getLogs.mockRejectedValueOnce(new Error("getLogs failed"));

    await expect(getTradeHistory(42n, CHAIN_ID)).rejects.toThrow("getLogs failed");
    expect(logger.error).toHaveBeenCalled();
  });
});
