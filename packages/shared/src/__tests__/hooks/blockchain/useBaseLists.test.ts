/**
 * useBaseLists Hook Tests
 * @vitest-environment happy-dom
 *
 * Tests the factory-generated hooks: useActions, useGardens, useGardeners.
 * These are created by createBaseListHook, which wires up TanStack Query
 * with proper caching, stale times, and placeholder data.
 */

import { onlineManager, QueryClient } from "@tanstack/react-query";
import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMockAction, createMockGarden } from "../../test-utils/mock-factories";
import { renderHookWithQueryClient } from "../../test-utils/query-client-render";

// ============================================
// Mocks
// ============================================

const mockGetActions = vi.fn();
const mockGetGardens = vi.fn();
const mockGetGardeners = vi.fn();

vi.mock("../../../modules/data/greengoods", () => ({
  getActions: (...args: unknown[]) => mockGetActions(...args),
  getGardens: (...args: unknown[]) => mockGetGardens(...args),
  getGardeners: (...args: unknown[]) => mockGetGardeners(...args),
}));

vi.mock("../../../config/blockchain", () => ({
  DEFAULT_CHAIN_ID: 11155111,
}));

vi.mock("../../../modules/data/graphql-client", () => ({
  greenGoodsIndexer: { query: vi.fn() },
  cancellableReader: (reader: unknown) => reader,
}));

vi.mock("../../../config/default-chain", () => ({
  DEFAULT_CHAIN_ID: 11155111,
}));

vi.mock("wagmi", () => ({
  useWriteContract: () => ({ writeContractAsync: vi.fn() }),
}));

vi.mock("../../../config/wallet-config", () => ({
  getWagmiConfig: () => ({}),
}));

import { GARDENS_HIDDEN_EVERYWHERE } from "../../../config/garden-visibility";
import { useActions, useGardeners, useGardens } from "../../../hooks/blockchain/useBaseLists";
import { Capital } from "../../../types/domain";

// ============================================
// Test helpers
// ============================================

function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        gcTime: 0,
        staleTime: 0,
        networkMode: "offlineFirst",
        refetchOnReconnect: "always",
      },
    },
  });
}

// ============================================
// Tests
// ============================================

describe("useBaseLists", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = createQueryClient();
    vi.clearAllMocks();
  });

  afterEach(() => {
    onlineManager.setOnline(true);
    queryClient.clear();
  });

  // ------------------------------------------
  // useActions
  // ------------------------------------------

  describe("useActions", () => {
    it("fetches and returns actions", async () => {
      const mockActions = [createMockAction(), createMockAction({ title: "Second" })];
      mockGetActions.mockResolvedValue(mockActions);

      const { result } = renderHookWithQueryClient(() => useActions(), { queryClient });

      // Wait for actual data (not placeholder) by checking array length
      await waitFor(() => {
        expect(result.current.data).toHaveLength(2);
      });
      expect(result.current.data).toEqual(mockActions);
      expect(mockGetActions).toHaveBeenCalledWith();
    });

    it("uses the correct query key based on chain ID", async () => {
      mockGetActions.mockResolvedValue([]);

      renderHookWithQueryClient(() => useActions(42161), { queryClient });

      await waitFor(() => {
        expect(mockGetActions).toHaveBeenCalled();
      });

      // The query should be cached under the arbitrum chain ID key
      const cached = queryClient.getQueryData(["greengoods", "actions", 42161]);
      expect(cached).toEqual([]);
    });

    it("defaults to DEFAULT_CHAIN_ID when no chainId is provided", async () => {
      mockGetActions.mockResolvedValue([]);

      renderHookWithQueryClient(() => useActions(), { queryClient });

      await waitFor(() => {
        expect(mockGetActions).toHaveBeenCalled();
      });

      const cached = queryClient.getQueryData(["greengoods", "actions", 11155111]);
      expect(cached).toEqual([]);
    });

    it("uses actions-specific stale time", async () => {
      mockGetActions.mockResolvedValue([]);

      renderHookWithQueryClient(() => useActions(), { queryClient });

      await waitFor(() => {
        expect(mockGetActions).toHaveBeenCalled();
      });

      const query = queryClient.getQueryCache().find({
        queryKey: ["greengoods", "actions", 11155111],
      });
      expect((query?.options as { staleTime?: number }).staleTime).toBe(60_000);
    });

    it("does not manufacture an empty list while the first fetch is pending", async () => {
      // Set up a fetch that doesn't resolve immediately
      let resolvePromise: (value: unknown[]) => void;
      mockGetActions.mockReturnValue(
        new Promise((resolve) => {
          resolvePromise = resolve;
        })
      );

      const { result } = renderHookWithQueryClient(() => useActions(), { queryClient });

      expect(result.current.data).toBeUndefined();
      expect(result.current.isPending).toBe(true);

      // Resolve the fetch
      resolvePromise!([createMockAction()]);
      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });
    });

    it("parses capital names in a list an older build cached", () => {
      // Restoring that cache skips the fetch that parses the indexer's names.
      queryClient.setQueryData(
        ["greengoods", "actions", 11155111],
        [createMockAction({ capitals: ["MATERIAL", "UNKNOWN", "SOCIAL"] as unknown as Capital[] })]
      );
      mockGetActions.mockReturnValue(new Promise(() => {}));

      const { result } = renderHookWithQueryClient(() => useActions(), { queryClient });

      expect(result.current.data?.[0].capitals).toEqual([Capital.MATERIAL, Capital.SOCIAL]);
    });

    it("sets error state on fetch failure", async () => {
      mockGetActions.mockRejectedValue(new Error("GraphQL error"));

      const { result } = renderHookWithQueryClient(() => useActions(), { queryClient });

      await waitFor(() => {
        expect(result.current.isError).toBe(true);
      });
      expect(result.current.error?.message).toBe("GraphQL error");
    });
  });

  // ------------------------------------------
  // useGardens
  // ------------------------------------------

  describe("useGardens", () => {
    it("fetches and returns gardens", async () => {
      const mockGardens = [createMockGarden(), createMockGarden({ name: "Garden B" })];
      mockGetGardens.mockResolvedValue(mockGardens);

      const { result } = renderHookWithQueryClient(() => useGardens(), { queryClient });

      await waitFor(() => {
        expect(result.current.data).toHaveLength(2);
      });
      expect(result.current.data).toEqual(mockGardens);
      expect(mockGetGardens).toHaveBeenCalledWith(
        expect.objectContaining({ query: expect.any(Function) })
      );
    });

    it("caches with chain-specific query key", async () => {
      mockGetGardens.mockResolvedValue([]);

      renderHookWithQueryClient(() => useGardens(11155111), { queryClient });

      await waitFor(() => {
        expect(mockGetGardens).toHaveBeenCalled();
      });

      const cached = queryClient.getQueryData(["greengoods", "gardens", 11155111]);
      expect(cached).toEqual([]);
    });

    it("handles empty response", async () => {
      mockGetGardens.mockResolvedValue([]);

      const { result } = renderHookWithQueryClient(() => useGardens(), { queryClient });

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });
      expect(result.current.data).toEqual([]);
    });

    it("drops a garden since hidden everywhere from a list an older build cached", () => {
      // An offline restore keeps that list, and the fetch that filters it may not come.
      queryClient.setQueryData(
        ["greengoods", "gardens", 11155111],
        [
          createMockGarden({ id: GARDENS_HIDDEN_EVERYWHERE[0].address, name: "Hidden" }),
          createMockGarden({ id: "0xA2DF8Eb73444A3f3cf9b8E3749313C7471d7D5E3", name: "TAS HUB" }),
        ]
      );
      mockGetGardens.mockReturnValue(new Promise(() => {}));

      const { result } = renderHookWithQueryClient(() => useGardens(), { queryClient });

      expect(result.current.data?.map((garden) => garden.name)).toEqual(["TAS HUB"]);
    });

    it("keeps warm gardens after a failed refresh and refreshes on reconnect", async () => {
      const cachedGardens = [createMockGarden({ name: "Cached Garden" })];
      const refreshedGardens = [createMockGarden({ name: "Refreshed Garden" })];
      mockGetGardens
        .mockResolvedValueOnce(cachedGardens)
        .mockRejectedValueOnce(new Error("Indexer unavailable"))
        .mockResolvedValueOnce(refreshedGardens);

      const { result } = renderHookWithQueryClient(() => useGardens(), { queryClient });

      await waitFor(() => {
        expect(result.current.data).toEqual(cachedGardens);
      });

      await act(async () => {
        await result.current.refetch();
      });

      expect(mockGetGardens).toHaveBeenCalledTimes(2);
      expect(result.current.data).toEqual(cachedGardens);
      expect(queryClient.getQueryData(["greengoods", "gardens", 11155111])).toEqual(cachedGardens);

      act(() => onlineManager.setOnline(false));
      act(() => onlineManager.setOnline(true));

      await waitFor(() => {
        expect(result.current.data).toEqual(refreshedGardens);
      });
    });

    it("keeps cached gardens through a failed reconnect and allows a later retry", async () => {
      const cachedGardens = [createMockGarden({ name: "Cached Garden" })];
      const recoveredGardens = [createMockGarden({ name: "Recovered Garden" })];
      mockGetGardens
        .mockResolvedValueOnce(cachedGardens)
        .mockRejectedValueOnce(new Error("Offline"))
        .mockRejectedValueOnce(new Error("Indexer still unavailable"))
        .mockResolvedValueOnce(recoveredGardens);

      const { result } = renderHookWithQueryClient(() => useGardens(), { queryClient });

      await waitFor(() => {
        expect(result.current.data).toEqual(cachedGardens);
      });

      await act(async () => {
        await result.current.refetch();
      });
      expect(mockGetGardens).toHaveBeenCalledTimes(2);

      act(() => onlineManager.setOnline(false));
      act(() => onlineManager.setOnline(true));
      await waitFor(() => {
        expect(mockGetGardens).toHaveBeenCalledTimes(3);
      });
      expect(result.current.data).toEqual(cachedGardens);

      await act(async () => {
        await result.current.refetch();
      });
      await waitFor(() => {
        expect(result.current.data).toEqual(recoveredGardens);
      });
    });
  });

  // ------------------------------------------
  // useGardeners
  // ------------------------------------------

  describe("useGardeners", () => {
    it("fetches and returns gardeners", async () => {
      const mockGardenersList = [
        { id: "1", address: "0x1111", name: "Gardener 1" },
        { id: "2", address: "0x2222", name: "Gardener 2" },
      ];
      mockGetGardeners.mockResolvedValue(mockGardenersList);

      const { result } = renderHookWithQueryClient(() => useGardeners(), { queryClient });

      await waitFor(() => {
        expect(result.current.data).toHaveLength(2);
      });
      expect(result.current.data).toEqual(mockGardenersList);
      expect(mockGetGardeners).toHaveBeenCalledWith();
    });

    it("uses the gardeners.all query key (no chain scoping)", async () => {
      mockGetGardeners.mockResolvedValue([]);

      renderHookWithQueryClient(() => useGardeners(), { queryClient });

      await waitFor(() => {
        expect(mockGetGardeners).toHaveBeenCalled();
      });

      // gardeners.all key doesn't include chainId
      const cached = queryClient.getQueryData(["greengoods", "gardeners"]);
      expect(cached).toEqual([]);
    });

    it("handles error from gardeners fetch", async () => {
      mockGetGardeners.mockRejectedValue(new Error("Indexer unreachable"));

      const { result } = renderHookWithQueryClient(() => useGardeners(), { queryClient });

      await waitFor(() => {
        expect(result.current.isError).toBe(true);
      });
      expect(result.current.error?.message).toBe("Indexer unreachable");
    });
  });
});
