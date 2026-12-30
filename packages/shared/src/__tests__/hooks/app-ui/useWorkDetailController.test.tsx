/** @vitest-environment happy-dom */

import { act, renderHook, screen, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { IntlProvider } from "react-intl";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Action } from "../../../types/domain";

const mocks = vi.hoisted(() => ({
  actions: [] as Action[],
  visibilityReady: true,
  workVisible: true,
  canManageGarden: vi.fn(),
  isUserAddress: vi.fn(),
  navigateToTop: vi.fn(),
  approvalParams: null as null | {
    onApprovalComplete?: (gardenId: string) => void;
    viewingMode: string;
  },
  userId: "0x1111111111111111111111111111111111111111" as string | undefined,
  sender: null as null | { authMode: string },
  lookupResult: null as null | Record<string, unknown>,
  decisionOverlay: undefined as Record<string, unknown> | undefined,
  queuedLoading: false,
  online: true,
}));

vi.mock("../../../hooks/auth/usePrimaryAddress", () => ({ usePrimaryAddress: () => mocks.userId }));

vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-query")>()),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useQuery: ({ queryKey }: { queryKey: readonly unknown[] }) => ({
    data: queryKey[1] === "merged" ? mocks.decisionOverlay : mocks.lookupResult,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));

vi.mock("../../../config/default-chain", () => ({
  DEFAULT_CHAIN_ID: 11155111,
}));

vi.mock("../../../utils/work/workActions", () => ({
  downloadWorkData: vi.fn(),
  downloadWorkMedia: vi.fn(),
  shareWork: vi.fn(),
}));

vi.mock("../../../utils/blockchain/address", () => ({
  isUserAddress: (...args: unknown[]) => mocks.isUserAddress(...args),
}));

vi.mock("../../../utils/eas/explorers", () => ({
  isValidAttestationId: () => false,
  openEASExplorer: vi.fn(),
}));

vi.mock("../../../modules/job-queue/default-instance", () => ({
  jobQueue: { getJobs: vi.fn(async () => []), processJob: vi.fn(), retryJob: vi.fn() },
}));

vi.mock("../../../config/query-keys/work", () => ({
  worksKeys: {
    merged: (...args: unknown[]) => ["works", "merged", ...args],
    offline: (...args: unknown[]) => ["works", "offline", ...args],
    byUID: (...args: unknown[]) => ["works", "byUID", ...args],
  },
}));

vi.mock("../../../components/Toast/toast.service", () => ({
  toastService: {
    error: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
    loading: vi.fn(() => "download"),
    dismiss: vi.fn(),
  },
}));

vi.mock("../../../hooks/blockchain/useBaseLists", () => ({
  useActions: () => ({ data: mocks.actions }),
  useGardens: () => ({
    data: [{ id: "garden-1" }],
    isLoading: false,
  }),
}));

vi.mock("../../../hooks/garden/useGardenPermissions", () => ({
  useGardenPermissions: () => ({ canManageGarden: mocks.canManageGarden }),
}));

vi.mock("../../../hooks/app/useNavigateToTop", () => ({
  useNavigateToTop: () => mocks.navigateToTop,
}));

vi.mock("../../../hooks/app/useOnlineStatus", () => ({
  useOnlineStatus: () => mocks.online,
}));

vi.mock("../../../hooks/blockchain/useTransactionSender", () => ({
  useTransactionSender: () => mocks.sender,
}));

vi.mock("../../../hooks/auth/useUser", () => ({
  useUser: () => ({ user: mocks.userId ? { id: mocks.userId } : null }),
}));

vi.mock("../../../hooks/work/useWorkApprovalActions", () => ({
  useWorkApprovalActions: (params: {
    onApprovalComplete?: (gardenId: string) => void;
    viewingMode: string;
  }) => {
    mocks.approvalParams = params;
    return { viewingMode: params.viewingMode };
  },
}));

vi.mock("../../../hooks/work/useWorkMetadata", () => ({
  useWorkMetadata: () => ({
    error: null,
    metadata: null,
    retryFetch: vi.fn(),
    status: "idle",
  }),
}));

vi.mock("../../../hooks/work/useWorkVisibility", () => ({
  useWorkVisibility: () => ({
    isReady: mocks.visibilityReady,
    isVisible: () => mocks.workVisible,
    isLoading: false,
    refetch: vi.fn(),
  }),
}));
vi.mock("../../../hooks/work/useWorks", () => ({
  useWorks: () => ({
    queuedLoading: mocks.queuedLoading,
    works: [
      {
        actionUID: "action-1",
        createdAt: 1,
        gardenerAddress: "0x2222222222222222222222222222222222222222",
        id: "work-1",
        media: [],
        status: "pending",
      },
    ],
  }),
}));

import { useWorkDetailController } from "../../../hooks/app-ui/work/useWorkDetailController";
import { toastService } from "../../../components/Toast/toast.service";
import { downloadWorkMedia } from "../../../utils/work/workActions";
import { trackError } from "../../../modules/app/error-categories";
vi.mock("../../../modules/app/error-categories", () => ({ trackError: vi.fn() }));
import { SEND_STAGE_WORDS } from "../../../modules/transactions/send-stage";
import { useUIStore } from "../../../stores/useUIStore";
import { createMockAction } from "../../test-utils/mock-factories";
import { queuedTakeUpChain } from "../../test-utils/queued-jobs";

const DAY_MS = 24 * 60 * 60 * 1000;

function RouterWrapper({ children }: { children: ReactNode }) {
  return createElement(
    MemoryRouter,
    { initialEntries: ["/home/garden-1/work/work-1"] },
    createElement(
      IntlProvider,
      { locale: "en", messages: {} },
      createElement(
        Routes,
        null,
        createElement(Route, { path: "/home/:id/work/:workId", element: children })
      )
    )
  );
}

function DashboardRouterWrapper({ children }: { children: ReactNode }) {
  return createElement(
    MemoryRouter,
    { initialEntries: [{ pathname: "/home/garden-1/work/work-1", state: { from: "dashboard" } }] },
    createElement(
      IntlProvider,
      { locale: "en", messages: {} },
      createElement(
        Routes,
        null,
        createElement(Route, { path: "/home/:id/work/:workId", element: children })
      )
    )
  );
}

function OlderWorkWrapper({ children }: { children: ReactNode }) {
  return createElement(
    MemoryRouter,
    { initialEntries: ["/home/garden-1/work/work-older"] },
    createElement(
      IntlProvider,
      { locale: "en", messages: {} },
      createElement(
        Routes,
        null,
        createElement(Route, { path: "/home/:id/work/:workId", element: children })
      )
    )
  );
}

/** The older work, opened from a notification row that carried its record in the route's state. */
function carriedWorkWrapper(carried: Record<string, unknown>) {
  return function CarriedWorkWrapper({ children }: { children: ReactNode }) {
    return createElement(
      MemoryRouter,
      {
        initialEntries: [
          {
            pathname: "/home/garden-1/work/work-older",
            state: { from: "home", returnTo: "/home", work: carried },
          },
        ],
      },
      createElement(
        IntlProvider,
        { locale: "en", messages: {} },
        createElement(
          Routes,
          null,
          createElement(Route, { path: "/home/:id/work/:workId", element: children })
        )
      )
    );
  };
}

const OLDER_ROW = {
  id: "work-older",
  title: "Fresh work",
  gardenAddress: "garden-1",
  gardenerAddress: "0x2222222222222222222222222222222222222222",
  actionUID: 1,
  feedback: "",
  media: [],
  metadata: "{}",
  createdAt: 1,
  approval: null,
};

describe("useWorkDetailController", () => {
  beforeEach(() => {
    mocks.visibilityReady = true;
    mocks.workVisible = true;
    vi.clearAllMocks();
    mocks.actions = [];
    mocks.userId = "0x1111111111111111111111111111111111111111";
    mocks.approvalParams = null;
    mocks.canManageGarden.mockReturnValue(false);
    mocks.isUserAddress.mockReturnValue(false);
    mocks.sender = null;
    mocks.lookupResult = null;
    mocks.decisionOverlay = undefined;
    mocks.queuedLoading = false;
    mocks.online = true;
  });

  it("shows one wait and ignores repeat taps until the batch finishes", async () => {
    const pending = Promise.withResolvers<void>();
    vi.mocked(downloadWorkMedia).mockReturnValueOnce(pending.promise);
    const { result } = renderHook(() => useWorkDetailController(), { wrapper: RouterWrapper });
    const first = result.current.downloadMedia();
    const second = result.current.downloadMedia();
    expect(downloadWorkMedia).toHaveBeenCalledTimes(1);
    expect(toastService.loading).toHaveBeenCalledTimes(1);
    pending.resolve();
    await Promise.all([first, second]);
    expect(toastService.dismiss).toHaveBeenCalledWith("download");
    await result.current.downloadMedia();
    expect(downloadWorkMedia).toHaveBeenCalledTimes(2);
  });

  it("shows localized recovery guidance instead of the gateway error", async () => {
    vi.mocked(downloadWorkMedia).mockRejectedValueOnce(
      new AggregateError([
        new Error("Empty media file", { cause: "empty" }),
        new TypeError("https://private.test/secret"),
      ])
    );
    const { result } = renderHook(() => useWorkDetailController(), { wrapper: RouterWrapper });
    await act(() => result.current.downloadMedia());
    expect(toastService.error).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Check your connection and try again." })
    );
    expect(trackError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        metadata: { failedFiles: 2, reasons: ["empty", "network"] },
      })
    );
    expect(JSON.stringify(vi.mocked(trackError).mock.calls)).not.toContain("private.test");
  });

  it("withholds excluded direct work and distinguishes unknown offline classification", () => {
    mocks.workVisible = false;
    const { result, rerender } = renderHook(() => useWorkDetailController(), {
      wrapper: RouterWrapper,
    });
    expect(result.current.work).toBeUndefined();
    expect(result.current.workLoadError).toBe(false);
    mocks.visibilityReady = false;
    rerender();
    expect(result.current.workLoadError).toBe(true);
  });

  it("opens older reviewed work through the direct UID read", () => {
    mocks.lookupResult = {
      id: "work-older",
      title: "Older work",
      gardenAddress: "garden-1",
      gardenerAddress: "0x2222222222222222222222222222222222222222",
      actionUID: 1,
      feedback: "",
      media: [],
      metadata: "{}",
      createdAt: 1,
      approval: { approved: false },
    };

    const { result } = renderHook(() => useWorkDetailController(), {
      wrapper: OlderWorkWrapper,
    });

    expect(result.current.work?.title).toBe("Older work");
    expect(result.current.work?.status).toBe("rejected");
  });

  it("shows a confirmed decision when the direct UID read still reports pending", () => {
    mocks.lookupResult = OLDER_ROW;
    mocks.decisionOverlay = { ...OLDER_ROW, status: "approved", _txHash: "0x1234" };
    const { result } = renderHook(() => useWorkDetailController(), { wrapper: OlderWorkWrapper });

    expect(result.current.work?.status).toBe("approved");
  });

  // A notification row can list a work outside the garden's loaded page, and offline the direct
  // read of it is paused, so the record the row carried is what opens it.
  it.each([
    ["the record its notification carried, offline", "garden-1", false, "Cached work"],
    ["nothing for a carried record from another garden", "garden-2", false, undefined],
    ["the fetched record over the carried one, online", "garden-1", true, "Fresh work"],
  ] as const)("opens %s", (_case, carriedGarden, fetched, expected) => {
    mocks.online = fetched;
    mocks.lookupResult = fetched ? OLDER_ROW : null;
    const carried = {
      ...OLDER_ROW,
      approval: undefined,
      title: "Cached work",
      gardenAddress: carriedGarden,
      status: "pending",
    };

    const { result } = renderHook(() => useWorkDetailController(), {
      wrapper: carriedWorkWrapper(carried),
    });

    expect(result.current.work?.title).toBe(expected);
  });

  // Online, a carried row may be stale, so only the direct read can open the work.
  it("opens nothing from a carried record online while the direct read has none", () => {
    mocks.online = true;
    mocks.lookupResult = null;
    const carried = {
      ...OLDER_ROW,
      approval: undefined,
      title: "Cached work",
      gardenAddress: "garden-1",
      status: "pending",
    };

    const { result } = renderHook(() => useWorkDetailController(), {
      wrapper: carriedWorkWrapper(carried),
    });

    expect(result.current.work).toBeUndefined();
  });

  it("keeps the detail loading while its queued work is still reading from this device", () => {
    mocks.queuedLoading = true;
    const { result } = renderHook(() => useWorkDetailController(), {
      wrapper: OlderWorkWrapper,
    });

    expect(result.current.work).toBeUndefined();
    expect(result.current.workLoading).toBe(true);
  });

  it("sends explicitly from Upload now and stays quiet when the prompt is declined", async () => {
    mocks.sender = { authMode: "passkey" };
    const { jobQueue } = await import("../../../modules/job-queue/default-instance");
    const { toastService } = await import("../../../components/Toast/toast.service");
    vi.mocked(jobQueue.processJob).mockResolvedValue({
      success: false,
      error: "send-cancelled",
      skipped: true,
    });
    const { result } = renderHook(() => useWorkDetailController(), { wrapper: RouterWrapper });

    await act(async () => {
      await result.current.retry();
    });

    // A ready job keeps its prepared media and is never reset before sending.
    expect(jobQueue.retryJob).not.toHaveBeenCalled();
    // A passkey reports its stages only after each wait ended, so Upload now does not follow them.
    expect(vi.mocked(jobQueue.processJob).mock.calls[0]).toEqual([
      "work-1",
      { transactionSender: mocks.sender, explicit: true },
    ]);
    expect(toastService.error).not.toHaveBeenCalled();
  });

  // The queue reports the work's stage on its row, however the send started (PRD-1552).
  it("leaves the work's own send stage to the queue, wiring nothing for it", async () => {
    mocks.sender = { authMode: "wallet" };
    const { jobQueue } = await import("../../../modules/job-queue/default-instance");
    vi.mocked(jobQueue.processJob).mockResolvedValue({ success: true, txHash: "0x1" });
    const { result } = renderHook(() => useWorkDetailController(), { wrapper: RouterWrapper });

    await act(async () => {
      await result.current.retry();
    });
    expect(vi.mocked(jobQueue.processJob).mock.calls[0]).toEqual([
      "work-1",
      { transactionSender: mocks.sender, explicit: true },
    ]);
    expect(result.current.takeUpStage).toBeNull();
  });

  it("checks the connection on Upload now and says nothing was sent when it is not confirmed", async () => {
    mocks.sender = { authMode: "passkey" };
    const { jobQueue } = await import("../../../modules/job-queue/default-instance");
    const { toastService } = await import("../../../components/Toast/toast.service");
    const { connectivityStore } = await import("../../../stores/connectivity");
    const confirm = vi.spyOn(connectivityStore, "confirmOnline").mockResolvedValue(false);
    const notSent = expect.objectContaining({
      title: "app.offline.degraded",
      message: "app.work.connectionUnconfirmed",
    });
    try {
      const { result } = renderHook(() => useWorkDetailController(), { wrapper: RouterWrapper });

      await act(async () => {
        await result.current.retry();
      });
      expect(jobQueue.processJob).not.toHaveBeenCalled();
      expect(toastService.info).toHaveBeenCalledWith(notSent);

      // The queue can still refuse if the connection drops between the check and the send.
      confirm.mockResolvedValue(true);
      vi.mocked(jobQueue.processJob).mockResolvedValue({
        success: false,
        error: "connection-unconfirmed",
        skipped: true,
      });
      await act(async () => {
        await result.current.retry();
      });
      expect(toastService.info).toHaveBeenCalledTimes(2);
      expect(toastService.info).toHaveBeenLastCalledWith(notSent);
      expect(toastService.error).not.toHaveBeenCalled();
    } finally {
      confirm.mockRestore();
    }
  });

  it("answers a failed Upload now with one Didn't send toast in the app's words (DL-177)", async () => {
    mocks.sender = { authMode: "passkey" };
    const { jobQueue } = await import("../../../modules/job-queue/default-instance");
    const { toastService } = await import("../../../components/Toast/toast.service");
    const { createQueueToasts } = await import("../../../components/Toast/presets/queue");
    const { connectivityStore } = await import("../../../stores/connectivity");
    const confirm = vi.spyOn(connectivityStore, "confirmOnline").mockResolvedValue(true);
    try {
      // The queue raises its own toast for a send it gave up on; the page's must take that slot.
      createQueueToasts(({ id }) => id).jobFailed("work");
      const queueSlot = vi.mocked(toastService.error).mock.calls[0]?.[0].id;
      vi.mocked(toastService.error).mockClear();
      const { result } = renderHook(() => useWorkDetailController(), { wrapper: RouterWrapper });

      vi.mocked(jobQueue.processJob).mockResolvedValueOnce({
        success: false,
        error: "Max retries (3) exceeded",
      });
      await act(async () => {
        await result.current.retry();
      });
      vi.mocked(jobQueue.processJob).mockRejectedValueOnce(new Error("send threw"));
      await act(async () => {
        await result.current.retry();
      });

      // This file's formatter returns a message's English fallback where the call gives one,
      // and the message id where it does not.
      const shown = vi.mocked(toastService.error).mock.calls.map(([toast]) => toast);
      expect(shown).toEqual([
        expect.objectContaining({
          id: queueSlot,
          title: "Didn't send",
          message: "app.home.work.retryStillSaved",
          devMessage: "Max retries (3) exceeded",
        }),
        expect.objectContaining({
          id: queueSlot,
          title: "Didn't send",
          message: "app.home.work.retryStillSaved",
          devMessage: "send threw",
        }),
      ]);
      expect(queueSlot).toBe("work-upload");
    } finally {
      confirm.mockRestore();
    }
  });

  it("never calls an Upload now the queue held a failure", async () => {
    mocks.sender = { authMode: "passkey" };
    const { jobQueue } = await import("../../../modules/job-queue/default-instance");
    const { toastService } = await import("../../../components/Toast/toast.service");
    const { connectivityStore } = await import("../../../stores/connectivity");
    const confirm = vi.spyOn(connectivityStore, "confirmOnline").mockResolvedValue(true);
    try {
      const { result } = renderHook(() => useWorkDetailController(), { wrapper: RouterWrapper });
      for (const error of [
        "awaiting-confirmation",
        "already-processing",
        "photo-needs-attention",
        "wallet-reconnect-required",
      ]) {
        vi.mocked(jobQueue.processJob).mockResolvedValueOnce({
          success: false,
          error,
          skipped: true,
        });
        await act(async () => {
          await result.current.retry();
        });
      }

      expect(toastService.error).not.toHaveBeenCalled();
      // A lost answer, and a send already under way in this tab's sync or another tab, are being
      // checked; any other held send is not sent yet and still saved; a wallet that has not
      // answered was asked by its own reconnect prompt, so it adds nothing.
      const checking = expect.objectContaining({
        id: "work-upload",
        title: "app.home.work.checking.title",
        message: "app.home.work.checking.message",
      });
      expect(vi.mocked(toastService.info).mock.calls.map(([toast]) => toast)).toEqual([
        checking,
        checking,
        expect.objectContaining({
          id: "work-upload",
          title: "app.home.work.held.title",
          message: "app.home.work.held.message",
        }),
      ]);
    } finally {
      confirm.mockRestore();
    }
  });

  // A Safe only proposed it: the send's record says so, and Upload now says who it waits for.
  it("says an Upload now a Safe only proposed waits for the Safe's signers (PRD-1564)", async () => {
    mocks.sender = { authMode: "wallet" };
    const { jobQueue } = await import("../../../modules/job-queue/default-instance");
    const { toastService } = await import("../../../components/Toast/toast.service");
    const { connectivityStore } = await import("../../../stores/connectivity");
    const confirm = vi.spyOn(connectivityStore, "confirmOnline").mockResolvedValue(true);
    const hash = `0x${"5a".repeat(32)}` as const;
    const unsent = {
      id: "work-1",
      kind: "work",
      payload: {},
      userAddress: "0x1111111111111111111111111111111111111111",
      createdAt: 1,
      attempts: 0,
      synced: false,
    } as never;
    // Nothing is on record before the tap; the try's own send leaves the Safe's mark.
    vi.mocked(jobQueue.getJobs)
      .mockResolvedValueOnce([unsent])
      .mockResolvedValue([
        {
          id: "work-1",
          kind: "work",
          payload: {
            uploadCheckpoint: { transactionHash: hash, files: {}, awaiting: "safe-signers" },
          },
          userAddress: "0x1111111111111111111111111111111111111111",
          createdAt: 1,
          attempts: 0,
          synced: false,
        } as never,
      ]);
    vi.mocked(jobQueue.processJob).mockResolvedValueOnce({
      success: false,
      error: "awaiting-confirmation",
      skipped: true,
      txHash: hash,
    });
    try {
      const { result } = renderHook(() => useWorkDetailController(), { wrapper: RouterWrapper });
      await act(async () => {
        await result.current.retry();
      });
      expect(toastService.info).toHaveBeenLastCalledWith(
        expect.objectContaining({
          id: "work-upload",
          title: SEND_STAGE_WORDS["safe-signers"].label.defaultMessage,
          message: SEND_STAGE_WORDS["safe-signers"].detail.defaultMessage,
        })
      );
    } finally {
      confirm.mockRestore();
      vi.mocked(jobQueue.getJobs).mockResolvedValue([]);
    }
  });

  describe("Upload now on a work whose promise is still being taken up (decision 18)", () => {
    const chain = () => {
      const { claim, work } = queuedTakeUpChain();
      return [claim, { ...work, id: "work-1" }];
    };

    it("sends the take-up first, then the work, as the member's own tap", async () => {
      mocks.sender = { authMode: "wallet" };
      const { jobQueue } = await import("../../../modules/job-queue/default-instance");
      const { connectivityStore } = await import("../../../stores/connectivity");
      const confirm = vi.spyOn(connectivityStore, "confirmOnline").mockResolvedValue(true);
      vi.mocked(jobQueue.getJobs).mockResolvedValue(chain());
      let finish: (() => void) | undefined;
      vi.mocked(jobQueue.processJob).mockImplementation(async (jobId, context) => {
        if (jobId === "take-up") {
          context.onPhase?.({ stage: "wallet" });
          await new Promise<void>((resolve) => {
            finish = resolve;
          });
        }
        return { success: true, txHash: "0x1" };
      });
      try {
        const { result } = renderHook(() => useWorkDetailController(), { wrapper: RouterWrapper });

        let sending: Promise<void> | undefined;
        act(() => {
          sending = result.current.retry();
        });
        // The take-up is another job, so the page follows its stage while the work waits on it.
        await waitFor(() => expect(result.current.takeUpStage).toBe("wallet"));
        await act(async () => {
          finish?.();
          await sending;
        });

        expect(result.current.takeUpStage).toBeNull();
        expect(jobQueue.retryJob).toHaveBeenCalledWith("take-up");
        expect(vi.mocked(jobQueue.processJob).mock.calls.map(([jobId]) => jobId)).toEqual([
          "take-up",
          "work-1",
        ]);
        expect(vi.mocked(jobQueue.processJob).mock.calls[1]?.[1]).not.toHaveProperty("onPhase");
      } finally {
        confirm.mockRestore();
      }
    });

    it("stops at a take-up that does not land and says so, sending none of the work", async () => {
      mocks.sender = { authMode: "wallet" };
      const { jobQueue } = await import("../../../modules/job-queue/default-instance");
      const { toastService } = await import("../../../components/Toast/toast.service");
      const { connectivityStore } = await import("../../../stores/connectivity");
      const confirm = vi.spyOn(connectivityStore, "confirmOnline").mockResolvedValue(true);
      vi.mocked(jobQueue.getJobs).mockResolvedValue(chain());
      vi.mocked(jobQueue.processJob).mockResolvedValue({
        success: false,
        error: "execution reverted",
      });
      try {
        const { result } = renderHook(() => useWorkDetailController(), { wrapper: RouterWrapper });

        await act(async () => {
          await result.current.retry();
        });

        expect(vi.mocked(jobQueue.processJob).mock.calls.map(([jobId]) => jobId)).toEqual([
          "take-up",
        ]);
        // The queue raises its own take-up toast later, after a read; the page raises that same
        // toast, so whichever lands last leaves one toast in the same words.
        const pageToasts = vi.mocked(toastService.error).mock.calls.map(([toast]) => toast);
        vi.mocked(toastService.error).mockClear();
        const { createQueueToasts } = await import("../../../components/Toast/presets/queue");
        createQueueToasts(({ id, defaultMessage }) => String(defaultMessage ?? id)).takeUpFailed();
        const queueToast = vi.mocked(toastService.error).mock.calls[0]?.[0];
        expect(queueToast).toEqual(expect.objectContaining({ id: "take-up" }));
        expect(pageToasts).toEqual([queueToast]);
      } finally {
        confirm.mockRestore();
      }
    });

    it("says nothing of a take-up held for a wallet that has not answered: its prompt asked", async () => {
      mocks.sender = { authMode: "wallet" };
      const { jobQueue } = await import("../../../modules/job-queue/default-instance");
      const { toastService } = await import("../../../components/Toast/toast.service");
      const { connectivityStore } = await import("../../../stores/connectivity");
      const confirm = vi.spyOn(connectivityStore, "confirmOnline").mockResolvedValue(true);
      vi.mocked(jobQueue.getJobs).mockResolvedValue(chain());
      vi.mocked(jobQueue.processJob).mockResolvedValue({
        success: false,
        error: "wallet-reconnect-required",
        skipped: true,
      });
      try {
        const { result } = renderHook(() => useWorkDetailController(), { wrapper: RouterWrapper });

        await act(async () => {
          await result.current.retry();
        });

        expect(vi.mocked(jobQueue.processJob).mock.calls.map(([jobId]) => jobId)).toEqual([
          "take-up",
        ]);
        expect(toastService.info).not.toHaveBeenCalled();
        expect(toastService.error).not.toHaveBeenCalled();
      } finally {
        confirm.mockRestore();
      }
    });
  });

  it("projects steward, gardener, and viewer modes with steward precedence", () => {
    mocks.canManageGarden.mockReturnValue(true);
    mocks.isUserAddress.mockReturnValue(true);
    const steward = renderHook(() => useWorkDetailController(), { wrapper: RouterWrapper });
    expect(steward.result.current.viewingMode).toBe("steward");
    steward.unmount();

    mocks.canManageGarden.mockReturnValue(false);
    const gardener = renderHook(() => useWorkDetailController(), { wrapper: RouterWrapper });
    expect(gardener.result.current.viewingMode).toBe("gardener");
    gardener.unmount();

    mocks.isUserAddress.mockReturnValue(false);
    const viewer = renderHook(() => useWorkDetailController(), { wrapper: RouterWrapper });
    expect(viewer.result.current.viewingMode).toBe("viewer");
  });

  // Action times are milliseconds, as getActions stores them.
  it.each([
    ["expired", "has passed", -DAY_MS, true],
    ["open", "is still ahead", DAY_MS, false],
  ] as const)("treats the action as %s when its end time %s", (_state, _when, endOffsetMs, expired) => {
    mocks.actions = [
      createMockAction({ id: "11155111-action-1", endTime: Date.now() + endOffsetMs }),
    ];
    const { result } = renderHook(() => useWorkDetailController(), { wrapper: RouterWrapper });

    expect(result.current.isActionExpired).toBe(expired);
  });

  it("owns the route fallback for back navigation", () => {
    const { result } = renderHook(() => useWorkDetailController(), { wrapper: RouterWrapper });

    result.current.back();

    expect(mocks.navigateToTop).toHaveBeenCalledWith("/home/garden-1");
  });

  it("pops the recorded parent for Back and after a dashboard review", () => {
    function ScopedDashboardWrapper({ children }: { children: ReactNode }) {
      return createElement(
        MemoryRouter,
        {
          initialEntries: [
            "/home",
            {
              pathname: "/home/garden-1/work/work-1",
              state: {
                dashboardBack: {
                  scope: `11155111:${mocks.userId}:${useUIStore.getState().dashboardNavigationId}`,
                  path: "/home",
                },
              },
            },
          ],
        },
        createElement(
          IntlProvider,
          { locale: "en", messages: {} },
          createElement(
            Routes,
            null,
            createElement(Route, {
              path: "/home",
              element: createElement("p", null, "Dashboard parent"),
            }),
            createElement(Route, { path: "/home/:id/work/:workId", element: children })
          )
        )
      );
    }
    const first = renderHook(() => useWorkDetailController(), { wrapper: ScopedDashboardWrapper });
    act(() => first.result.current.back());
    expect(screen.getByText("Dashboard parent")).toBeInTheDocument();
    expect(mocks.navigateToTop).not.toHaveBeenCalled();
    first.unmount();

    renderHook(() => useWorkDetailController(), { wrapper: ScopedDashboardWrapper });
    act(() => mocks.approvalParams?.onApprovalComplete?.("garden-1"));
    expect(screen.getByText("Dashboard parent")).toBeInTheDocument();
    expect(mocks.navigateToTop).not.toHaveBeenCalled();
  });

  it("ignores a stale dashboard marker without this session's history entry", () => {
    useUIStore.getState().rememberWorkDashboard({
      tab: "pending",
      pendingFilter: "upload",
      completedFilter: "reviewedByYou",
      timeFilter: "month",
      scrollTop: 144,
    });
    useUIStore.getState().closeWorkDashboard();
    const { result } = renderHook(() => useWorkDetailController(), {
      wrapper: DashboardRouterWrapper,
    });

    result.current.back();

    expect(mocks.navigateToTop).toHaveBeenCalledWith("/home/garden-1");
    expect(useUIStore.getState()).toMatchObject({
      isWorkDashboardOpen: false,
      workDashboardReturnState: { scrollTop: 144 },
    });
  });

  it("uses the garden route as the final approval navigation", () => {
    renderHook(() => useWorkDetailController(), { wrapper: RouterWrapper });

    mocks.approvalParams?.onApprovalComplete?.("garden-1");

    expect(mocks.navigateToTop).toHaveBeenCalledWith("/home/garden-1");
  });
});
