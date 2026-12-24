import { createMockGarden, createMockWork } from "../../test-utils/mock-factories";
import { createTestQueryClient } from "../../test-utils/query-client";
import { renderHookWithQueryClient as renderHook } from "../../test-utils/query-client-render";
import { act, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CHAIN_ID } from "../../../config/default-chain";
import { worksKeys } from "../../../config/query-keys/work";
import { useResolvedWorkDetail } from "../../../hooks/admin-ui/garden/useResolvedWorkDetail";
import type { OverlayWork } from "../../../modules/work/local-status-overlay";
import type { EASWorkApproval, EASWorkListRow } from "../../../types/eas-responses";

const {
  mockReadWorkByUID,
  mockReadWorkList,
  mockVisibility,
  mockSelectGarden,
  mockUseActions,
  mockUseAdminGardenContext,
  mockUseGardenPermissions,
  mockUseGardens,
  mockUseWorkMetadata,
  mockUseWorks,
} = vi.hoisted(() => ({
  mockReadWorkByUID: vi.fn(),
  mockReadWorkList: vi.fn(),
  mockVisibility: vi.fn(),
  mockSelectGarden: vi.fn(),
  mockUseActions: vi.fn(),
  mockUseAdminGardenContext: vi.fn(),
  mockUseGardenPermissions: vi.fn(),
  mockUseGardens: vi.fn(),
  mockUseWorkMetadata: vi.fn(),
  mockUseWorks: vi.fn(),
}));

vi.mock("../../../hooks/blockchain/useBaseLists", () => ({
  useActions: () => mockUseActions(),
  useGardens: () => mockUseGardens(),
}));

vi.mock("../../../hooks/garden/useAdminGardenContext", () => ({
  useAdminGardenContext: () => mockUseAdminGardenContext(),
}));

vi.mock("../../../hooks/garden/useGardenPermissions", () => ({
  useGardenPermissions: () => mockUseGardenPermissions(),
}));

vi.mock("../../../hooks/work/useWorkVisibility", () => ({
  useWorkVisibility: () => mockVisibility(),
  workVisibilityQuery: () => ({ queryKey: ["visibility"], queryFn: () => ({}) }),
}));
vi.mock("../../../hooks/auth/usePrimaryAddress", () => ({ usePrimaryAddress: () => null }));
vi.mock("../../../hooks/work/useWorks", () => ({
  useWorks: (gardenId: string) => mockUseWorks(gardenId),
}));

vi.mock("../../../modules/work/work-list", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../modules/work/work-list")>()),
  readWorkByUID: (uid: string) => mockReadWorkByUID(uid),
  readWorkList: () => mockReadWorkList(),
}));

vi.mock("../../../hooks/work/useWorkMetadata", () => ({
  useWorkMetadata: (raw: string | undefined) => mockUseWorkMetadata(raw),
}));

const gardenAddress = "0x1111111111111111111111111111111111111111";
const work = createMockWork({ id: "work-1", gardenAddress });
const garden = createMockGarden({ id: gardenAddress, works: [work] });

describe("useResolvedWorkDetail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockVisibility.mockReturnValue({
      isReady: true,
      isVisible: () => true,
      isLoading: false,
      isError: false,
    });
    mockUseAdminGardenContext.mockReturnValue({
      activeGarden: garden,
      activeGardenId: garden.id,
      isError: false,
      selectGarden: mockSelectGarden,
    });
    mockUseGardenPermissions.mockReturnValue({
      canReviewGarden: () => true,
      isStewardOfGarden: () => true,
      isOwnerOfGarden: () => false,
    });
    mockUseActions.mockReturnValue({ data: [], isError: false });
    mockUseGardens.mockReturnValue({
      data: [garden],
      isLoading: false,
      isFetching: false,
      isError: false,
      error: null,
    });
    mockUseWorks.mockReturnValue({
      works: [work],
      isLoading: false,
      isFetching: false,
      isError: false,
      error: null,
    });
    mockUseWorkMetadata.mockReturnValue({
      metadata: null,
      status: "success",
      error: null,
      retryFetch: vi.fn(),
    });
  });

  it("says a work's status is unread when its decisions could not be read", () => {
    mockUseWorks.mockReturnValue({
      works: [work],
      unknownIds: new Set([work.id]),
      isLoading: false,
      isFetching: false,
      isError: false,
      error: null,
    });
    const { result } = renderHook(() => useResolvedWorkDetail(work.id));
    expect(result.current.statusUnread).toBe(true);
  });

  it("offers no decision while the garden's read is not current, or the work is only retained", () => {
    const read = {
      works: [work],
      unknownIds: new Set<string>(),
      readThisSession: true,
      isLoading: false,
      isFetching: false,
      isError: false,
      error: null,
    };
    mockUseWorks.mockReturnValue(read);
    const { result, rerender } = renderHook(() => useResolvedWorkDetail(work.id));
    expect(result.current.statusUnread).toBe(false);

    // The garden's read failed, and the copy on screen may be old.
    mockUseWorks.mockReturnValue({ ...read, isError: true });
    rerender();
    expect(result.current.statusUnread).toBe(true);

    // This session's first read has not landed over a restored copy, online or offline.
    mockUseWorks.mockReturnValue({ ...read, readThisSession: false, isFetching: true });
    rerender();
    expect(result.current.statusUnread).toBe(true);
    mockUseWorks.mockReturnValue({ ...read, readThisSession: false, isFetching: false });
    rerender();
    expect(result.current.statusUnread).toBe(true);

    // The work left the read and shows only from the snapshot kept of it.
    mockUseWorks.mockReturnValue({ ...read, works: [] });
    rerender();
    expect(result.current.work).toBe(work);
    expect(result.current.statusUnread).toBe(true);
  });

  it("does not reopen excluded work from garden metadata or a retained detail", () => {
    const { result, rerender } = renderHook(() => useResolvedWorkDetail(work.id));
    expect(result.current.work?.id).toBe(work.id);
    mockVisibility.mockReturnValue({
      isReady: true,
      isVisible: () => false,
      isLoading: false,
      isError: false,
    });
    rerender();
    expect(result.current.work).toBeUndefined();
    expect(result.current.isNotFound).toBe(true);
  });

  it("shows unavailable instead of not-found when an offline cache cannot yet be classified", () => {
    mockVisibility.mockReturnValue({
      isReady: false,
      isVisible: () => false,
      isLoading: false,
      isError: false,
    });
    const { result } = renderHook(() => useResolvedWorkDetail(work.id));
    expect(result.current.isError).toBe(true);
    expect(result.current.isNotFound).toBe(false);
  });

  it("reads voice notes and documents through the metadata reader, which resolves a CID", () => {
    const cid = "bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy";
    const certificate = { cid, type: "application/pdf", name: "Certificate.pdf", size: 1200 };
    const retryFetch = vi.fn();
    mockUseWorkMetadata.mockReturnValue({
      metadata: { audioNoteCids: ["bafkreivoicenote"], documents: [certificate] },
      status: "success",
      error: null,
      retryFetch,
    });

    const { result } = renderHook(() => useResolvedWorkDetail(work.id));

    expect(mockUseWorkMetadata).toHaveBeenCalledWith(work.metadata);
    expect(result.current.audioNoteCids).toEqual(["bafkreivoicenote"]);
    expect(result.current.documents).toEqual([certificate]);
    // The review screen says when that evidence is still loading, and can ask for it again.
    expect(result.current.metadataStatus).toBe("success");
    expect(result.current.retryMetadata).toBe(retryFetch);
  });

  it("retains the last authoritative work and garden while the current collection changes", () => {
    const { result, rerender } = renderHook(() => useResolvedWorkDetail(work.id));

    expect(result.current.work).toBe(work);
    expect(result.current.garden).toBe(garden);

    mockUseGardens.mockReturnValue({
      data: [{ ...garden, works: [] }],
      isLoading: false,
      isFetching: false,
      isError: false,
      error: null,
    });
    mockUseWorks.mockReturnValue({
      works: [createMockWork({ id: "unrelated-work", gardenAddress })],
      isLoading: false,
      isFetching: false,
      isError: false,
      error: null,
    });
    rerender();

    expect(result.current.resolutionStatus).toBe("temporarily-absent");
    expect(result.current.work).toBe(work);
    expect(result.current.garden).toBe(garden);
  });

  it("settles when each render hands back an equal copy of the garden and the work", () => {
    // The garden work list did this from 16 September 2026 until it was fixed:
    // the same content in new objects on every render. Keeping each copy in
    // state re-rendered without end.
    mockUseGardens.mockImplementation(() => ({
      data: [{ ...garden }],
      isLoading: false,
      isFetching: false,
      isError: false,
      error: null,
    }));
    mockUseWorks.mockImplementation(() => ({
      works: [{ ...work }],
      isLoading: false,
      isFetching: false,
      isError: false,
      error: null,
    }));
    let renders = 0;

    const { result } = renderHook(() => {
      renders += 1;
      // Without this a loop spins inside act and hangs the run instead of failing it.
      if (renders > 50) throw new Error("useResolvedWorkDetail kept re-rendering");
      return useResolvedWorkDetail(work.id);
    });

    expect(result.current.resolutionStatus).toBe("resolved");
    expect(result.current.work).toEqual(work);
    expect(renders).toBeLessThan(10);
  });

  it("keeps the latest version of the record, not the first one it saw", () => {
    const { result, rerender } = renderHook(() => useResolvedWorkDetail(work.id));
    const settled = { isLoading: false, isFetching: false, isError: false, error: null };

    // A decision lands while the detail is open.
    const approved = { ...work, status: "approved" as const };
    mockUseWorks.mockReturnValue({ works: [approved], ...settled });
    rerender();
    expect(result.current.work).toBe(approved);

    // Then the record leaves both collections: the detail still shows the decision.
    mockUseGardens.mockReturnValue({ data: [{ ...garden, works: [] }], ...settled });
    mockUseWorks.mockReturnValue({ works: [], ...settled });
    rerender();

    expect(result.current.resolutionStatus).toBe("temporarily-absent");
    expect(result.current.work).toBe(approved);
  });

  it("keeps query failure distinct from authoritative not found", () => {
    mockUseGardens.mockReturnValue({
      data: [],
      isLoading: false,
      isFetching: false,
      isError: true,
      error: new Error("Gardens unavailable"),
    });
    mockUseWorks.mockReturnValue({
      works: [],
      isLoading: false,
      isFetching: false,
      isError: true,
      error: new Error("Works unavailable"),
    });

    const { result } = renderHook(() => useResolvedWorkDetail("unknown-work"));

    expect(result.current.resolutionStatus).toBe("error");
    expect(result.current.isNotFound).toBe(false);
    expect(result.current.error).toEqual(expect.any(Error));
  });

  it("reports not found only after authoritative sources settle", () => {
    mockUseGardens.mockReturnValue({
      data: [],
      isLoading: false,
      isFetching: true,
      isError: false,
      error: null,
    });
    mockUseWorks.mockReturnValue({
      works: [],
      isLoading: true,
      isFetching: true,
      isError: false,
      error: null,
    });
    const { result, rerender } = renderHook(() => useResolvedWorkDetail("unknown-work"));

    expect(result.current.resolutionStatus).toBe("loading");

    mockUseGardens.mockReturnValue({
      data: [],
      isLoading: false,
      isFetching: false,
      isError: false,
      error: null,
    });
    mockUseWorks.mockReturnValue({
      works: [],
      isLoading: false,
      isFetching: false,
      isError: false,
      error: null,
    });
    rerender();

    expect(result.current.resolutionStatus).toBe("not-found");
    expect(result.current.isNotFound).toBe(true);
  });
});

describe("useResolvedWorkDetail on a work the garden's list read does not cover", () => {
  const uid = `0x${"a".repeat(64)}`;
  const otherUid = `0x${"b".repeat(64)}`;
  const open = createMockWork({ id: uid, gardenAddress });
  // The indexer reader never fills a garden's works, so only the list and the direct read say.
  const indexedGarden = createMockGarden({ id: gardenAddress, works: [] });
  const list = {
    works: [open],
    unknownIds: new Set<string>(),
    readThisSession: true,
    isLoading: false,
    isFetching: false,
    isError: false,
    error: null,
  };
  const pushedOut = { ...list, works: [], unknownIds: new Set([uid]) };

  /** The work as its own read returns it: undecided unless an approval is given. */
  function row(id: string, approval: Partial<EASWorkApproval> | null = null): EASWorkListRow {
    const { status: _status, ...work } = createMockWork({ id, gardenAddress });
    return { ...work, approval } as EASWorkListRow;
  }

  function rowWithDecisionsUnread(): EASWorkListRow {
    const { approval: _approval, ...work } = row(uid);
    return work;
  }

  beforeEach(() => {
    vi.resetAllMocks();
    mockVisibility.mockReturnValue({
      isReady: true,
      isVisible: () => true,
      isLoading: false,
      isError: false,
      refetch: async () => undefined,
    });
    mockUseAdminGardenContext.mockReturnValue({
      activeGarden: indexedGarden,
      activeGardenId: indexedGarden.id,
      isError: false,
      selectGarden: mockSelectGarden,
    });
    mockUseGardenPermissions.mockReturnValue({
      canReviewGarden: () => true,
      isStewardOfGarden: () => true,
      isOwnerOfGarden: () => false,
    });
    mockUseActions.mockReturnValue({ data: [], isError: false });
    mockUseGardens.mockReturnValue({
      data: [indexedGarden],
      isLoading: false,
      isFetching: false,
      isError: false,
      error: null,
    });
    mockUseWorkMetadata.mockReturnValue({
      metadata: null,
      status: "success",
      error: null,
      retryFetch: vi.fn(),
    });
    mockUseWorks.mockReturnValue(list);
  });

  it("reads an open work's own status once newer work pushes it out, and again on each refresh", async () => {
    mockReadWorkByUID.mockResolvedValue(row(uid));
    const { result, rerender } = renderHook(() => useResolvedWorkDetail(uid));
    expect(result.current.statusUnread).toBe(false);
    expect(mockReadWorkByUID).not.toHaveBeenCalled();

    mockUseWorks.mockReturnValue(pushedOut);
    rerender();
    // Until its own read answers, no decision is offered.
    expect(result.current.statusUnread).toBe(true);
    await waitFor(() => expect(result.current.statusUnread).toBe(false));
    expect(mockReadWorkByUID).toHaveBeenCalledWith(uid);
    expect(result.current.work?.status).toBe("pending");
    expect(result.current.resolutionStatus).toBe("resolved");

    // Another steward decides it. Refreshing the list, which still leaves it out, finds that.
    mockReadWorkByUID.mockResolvedValue(row(uid, { approved: false, createdAt: 20 }));
    mockUseWorks.mockReturnValue({ ...pushedOut, isFetching: true });
    rerender();
    mockUseWorks.mockReturnValue(pushedOut);
    rerender();
    await waitFor(() => expect(result.current.isReviewed).toBe(true));
    expect(result.current.work?.status).toBe("rejected");
    expect(result.current.statusUnread).toBe(false);
  });

  it("reads the status of a listed work whose decisions the list could not say", async () => {
    mockUseWorks.mockReturnValue({ ...list, unknownIds: new Set([uid]) });
    mockReadWorkByUID.mockResolvedValue(row(uid, { approved: true, createdAt: 20 }));
    const { result } = renderHook(() => useResolvedWorkDetail(uid));

    expect(result.current.statusUnread).toBe(true);
    await waitFor(() => expect(result.current.statusUnread).toBe(false));
    expect(result.current.work?.status).toBe("approved");
  });

  it.each([
    ["the read fails", () => Promise.reject(new Error("EAS unavailable"))],
    ["its decisions could not be read", () => Promise.resolve(rowWithDecisionsUnread())],
    ["it is no longer there", () => Promise.resolve(null)],
  ])("keeps the status unread, and the work open, when %s", async (_case, answer) => {
    const { result, rerender } = renderHook(() => useResolvedWorkDetail(uid));
    mockReadWorkByUID.mockResolvedValueOnce(row(uid));
    mockUseWorks.mockReturnValue(pushedOut);
    rerender();
    await waitFor(() => expect(result.current.statusUnread).toBe(false));

    // The next refresh cannot say, so the answer from before it stops counting.
    mockReadWorkByUID.mockImplementation(answer);
    mockUseWorks.mockReturnValue({ ...pushedOut, isFetching: true });
    rerender();
    mockUseWorks.mockReturnValue(pushedOut);
    rerender();
    await waitFor(() => expect(result.current.statusUnread).toBe(true));
    expect(result.current.work?.id).toBe(uid);
    expect(result.current.garden?.id).toBe(gardenAddress);
  });

  it("never lets a late answer for the work opened before change the one open now", async () => {
    const answers = new Map<string, (value: EASWorkListRow) => void>();
    mockReadWorkByUID.mockImplementation(
      (id: string) => new Promise((resolve) => answers.set(id, resolve))
    );
    mockUseWorks.mockReturnValue(pushedOut);
    const { result, rerender } = renderHook(({ id }) => useResolvedWorkDetail(id), {
      initialProps: { id: uid },
    });
    await waitFor(() => expect(answers.has(uid)).toBe(true));
    rerender({ id: otherUid });
    await waitFor(() => expect(answers.has(otherUid)).toBe(true));

    await act(async () => answers.get(uid)?.(row(uid, { approved: true, createdAt: 20 })));
    expect(result.current.work).toBeUndefined();
    expect(result.current.isReviewed).toBe(false);
    expect(result.current.isLoading).toBe(true);

    await act(async () => answers.get(otherUid)?.(row(otherUid)));
    await waitFor(() => expect(result.current.work?.id).toBe(otherUid));
    expect(result.current.work?.status).toBe("pending");
    expect(result.current.statusUnread).toBe(false);
  });

  it("opens an older work after a reload, when no copy of it was kept", async () => {
    mockUseWorks.mockReturnValue({ ...list, works: [] });
    mockReadWorkByUID.mockResolvedValue(row(uid));
    const { result } = renderHook(() => useResolvedWorkDetail(uid));

    // It is still being read, so it is not said to be missing.
    expect(result.current.resolutionStatus).toBe("loading");
    await waitFor(() => expect(result.current.resolutionStatus).toBe("resolved"));
    expect(result.current.garden?.id).toBe(gardenAddress);
    expect(result.current.statusUnread).toBe(false);
  });

  it("tells a failed read of an older work from one that is not in this garden", async () => {
    mockUseWorks.mockReturnValue({ ...list, works: [] });
    mockReadWorkByUID.mockRejectedValueOnce(new Error("EAS unavailable"));
    const failed = renderHook(() => useResolvedWorkDetail(uid));
    await waitFor(() => expect(failed.result.current.resolutionStatus).toBe("error"));
    expect(failed.result.current.error).toEqual(expect.any(Error));

    mockReadWorkByUID.mockResolvedValue({
      ...row(uid),
      gardenAddress: "0x9999999999999999999999999999999999999999",
    });
    const elsewhere = renderHook(() => useResolvedWorkDetail(uid));
    await waitFor(() => expect(elsewhere.result.current.resolutionStatus).toBe("not-found"));
    expect(elsewhere.result.current.work).toBeUndefined();
  });

  it("does not count an answer restored from an earlier session", async () => {
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(worksKeys.byUID(uid, DEFAULT_CHAIN_ID), row(uid), { updatedAt: 1 });
    mockReadWorkByUID.mockReturnValue(new Promise(() => {}));
    mockUseWorks.mockReturnValue(pushedOut);
    const { result } = renderHook(() => useResolvedWorkDetail(uid), { queryClient });

    await waitFor(() => expect(mockReadWorkByUID).toHaveBeenCalled());
    expect(result.current.work?.id).toBe(uid);
    expect(result.current.statusUnread).toBe(true);
  });

  it("recovers the status, and keeps a decision made here, over the garden's real list read", async () => {
    const { useWorks } = await vi.importActual<typeof import("../../../hooks/work/useWorks")>(
      "../../../hooks/work/useWorks"
    );
    let listed: ReturnType<typeof useWorks> | undefined;
    mockUseWorks.mockImplementation((id: string) => (listed = useWorks(id)));
    const older = { ...row(uid), createdAt: 1 };
    // A whole page of newer work, and the extra row that says there is more.
    const newer = Array.from({ length: 51 }, (_, index) => ({
      ...row(`0x${(index + 1).toString(16).padStart(64, "0")}`),
      createdAt: 100 + index,
    }));
    // Each read takes a moment, as one over the network does, so a refresh is seen to run.
    const answerWith = (rows: EASWorkListRow[]) => () =>
      new Promise((resolve) => setTimeout(() => resolve(rows), 5));
    mockReadWorkList.mockImplementation(answerWith([older]));
    mockReadWorkByUID.mockResolvedValue(older);
    const queryClient = createTestQueryClient();
    const { result } = renderHook(() => useResolvedWorkDetail(uid), { queryClient });
    await waitFor(() => expect(result.current.work?.id).toBe(uid));
    expect(result.current.statusUnread).toBe(false);
    expect(mockReadWorkByUID).not.toHaveBeenCalled();

    mockReadWorkList.mockImplementation(answerWith(newer));
    act(() => listed?.refetch());
    await waitFor(() => expect(listed?.works).toHaveLength(50));
    expect(listed?.works.some((candidate) => candidate.id === uid)).toBe(false);
    await waitFor(() => expect(result.current.statusUnread).toBe(false));
    expect(result.current.work?.status).toBe("pending");
    const reads = mockReadWorkByUID.mock.calls.length;
    expect(reads).toBeGreaterThan(0);

    act(() => listed?.refetch());
    await waitFor(() => expect(mockReadWorkByUID.mock.calls.length).toBeGreaterThan(reads));

    // A decision confirmed here joins the garden's saved rows, which keep only the list's page,
    // so it leaves them again while the indexer still says the work is undecided.
    const mergedKey = worksKeys.merged(gardenAddress, DEFAULT_CHAIN_ID);
    const decided: OverlayWork = {
      ...open,
      createdAt: older.createdAt,
      status: "approved",
      _txHash: "0xconfirmed",
    };
    act(
      () =>
        void queryClient.setQueryData<OverlayWork[]>(mergedKey, (rows = []) => [...rows, decided])
    );
    await waitFor(() => expect(result.current.isReviewed).toBe(true));
    await waitFor(() =>
      expect(
        queryClient.getQueryData<OverlayWork[]>(mergedKey)?.some((saved) => saved.id === uid)
      ).toBe(false)
    );
    expect(result.current.work?.status).toBe("approved");
    expect(result.current.isReviewed).toBe(true);
  });
});
