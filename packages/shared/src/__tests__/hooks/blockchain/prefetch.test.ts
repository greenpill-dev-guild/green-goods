/**
 * Prefetch Utility Tests
 * @vitest-environment happy-dom
 *
 * Tests ensureBaseLists, which uses the module-level queryClient to warm the
 * cache with actions, gardens, and gardeners data.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const mockEnsureQueryData = vi.fn();

vi.mock("../../../config/react-query", () => ({
  queryClient: {
    ensureQueryData: (...args: unknown[]) => mockEnsureQueryData(...args),
  },
}));

const mockGetActions = vi.fn();
const mockGetGardens = vi.fn();
const mockGetGardeners = vi.fn();

vi.mock("../../../modules/data/greengoods", () => ({
  getActions: () => mockGetActions(),
  getGardens: () => mockGetGardens(),
  getGardeners: () => mockGetGardeners(),
}));

vi.mock("../../../config/default-chain", () => ({
  DEFAULT_CHAIN_ID: 11155111,
}));

import { ensureBaseLists } from "../../../hooks/blockchain/prefetch";

describe("prefetch utilities", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockEnsureQueryData.mockImplementation((opts: { queryFn: () => Promise<unknown> }) => {
      return opts.queryFn();
    });
  });

  describe("ensureBaseLists", () => {
    it("calls ensureQueryData for actions, gardens, and gardeners", () => {
      ensureBaseLists();

      expect(mockEnsureQueryData).toHaveBeenCalledTimes(3);
    });

    it("uses correct query keys for default chain ID", () => {
      ensureBaseLists();

      const calls = mockEnsureQueryData.mock.calls;

      expect(calls[0][0].queryKey).toEqual(["greengoods", "actions", 11155111]);
      expect(calls[1][0].queryKey).toEqual(["greengoods", "gardens", 11155111]);
      expect(calls[2][0].queryKey).toEqual(["greengoods", "gardeners"]);
    });

    it("uses provided chain ID for actions and gardens", () => {
      ensureBaseLists(42161);

      const calls = mockEnsureQueryData.mock.calls;

      expect(calls[0][0].queryKey).toEqual(["greengoods", "actions", 42161]);
      expect(calls[1][0].queryKey).toEqual(["greengoods", "gardens", 42161]);
      // Gardeners key is not chain-scoped
      expect(calls[2][0].queryKey).toEqual(["greengoods", "gardeners"]);
    });

    it("returns each list under its own name", async () => {
      mockGetActions.mockResolvedValue(["action"]);
      mockGetGardens.mockResolvedValue(["garden"]);
      mockGetGardeners.mockResolvedValue(["gardener"]);

      const result = ensureBaseLists();

      await expect(result.actionsPromise).resolves.toEqual(["action"]);
      await expect(result.gardensPromise).resolves.toEqual(["garden"]);
      await expect(result.gardenersPromise).resolves.toEqual(["gardener"]);
    });

    it("invokes the correct fetch functions", () => {
      mockGetActions.mockResolvedValue([]);
      mockGetGardens.mockResolvedValue([]);
      mockGetGardeners.mockResolvedValue([]);

      ensureBaseLists();

      expect(mockGetActions).toHaveBeenCalled();
      expect(mockGetGardens).toHaveBeenCalled();
      expect(mockGetGardeners).toHaveBeenCalled();
    });
  });
});

it("handles unattended warmup rejection while awaited loaders still reject", async () => {
  mockEnsureQueryData.mockImplementation(() => Promise.reject(new Error("offline")));
  ensureBaseLists();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const { actionsPromise, gardensPromise, gardenersPromise } = ensureBaseLists();
  for (const awaited of [actionsPromise, gardensPromise, gardenersPromise]) {
    await expect(awaited).rejects.toThrow("offline");
  }
});
