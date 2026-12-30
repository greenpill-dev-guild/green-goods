/**
 * Garden Community & Pools Hook Tests
 * @vitest-environment happy-dom
 *
 * Tests useGardenCommunity and useGardenPools hooks after the subgraph refactor.
 * These hooks use a dual-path pattern:
 * - When communityAddress is provided (via options), uses subgraph (fast path)
 * - Otherwise falls back to RPC via readGardensModule + readContract
 *
 * useGardenCommunity additionally enriches subgraph results with on-chain
 * weightScheme via RPC (not available in subgraph).
 *
 * Covers:
 * - Subgraph fast path with communityAddress
 * - RPC fallback without communityAddress
 * - Subgraph + RPC enrichment for GardenCommunity
 * - Address normalization, disabled guards, error handling
 * - Weight scheme and pool type mapping
 */

import { type QueryClient } from "@tanstack/react-query";
import { waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestQueryClient } from "../../test-utils/query-client";
import { renderHookWithQueryClient } from "../../test-utils/query-client-render";

const TEST_CHAIN_ID = 11155111;
const TEST_GARDEN = "0x3333333333333333333333333333333333333333";
const TEST_GARDENS_MODULE = "0x6666666666666666666666666666666666666666";
const TEST_COMMUNITY = "0x7777777777777777777777777777777777777777";
const TEST_GOODS_TOKEN = "0x9999999999999999999999999999999999999999";
const TEST_POOL_1 = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const TEST_POOL_2 = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const FOUND_MODULE = { status: "found", address: TEST_GARDENS_MODULE } as const;
const NO_MODULE = { status: "none" } as const;
const UNREADABLE_MODULE = {
  status: "unreadable",
  error: new Error("HTTP request failed"),
} as const;

// Mock gardens subgraph data functions
const mockGetGardenCommunity = vi.fn();
const mockGetGardenPools = vi.fn();

vi.mock("../../../modules/data/gardens", () => ({
  getGardenCommunityFromSubgraph: (...args: unknown[]) => mockGetGardenCommunity(...args),
  getGardenPoolsFromSubgraph: (...args: unknown[]) => mockGetGardenPools(...args),
}));

// Mock garden-modules utility (RPC fallback path). A garden reads as having no module unless a
// test says otherwise.
const mockReadGardensModule = vi.fn(
  async (..._args: unknown[]): Promise<GardensModuleLookup> => NO_MODULE
);
vi.mock("../../../utils/blockchain/garden-modules", () => ({
  readGardensModule: (...args: unknown[]) => mockReadGardensModule(...args),
}));

// Mock readContract (RPC fallback + enrichment)
const mockReadContract = vi.fn();
vi.mock("@wagmi/core", () => ({
  readContract: (...args: unknown[]) => mockReadContract(...args),
}));

vi.mock("../../../hooks/blockchain/useChainConfig", () => ({
  useCurrentChain: () => TEST_CHAIN_ID,
}));

vi.mock("../../../config/wallet-config", () => ({
  getWagmiConfig: () => ({}),
}));

import { useGardenCommunity } from "../../../hooks/conviction/useGardenCommunity";
import { useGardenPools } from "../../../hooks/conviction/useGardenPools";
import type { Address } from "../../../types/domain";
import type { GardensModuleLookup } from "../../../utils/blockchain/garden-modules";
import { PoolType, WeightScheme } from "../../../types/gardens-community";

// useGardenCommunity — subgraph path

describe("useGardenCommunity — subgraph path", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = createTestQueryClient();
  });

  it("maps subgraph data to GardenCommunity type with RPC enrichment", async () => {
    // Subgraph returns base data
    mockGetGardenCommunity.mockResolvedValueOnce({
      gardenAddress: TEST_GARDEN.toLowerCase() as Address,
      communityAddress: TEST_COMMUNITY as Address,
      goodsTokenAddress: TEST_GOODS_TOKEN as Address,
      weightScheme: WeightScheme.Linear,
      stakeAmount: 1000000000000000000n,
    });
    // RPC enrichment: readGardensModule + readContract for weightScheme
    mockReadGardensModule.mockResolvedValueOnce(FOUND_MODULE);
    mockReadContract.mockResolvedValueOnce(1); // getGardenWeightScheme (Exponential)

    const { result } = renderHookWithQueryClient(
      () =>
        useGardenCommunity(TEST_GARDEN as Address, {
          communityAddress: TEST_COMMUNITY as Address,
        }),
      { queryClient }
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.community).not.toBeNull();
    expect(result.current.community?.communityAddress).toBe(TEST_COMMUNITY);
    expect(result.current.community?.weightScheme).toBe(WeightScheme.Exponential);
    expect(result.current.community?.goodsTokenAddress).toBe(TEST_GOODS_TOKEN);
    expect(result.current.community?.stakeAmount).toBe(1000000000000000000n);
  });

  it("returns null when garden address is undefined", () => {
    const { result } = renderHookWithQueryClient(() => useGardenCommunity(undefined), {
      queryClient,
    });

    expect(mockGetGardenCommunity).not.toHaveBeenCalled();
    expect(result.current.community).toBeNull();
  });

  it("returns null when subgraph returns null (no community found)", async () => {
    mockGetGardenCommunity.mockResolvedValueOnce(null);

    const { result } = renderHookWithQueryClient(
      () =>
        useGardenCommunity(TEST_GARDEN as Address, {
          communityAddress: TEST_COMMUNITY as Address,
        }),
      { queryClient }
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.community).toBeNull();
  });

  it("respects enabled option", () => {
    renderHookWithQueryClient(
      () =>
        useGardenCommunity(TEST_GARDEN as Address, {
          communityAddress: TEST_COMMUNITY as Address,
          enabled: false,
        }),
      { queryClient }
    );

    expect(mockGetGardenCommunity).not.toHaveBeenCalled();
  });

  it("normalizes garden address before subgraph query", async () => {
    const mixedCase = "0xAbCdEf1234567890AbCdEf1234567890AbCdEf12";
    mockGetGardenCommunity.mockResolvedValueOnce({
      gardenAddress: mixedCase.toLowerCase() as Address,
      communityAddress: TEST_COMMUNITY as Address,
      goodsTokenAddress: TEST_GOODS_TOKEN as Address,
      weightScheme: WeightScheme.Linear,
      stakeAmount: 1000000000000000000n,
    });
    mockReadGardensModule.mockResolvedValueOnce(FOUND_MODULE);
    mockReadContract.mockResolvedValueOnce(0);

    const { result } = renderHookWithQueryClient(
      () =>
        useGardenCommunity(mixedCase as Address, {
          communityAddress: TEST_COMMUNITY as Address,
        }),
      { queryClient }
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(mockGetGardenCommunity).toHaveBeenCalledWith(
      TEST_COMMUNITY,
      mixedCase.toLowerCase(),
      TEST_CHAIN_ID
    );
  });

  it("returns null on subgraph error", async () => {
    mockGetGardenCommunity.mockRejectedValueOnce(new Error("Subgraph error"));

    const { result } = renderHookWithQueryClient(
      () =>
        useGardenCommunity(TEST_GARDEN as Address, {
          communityAddress: TEST_COMMUNITY as Address,
        }),
      { queryClient }
    );

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.community).toBeNull();
  });

  it("keeps the subgraph's community when the module cannot be read for its weight scheme", async () => {
    mockGetGardenCommunity.mockResolvedValueOnce({
      gardenAddress: TEST_GARDEN.toLowerCase() as Address,
      communityAddress: TEST_COMMUNITY as Address,
      goodsTokenAddress: TEST_GOODS_TOKEN as Address,
      weightScheme: WeightScheme.Linear,
      stakeAmount: 1000000000000000000n,
    });
    mockReadGardensModule.mockResolvedValueOnce(UNREADABLE_MODULE);

    const { result } = renderHookWithQueryClient(
      () =>
        useGardenCommunity(TEST_GARDEN as Address, {
          communityAddress: TEST_COMMUNITY as Address,
        }),
      { queryClient }
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.community?.communityAddress).toBe(TEST_COMMUNITY);
    expect(result.current.community?.weightScheme).toBe(WeightScheme.Linear);
    expect(mockReadContract).not.toHaveBeenCalled();
  });

  it("includes gardenAddress in returned community", async () => {
    mockGetGardenCommunity.mockResolvedValueOnce({
      gardenAddress: TEST_GARDEN.toLowerCase() as Address,
      communityAddress: TEST_COMMUNITY as Address,
      goodsTokenAddress: TEST_GOODS_TOKEN as Address,
      weightScheme: WeightScheme.Linear,
      stakeAmount: 1000000000000000000n,
    });
    mockReadGardensModule.mockResolvedValueOnce(FOUND_MODULE);
    mockReadContract.mockResolvedValueOnce(1); // getGardenWeightScheme

    const { result } = renderHookWithQueryClient(
      () =>
        useGardenCommunity(TEST_GARDEN as Address, {
          communityAddress: TEST_COMMUNITY as Address,
        }),
      { queryClient }
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.community?.gardenAddress).toBe(TEST_GARDEN.toLowerCase());
  });
});

// useGardenCommunity — RPC fallback path

describe("useGardenCommunity — RPC fallback", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = createTestQueryClient();
  });

  it("assembles GardenCommunity from RPC when no communityAddress", async () => {
    mockReadGardensModule.mockResolvedValueOnce(FOUND_MODULE);
    mockReadContract
      .mockResolvedValueOnce(TEST_COMMUNITY) // getGardenCommunity
      .mockResolvedValueOnce(1) // getGardenWeightScheme (Exponential)
      .mockResolvedValueOnce(TEST_GOODS_TOKEN) // goodsToken
      .mockResolvedValueOnce(1000000000000000000n); // stakeAmountPerMember

    const { result } = renderHookWithQueryClient(() => useGardenCommunity(TEST_GARDEN as Address), {
      queryClient,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(mockGetGardenCommunity).not.toHaveBeenCalled();
    expect(result.current.community).not.toBeNull();
    expect(result.current.community?.communityAddress).toBe(TEST_COMMUNITY);
    expect(result.current.community?.weightScheme).toBe(1);
  });

  it("returns null when no GardensModule is configured (RPC fallback)", async () => {
    mockReadGardensModule.mockResolvedValueOnce(NO_MODULE);

    const { result } = renderHookWithQueryClient(() => useGardenCommunity(TEST_GARDEN as Address), {
      queryClient,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.community).toBeNull();
    expect(mockReadContract).not.toHaveBeenCalled();
  });

  it("fails, rather than read as no community, when the module cannot be read", async () => {
    mockReadGardensModule.mockResolvedValueOnce(UNREADABLE_MODULE);

    const { result } = renderHookWithQueryClient(() => useGardenCommunity(TEST_GARDEN as Address), {
      queryClient,
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBe(UNREADABLE_MODULE.error);
    expect(result.current.community).toBeNull();
    expect(mockReadContract).not.toHaveBeenCalled();
  });

  it("maps Linear weight scheme (0) correctly via RPC", async () => {
    mockReadGardensModule.mockResolvedValueOnce(FOUND_MODULE);
    mockReadContract
      .mockResolvedValueOnce(TEST_COMMUNITY)
      .mockResolvedValueOnce(0) // Linear
      .mockResolvedValueOnce(TEST_GOODS_TOKEN)
      .mockResolvedValueOnce(1000000000000000000n);

    const { result } = renderHookWithQueryClient(() => useGardenCommunity(TEST_GARDEN as Address), {
      queryClient,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.community?.weightScheme).toBe(0);
  });

  it("maps Power weight scheme (2) correctly via RPC", async () => {
    mockReadGardensModule.mockResolvedValueOnce(FOUND_MODULE);
    mockReadContract
      .mockResolvedValueOnce(TEST_COMMUNITY)
      .mockResolvedValueOnce(2) // Power
      .mockResolvedValueOnce(TEST_GOODS_TOKEN)
      .mockResolvedValueOnce(500000000000000000n);

    const { result } = renderHookWithQueryClient(() => useGardenCommunity(TEST_GARDEN as Address), {
      queryClient,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.community?.weightScheme).toBe(2);
    expect(result.current.community?.stakeAmount).toBe(500000000000000000n);
  });

  it("returns isError when RPC readContract rejects", async () => {
    mockReadGardensModule.mockResolvedValueOnce(FOUND_MODULE);
    mockReadContract.mockRejectedValueOnce(new Error("RPC error"));

    const { result } = renderHookWithQueryClient(() => useGardenCommunity(TEST_GARDEN as Address), {
      queryClient,
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.community).toBeNull();
  });
});

// useGardenPools — subgraph path

describe("useGardenPools — subgraph path", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = createTestQueryClient();
  });

  it("returns annotated signal pools from subgraph", async () => {
    mockGetGardenPools.mockResolvedValueOnce([
      {
        poolAddress: TEST_POOL_1,
        poolType: PoolType.ActionSignal,
        gardenAddress: TEST_GARDEN.toLowerCase(),
        communityAddress: TEST_COMMUNITY,
      },
      {
        poolAddress: TEST_POOL_2,
        poolType: PoolType.HypercertSignal,
        gardenAddress: TEST_GARDEN.toLowerCase(),
        communityAddress: TEST_COMMUNITY,
      },
    ]);

    const { result } = renderHookWithQueryClient(
      () =>
        useGardenPools(TEST_GARDEN as Address, {
          communityAddress: TEST_COMMUNITY as Address,
        }),
      { queryClient }
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.pools).toHaveLength(2);
    expect(result.current.pools[0].poolAddress).toBe(TEST_POOL_1);
    expect(result.current.pools[0].poolType).toBe(PoolType.ActionSignal);
    expect(result.current.pools[1].poolAddress).toBe(TEST_POOL_2);
    expect(result.current.pools[1].poolType).toBe(PoolType.HypercertSignal);
    expect(result.current.pools[0].gardenAddress).toBe(TEST_GARDEN.toLowerCase());
    expect(result.current.pools[0].communityAddress).toBe(TEST_COMMUNITY);
  });

  it("still lists the subgraph's pools when the module cannot be read", async () => {
    mockReadGardensModule.mockResolvedValueOnce(UNREADABLE_MODULE);
    mockGetGardenPools.mockResolvedValueOnce([
      {
        poolAddress: TEST_POOL_1,
        poolType: PoolType.ActionSignal,
        gardenAddress: TEST_GARDEN.toLowerCase(),
        communityAddress: TEST_COMMUNITY,
      },
    ]);

    const { result } = renderHookWithQueryClient(
      () =>
        useGardenPools(TEST_GARDEN as Address, {
          communityAddress: TEST_COMMUNITY as Address,
        }),
      { queryClient }
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.pools.map((pool) => pool.poolAddress)).toEqual([TEST_POOL_1]);
    expect(result.current.poolsUnread).toBe(false);
  });

  it("returns empty array when garden address is undefined", () => {
    const { result } = renderHookWithQueryClient(() => useGardenPools(undefined), {
      queryClient,
    });

    expect(mockGetGardenPools).not.toHaveBeenCalled();
    expect(result.current.pools).toEqual([]);
  });

  it("returns empty array on subgraph error", async () => {
    mockGetGardenPools.mockRejectedValueOnce(new Error("Subgraph error"));

    const { result } = renderHookWithQueryClient(
      () =>
        useGardenPools(TEST_GARDEN as Address, {
          communityAddress: TEST_COMMUNITY as Address,
        }),
      { queryClient }
    );

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.pools).toEqual([]);
  });

  it("handles empty pool list from subgraph", async () => {
    mockGetGardenPools.mockResolvedValueOnce([]);

    const { result } = renderHookWithQueryClient(
      () =>
        useGardenPools(TEST_GARDEN as Address, {
          communityAddress: TEST_COMMUNITY as Address,
        }),
      { queryClient }
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.pools).toEqual([]);
  });

  it("assigns Action type to single pool at index 0", async () => {
    mockGetGardenPools.mockResolvedValueOnce([
      {
        poolAddress: TEST_POOL_1,
        poolType: PoolType.ActionSignal,
        gardenAddress: TEST_GARDEN.toLowerCase(),
        communityAddress: TEST_COMMUNITY,
      },
    ]);

    const { result } = renderHookWithQueryClient(
      () =>
        useGardenPools(TEST_GARDEN as Address, {
          communityAddress: TEST_COMMUNITY as Address,
        }),
      { queryClient }
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.pools).toHaveLength(1);
    expect(result.current.pools[0].poolType).toBe(PoolType.ActionSignal);
  });

  it("normalizes garden address before subgraph query", async () => {
    const mixedCase = "0xAbCdEf1234567890AbCdEf1234567890AbCdEf12";
    mockGetGardenPools.mockResolvedValueOnce([
      {
        poolAddress: TEST_POOL_1,
        poolType: PoolType.ActionSignal,
        gardenAddress: mixedCase.toLowerCase(),
        communityAddress: TEST_COMMUNITY,
      },
    ]);

    const { result } = renderHookWithQueryClient(
      () =>
        useGardenPools(mixedCase as Address, {
          communityAddress: TEST_COMMUNITY as Address,
        }),
      { queryClient }
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(mockGetGardenPools).toHaveBeenCalledWith(
      TEST_COMMUNITY,
      mixedCase.toLowerCase(),
      TEST_CHAIN_ID,
      undefined
    );
    expect(result.current.pools[0].gardenAddress).toBe(mixedCase.toLowerCase());
  });

  it("respects enabled option", () => {
    renderHookWithQueryClient(
      () =>
        useGardenPools(TEST_GARDEN as Address, {
          communityAddress: TEST_COMMUNITY as Address,
          enabled: false,
        }),
      { queryClient }
    );

    expect(mockGetGardenPools).not.toHaveBeenCalled();
  });
});

// useGardenPools — RPC fallback path

describe("useGardenPools — RPC fallback", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = createTestQueryClient();
  });

  it("returns pools via RPC when no communityAddress", async () => {
    mockReadGardensModule.mockResolvedValueOnce(FOUND_MODULE);
    mockReadContract
      .mockResolvedValueOnce(TEST_POOL_2) // gardenHypercertSignalPools
      .mockResolvedValueOnce([TEST_POOL_1, TEST_POOL_2]) // getGardenSignalPools
      .mockResolvedValueOnce(TEST_COMMUNITY); // getGardenCommunity

    const { result } = renderHookWithQueryClient(() => useGardenPools(TEST_GARDEN as Address), {
      queryClient,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(mockGetGardenPools).not.toHaveBeenCalled();
    expect(result.current.pools).toHaveLength(2);
    expect(result.current.pools[0].poolType).toBe(PoolType.ActionSignal);
    expect(result.current.pools[1].poolType).toBe(PoolType.HypercertSignal);
    expect(result.current.pools[0].communityAddress).toBe(TEST_COMMUNITY);
    expect(result.current.poolsRead).toBe(true);
  });

  it("returns empty when no GardensModule configured (RPC fallback)", async () => {
    mockReadGardensModule.mockResolvedValueOnce(NO_MODULE);

    const { result } = renderHookWithQueryClient(() => useGardenPools(TEST_GARDEN as Address), {
      queryClient,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.pools).toEqual([]);
    // A confirmed empty list: the views may show the pools as missing.
    expect(result.current.poolsRead).toBe(true);
    expect(result.current.poolsUnread).toBe(false);
  });

  it("reads the pools as unknown, not empty, when the module cannot be read", async () => {
    mockReadGardensModule.mockResolvedValueOnce(UNREADABLE_MODULE);

    const { result } = renderHookWithQueryClient(() => useGardenPools(TEST_GARDEN as Address), {
      queryClient,
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.pools).toEqual([]);
    expect(result.current.poolsRead).toBe(false);
    expect(result.current.poolsUnread).toBe(true);
    expect(mockReadContract).not.toHaveBeenCalled();
  });

  it("returns isError when RPC rejects", async () => {
    mockReadGardensModule.mockResolvedValueOnce(FOUND_MODULE);
    mockReadContract
      .mockResolvedValueOnce(TEST_POOL_2) // gardenHypercertSignalPools
      .mockRejectedValueOnce(new Error("RPC error"));

    const { result } = renderHookWithQueryClient(() => useGardenPools(TEST_GARDEN as Address), {
      queryClient,
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.pools).toEqual([]);
  });

  it("fails rather than label every pool an action pool when the hypercert pool read fails", async () => {
    mockReadGardensModule.mockResolvedValueOnce(FOUND_MODULE);
    mockReadContract.mockRejectedValueOnce(new Error("RPC error")); // gardenHypercertSignalPools

    const { result } = renderHookWithQueryClient(() => useGardenPools(TEST_GARDEN as Address), {
      queryClient,
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.pools).toEqual([]);
    // Unknown, not empty: no view may show a pool as missing or offer to create one.
    expect(result.current.poolsRead).toBe(false);
    expect(result.current.poolsUnread).toBe(true);
  });

  it("normalizes garden address in RPC path", async () => {
    const mixedCase = "0xAbCdEf1234567890AbCdEf1234567890AbCdEf12";
    mockReadGardensModule.mockResolvedValueOnce(FOUND_MODULE);
    mockReadContract
      .mockResolvedValueOnce(TEST_POOL_1) // gardenHypercertSignalPools
      .mockResolvedValueOnce([TEST_POOL_1])
      .mockResolvedValueOnce(TEST_COMMUNITY);

    const { result } = renderHookWithQueryClient(() => useGardenPools(mixedCase as Address), {
      queryClient,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(mockReadGardensModule).toHaveBeenCalledWith(mixedCase.toLowerCase(), TEST_CHAIN_ID);
    expect(result.current.pools[0].gardenAddress).toBe(mixedCase.toLowerCase());
  });
});
