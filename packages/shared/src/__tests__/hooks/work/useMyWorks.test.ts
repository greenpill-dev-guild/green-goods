/**
 * useMyWorks Hook Tests
 * @vitest-environment happy-dom
 *
 * Tests the user works query hook including online fetching,
 * offline merging, deduplication, time filtering, and pagination.
 */

import type { QueryClient } from "@tanstack/react-query";
import { waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Work } from "../../../types/domain";
import { createMockWork, MOCK_ADDRESSES } from "../../test-utils/mock-factories";
import { createTestQueryClient } from "../../test-utils/query-client";
import { renderHookWithQueryClient } from "../../test-utils/query-client-render";

// ============================================
// Mocks
// ============================================

const mockGetWorksByGardener = vi.fn();
vi.mock("../../../modules/data/eas", () => ({
  // Each page is as long as the reader asks; the pages themselves are proven in
  // useMyWorks.pages.test.ts against the real read.
  getGardenerWorkPage: async (address: string, options: { chainId: number; limit: number }) => {
    const works: Work[] = await mockGetWorksByGardener(address, options.chainId);
    const page = works.slice(0, options.limit);
    const last = page.at(-1);
    return {
      works: page,
      nextCursor:
        last && works.length > page.length ? { createdAt: last.createdAt, id: last.id } : null,
    };
  },
}));

const mockFetchOfflineWorks = vi.fn();
vi.mock("../../../hooks/work/useQueuedWorkPreviews", () => ({
  useQueuedWorkPreviews: () => new Map(),
}));
vi.mock("../../../utils/work/offline", () => ({
  fetchOfflineWorks: (...args: unknown[]) => mockFetchOfflineWorks(...args),
}));

const mockDeduplicateById = vi.fn((works: Work[]) => works);
const mockMergeAndDeduplicateByClientId = vi.fn((online: Work[], offline: Work[]) => [
  ...online,
  ...offline,
]);
vi.mock("../../../utils/work/deduplication", () => ({
  deduplicateById: (works: Work[]) => mockDeduplicateById(works),
  mergeAndDeduplicateByClientId: (online: Work[], offline: Work[]) =>
    mockMergeAndDeduplicateByClientId(online, offline),
}));

const mockFilterByTimeRange = vi.fn((works: Work[], _filter?: unknown) => works);
vi.mock("../../../utils/time", () => ({
  filterByTimeRange: (works: Work[], filter: unknown) => mockFilterByTimeRange(works, filter),
  getTimeCutoff: () => 0,
}));

vi.mock("../../../config/blockchain", () => ({
  DEFAULT_CHAIN_ID: 11155111,
}));

vi.mock("../../../config/default-chain", () => ({
  DEFAULT_CHAIN_ID: 11155111,
}));

let mockUser: { id: string; address: string } | null = {
  id: MOCK_ADDRESSES.user,
  address: MOCK_ADDRESSES.user,
};

vi.mock("../../../hooks/auth/useUser", () => ({
  useUser: () => ({
    user: mockUser,
  }),
}));

import { worksKeys } from "../../../config/query-keys/work";
import { useMyOnlineWorks, useMyWorks } from "../../../hooks/work/useMyWorks";

// ============================================
// Test helpers
// ============================================

// ============================================
// Tests
// ============================================

describe("useMyWorks", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    mockDeduplicateById.mockImplementation((works) => works);
    mockMergeAndDeduplicateByClientId.mockImplementation((online, offline) => [
      ...online,
      ...offline,
    ]);
    mockFilterByTimeRange.mockImplementation((works) => works);
    queryClient = createTestQueryClient();
    mockUser = { id: MOCK_ADDRESSES.user, address: MOCK_ADDRESSES.user };
    mockGetWorksByGardener.mockResolvedValue([]);
    mockFetchOfflineWorks.mockResolvedValue([]);
  });

  // ------------------------------------------
  // Basic fetching
  // ------------------------------------------

  describe("basic fetching", () => {
    it("fetches works for the current user", async () => {
      const works = [
        createMockWork({ id: "work-1", createdAt: Date.now() }),
        createMockWork({ id: "work-2", createdAt: Date.now() - 1000 }),
      ];
      mockGetWorksByGardener.mockResolvedValue(works);

      const { result } = renderHookWithQueryClient(() => useMyWorks(), {
        queryClient,
      });

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });

      expect(mockGetWorksByGardener).toHaveBeenCalledWith(MOCK_ADDRESSES.user, 11155111);
      expect(result.current.data).toHaveLength(2);
    });

    it("returns empty array when no works exist", async () => {
      mockGetWorksByGardener.mockResolvedValue([]);

      const { result } = renderHookWithQueryClient(() => useMyWorks(), {
        queryClient,
      });

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });

      expect(result.current.data).toEqual([]);
    });

    it("does not fetch when user is not authenticated", async () => {
      mockUser = null;

      const { result } = renderHookWithQueryClient(() => useMyWorks(), {
        queryClient,
      });

      // Query should be disabled
      await waitFor(() => {
        expect(result.current.fetchStatus).toBe("idle");
      });

      expect(mockGetWorksByGardener).not.toHaveBeenCalled();
    });
  });

  // ------------------------------------------
  // Deduplication
  // ------------------------------------------

  describe("deduplication", () => {
    it("deduplicates online works by ID", async () => {
      const works = [
        createMockWork({ id: "work-1" }),
        createMockWork({ id: "work-1" }), // Duplicate
      ];
      mockGetWorksByGardener.mockResolvedValue(works);

      const { result } = renderHookWithQueryClient(() => useMyWorks(), {
        queryClient,
      });

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });

      expect(mockDeduplicateById).toHaveBeenCalledWith(works);
    });
  });

  // ------------------------------------------
  // Offline merging
  // ------------------------------------------

  describe("offline merging", () => {
    it("does not fetch offline works by default", async () => {
      mockGetWorksByGardener.mockResolvedValue([]);

      const { result } = renderHookWithQueryClient(() => useMyWorks(), {
        queryClient,
      });

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });

      expect(mockFetchOfflineWorks).not.toHaveBeenCalled();
    });

    it("merges offline works when includeOffline is true", async () => {
      const onlineWorks = [createMockWork({ id: "online-1" })];
      const offlineWorks = [createMockWork({ id: "offline-1" })];

      mockGetWorksByGardener.mockResolvedValue(onlineWorks);
      mockFetchOfflineWorks.mockResolvedValue(offlineWorks);
      mockDeduplicateById.mockReturnValue(onlineWorks);
      mockMergeAndDeduplicateByClientId.mockReturnValue([...onlineWorks, ...offlineWorks]);

      const { result } = renderHookWithQueryClient(() => useMyWorks({ includeOffline: true }), {
        queryClient,
      });

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });

      expect(mockFetchOfflineWorks).toHaveBeenCalledWith(MOCK_ADDRESSES.user, undefined, 11155111, {
        includeMedia: false,
      });
      await waitFor(() =>
        expect(mockMergeAndDeduplicateByClientId).toHaveBeenCalledWith(onlineWorks, offlineWorks)
      );
    });

    it("reads the queue again on every mount, since work queued while no list was mounted sends it no event", async () => {
      mockGetWorksByGardener.mockResolvedValue([]);
      mockDeduplicateById.mockReturnValue([]);
      mockFetchOfflineWorks.mockResolvedValue([]);
      const first = renderHookWithQueryClient(() => useMyWorks({ includeOffline: true }), {
        queryClient,
      });
      await waitFor(() => expect(mockFetchOfflineWorks).toHaveBeenCalledTimes(1));
      first.unmount();

      // Submit Work queues it away from Home, while no list is mounted to hear the event.
      mockFetchOfflineWorks.mockResolvedValue([
        createMockWork({ id: "0xoffline_new", status: "offline" }),
      ]);
      const second = renderHookWithQueryClient(() => useMyWorks({ includeOffline: true }), {
        queryClient,
      });

      await waitFor(() => {
        expect(second.result.current.data?.map((work) => work.id)).toEqual(["0xoffline_new"]);
      });
    });

    it("returns offline queued works when online fetch fails and includeOffline is true", async () => {
      const offlineWorks = [createMockWork({ id: "offline-queued-1" })];
      mockGetWorksByGardener.mockRejectedValue(new Error("Indexer unavailable"));
      mockFetchOfflineWorks.mockResolvedValue(offlineWorks);
      mockDeduplicateById.mockReturnValue([]);
      mockMergeAndDeduplicateByClientId.mockReturnValue(offlineWorks);

      const { result } = renderHookWithQueryClient(() => useMyWorks({ includeOffline: true }), {
        queryClient,
      });

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });

      expect(mockFetchOfflineWorks).toHaveBeenCalledWith(MOCK_ADDRESSES.user, undefined, 11155111, {
        includeMedia: false,
      });
      await waitFor(() =>
        expect(mockMergeAndDeduplicateByClientId).toHaveBeenCalledWith([], offlineWorks)
      );
      expect(result.current.data).toEqual(offlineWorks);
    });
  });

  // ------------------------------------------
  // Time filtering
  // ------------------------------------------

  describe("time filtering", () => {
    it.each([
      true,
      false,
    ])("retains submitted reads on failure and rebuilds local jobs (queued: %s)", async (hasQueuedWork) => {
      const submitted = createMockWork({ id: "submitted", status: "pending" });
      const oldJob = createMockWork({ id: "deleted-job", status: "syncing" });
      const newJob = createMockWork({ id: "new-job", status: "sync_failed" });
      mockDeduplicateById.mockImplementation((works) => works);
      mockMergeAndDeduplicateByClientId.mockImplementation((online, offline) => [
        ...online,
        ...offline,
      ]);
      mockGetWorksByGardener.mockResolvedValue([submitted]);
      mockFetchOfflineWorks.mockResolvedValue([oldJob]);
      const { result } = renderHookWithQueryClient(() => useMyWorks({ includeOffline: true }), {
        queryClient,
      });
      await waitFor(() =>
        expect(result.current.data?.map((work) => work.id)).toContain("submitted")
      );
      mockGetWorksByGardener.mockRejectedValue(new Error("offline"));
      mockFetchOfflineWorks.mockResolvedValue(hasQueuedWork ? [newJob] : []);
      await result.current.refetch();
      await waitFor(() =>
        expect(result.current.data?.map((work) => work.id).sort()).toEqual(
          hasQueuedWork ? ["new-job", "submitted"] : ["submitted"]
        )
      );
      mockGetWorksByGardener.mockResolvedValue([createMockWork({ id: "fresh" })]);
      await result.current.refetch();
      await waitFor(() => expect(result.current.data?.map((work) => work.id)).toContain("fresh"));
      expect(result.current.data?.map((work) => work.id)).not.toContain("submitted");
    });

    it("does not filter by time when timeFilter is not provided", async () => {
      mockGetWorksByGardener.mockResolvedValue([createMockWork()]);

      const { result } = renderHookWithQueryClient(() => useMyWorks(), {
        queryClient,
      });

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });

      expect(mockFilterByTimeRange).not.toHaveBeenCalled();
    });

    it("filters by time range when timeFilter is provided", async () => {
      const works = [createMockWork()];
      mockGetWorksByGardener.mockResolvedValue(works);
      mockDeduplicateById.mockReturnValue(works);

      const { result } = renderHookWithQueryClient(
        () => useMyWorks({ timeFilter: "week" as any }),
        {
          queryClient,
        }
      );

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });

      expect(mockFilterByTimeRange).toHaveBeenCalledWith(works, "week");
    });
  });

  // ------------------------------------------
  // Sorting and limiting
  // ------------------------------------------

  describe("sorting and limiting", () => {
    it("sorts works by creation time (newest first)", async () => {
      const works = [
        createMockWork({ id: "old", createdAt: 1000 }),
        createMockWork({ id: "new", createdAt: 2000 }),
      ];
      mockGetWorksByGardener.mockResolvedValue(works);
      mockDeduplicateById.mockReturnValue(works);

      const { result } = renderHookWithQueryClient(() => useMyWorks(), {
        queryClient,
      });

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });

      expect(result.current.data?.map((work) => work.id)).toEqual(["new", "old"]);
    });

    it("limits results to 50 by default", async () => {
      const manyWorks = Array.from({ length: 60 }, (_, i) =>
        createMockWork({ id: `work-${i}`, createdAt: Date.now() - i })
      );
      mockGetWorksByGardener.mockResolvedValue(manyWorks);

      const { result } = renderHookWithQueryClient(() => useMyWorks(), {
        queryClient,
      });

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });

      expect(result.current.data).toHaveLength(50);
    });

    it("respects custom limit", async () => {
      const works = Array.from({ length: 20 }, (_, i) =>
        createMockWork({ id: `work-${i}`, createdAt: Date.now() - i })
      );
      mockGetWorksByGardener.mockResolvedValue(works);

      const { result } = renderHookWithQueryClient(() => useMyWorks({ limit: 5 }), {
        queryClient,
      });

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });

      expect(result.current.data).toHaveLength(5);
    });

    it("keeps work still on this phone past the limit, which pages only the record", async () => {
      const recorded = Array.from({ length: 5 }, (_, i) =>
        createMockWork({ id: `0xrecorded${i}`, createdAt: Date.now() - i })
      );
      const queued = createMockWork({
        id: "0xoffline_old",
        status: "offline",
        createdAt: Date.now() - 1_000,
      });
      mockGetWorksByGardener.mockResolvedValue(recorded);
      mockFetchOfflineWorks.mockResolvedValue([queued]);

      const { result } = renderHookWithQueryClient(
        () => useMyWorks({ includeOffline: true, limit: 3 }),
        { queryClient }
      );

      await waitFor(() => {
        expect(result.current.data?.map((work) => work.id)).toEqual([
          "0xrecorded0",
          "0xrecorded1",
          "0xrecorded2",
          "0xoffline_old",
        ]);
      });
    });
  });

  // ------------------------------------------
  // Custom chain ID
  // ------------------------------------------

  describe("chain configuration", () => {
    it("uses DEFAULT_CHAIN_ID by default", async () => {
      mockGetWorksByGardener.mockResolvedValue([]);

      const { result } = renderHookWithQueryClient(() => useMyWorks(), {
        queryClient,
      });

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });

      expect(mockGetWorksByGardener).toHaveBeenCalledWith(MOCK_ADDRESSES.user, 11155111);
    });

    it("uses custom chain ID when provided", async () => {
      mockGetWorksByGardener.mockResolvedValue([]);
      // This chain hides some work, so its list is read once the exclusions are known.
      queryClient.setQueryData(worksKeys.visibility(42161), {
        chainId: 42161,
        excludedWorkUIDs: [],
        excludedApprovalUIDs: [],
      });

      const { result } = renderHookWithQueryClient(() => useMyWorks({ chainId: 42161 }), {
        queryClient,
      });

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });

      expect(mockGetWorksByGardener).toHaveBeenCalledWith(MOCK_ADDRESSES.user, 42161);
    });
  });

  // ------------------------------------------
  // Error handling
  // ------------------------------------------

  describe("error handling", () => {
    it("says when this phone's queue could not be read, apart from the record's read", async () => {
      mockGetWorksByGardener.mockResolvedValue([]);
      mockFetchOfflineWorks.mockRejectedValue(new Error("The queue is blocked"));

      const { result } = renderHookWithQueryClient(() => useMyWorks({ includeOffline: true }), {
        queryClient,
      });

      await waitFor(() => expect(result.current.isErrorQueued).toBe(true));
      expect(result.current.isLoadingQueued).toBe(false);
      expect(result.current.isError).toBe(false);
    });

    it("propagates query errors when offline works are not included", async () => {
      mockGetWorksByGardener.mockRejectedValue(new Error("Network error"));

      const { result } = renderHookWithQueryClient(() => useMyWorks(), {
        queryClient,
      });

      await waitFor(() => {
        expect(result.current.isError).toBe(true);
      });

      expect(result.current.error?.message).toBe("Network error");
      expect(mockFetchOfflineWorks).not.toHaveBeenCalled();
    });

    it("propagates the online error when includeOffline is true but no offline works exist", async () => {
      mockGetWorksByGardener.mockRejectedValue(new Error("Indexer unavailable"));
      mockFetchOfflineWorks.mockResolvedValue([]);

      const { result } = renderHookWithQueryClient(() => useMyWorks({ includeOffline: true }), {
        queryClient,
      });

      await waitFor(() => {
        expect(result.current.isError).toBe(true);
      });

      expect(mockFetchOfflineWorks).toHaveBeenCalledWith(MOCK_ADDRESSES.user, undefined, 11155111, {
        includeMedia: false,
      });
      expect(result.current.error?.message).toBe("Indexer unavailable");
    });
  });
});

// ------------------------------------------
// useMyOnlineWorks convenience wrapper
// ------------------------------------------

describe("useMyOnlineWorks", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = createTestQueryClient();
    mockUser = { id: MOCK_ADDRESSES.user, address: MOCK_ADDRESSES.user };
    mockGetWorksByGardener.mockResolvedValue([]);
    mockFetchOfflineWorks.mockResolvedValue([]);
  });

  it("never fetches offline works", async () => {
    mockGetWorksByGardener.mockResolvedValue([]);

    const { result } = renderHookWithQueryClient(() => useMyOnlineWorks(), {
      queryClient,
    });

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    expect(mockFetchOfflineWorks).not.toHaveBeenCalled();
  });

  it("passes through other options", async () => {
    mockGetWorksByGardener.mockResolvedValue([]);

    const { result } = renderHookWithQueryClient(() => useMyOnlineWorks({ chainId: 42220 }), {
      queryClient,
    });

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    expect(mockGetWorksByGardener).toHaveBeenCalledWith(MOCK_ADDRESSES.user, 42220);
  });
});
