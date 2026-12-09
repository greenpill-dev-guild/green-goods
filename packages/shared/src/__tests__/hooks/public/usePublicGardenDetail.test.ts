/**
 * usePublicGardenDetail Hook Tests
 * @vitest-environment happy-dom
 */

import { type QueryClient } from "@tanstack/react-query";
import { act, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  approveEveryWork,
  createMockGarden,
  createMockWork,
  createMockWorkApproval,
  MOCK_ADDRESSES,
} from "../../test-utils/mock-factories";
import { createTestQueryClient } from "../../test-utils/query-client";
import { renderHookWithQueryClient } from "../../test-utils/query-client-render";

// ============================================
// Mocks
// ============================================

vi.mock("../../../modules/data/graphql-client", () => ({
  greenGoodsIndexer: { query: async () => ({ data: { Commitment: [] } }) },
  createEasClient: () => ({ query: async () => ({ data: {} }) }),
  cancellableReader: (reader: unknown) => reader,
}));

const mockGetGardens = vi.fn();
vi.mock("../../../modules/data/greengoods", () => ({
  getGardens: (...args: unknown[]) => mockGetGardens(...args),
}));

const mockGetWorks = vi.fn();
const mockGetGardenAssessments = vi.fn();
const mockReadWorkApprovalsForWorks = vi.fn();
vi.mock("../../../modules/data/eas", () => ({
  getWorks: (...args: unknown[]) => mockGetWorks(...args),
  getGardenAssessments: (...args: unknown[]) => mockGetGardenAssessments(...args),
  readWorkApprovalsForWorks: (...args: unknown[]) => mockReadWorkApprovalsForWorks(...args),
}));

const CONFIGURED_UID = "0x1111111111111111111111111111111111111111111111111111111111111111";
const ZERO_UID = `0x${"0".repeat(64)}`;
const mockEasConfig = vi.fn(() => ({
  WORK: { uid: CONFIGURED_UID },
  WORK_APPROVAL: { uid: CONFIGURED_UID },
  ASSESSMENT: { uid: CONFIGURED_UID },
}));
vi.mock("../../../config/blockchain", () => ({
  DEFAULT_CHAIN_ID: 11155111,
  getEASConfig: () => mockEasConfig(),
}));

vi.mock("../../../config/default-chain", () => ({
  DEFAULT_CHAIN_ID: 11155111,
}));

import { usePublicGardenDetail } from "../../../hooks/public/usePublicGardenDetail";

// ============================================
// Helpers
// ============================================

// ============================================
// Tests
// ============================================

describe("usePublicGardenDetail", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = createTestQueryClient();
    mockGetGardens.mockResolvedValue([]);
    mockGetWorks.mockResolvedValue([]);
    mockGetGardenAssessments.mockResolvedValue([]);
    mockReadWorkApprovalsForWorks.mockImplementation(async (workUIDs: string[]) =>
      approveEveryWork(workUIDs)
    );
    // clearAllMocks drops the factory implementation; both schemas are
    // configured unless a test says otherwise.
    mockEasConfig.mockReturnValue({
      WORK: { uid: CONFIGURED_UID },
      WORK_APPROVAL: { uid: CONFIGURED_UID },
      ASSESSMENT: { uid: CONFIGURED_UID },
    });
  });

  it("does not fetch when no slug or address is provided", async () => {
    const { result } = renderHookWithQueryClient(() => usePublicGardenDetail(undefined), {
      queryClient,
    });

    await waitFor(() => {
      expect(result.current.fetchStatus).toBe("idle");
    });

    expect(mockGetGardens).not.toHaveBeenCalled();
  });

  it("holds confirmed tests and uncertain approved submissions out of public field notes", async () => {
    const gardenAddress = "0xf401f34378384713222d1d21f63359cc4e8a858a";
    const garden = createMockGarden({ id: gardenAddress, name: "Green Goods Community Garden" });
    mockGetGardens.mockResolvedValue([garden]);
    mockGetWorks.mockResolvedValue([
      createMockWork({
        id: "0x15916dfa15db19351c79a2af1fd4f484cd5792b6f90ea701727b43fd67dac01c",
        gardenAddress,
      }),
      createMockWork({
        id: "0x5db91be5ad17144250cc04a9339318a017cb7dd0f895c8b75efdcd3d9a959d97",
        gardenAddress,
      }),
      createMockWork({ id: "0x" + "a".repeat(64), gardenAddress, title: "Real support session" }),
    ]);
    const { result } = renderHookWithQueryClient(
      () => usePublicGardenDetail(gardenAddress, { chainId: 42161 }),
      { queryClient }
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.totalFieldNotes).toBe(1);
    expect(result.current.data?.fieldNotes[0]?.title).toBe("Real support session");
    expect(result.current.data?.partialData).toBe(false);
  });

  it("resolves a garden by lowercased address", async () => {
    const garden = createMockGarden({
      id: MOCK_ADDRESSES.garden,
      name: "Riparian Restoration",
    });

    mockGetGardens.mockResolvedValue([garden]);

    const { result } = renderHookWithQueryClient(
      () => usePublicGardenDetail(MOCK_ADDRESSES.garden),
      {
        queryClient,
      }
    );

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    expect(result.current.data?.garden?.id).toBe(garden.id);
    expect(result.current.data?.garden?.name).toBe("Riparian Restoration");
    expect(result.current.data?.unlisted).toBe(false);
  });

  it("resolves a slug a listed garden shares to the listed garden, whichever comes first", async () => {
    const communityGarden = "0xf401f34378384713222d1d21f63359cc4E8a858a";
    const listed = createMockGarden({ id: MOCK_ADDRESSES.garden, name: "Shared Name" });
    mockGetGardens.mockResolvedValue([
      createMockGarden({ id: communityGarden, name: "Shared Name" }),
      listed,
    ]);

    const { result } = renderHookWithQueryClient(() => usePublicGardenDetail("shared-name"), {
      queryClient,
    });
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(result.current.data?.garden?.id).toBe(listed.id);
    expect(result.current.data?.unlisted).toBe(false);
  });

  it("opens an unlisted garden by its own link, and never one hidden everywhere", async () => {
    // Curated addresses from config/garden-visibility: the editorial tier, then the other.
    const communityGarden = "0xf401f34378384713222d1d21f63359cc4E8a858a";
    const liveGardenCoop = "0x3F22568aE0deAA24dA7b8c669AfDcBD72A6A7fd8";
    mockGetGardens.mockResolvedValue([
      createMockGarden({ id: communityGarden, name: "Green Goods Community Garden" }),
      createMockGarden({ id: liveGardenCoop, name: "Live Garden Coop" }),
    ]);

    const { result } = renderHookWithQueryClient(
      () => usePublicGardenDetail(communityGarden.toLowerCase()),
      { queryClient }
    );
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(result.current.data?.garden?.id).toBe(communityGarden);
    expect(result.current.data?.unlisted).toBe(true);

    const { result: hidden } = renderHookWithQueryClient(
      () => usePublicGardenDetail(liveGardenCoop),
      {
        queryClient,
      }
    );
    await waitFor(() => {
      expect(hidden.current.isSuccess).toBe(true);
    });
    expect(hidden.current.data?.garden).toBeNull();
  });

  it("resolves a garden by slug derived from name", async () => {
    const garden = createMockGarden({
      id: MOCK_ADDRESSES.garden,
      name: "Pacific Northwest Conservatory",
    });

    mockGetGardens.mockResolvedValue([garden]);

    const { result } = renderHookWithQueryClient(
      () => usePublicGardenDetail("pacific-northwest-conservatory"),
      {
        queryClient,
      }
    );

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    expect(result.current.data?.garden?.id).toBe(garden.id);
  });

  it("returns null garden when no match is found", async () => {
    mockGetGardens.mockResolvedValue([
      createMockGarden({ id: MOCK_ADDRESSES.garden, name: "Other" }),
    ]);

    const { result } = renderHookWithQueryClient(() => usePublicGardenDetail("nonexistent-slug"), {
      queryClient,
    });

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    expect(result.current.data?.garden).toBeNull();
  });

  it("aggregates field notes and assessment count for the matched garden", async () => {
    const garden = createMockGarden({
      id: MOCK_ADDRESSES.garden,
      name: "Riparian Restoration",
    });
    const otherGarden = createMockGarden({
      id: "0xOther1234567890abcdef1234567890abcdef1234",
      name: "Forest Garden",
    });

    const work1 = createMockWork({
      id: "work-1",
      gardenAddress: garden.id as `0x${string}`,
      gardenerAddress: MOCK_ADDRESSES.gardener as `0x${string}`,
      createdAt: 1_700_000_000,
    });
    const work2 = createMockWork({
      id: "work-2",
      gardenAddress: garden.id as `0x${string}`,
      gardenerAddress: MOCK_ADDRESSES.user as `0x${string}`,
      createdAt: 1_700_001_000,
      metadata: '{"details":{"seedlingsPlanted":12}}',
    });
    const offGardenWork = createMockWork({
      id: "work-other",
      gardenAddress: otherGarden.id as `0x${string}`,
    });

    mockGetGardens.mockResolvedValue([garden, otherGarden]);
    // The real `getWorks` filters by recipient on the server side; emulate
    // that here so the hook only sees works for the matched garden.
    const all = [offGardenWork, work1, work2];
    mockGetWorks.mockImplementation(async (gardenAddress: string | string[]) => {
      const targets = Array.isArray(gardenAddress) ? gardenAddress : [gardenAddress];
      const set = new Set(targets.map((a) => a.toLowerCase()));
      return all.filter((w) => set.has(w.gardenAddress.toLowerCase()));
    });
    mockGetGardenAssessments.mockResolvedValue([
      {
        id: "assess-1",
        authorAddress: MOCK_ADDRESSES.steward,
        gardenAddress: garden.id,
        title: "Q1 Assessment",
        description: "",
        assessmentConfigCID: "",
        domain: 1,
        startDate: null,
        endDate: null,
        location: "",
        createdAt: 1_700_002_000,
      },
    ]);

    const { result } = renderHookWithQueryClient(() => usePublicGardenDetail(garden.id), {
      queryClient,
    });

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    const data = result.current.data;
    expect(data?.fieldNotes).toHaveLength(2);
    // Most recent first
    expect(data?.fieldNotes[0]?.id).toBe("work-2");
    expect(data?.fieldNotes[0]?.metadata).toBe(work2.metadata);
    expect(data?.assessmentCount).toBe(1);
  });

  it("shows only approved field notes, and counts hands at work from the garden's roles", async () => {
    // One person holds both roles; the other steward is not in the gardener list.
    const garden = createMockGarden({
      id: MOCK_ADDRESSES.garden,
      name: "Garden",
      gardeners: [MOCK_ADDRESSES.gardener, MOCK_ADDRESSES.user],
      stewards: [MOCK_ADDRESSES.user, MOCK_ADDRESSES.steward],
    });
    mockGetGardens.mockResolvedValue([garden]);
    mockGetWorks.mockResolvedValue([
      createMockWork({ id: "approved", gardenerAddress: MOCK_ADDRESSES.gardener }),
      createMockWork({ id: "pending", gardenerAddress: MOCK_ADDRESSES.user }),
      createMockWork({ id: "rejected", gardenerAddress: MOCK_ADDRESSES.smartAccount }),
    ]);
    mockReadWorkApprovalsForWorks.mockResolvedValue({
      approvals: [
        createMockWorkApproval({ id: "a-1", workUID: "approved", approved: true }),
        createMockWorkApproval({ id: "a-2", workUID: "rejected", approved: false }),
      ],
      failedWorkUIDs: [],
    });

    const { result } = renderHookWithQueryClient(() => usePublicGardenDetail(garden.id), {
      queryClient,
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data?.fieldNotes.map((note) => note.id)).toEqual(["approved"]);
    expect(result.current.data?.totalFieldNotes).toBe(1);
    // gardener, user (once) and steward: not the one person whose work was approved,
    // and not the account whose only work was rejected.
    expect(result.current.data?.gardenerCount).toBe(3);
    expect(result.current.data?.unavailableSources.works).toBe(false);
  });

  it("reports the works source unavailable when a decision cannot be read", async () => {
    // The page must not claim the approved notes it shows are all there are.
    const garden = createMockGarden({ id: MOCK_ADDRESSES.garden, name: "Garden" });
    mockGetGardens.mockResolvedValue([garden]);
    mockGetWorks.mockResolvedValue([
      createMockWork({ id: "read" }),
      createMockWork({ id: "unread" }),
    ]);
    mockReadWorkApprovalsForWorks.mockResolvedValue({
      approvals: [createMockWorkApproval({ id: "a-1", workUID: "read" })],
      failedWorkUIDs: ["unread"],
    });

    const { result } = renderHookWithQueryClient(() => usePublicGardenDetail(garden.id), {
      queryClient,
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(result.current.data?.fieldNotes.map((note) => note.id)).toEqual(["read"]);
    expect(result.current.data?.partialData).toBe(true);
    expect(result.current.data?.unavailableSources.works).toBe(true);
  });

  it("returns every field note so callers can page locally", async () => {
    // The query key carries no page size, so a hook-side slice could never be
    // widened without a second fetch. The full set is already in memory here.
    const garden = createMockGarden({ id: MOCK_ADDRESSES.garden, name: "Garden" });
    mockGetGardens.mockResolvedValue([garden]);

    const works = Array.from({ length: 12 }, (_, i) =>
      createMockWork({
        id: `work-${i}`,
        gardenAddress: garden.id as `0x${string}`,
        createdAt: 1_700_000_000 + i,
      })
    );
    mockGetWorks.mockResolvedValue(works);

    const { result } = renderHookWithQueryClient(() => usePublicGardenDetail(garden.id), {
      queryClient,
    });

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    expect(result.current.data?.fieldNotes).toHaveLength(12);
    expect(result.current.data?.totalFieldNotes).toBe(12);
  });

  it("reports a failed works read instead of returning a silent empty list", async () => {
    const garden = createMockGarden({ id: MOCK_ADDRESSES.garden, name: "Garden" });
    mockGetGardens.mockResolvedValue([garden]);
    mockGetWorks.mockRejectedValue(new Error("EAS unavailable"));
    mockGetGardenAssessments.mockResolvedValue([]);

    const { result } = renderHookWithQueryClient(() => usePublicGardenDetail(garden.id), {
      queryClient,
    });

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    // Still resolves — one source outage must not blank the page — but a
    // consumer can now tell "no notes" from "we could not read the notes".
    expect(result.current.data?.fieldNotes).toHaveLength(0);
    expect(result.current.data?.partialData).toBe(true);
    expect(result.current.data?.unavailableSources).toEqual({
      works: true,
      assessments: false,
    });
  });

  it("marks only the source that failed", async () => {
    const garden = createMockGarden({ id: MOCK_ADDRESSES.garden, name: "Garden" });
    mockGetGardens.mockResolvedValue([garden]);
    mockGetWorks.mockResolvedValue([]);
    mockGetGardenAssessments.mockRejectedValue(new Error("EAS unavailable"));

    const { result } = renderHookWithQueryClient(() => usePublicGardenDetail(garden.id), {
      queryClient,
    });

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    expect(result.current.data?.unavailableSources).toEqual({
      works: false,
      assessments: true,
    });
  });

  it("reports an unconfigured schema as unavailable, not as zero", async () => {
    // getWorks/getGardenAssessments return a fulfilled [] when their schema UID
    // is unset on the chain, so allSettled alone cannot tell "none" from "not
    // configured" — and the public page would publish the latter as 0.
    const garden = createMockGarden({ id: MOCK_ADDRESSES.garden, name: "Garden" });
    mockGetGardens.mockResolvedValue([garden]);
    mockGetWorks.mockResolvedValue([]);
    mockGetGardenAssessments.mockResolvedValue([]);
    mockEasConfig.mockReturnValue({
      WORK: { uid: ZERO_UID },
      WORK_APPROVAL: { uid: CONFIGURED_UID },
      ASSESSMENT: { uid: CONFIGURED_UID },
    });

    const { result } = renderHookWithQueryClient(() => usePublicGardenDetail(garden.id), {
      queryClient,
    });

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    expect(result.current.data?.partialData).toBe(true);
    expect(result.current.data?.unavailableSources).toEqual({
      works: true,
      assessments: false,
    });
  });

  it("reports no unavailable sources when both reads succeed", async () => {
    const garden = createMockGarden({ id: MOCK_ADDRESSES.garden, name: "Garden" });
    mockGetGardens.mockResolvedValue([garden]);
    mockGetWorks.mockResolvedValue([]);
    mockGetGardenAssessments.mockResolvedValue([]);

    const { result } = renderHookWithQueryClient(() => usePublicGardenDetail(garden.id), {
      queryClient,
    });

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });

    expect(result.current.data?.partialData).toBe(false);
  });

  it("propagates garden indexer fetch failure", async () => {
    mockGetGardens.mockRejectedValue(new Error("Indexer down"));

    const { result } = renderHookWithQueryClient(
      () => usePublicGardenDetail(MOCK_ADDRESSES.garden),
      {
        queryClient,
      }
    );

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });

    expect(result.current.error?.message).toBe("Indexer down");
  });

  it("clears the previous Garden while a new query key loads", async () => {
    const firstGarden = createMockGarden({
      id: MOCK_ADDRESSES.garden,
      name: "First Garden",
    });
    const secondGarden = createMockGarden({
      id: MOCK_ADDRESSES.user,
      name: "Second Garden",
    });
    mockGetGardens.mockResolvedValueOnce([firstGarden, secondGarden]);

    const { result, rerender } = renderHookWithQueryClient(
      ({ lookup }) => usePublicGardenDetail(lookup),
      {
        initialProps: { lookup: firstGarden.id },
        queryClient,
      }
    );
    await waitFor(() => expect(result.current.data?.garden?.name).toBe("First Garden"));

    let resolveSecondRead: (gardens: Array<typeof firstGarden>) => void = () => {};
    mockGetGardens.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSecondRead = resolve;
        })
    );
    rerender({ lookup: secondGarden.id });

    expect(result.current.data).toBeUndefined();
    act(() => resolveSecondRead([firstGarden, secondGarden]));
    await waitFor(() => expect(result.current.data?.garden?.name).toBe("Second Garden"));
  });
});
