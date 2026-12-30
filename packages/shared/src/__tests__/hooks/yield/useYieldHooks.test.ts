/**
 * Yield Hook Tests
 * @vitest-environment happy-dom
 *
 * Tests the useYieldAllocations query hook.
 */

import type { QueryClient } from "@tanstack/react-query";
import { waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestQueryClient } from "../../test-utils/query-client";
import { renderHookWithProviders } from "../../test-utils/render-helpers";

const TEST_CHAIN_ID = 11155111;
const TEST_GARDEN = "0x3333333333333333333333333333333333333333";
const TEST_ASSET = "0x4444444444444444444444444444444444444444";

vi.mock("../../../hooks/blockchain/useChainConfig", () => ({
  useCurrentChain: () => TEST_CHAIN_ID,
}));

vi.mock("../../../utils/blockchain/address", () => ({
  normalizeAddress: (addr: string) => addr.toLowerCase(),
}));

// Mock the indexer client for useYieldAllocations
const mockQuery = vi.fn();
vi.mock("../../../modules/data/graphql-client", () => ({
  greenGoodsIndexer: {
    query: (...args: unknown[]) => mockQuery(...args),
  },
}));

vi.mock("../../../modules/app/logger", () => ({
  logger: {
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

// Dynamic imports after mocks
const { useYieldAllocations } = await import("../../../hooks/yield/useYieldAllocations");

import type { Address } from "../../../types/domain";

describe("useYieldAllocations", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = createTestQueryClient();
  });

  it("fetches and transforms yield allocations from indexer", async () => {
    mockQuery.mockResolvedValueOnce({
      data: {
        YieldAllocation: [
          {
            garden: TEST_GARDEN,
            asset: TEST_ASSET,
            cookieJarAmount: "1000000000000000000",
            fractionsAmount: "1000000000000000000",
            juiceboxAmount: "1000000000000000000",
            totalAmount: "3000000000000000000",
            timestamp: 1700000000,
            txHash: "0xabc123",
          },
        ],
      },
    });

    const { result } = renderHookWithProviders(() => useYieldAllocations(TEST_GARDEN as Address), {
      queryClient,
    });

    // Wait for actual data (not placeholder) — placeholderData: [] makes isSuccess true immediately
    await waitFor(() => expect(result.current.allocations).toHaveLength(1));

    const alloc = result.current.allocations[0];
    expect(alloc.gardenAddress).toBe(TEST_GARDEN);
    expect(alloc.assetAddress).toBe(TEST_ASSET);
    expect(alloc.cookieJarAmount).toBe(1000000000000000000n);
    expect(alloc.fractionsAmount).toBe(1000000000000000000n);
    expect(alloc.juiceboxAmount).toBe(1000000000000000000n);
    expect(alloc.timestamp).toBe(1700000000);
    expect(alloc.txHash).toBe("0xabc123");
  });

  it("returns empty array when garden address is undefined", () => {
    const { result } = renderHookWithProviders(() => useYieldAllocations(undefined), {
      queryClient,
    });

    expect(mockQuery).not.toHaveBeenCalled();
    expect(result.current.allocations).toEqual([]);
  });

  it("propagates indexer error to React Query error state", async () => {
    mockQuery.mockResolvedValueOnce({ error: new Error("Indexer down") });

    const { result } = renderHookWithProviders(() => useYieldAllocations(TEST_GARDEN as Address), {
      queryClient,
    });

    await waitFor(() => expect(result.current.isError).toBe(true));

    expect(result.current.error).toBeInstanceOf(Error);
    expect(result.current.allocations).toEqual([]);
  });

  it("respects enabled option", () => {
    renderHookWithProviders(() => useYieldAllocations(TEST_GARDEN as Address, { enabled: false }), {
      queryClient,
    });

    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("returns empty array when indexer returns null data", async () => {
    mockQuery.mockResolvedValueOnce({ data: null });

    const { result } = renderHookWithProviders(() => useYieldAllocations(TEST_GARDEN as Address), {
      queryClient,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.allocations).toEqual([]);
  });

  it("returns empty array when YieldAllocation list is empty", async () => {
    mockQuery.mockResolvedValueOnce({
      data: { YieldAllocation: [] },
    });

    const { result } = renderHookWithProviders(() => useYieldAllocations(TEST_GARDEN as Address), {
      queryClient,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.allocations).toEqual([]);
  });

  it("transforms multiple allocation records correctly", async () => {
    mockQuery.mockResolvedValueOnce({
      data: {
        YieldAllocation: [
          {
            garden: TEST_GARDEN,
            asset: TEST_ASSET,
            cookieJarAmount: "2000000000000000000",
            fractionsAmount: "3000000000000000000",
            juiceboxAmount: "4000000000000000000",
            totalAmount: "9000000000000000000",
            timestamp: 1700000100,
            txHash: "0xdef456",
          },
          {
            garden: TEST_GARDEN,
            asset: "0x1111111111111111111111111111111111111111",
            cookieJarAmount: "500000000000000000",
            fractionsAmount: "500000000000000000",
            juiceboxAmount: "500000000000000000",
            totalAmount: "1500000000000000000",
            timestamp: 1700000000,
            txHash: "0xabc789",
          },
        ],
      },
    });

    const { result } = renderHookWithProviders(() => useYieldAllocations(TEST_GARDEN as Address), {
      queryClient,
    });

    // Wait for actual data (not placeholder) — placeholderData: [] makes isSuccess true immediately
    await waitFor(() => expect(result.current.allocations).toHaveLength(2));

    expect(result.current.allocations[0].cookieJarAmount).toBe(2000000000000000000n);
    expect(result.current.allocations[1].assetAddress).toBe(
      "0x1111111111111111111111111111111111111111"
    );
    expect(result.current.allocations[1].timestamp).toBe(1700000000);
  });

  it("says when the list fills its limit, so a count can read as at least that many", async () => {
    const row = {
      garden: TEST_GARDEN,
      asset: TEST_ASSET,
      cookieJarAmount: "1",
      fractionsAmount: "1",
      juiceboxAmount: "1",
      totalAmount: "3",
      timestamp: 1700000000,
      txHash: "0xabc123",
    };
    mockQuery.mockResolvedValueOnce({ data: { YieldAllocation: [row, row] } });
    const full = renderHookWithProviders(
      () => useYieldAllocations(TEST_GARDEN as Address, { limit: 2 }),
      { queryClient }
    );
    await waitFor(() => expect(full.result.current.allocations).toHaveLength(2));
    expect(full.result.current.atLimit).toBe(true);

    mockQuery.mockResolvedValueOnce({ data: { YieldAllocation: [row] } });
    const partial = renderHookWithProviders(
      () => useYieldAllocations(TEST_GARDEN as Address, { limit: 3 }),
      { queryClient }
    );
    await waitFor(() => expect(partial.result.current.allocations).toHaveLength(1));
    expect(partial.result.current.atLimit).toBe(false);
  });

  it("passes custom limit to the query", async () => {
    mockQuery.mockResolvedValueOnce({
      data: { YieldAllocation: [] },
    });

    renderHookWithProviders(() => useYieldAllocations(TEST_GARDEN as Address, { limit: 5 }), {
      queryClient,
    });

    await waitFor(() => expect(mockQuery).toHaveBeenCalled());

    expect(mockQuery).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ limit: 5 }),
      "YieldAllocations"
    );
  });
});
