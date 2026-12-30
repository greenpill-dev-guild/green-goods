/** @vitest-environment happy-dom */
import { onlineManager, QueryClient } from "@tanstack/react-query";
import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHookWithQueryClient } from "../../test-utils/query-client-render";

const seams = vi.hoisted(() => ({
  visibilityRequired: false,
  completions: vi.fn(() => [] as unknown[]),
  retire: vi.fn(async () => {}),
  list: vi.fn(),
  approvals: vi.fn(),
  jobs: vi.fn(),
  mine: vi.fn(),
  images: vi.fn(),
  preview: vi.fn((_file: File, _owner: string, _identity: string) => "blob:restored-evidence"),
  /** Live views of the job store open now; `storeChanged` has each answer again. */
  storeViews: new Set<() => void>(),
  storeChanged() {
    for (const answer of this.storeViews) answer();
  },
}));
vi.mock("../../../modules/work/work-visibility", async (original) => ({
  ...(await original<typeof import("../../../modules/work/work-visibility")>()),
  hasWorkVisibilityExclusions: () => seams.visibilityRequired,
}));
vi.mock("../../../modules/job-queue/work-completions", () => ({
  retireWorkCompletionSnapshots: seams.retire,
}));
// The garden read is one bounded page plus the approvals for the works on it.
vi.mock("../../../modules/data/eas", () => ({
  WORK_LIST_PAGE_SIZE: 50,
  getWorkListPage: seams.list,
  getGardenerWorkPage: seams.mine,
  getWorksByUIDs: async () => [],
  readWorkApprovalsForWorks: async (...args: unknown[]) => {
    try {
      return { approvals: await seams.approvals(...args), failedWorkUIDs: [] };
    } catch {
      return { approvals: [], failedWorkUIDs: args[0] as string[] };
    }
  },
}));
vi.mock("../../../modules/job-queue/default-instance", () => ({
  jobQueue: { getJobs: seams.jobs },
}));
vi.mock("../../../modules/job-queue/event-bus", () => ({
  jobQueueEventBus: { onMultiple: () => () => {}, currentSendStages: () => new Map() },
  useJobQueueEvents: () => {},
}));
vi.mock("../../../modules/job-queue/db", () => ({
  jobQueueDB: {
    getImagesForJob: seams.images,
    observeWorkCompletions: () => ({
      subscribe: (observer: { next: (rows: unknown[]) => void }) => {
        queueMicrotask(() => observer.next(seams.completions()));
        return { unsubscribe() {} };
      },
    }),
    // Like the live view of the store, it answers with the jobs the queue holds now, and again
    // after every write, whoever made it.
    observeJobs: (filter: { userAddress: string; kind?: string; synced?: boolean }) => ({
      subscribe: (observer: { next: (jobs: unknown[]) => void }) => {
        const answer = () =>
          void Promise.resolve(
            seams.jobs(filter.userAddress, { kind: filter.kind, synced: filter.synced })
          ).then((jobs) => observer.next((jobs as unknown[] | undefined) ?? []));
        seams.storeViews.add(answer);
        queueMicrotask(answer);
        return { unsubscribe: () => seams.storeViews.delete(answer) };
      },
    }),
  },
}));
vi.mock("../../../modules/job-queue/media-resource-manager", () => ({
  mediaResourceManager: { getOrCreateUrl: seams.preview, cleanupUrls: () => {} },
}));
vi.mock("../../../hooks/auth/useUser", () => ({
  useUser: () => ({ user: { id: "0x1111111111111111111111111111111111111111" } }),
}));
vi.mock("../../../hooks/auth/usePrimaryAddress", () => ({
  usePrimaryAddress: () => "0x1111111111111111111111111111111111111111",
}));
vi.mock("../../../config/default-chain", () => ({ DEFAULT_CHAIN_ID: 11155111 }));

import { worksKeys } from "../../../config/query-keys/work";
import { useMyWorks } from "../../../hooks/work/useMyWorks";
import { useWorks } from "../../../hooks/work/useWorks";
import { restoreWorkFile } from "../../../modules/work/work-attachments";

const garden = "0x2222222222222222222222222222222222222222";
const now = 1_800_000_000;
const cachedWork = {
  id: "indexed-work",
  title: "Previously downloaded work",
  actionUID: 1,
  gardenerAddress: "0x3333333333333333333333333333333333333333",
  gardenAddress: garden,
  feedback: "",
  metadata: "{}",
  media: [],
  createdAt: now - 3600,
  status: "pending",
};
const queuedJob = {
  id: "local-work",
  userAddress: "0x1111111111111111111111111111111111111111",
  chainId: 11155111,
  kind: "work",
  createdAt: now * 1000,
  synced: false,
  attempts: 0,
  payload: {
    gardenAddress: garden,
    actionUID: 1,
    title: "New local work",
    feedback: "",
    details: "",
    tags: [],
    timeSpentMinutes: 10,
  },
};
/** The personal list as its query keeps it: here, one page holding the whole record. */
const personalPages = (works: unknown[]) => ({
  pages: [{ works, nextCursor: null }],
  pageParams: [null],
});
let client: QueryClient;
function mount() {
  return renderHookWithQueryClient(() => useWorks(garden, { offline: true }), {
    queryClient: client,
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  seams.visibilityRequired = false;
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  onlineManager.setOnline(false);
  client = new QueryClient({
    defaultOptions: {
      queries: { networkMode: "offlineFirst", retry: 2, retryDelay: 0, gcTime: Infinity },
    },
  });
  seams.completions.mockReturnValue([]);
  seams.list.mockResolvedValue([]);
  seams.approvals.mockResolvedValue([]);
  seams.jobs.mockResolvedValue([]);
  seams.mine.mockResolvedValue({ works: [], nextCursor: null });
  seams.images.mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  client.clear();
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  onlineManager.setOnline(true);
});
describe("offline work reading", () => {
  it("keeps saved exclusions across offline list, personal work and queue projections", async () => {
    const hidden = { ...cachedWork, id: `0x${"a".repeat(64)}`, approval: undefined };
    const visible = { ...cachedWork, id: `0x${"b".repeat(64)}`, approval: null };
    client.setQueryData(worksKeys.visibility(11155111), {
      chainId: 11155111,
      excludedWorkUIDs: [hidden.id],
      excludedApprovalUIDs: [],
    });
    client.setQueryData(worksKeys.online(garden, 11155111), [hidden, visible]);
    seams.jobs.mockResolvedValue([queuedJob]);
    const { result } = mount();
    await waitFor(() => expect(result.current.works.map((row) => row.id)).toContain(queuedJob.id));
    expect(result.current.works.map((row) => row.id)).toEqual(
      expect.arrayContaining([visible.id, queuedJob.id])
    );
    expect(result.current.works.map((row) => row.id)).not.toContain(hidden.id);
    expect(result.current.onlineCount).toBe(1);
    expect(result.current.hasUnknownStatuses).toBe(false);
    expect(result.current.refreshWarning).toBe(false);
    expect(client.getQueryData(worksKeys.online(garden, 11155111))).toEqual([hidden, visible]);
    expect(seams.list).not.toHaveBeenCalled();
  });

  it("keeps unsent work while an old offline cache waits for its first visibility snapshot", async () => {
    seams.visibilityRequired = true;
    const hidden = { ...cachedWork, id: `0x${"a".repeat(64)}` };
    client.setQueryData(worksKeys.online(garden, 11155111), [hidden]);
    seams.jobs.mockResolvedValue([queuedJob]);
    const { result } = mount();
    await waitFor(() => expect(result.current.works.map((row) => row.id)).toEqual([queuedJob.id]));
    expect(result.current.availability).toBe("partial");
    expect(result.current.readThisSession).toBe(false);
    expect(result.current.hasUnknownStatuses).toBe(true);
    expect(client.getQueryData(worksKeys.online(garden, 11155111))).toEqual([hidden]);
  });

  it("renders cached work while a refreshing read waits on its approvals", async () => {
    onlineManager.setOnline(true);
    // Stale enough to refresh on mount, so the hanging read is genuinely in flight.
    client.setQueryData(worksKeys.online(garden, 11155111), [cachedWork], {
      updatedAt: Date.now() - 300_000,
    });
    seams.list.mockResolvedValue([cachedWork]);
    seams.approvals.mockImplementation(() => new Promise(() => {}));
    const { result } = mount();
    await waitFor(() => expect(seams.approvals).toHaveBeenCalled());
    expect(result.current.works.map((work) => work.id)).toContain("indexed-work");
  });
  it("keeps a different gardener's newly queued work visible beside an hour-old work of the same action", async () => {
    client.setQueryData(worksKeys.online(garden, 11155111), [cachedWork]);
    seams.jobs.mockResolvedValue([queuedJob]);
    const { result } = mount();
    await waitFor(() =>
      expect(result.current.works.map((work) => work.id)).toContain("indexed-work")
    );
    await waitFor(() =>
      expect(result.current.works.map((work) => work.id)).toContain("local-work")
    );
  });
  it("follows a queued work as preparation records its answer, which no queue event announces", async () => {
    // Preparation saves what it found under its claim and emits nothing. A read refreshed only
    // by queue events kept the work's page on Preparing uploads after it was ready (PRD-1488).
    seams.jobs.mockResolvedValue([queuedJob]);
    const { result, unmount } = mount();
    const queued = () =>
      JSON.parse(result.current.works.find((work) => work.id === "local-work")?.metadata ?? "{}");
    await waitFor(() => expect(queued().submissionState).toBe("preparing"));

    const answer = (preparation: Record<string, unknown>) => {
      seams.jobs.mockResolvedValue([{ ...queuedJob, meta: { preparation } }]);
      act(() => seams.storeChanged());
    };
    answer({ status: "ready", checkedAt: "2026-11-14T00:04:27.400Z" });
    await waitFor(() => expect(queued().submissionState).toBe("ready"));
    answer({ status: "blocked", reason: "NotGardenMember", checkedAt: "2026-11-14T00:05:00.000Z" });
    await waitFor(() =>
      expect(queued()).toMatchObject({
        submissionState: "blocked",
        blockedReason: "NotGardenMember",
      })
    );

    unmount();
    expect(seams.storeViews.size).toBe(0);
  });
  it("records the cold-cache paused state that the garden route currently labels success", async () => {
    seams.list.mockRejectedValue(new TypeError("Failed to fetch"));
    const { result } = mount();
    await waitFor(() =>
      expect(client.getQueryState(worksKeys.online(garden, 11155111))?.fetchStatus).toBe("paused")
    );
    await waitFor(() => expect(result.current.availability).toBe("unavailable"));
    expect(client.getQueryData(worksKeys.online(garden, 11155111))).toBeUndefined();
    expect(result.current.works).toEqual([]);
    expect(result.current.isError).toBe(false);
    expect(result.current.isLoading).toBe(false);
    expect(seams.list).not.toHaveBeenCalled();
  });
});
it("retains distinct submissions by the same gardener and action", async () => {
  client.setQueryData(worksKeys.online(garden, 11155111), [
    {
      ...cachedWork,
      gardenerAddress: queuedJob.userAddress,
      metadata: JSON.stringify({ clientWorkId: "first" }),
    },
  ]);
  seams.jobs.mockResolvedValue([
    { ...queuedJob, payload: { ...queuedJob.payload, clientWorkId: "second" } },
  ]);
  const { result } = mount();
  await waitFor(() =>
    expect(result.current.works.map((work) => work.id)).toEqual(["local-work", "indexed-work"])
  );
});
it("only hides a local submission after its scoped identity is known from downloaded metadata", async () => {
  client.setQueryData(worksKeys.online(garden, 11155111), [
    { ...cachedWork, gardenerAddress: queuedJob.userAddress, metadata: "bafy-work" },
  ]);
  seams.jobs.mockResolvedValue([
    { ...queuedJob, payload: { ...queuedJob.payload, clientWorkId: "same" } },
  ]);
  const { result } = mount();
  await waitFor(() => expect(result.current.works).toHaveLength(2));
  client.setQueryData(worksKeys.metadata("bafy-work"), { clientWorkId: "same" });
  await waitFor(() =>
    expect(result.current.works.map((work) => work.id)).toEqual(["indexed-work"])
  );
});
it("does not expose jobs owned by another account or chain in the local garden projection", async () => {
  seams.jobs.mockResolvedValue([
    { ...queuedJob, userAddress: cachedWork.gardenerAddress },
    { ...queuedJob, id: "other-chain", chainId: 42161 },
  ]);
  const { result } = mount();
  await waitFor(() => expect(seams.jobs).toHaveBeenCalled());
  expect(result.current.works).toEqual([]);
});
it("refreshes approvals when existing mutation consumers invalidate the garden read", async () => {
  onlineManager.setOnline(true);
  seams.list.mockResolvedValue([cachedWork]);
  const { result } = mount();
  await waitFor(() => expect(result.current.works).toHaveLength(1));
  seams.approvals.mockResolvedValue([{ workUID: cachedWork.id, approved: true, createdAt: now }]);
  await client.invalidateQueries({ queryKey: worksKeys.online(garden, 11155111) });
  await waitFor(() => expect(result.current.works[0].status).toBe("approved"));
});
it("opens a garden offline from the same restored read background preparation fills", async () => {
  client.setQueryData(worksKeys.online(garden.toUpperCase().replace("0X", "0x"), 11155111), [
    { ...cachedWork, approval: { workUID: cachedWork.id, approved: true } },
  ]);
  const { result } = mount();
  expect(result.current.works[0]).toMatchObject({ id: cachedWork.id, status: "approved" });
  expect(result.current.availability).toBe("available");
  expect(seams.list).not.toHaveBeenCalled();
});

it("opens personal work offline from downloaded garden lists scoped to the account and chain", async () => {
  const own = { ...cachedWork, gardenerAddress: queuedJob.userAddress, status: undefined };
  client.setQueryData(
    worksKeys.online(garden, 11155111),
    [
      { ...own, approval: { workUID: own.id, approved: true } },
      { ...cachedWork, id: "other-owner" },
    ],
    { updatedAt: 1000 }
  );
  client.setQueryData(worksKeys.online(garden, 42161), [{ ...own, id: "other-chain" }]);
  client.setQueryData(
    ["greengoods", "works", "mine", queuedJob.userAddress, 11155111, true],
    [{ ...own, id: "legacy-local", media: ["blob:expired"] }]
  );
  const { result } = renderHookWithQueryClient(() => useMyWorks({ includeOffline: true }), {
    queryClient: client,
  });
  expect(result.current.data).toMatchObject([{ id: own.id, status: "approved" }]);
  expect(result.current.lastSuccessfulRefresh).toBe(1000);
  expect(result.current.isLoading).toBe(false);
  expect(seams.mine).not.toHaveBeenCalled();
});
it("reconciles confirmed garden work with a stale empty personal read, then prefers the indexed row", async () => {
  const own = {
    ...cachedWork,
    gardenerAddress: queuedJob.userAddress,
    media: ["bafy-confirmed-photo"],
    metadata: JSON.stringify({ clientWorkId: "sent" }),
  };
  const personalKey = worksKeys.mine(queuedJob.userAddress, 11155111, undefined, 50);
  client.setQueryData(personalKey, personalPages([]));
  client.setQueryData(worksKeys.online(garden, 11155111), [
    own,
    { ...cachedWork, id: "other-owner" },
  ]);
  client.setQueryData(worksKeys.online(garden, 42161), [{ ...own, id: "other-chain" }]);
  const { result } = renderHookWithQueryClient(() => useMyWorks({ includeOffline: true }), {
    queryClient: client,
  });
  await waitFor(() =>
    expect(result.current.data).toMatchObject([{ id: own.id, media: own.media }])
  );
  client.setQueryData(worksKeys.merged(garden, 11155111), [own]);
  client.setQueryData(worksKeys.online(garden, 11155111), []);
  await waitFor(() =>
    expect(result.current.data).toMatchObject([{ id: own.id, media: own.media }])
  );
  client.setQueryData(
    personalKey,
    personalPages([{ ...own, title: "Indexed title", media: ["bafy-indexed-photo"] }])
  );
  await waitFor(() =>
    expect(result.current.data).toMatchObject([
      { id: own.id, title: "Indexed title", media: ["bafy-indexed-photo"] },
    ])
  );
  expect(result.current.data).toHaveLength(1);
});

it("keeps a legacy reviewed status when the downloaded row predates embedded approvals", async () => {
  const own = { ...cachedWork, gardenerAddress: queuedJob.userAddress, status: "pending" as const };
  client.setQueryData(worksKeys.online(garden, 11155111), [own], { updatedAt: 1000 });
  client.setQueryData(worksKeys.merged(garden, 11155111), [
    { ...own, status: "rejected" as const, _txHash: "0xdecision" },
  ]);

  const { result } = renderHookWithQueryClient(() => useMyWorks({ includeOffline: true }), {
    queryClient: client,
  });

  expect(result.current.data).toMatchObject([{ id: own.id, status: "rejected" }]);
  expect(seams.mine).not.toHaveBeenCalled();
});
it("renders queued personal work before media finishes and recreates previews from retained bytes", async () => {
  seams.jobs.mockResolvedValue([queuedJob]);
  let finishImages!: (images: Array<{ file: File; url: string }>) => void;
  seams.images.mockImplementation(
    () =>
      new Promise((resolve) => {
        finishImages = resolve;
      })
  );
  const { result } = renderHookWithQueryClient(() => useMyWorks({ includeOffline: true }), {
    queryClient: client,
  });
  await waitFor(() => expect(result.current.data[0]?.id).toBe(queuedJob.id));
  expect(result.current.data[0].media).toEqual([]);
  const bytes = new TextEncoder().encode("retained-photo").buffer;
  const file = restoreWorkFile(
    { data: bytes, name: "evidence.jpg", type: "image/jpeg", lastModified: 10 },
    "evidence",
    "sha256-retained"
  );
  finishImages([{ file, url: "" }]);
  await waitFor(() => expect(result.current.data[0].media).toEqual(["blob:restored-evidence"]));
  expect(seams.preview).toHaveBeenCalledWith(file, expect.any(String), "evidence:sha256-retained");
  expect(
    client.getQueryData(worksKeys.mine(queuedJob.userAddress, 11155111, undefined, 50))
  ).toBeUndefined();
});
it("does not restore abandoned queue rows from legacy merged garden snapshots", async () => {
  client.setQueryData(worksKeys.merged(garden, 11155111), [
    ...["offline", "uploading", "syncing", "sync_failed"].map((status) => ({
      ...cachedWork,
      id: `legacy-${status}`,
      status,
    })),
    { ...cachedWork, id: "0xoffline_legacy", status: "pending" },
    cachedWork,
  ]);
  const { result } = mount();
  await waitFor(() => expect(result.current.works.map((work) => work.id)).toEqual([cachedWork.id]));
});

describe("confirmed queue cards after a fresh reading cache", () => {
  it("keeps indexed historical snapshots outside the garden window until Load older", async () => {
    const rows = Array.from({ length: 100 }, (_, index) => ({
      ...cachedWork,
      id: `indexed-${index}`,
      createdAt: now - index,
      gardenerAddress: queuedJob.userAddress,
      approval: null,
    }));
    seams.completions.mockReturnValue(
      rows.map((row) => ({
        userAddress: queuedJob.userAddress,
        chainId: 11155111,
        work: row,
      }))
    );
    client.setQueryData(worksKeys.online(garden, 11155111), rows.slice(0, 51));
    client.setQueryData(worksKeys.local(garden, 11155111, queuedJob.userAddress), rows);
    const { result } = mount();
    await waitFor(() => expect(result.current.works).toHaveLength(50));
    expect(result.current.hasOlderWork).toBe(true);
    expect(result.current.works.some((row) => row.id === "indexed-50")).toBe(false);
    expect(seams.retire).toHaveBeenCalledWith(
      expect.anything(),
      queuedJob.userAddress,
      11155111,
      rows.slice(0, 51).map((row) => row.id)
    );
    client.setQueryData(worksKeys.window(garden, 11155111), 100);
    await waitFor(() => expect(result.current.works).toHaveLength(100));
    expect(result.current.hasOlderWork).toBe(false);
  });

  it("does not resurrect a retired snapshot from an older saved projection", async () => {
    seams.completions.mockReturnValue([
      {
        userAddress: queuedJob.userAddress,
        chainId: 11155111,
        workUID: cachedWork.id,
        indexedAt: now,
      },
    ]);
    client.setQueryData(
      worksKeys.online(garden, 11155111),
      Array.from({ length: 51 }, (_, index) => ({
        ...cachedWork,
        id: `newer-${index}`,
        createdAt: now + 100 - index,
        approval: null,
      }))
    );
    client.setQueryData(worksKeys.local(garden, 11155111, queuedJob.userAddress), [cachedWork]);
    const { result } = mount();
    await waitFor(() => expect(result.current.works).toHaveLength(50));
    expect(result.current.works.some((row) => row.id === cachedWork.id)).toBe(false);
  });
  const owner = "0x1111111111111111111111111111111111111111";
  const work = {
    ...cachedWork,
    id: `0x${"ac".repeat(32)}`,
    gardenerAddress: owner,
    metadata: '{"clientWorkId":"durable-confirmed"}',
    media: ["uploaded-photo"],
    title: "Confirmed planting",
  };
  const completion = { userAddress: owner, chainId: 11155111, work };
  it("opens Your Work with confirmed photos before its first indexed result", async () => {
    seams.completions.mockReturnValue([completion]);
    const { result } = renderHookWithQueryClient(() => useMyWorks({ includeOffline: true }), {
      queryClient: client,
    });
    await waitFor(() => expect(result.current.data).toEqual([work]));
    client.setQueryData(
      worksKeys.mine(owner, 11155111, undefined, 50),
      personalPages([{ ...work, title: "Indexed planting" }])
    );
    await waitFor(() =>
      expect(result.current.data).toEqual([{ ...work, title: "Indexed planting" }])
    );
  });
  it("keeps the same confirmed card in a garden with an empty indexed page", async () => {
    seams.completions.mockReturnValue([completion]);
    client.setQueryData(worksKeys.online(garden, 11155111), []);
    const { result } = mount();
    await waitFor(() => expect(result.current.works).toEqual([work]));
  });
  it.each([
    { userAddress: garden },
    { chainId: 42161 },
  ])("rejects a completion from another account or chain", async (scope) => {
    seams.completions.mockReturnValue([{ ...completion, ...scope }]);
    client.setQueryData(worksKeys.mine(owner, 11155111, undefined, 50), personalPages([]));
    const { result } = renderHookWithQueryClient(() => useMyWorks({ includeOffline: true }), {
      queryClient: client,
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([]);
  });
});
