/** @vitest-environment happy-dom */
import { act, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "../../../types/job-queue";
import { renderHookWithProviders } from "../../test-utils/render-helpers";

const mocks = vi.hoisted(() => ({
  jobs: [] as unknown[],
  /** How the queue answers a subscription: with its jobs, not yet, or with a failed read. */
  queueAnswer: "jobs" as "jobs" | "pending" | "error",
  subscriptions: 0,
  sender: { authMode: "passkey" } as unknown,
  uploadQueuedWork: vi.fn(),
  createPorts: vi.fn(async () => ({ ports: true })),
  schedule: vi.fn(),
  prepareNow: vi.fn(),
  toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() },
  preparation: {
    activeJobId: null as string | null,
    paused: null as string | null,
    dataSaverOverride: false,
    retryingJobIds: new Set<string>() as ReadonlySet<string>,
  },
}));

vi.mock("../../../hooks/auth/usePrimaryAddress", () => ({
  usePrimaryAddress: () => "0x1111111111111111111111111111111111111111",
}));
vi.mock("../../../hooks/blockchain/useTransactionSender", () => ({
  useTransactionSender: () => mocks.sender,
}));
vi.mock("../../../config/default-chain", () => ({ DEFAULT_CHAIN_ID: 42161 }));
vi.mock("../../../components/toast", () => ({ toastService: mocks.toast }));
vi.mock("../../../modules/job-queue/db", () => ({
  jobQueueDB: {
    observeJobs: () => ({
      subscribe: (observer: {
        next?: (jobs: unknown[]) => void;
        error?: (reason: unknown) => void;
      }) => {
        mocks.subscriptions += 1;
        if (mocks.queueAnswer === "jobs") observer.next?.(mocks.jobs);
        if (mocks.queueAnswer === "error") observer.error?.(new Error("The queue is blocked"));
        return { unsubscribe: () => undefined };
      },
    }),
  },
}));
vi.mock("../../../modules/work/upload-preparation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../modules/work/upload-preparation")>()),
  scheduleUploadPreparation: mocks.schedule,
  prepareUploadsNow: mocks.prepareNow,
  uploadPreparationStore: {
    getSnapshot: () => mocks.preparation,
    subscribe: () => () => undefined,
  },
}));
vi.mock("../../../modules/work/upload-queued-work", () => ({
  uploadQueuedWork: mocks.uploadQueuedWork,
}));
// The upload trackers run for real unless a test makes one throw.
const analytics = vi.hoisted(() => ({ started: vi.fn(), finished: vi.fn() }));
vi.mock("../../../modules/job-queue/job-analytics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../modules/job-queue/job-analytics")>();
  analytics.started.mockImplementation(actual.trackQueuedUploadStarted);
  analytics.finished.mockImplementation(actual.trackQueuedUploadFinished);
  return {
    ...actual,
    trackQueuedUploadStarted: analytics.started,
    trackQueuedUploadFinished: analytics.finished,
  };
});
vi.mock("../../../modules/work/upload-queued-work-defaults", () => ({
  createDefaultUploadQueuedWorkPorts: mocks.createPorts,
}));

import { useWorkUploads } from "../../../hooks/work/useWorkUploads";
import en from "../../../i18n/en.json";
import { connectivityStore } from "../../../stores/connectivity";
import { appCodeRecovery } from "../../../modules/app/cache-recovery";
import { registerTelemetrySink } from "../../../modules/app/telemetry-sink";
import { setTelemetryAccount } from "../../../modules/app/telemetry-context";

const CHECKED = "2026-09-17T10:00:00.000Z";
const WORK_UID = `0x${"AB".repeat(32)}`;

function queued(kind: string, meta: Job["meta"], payload: Record<string, unknown> = {}): Job {
  return {
    id: `${kind}-${Math.random()}`,
    kind,
    chainId: 42161,
    payload: { actionUID: 1, gardenAddress: "0xgarden", feedback: "", ...payload },
    meta,
    createdAt: 1,
    attempts: 0,
    synced: false,
    userAddress: "0x1111111111111111111111111111111111111111",
  } as Job;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.sender = { authMode: "passkey" };
  mocks.jobs = [];
  mocks.queueAnswer = "jobs";
  mocks.subscriptions = 0;
  mocks.preparation = {
    activeJobId: null,
    paused: null,
    dataSaverOverride: false,
    retryingJobIds: new Set(),
  };
});

describe("useWorkUploads", () => {
  it("requests app recovery for missing upload code and leaves the queued job intact", async () => {
    const job = queued("work", { preparation: { status: "ready", checkedAt: CHECKED } });
    mocks.jobs = [job];
    const before = structuredClone(job);
    const failure = new Error("Failed to fetch dynamically imported module");
    mocks.createPorts.mockRejectedValueOnce(failure);
    const report = vi.spyOn(appCodeRecovery, "report").mockReturnValue(true);
    const { result, unmount } = renderHookWithProviders(() => useWorkUploads());
    try {
      await act(async () => {
        await expect(result.current.upload()).rejects.toBe(failure);
      });
      expect(report).toHaveBeenCalledWith(failure);
      expect(mocks.toast.error).not.toHaveBeenCalled();
      expect(mocks.uploadQueuedWork).not.toHaveBeenCalled();
      expect(job).toEqual(before);
    } finally {
      report.mockRestore();
      unmount();
    }
  });
  it("counts only pending items for the current account and chain", async () => {
    const ready = { preparation: { status: "ready", checkedAt: CHECKED } };
    const mine = queued("work", ready);
    const other = queued("approval", ready, { workUID: WORK_UID });
    mocks.jobs = [
      mine,
      { ...other, userAddress: "0x2222222222222222222222222222222222222222" },
      { ...queued("work", ready), chainId: 11155111 },
      { ...queued("work", ready), synced: true },
    ];
    const { result } = renderHookWithProviders(() => useWorkUploads());
    await waitFor(() => expect(result.current.statusOf(mine.id)).toMatchObject({ state: "ready" }));
    expect(result.current.readyCount).toBe(1);
    expect(result.current.decisionFor(WORK_UID)).toBeUndefined();
  });

  it("counts what is ready, still preparing, or needs attention, and the decisions still waiting", async () => {
    mocks.jobs = [
      queued("work", { preparation: { status: "ready", checkedAt: CHECKED } }),
      queued(
        "approval",
        { preparation: { status: "ready", checkedAt: CHECKED } },
        { workUID: WORK_UID }
      ),
      // A review for another garden: its work is read in that garden's list.
      queued(
        "approval",
        { preparation: { status: "blocked", reason: "NotGardenOperator", checkedAt: CHECKED } },
        { workUID: `0x${"CD".repeat(32)}`, gardenAddress: "0xLeftGarden" }
      ),
      queued("work", {}),
      queued("work", { preparation: { status: "photo-pending", checkedAt: CHECKED } }),
      queued("work", {
        preparation: { status: "blocked", reason: "ActionExpired", checkedAt: CHECKED },
      }),
      // Sent items are confirmed by the queue and no longer wait for an upload.
      queued(
        "work",
        {},
        { uploadCheckpoint: { submittedAt: "", files: {}, broadcastPending: true } }
      ),
      // Commitment acts send on their own.
      queued("claim", {}),
    ];

    const { result } = renderHookWithProviders(() => useWorkUploads());

    await waitFor(() => expect(result.current.queuedCount).toBe(6));
    expect(result.current.readyCount).toBe(2);
    expect(result.current.preparingCount).toBe(2);
    expect(result.current.attentionCount).toBe(2);
    expect(result.current.waitingDecisionWorkIds.has(WORK_UID.toLowerCase())).toBe(true);
    expect(result.current.waitingDecisionGardenIds).toEqual(["0xgarden", "0xleftgarden"]);
  });

  it("says while the queue is first read and when it cannot be read, and reads it again on refetch", async () => {
    mocks.queueAnswer = "pending";
    const { result } = renderHookWithProviders(() => useWorkUploads());
    expect(result.current.isLoading).toBe(true);
    expect(result.current.isError).toBe(false);

    mocks.queueAnswer = "error";
    act(() => result.current.refetch());
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.isLoading).toBe(false);

    mocks.queueAnswer = "jobs";
    mocks.jobs = [queued("work", {})];
    act(() => result.current.refetch());
    await waitFor(() => expect(result.current.queuedCount).toBe(1));
    expect(result.current.isError).toBe(false);
    expect(mocks.subscriptions).toBe(3);
  });

  it("says preparation runs only when it is not waiting for the connection or Data Saver", async () => {
    mocks.jobs = [queued("work", {})];
    const render = (paused: string | null) => {
      mocks.preparation = { ...mocks.preparation, paused };
      return renderHookWithProviders(() => useWorkUploads()).result;
    };

    const running = render(null);
    await waitFor(() => expect(running.current.preparingCount).toBe(1));
    expect(running.current.isPreparing).toBe(true);
    expect(running.current.pausedForDataSaver).toBe(false);

    const unconfirmed = render("unconfirmed");
    await waitFor(() => expect(unconfirmed.current.preparingCount).toBe(1));
    expect(unconfirmed.current.isPreparing).toBe(false);

    const dataSaver = render("data-saver");
    await waitFor(() => expect(dataSaver.current.preparingCount).toBe(1));
    expect(dataSaver.current.isPreparing).toBe(false);
    expect(dataSaver.current.pausedForDataSaver).toBe(true);
  });

  it("says nothing is preparing while the connection is down, even before preparation has loaded", async () => {
    mocks.jobs = [queued("work", {})];
    for (const state of ["offline", "degraded"] as const) {
      const snapshot = { state };
      const status = vi.spyOn(connectivityStore, "getStatusSnapshot").mockReturnValue(snapshot);
      try {
        const { result, unmount } = renderHookWithProviders(() => useWorkUploads());
        await waitFor(() => expect(result.current.preparingCount).toBe(1));
        expect(result.current.isPreparing).toBe(false);
        unmount();
      } finally {
        status.mockRestore();
      }
    }
  });

  it("says what preparation is doing for one item: on it, trying again later, or waiting and why", () => {
    // A work's page reads this instead of spinning for every work without an answer (PRD-1488).
    const cases: Array<{
      preparation: Partial<typeof mocks.preparation>;
      connection?: "online" | "degraded" | "offline";
      expected: string;
    }> = [
      { preparation: {}, expected: "working" },
      { preparation: { paused: "hidden" }, expected: "working" },
      { preparation: { paused: "uploading" }, expected: "working" },
      { preparation: { retryingJobIds: new Set(["another"]) }, expected: "working" },
      { preparation: { retryingJobIds: new Set(["item"]) }, expected: "retrying" },
      // The try under way outranks the backoff it may end with.
      {
        preparation: { activeJobId: "item", retryingJobIds: new Set(["item"]) },
        expected: "working",
      },
      { preparation: { paused: "unconfirmed" }, expected: "connection" },
      { preparation: {}, connection: "degraded", expected: "connection" },
      {
        preparation: { retryingJobIds: new Set(["item"]) },
        connection: "offline",
        expected: "connection",
      },
      {
        preparation: { paused: "data-saver", retryingJobIds: new Set(["item"]) },
        expected: "data-saver",
      },
      { preparation: { paused: "app-code" }, expected: "app-update" },
    ];
    for (const { preparation, connection = "online", expected } of cases) {
      mocks.preparation = { ...mocks.preparation, ...preparation };
      const status = vi
        .spyOn(connectivityStore, "getStatusSnapshot")
        .mockReturnValue({ state: connection });
      try {
        const { result, unmount } = renderHookWithProviders(() => useWorkUploads());
        expect({ preparation, connection, answer: result.current.preparationOf("item") }).toEqual({
          preparation,
          connection,
          answer: expected,
        });
        unmount();
      } finally {
        status.mockRestore();
        mocks.preparation = {
          activeJobId: null,
          paused: null,
          dataSaverOverride: false,
          retryingJobIds: new Set(),
        };
      }
    }
  });

  it("says how many of a work's files have uploaded, once its checkpoint records how many to expect", async () => {
    const file = (contentHash: string) => ({
      [contentHash]: { attachmentId: contentHash, contentHash, cid: `cid-${contentHash}` },
    });
    const work = (uploadCheckpoint?: Record<string, unknown>) =>
      queued("work", {}, uploadCheckpoint ? { uploadCheckpoint } : {});
    const hashes = (...expectedHashes: string[]) => ({ submittedAt: "", expectedHashes });
    const partial = work({ ...hashes("one", "two", "three"), files: file("one") });
    // Two of the three photos are the same, and went up as one.
    const identical = work({ ...hashes("bed", "bed", "path"), files: file("bed") });
    const identicalDone = work({
      ...hashes("bed", "bed", "path"),
      files: { ...file("bed"), ...file("path") },
    });
    // The photo an earlier version uploaded is still in the checkpoint; its replacement waits.
    const replaced = work({ ...hashes("new"), files: file("removed") });
    const storedBefore = work({ submittedAt: "", files: file("one") });
    const notStarted = work();
    const decision = queued("approval", {}, { workUID: WORK_UID });
    mocks.jobs = [partial, identical, identicalDone, replaced, storedBefore, notStarted, decision];

    const { result } = renderHookWithProviders(() => useWorkUploads());

    await waitFor(() => expect(result.current.queuedCount).toBe(7));
    expect(result.current.uploadProgressOf(partial.id)).toEqual({ uploaded: 1, total: 3 });
    expect(result.current.uploadProgressOf(identical.id)).toEqual({ uploaded: 2, total: 3 });
    expect(result.current.uploadProgressOf(identicalDone.id)).toEqual({ uploaded: 3, total: 3 });
    expect(result.current.uploadProgressOf(replaced.id)).toEqual({ uploaded: 0, total: 1 });
    for (const { id } of [storedBefore, notStarted, decision])
      expect(result.current.uploadProgressOf(id)).toBeUndefined();
  });

  it("says nothing is preparing when every item is ready", async () => {
    mocks.jobs = [queued("work", { preparation: { status: "ready", checkedAt: CHECKED } })];
    const { result } = renderHookWithProviders(() => useWorkUploads());
    await waitFor(() => expect(result.current.readyCount).toBe(1));
    expect(result.current.isPreparing).toBe(false);
  });

  it("wakes background preparation when the dashboard opens", () => {
    renderHookWithProviders(() => useWorkUploads());
    expect(mocks.schedule).toHaveBeenCalledOnce();
  });

  it("only starts manual preparation on a confirmed connection", async () => {
    const confirm = vi.spyOn(connectivityStore, "confirmOnline").mockResolvedValue(false);
    try {
      const { result } = renderHookWithProviders(() => useWorkUploads());
      act(() => result.current.prepareNow());
      await waitFor(() => expect(mocks.toast.info).toHaveBeenCalledOnce());
      expect(mocks.prepareNow).not.toHaveBeenCalled();

      confirm.mockResolvedValue(true);
      act(() => result.current.prepareNow());
      await waitFor(() => expect(mocks.prepareNow).toHaveBeenCalledOnce());
    } finally {
      confirm.mockRestore();
    }
  });

  it("uploads with the person's sender and says how many items went", async () => {
    mocks.uploadQueuedWork.mockResolvedValue({ status: "uploaded", sent: 2, flagged: 0 });
    const { result } = renderHookWithProviders(() => useWorkUploads());

    await act(async () => {
      await result.current.upload();
    });

    expect(mocks.uploadQueuedWork).toHaveBeenCalledWith(
      {
        userAddress: "0x1111111111111111111111111111111111111111",
        chainId: 42161,
        sender: mocks.sender,
        jobIds: undefined,
        attemptId: expect.any(String),
      },
      expect.objectContaining({ ports: true })
    );
    expect(mocks.toast.success).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Uploaded 2 items", message: "Saved to the garden record." })
    );
  });

  it("counts and sends only what a garden-scoped list shows", async () => {
    const ready = { preparation: { status: "ready", checkedAt: CHECKED } };
    const workHere = queued("work", ready, { gardenAddress: "0xhere" });
    const reviewHere = queued("approval", ready, { gardenAddress: "0xhere", workUID: WORK_UID });
    const preparingHere = queued("work", {}, { gardenAddress: "0xhere" });
    const workElsewhere = queued("work", ready, { gardenAddress: "0xelsewhere" });
    mocks.jobs = [workHere, reviewHere, preparingHere, workElsewhere];
    mocks.uploadQueuedWork.mockResolvedValue({ status: "uploaded", sent: 2, flagged: 0 });
    const inScope = (gardens: readonly (string | null | undefined)[]) => gardens.includes("0xhere");

    const { result } = renderHookWithProviders(() => useWorkUploads({ inScope }));

    await waitFor(() => expect(result.current.queuedCount).toBe(3));
    expect(result.current.readyCount).toBe(2);
    await act(async () => {
      await result.current.upload();
    });
    // The upload re-reads each job's readiness itself; it is handed this garden's jobs only.
    expect(mocks.uploadQueuedWork).toHaveBeenCalledWith(
      expect.objectContaining({ jobIds: [workHere.id, reviewHere.id, preparingHere.id] }),
      expect.objectContaining({ ports: true })
    );
    // The tap says it was a garden's, and counts what it could send: the ready items there,
    // not the one still preparing (PRD-1508).
    expect(analytics.started).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ scope: "garden", itemCount: 2 })
    );
  });

  it("joins each tap's records on one attempt, hands it to the upload, and names a repeated tap's retry", async () => {
    mocks.jobs = [queued("work", { preparation: { status: "ready", checkedAt: CHECKED } })];
    mocks.uploadQueuedWork.mockResolvedValue({ status: "declined", sent: 0, flagged: 0 });
    const { result } = renderHookWithProviders(() => useWorkUploads());
    await waitFor(() => expect(result.current.readyCount).toBe(1));

    for (let tap = 0; tap < 2; tap += 1) {
      await act(async () => {
        await result.current.upload();
      });
    }

    const starts = analytics.started.mock.calls.map(([event]) => event);
    const ends = analytics.finished.mock.calls.map(([event]) => event);
    const handed = mocks.uploadQueuedWork.mock.calls.map(([input]) => input.attemptId);
    expect(handed).toEqual(starts.map((event) => event.attemptId));
    expect(ends.map((event) => event.attemptId)).toEqual(handed);
    expect(handed[1]).not.toBe(handed[0]);
    expect(starts[1]).toMatchObject({ retryOfAttemptId: handed[0] });
  });

  it("counts a tap on another garden's items as its own attempt, not a retry", async () => {
    const ready = { preparation: { status: "ready", checkedAt: CHECKED } };
    const here = queued("work", ready, { gardenAddress: "0xhere" });
    const there = queued("work", ready, { gardenAddress: "0xthere" });
    mocks.jobs = [here, there];
    mocks.uploadQueuedWork.mockResolvedValue({ status: "declined", sent: 0, flagged: 0 });
    for (const garden of ["0xhere", "0xthere"]) {
      const inScope = (gardens: readonly (string | null | undefined)[]) => gardens.includes(garden);
      const { result } = renderHookWithProviders(() => useWorkUploads({ inScope }));
      await waitFor(() => expect(result.current.readyCount).toBe(1));
      await act(async () => {
        await result.current.upload();
      });
    }

    const starts = analytics.started.mock.calls.map(([event]) => event);
    expect(starts).toHaveLength(2);
    expect(starts[1]).not.toHaveProperty("retryOfAttemptId");
  });

  it("records the items a tap tried only under the account that tapped", async () => {
    const recordItem = vi.fn();
    mocks.createPorts.mockResolvedValueOnce({ ports: true, recordItem } as never);
    mocks.uploadQueuedWork.mockImplementationOnce(async (_input, ports) => {
      const job = queued("work", {});
      ports.recordItem(job, {});
      void setTelemetryAccount("0x2222222222222222222222222222222222222222");
      ports.recordItem(job, { ending: "sent" });
      return { status: "uploaded", sent: 1, flagged: 0 };
    });
    void setTelemetryAccount("0x1111111111111111111111111111111111111111");
    try {
      const { result } = renderHookWithProviders(() => useWorkUploads());
      await act(async () => {
        await result.current.upload();
      });

      expect(recordItem).toHaveBeenCalledExactlyOnceWith(expect.anything(), {});
    } finally {
      void setTelemetryAccount(null);
    }
  });

  it("records a tap's ending only under the account that tapped (PRD-1508)", async () => {
    let finish!: (outcome: unknown) => void;
    mocks.uploadQueuedWork.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    void setTelemetryAccount("0x1111111111111111111111111111111111111111");
    try {
      const { result } = renderHookWithProviders(() => useWorkUploads());
      let uploading!: Promise<unknown>;
      act(() => {
        uploading = result.current.upload();
      });
      await waitFor(() => expect(mocks.uploadQueuedWork).toHaveBeenCalled());
      void setTelemetryAccount("0x2222222222222222222222222222222222222222");
      await act(async () => {
        finish({ status: "uploaded", sent: 1, flagged: 0 });
        await uploading;
      });

      expect(analytics.started).toHaveBeenCalledOnce();
      expect(analytics.finished).not.toHaveBeenCalled();
    } finally {
      void setTelemetryAccount(null);
    }
  });

  it("records a tap made before sign-in placed the account under the account that tapped", async () => {
    let finish!: (outcome: unknown) => void;
    const recordItem = vi.fn();
    mocks.createPorts.mockResolvedValueOnce({ ports: true, recordItem } as never);
    mocks.uploadQueuedWork.mockImplementationOnce(async (_input, ports) => {
      // Auth became ready mid-upload and placed the same account the tap was made under.
      void setTelemetryAccount("0x1111111111111111111111111111111111111111");
      ports.recordItem(queued("work", {}), { ending: "sent" });
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    void setTelemetryAccount(null);
    try {
      const { result } = renderHookWithProviders(() => useWorkUploads());
      let uploading!: Promise<unknown>;
      act(() => {
        uploading = result.current.upload();
      });
      await waitFor(() => expect(recordItem).toHaveBeenCalled());
      await act(async () => {
        finish({ status: "uploaded", sent: 1, flagged: 0 });
        await uploading;
      });

      expect(recordItem).toHaveBeenCalledExactlyOnceWith(expect.anything(), { ending: "sent" });
      expect(analytics.finished).toHaveBeenCalledOnce();
    } finally {
      void setTelemetryAccount(null);
    }
  });

  it("reports an upload that stopped unexpectedly instead of swallowing it", async () => {
    const stopped = new Error("submission-ownership-changed");
    mocks.uploadQueuedWork.mockRejectedValue(stopped);
    const { result } = renderHookWithProviders(() => useWorkUploads());

    await act(async () => {
      await result.current.upload().catch(() => undefined);
    });

    await waitFor(() =>
      expect(mocks.toast.error).toHaveBeenCalledWith(
        expect.objectContaining({ title: en["app.uploads.notSentTitle"], error: stopped })
      )
    );
  });

  it("checks the connection before loading the upload modules, which may not be on the device", async () => {
    const confirm = vi.spyOn(connectivityStore, "confirmOnline").mockResolvedValue(false);
    try {
      const { result } = renderHookWithProviders(() => useWorkUploads());

      let outcome: unknown;
      await act(async () => {
        outcome = await result.current.upload();
      });

      expect(outcome).toEqual({ status: "connection-unconfirmed" });
      expect(mocks.createPorts).not.toHaveBeenCalled();
      expect(mocks.uploadQueuedWork).not.toHaveBeenCalled();
      expect(mocks.toast.info).toHaveBeenCalledWith(
        expect.objectContaining({ message: en["app.uploads.connectionUnconfirmed"] })
      );
    } finally {
      confirm.mockRestore();
    }
  });

  it("records each Upload tap before anything is signed, and how it ended (PRD-1495)", async () => {
    const captured: Array<[string, Record<string, unknown>]> = [];
    const unregister = registerTelemetrySink({
      capture: (event, properties) => {
        if (event.startsWith("queued_upload_")) captured.push([event, properties]);
      },
      isReady: () => true,
    });
    try {
      mocks.jobs = [queued("work", { preparation: { status: "ready", checkedAt: CHECKED } })];
      mocks.uploadQueuedWork
        .mockResolvedValueOnce({ status: "declined", sent: 0, flagged: 0 })
        .mockRejectedValueOnce(new Error("submission-ownership-changed"));
      const { result } = renderHookWithProviders(() => useWorkUploads());
      await waitFor(() => expect(result.current.readyCount).toBe(1));

      await act(async () => {
        await result.current.upload();
      });
      await act(async () => {
        await result.current.uploadOne("one-job").catch(() => undefined);
      });

      expect(
        captured.map(([event, { scope, item_count, status, sent, auth_mode }]) => ({
          event,
          scope,
          item_count,
          status,
          sent,
          auth_mode,
        }))
      ).toEqual([
        { event: "queued_upload_started", scope: "all", item_count: 1, auth_mode: "passkey" },
        {
          event: "queued_upload_finished",
          scope: "all",
          status: "declined",
          sent: 0,
          auth_mode: "passkey",
        },
        { event: "queued_upload_started", scope: "selected", item_count: 1, auth_mode: "passkey" },
        {
          event: "queued_upload_finished",
          scope: "selected",
          status: "stopped",
          sent: 0,
          auth_mode: "passkey",
        },
      ]);
    } finally {
      unregister();
    }
  });

  // Both records run inside the mutation: a throw would stop the upload or fail a finished one.
  it.each([
    "started",
    "finished",
  ] as const)("keeps an upload's outcome when its %s record cannot be made", async (record) => {
    analytics[record].mockImplementationOnce(() => {
      throw new Error("record failed");
    });
    mocks.uploadQueuedWork.mockResolvedValue({ status: "uploaded", sent: 2, flagged: 0 });
    const { result } = renderHookWithProviders(() => useWorkUploads());

    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.upload();
    });

    expect(outcome).toEqual({ status: "uploaded", sent: 2, flagged: 0 });
    expect(analytics[record]).toHaveBeenCalledOnce();
    expect(mocks.toast.success).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Uploaded 2 items" })
    );
    expect(mocks.toast.error).not.toHaveBeenCalled();
  });

  it("asks the person to sign in when nothing can sign, and sends nothing", async () => {
    mocks.sender = null;
    const { result } = renderHookWithProviders(() => useWorkUploads());

    await act(async () => {
      await result.current.upload();
    });

    expect(mocks.uploadQueuedWork).not.toHaveBeenCalled();
    expect(mocks.toast.info).toHaveBeenCalledWith(
      expect.objectContaining({ message: en["app.uploads.signInToUpload"] })
    );
  });
});
