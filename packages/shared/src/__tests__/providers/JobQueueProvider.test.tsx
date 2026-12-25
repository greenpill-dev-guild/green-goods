/**
 * @vitest-environment happy-dom
 *
 * JobQueueProvider Tests
 *
 * Tests for the job queue context provider and its hooks.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { IntlProvider } from "react-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockSharedQueryClient } = vi.hoisted(() => ({
  mockSharedQueryClient: {
    invalidateQueries: vi.fn(),
    setQueriesData: vi.fn(),
  },
}));

// Mock auth hooks - these will be configured in beforeEach
vi.mock("../../hooks/auth/useAuth", () => ({
  useAuth: vi.fn(() => ({ authMode: "passkey", walletAddress: null })),
}));

vi.mock("../../hooks/auth/useUser", () => ({
  useUser: vi.fn(() => ({
    smartAccountAddress: "0xSmartAccount",
    eoa: null,
  })),
}));

// Mock useTransactionSender to avoid wagmi provider dependency
const mockTransactionSender = {
  sendContractCall: vi.fn().mockResolvedValue({ hash: "0xabc123", sponsored: true }),
  supportsSponsorship: true,
  supportsBatching: false,
  authMode: "passkey" as const,
};

vi.mock("../../hooks/blockchain/useTransactionSender", () => ({
  useTransactionSender: vi.fn(() => mockTransactionSender),
}));

/** A passkey whose rail is listed for Add and Send in one request, for as long as `run` takes. */
async function asListedPasskey(run: () => Promise<void>) {
  const listed = mockTransactionSender as unknown as Record<string, unknown>;
  listed.sendAtomicBatch = vi.fn();
  listed.canSendAtomicBatch = vi.fn(async () => true);
  try {
    await run();
  } finally {
    delete listed.sendAtomicBatch;
    delete listed.canSendAtomicBatch;
  }
}

// Mock primary address hook
vi.mock("../../hooks/auth/usePrimaryAddress", () => ({
  usePrimaryAddress: vi.fn(() => "0xSmartAccount"),
}));

// The provider builds its toasts through createQueueToasts, so the spies live
// behind that call rather than on the module's unlocalized export.
const queueToasts = vi.hoisted(() => ({
  jobCompleted: vi.fn(),
  jobFailed: vi.fn(),
  syncSuccess: vi.fn(),
  syncError: vi.fn(),
  retryFailed: vi.fn(),
  stillQueued: vi.fn(),
  queueClear: vi.fn(),
  takeUpFailed: vi.fn(),
  linkFailed: vi.fn(),
}));
vi.mock("../../components/toast", () => ({
  toastService: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
  createQueueToasts: vi.fn(() => queueToasts),
}));

vi.mock("../../config/react-query", () => ({
  queryClient: mockSharedQueryClient,
}));

vi.mock("../../hooks/work/useQueueConfirmationSync", () => ({
  useQueueConfirmationSync: vi.fn(),
}));
vi.mock("../../hooks/work/useWorkUploadPreparation", () => ({
  useWorkUploadPreparation: vi.fn(),
}));
const scheduleUploadPreparation = vi.hoisted(() => vi.fn());
vi.mock("../../modules/work/upload-preparation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../modules/work/upload-preparation")>()),
  scheduleUploadPreparation,
}));
const deleteDraftOfQueuedWork = vi.hoisted(() => vi.fn(async (): Promise<string | null> => null));
vi.mock("../../modules/work/draft-lifecycle", () => ({ deleteDraftOfQueuedWork }));

vi.mock("../../config/blockchain", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../config/blockchain")>()),
  DEFAULT_CHAIN_ID: 11155111,
}));

vi.mock("../../config/default-chain", () => ({
  DEFAULT_CHAIN_ID: 11155111,
}));

// The active garden's own rule over the member's gardens: garden A is active, B is another of
// theirs, which its Your Work lists once the chip switches there.
const activeGarden = vi.hoisted(() => ({
  selectGarden: vi.fn(),
  /** Where the read of the member's gardens stands. */
  gardens: "loaded" as "loading" | "loaded" | "failed",
}));
vi.mock("../../hooks/garden/useActiveGarden", async () => {
  const { isInGardenListScope } = await vi.importActual<
    typeof import("../../modules/garden/active-garden")
  >("../../modules/garden/active-garden");
  const gardens = [
    { id: "0xgardena", name: "TAS HUB" },
    { id: "0xgardenb", name: "Vida Verde" },
  ];
  return {
    useActiveGarden: () => {
      const isLoaded = activeGarden.gardens === "loaded";
      return {
        status: "ready",
        gardenId: "0xgardena",
        inScope: (named: readonly (string | null | undefined)[]) =>
          isInGardenListScope(
            {
              activeGardenId: "0xgardena",
              memberGardenIds: isLoaded ? new Set(gardens.map(({ id }) => id)) : null,
            },
            named
          ),
        myGardens: {
          gardens: isLoaded
            ? gardens.map((garden) => ({
                garden,
                membership: { roles: ["gardener"], pendingJoin: false },
              }))
            : [],
          isLoaded,
          isError: activeGarden.gardens === "failed",
          isStale: false,
          refetch: vi.fn(),
        },
        selectGarden: activeGarden.selectGarden,
      };
    },
  };
});

import { useQueueConfirmationSync } from "../../hooks/work/useQueueConfirmationSync";
import { COMMITMENT_JOB_KINDS } from "../../modules/commitment-pooling/job-types";
import { queryKeys } from "../../config/query-keys";
import { commitmentPoolingKeys } from "../../config/query-keys/commitment-pooling";
import { jobQueueEventBus } from "../../modules/job-queue/event-bus";
import { useAuth } from "../../hooks/auth/useAuth";
import { usePrimaryAddress } from "../../hooks/auth/usePrimaryAddress";
import { useUser } from "../../hooks/auth/useUser";
import { useTransactionSender } from "../../hooks/blockchain/useTransactionSender";
import { connectivityStore } from "../../stores/connectivity";
import {
  createFakeJobQueueHandle,
  createJobQueueDependencies,
} from "../test-utils/job-queue-fakes";
import { queuedTakeUpChain } from "../test-utils/queued-jobs";
import type { JobQueueHandle } from "../../modules/job-queue";
import type { JobExecution, JobExecutorRegistry } from "../../modules/job-queue/ports";
import { createJobQueue } from "../../modules/job-queue/queue";
import type { Job, QueueEvent } from "@green-goods/shared/types";
import { toastService } from "../../components/toast";
import { JobQueueProvider, useJobQueue, useQueueStats } from "../../providers/JobQueue";

// Type helpers for mocked functions
const mockJobQueue = vi.mocked(createFakeJobQueueHandle());
const mockUseAuth = useAuth as ReturnType<typeof vi.fn>;
const mockUseUser = useUser as ReturnType<typeof vi.fn>;
const mockUsePrimaryAddress = usePrimaryAddress as ReturnType<typeof vi.fn>;
const mockUseTransactionSender = useTransactionSender as ReturnType<typeof vi.fn>;

describe("providers/JobQueueProvider", () => {
  let queryClient: QueryClient;

  // TEST-QUALITY: allow-local-query-setup - the provider under test takes its own queue and switcher props, which the shared render helpers cannot pass.
  const createWrapper = (
    queue: JobQueueHandle = mockJobQueue,
    onOpenGardenSwitcher?: () => void,
    onOpenYourWork?: () => void
  ) => {
    return ({ children }: { children: ReactNode }) =>
      createElement(
        IntlProvider,
        { locale: "en" },
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(JobQueueProvider, {
            queue,
            onOpenGardenSwitcher,
            onOpenYourWork,
            children,
          })
        )
      );
  };

  beforeEach(async () => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    vi.clearAllMocks();
    activeGarden.gardens = "loaded";

    // Reset mock implementations
    mockUseAuth.mockReturnValue({ authMode: "passkey", walletAddress: null });
    mockUseUser.mockReturnValue({
      smartAccountAddress: "0xSmartAccount",
      eoa: null,
    });
    mockUseTransactionSender.mockReturnValue(mockTransactionSender);
    mockUsePrimaryAddress.mockReturnValue("0xSmartAccount");
    mockJobQueue.getStats.mockResolvedValue({ total: 0, pending: 0, failed: 0, synced: 0 });
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    await connectivityStore.check();
  });

  afterEach(() => {
    queryClient.clear();
  });

  describe("useJobQueue", () => {
    it("uses an injected queue handle", async () => {
      const injectedQueue = {
        ...mockJobQueue,
        getStats: vi.fn().mockResolvedValue({ total: 4, pending: 3, failed: 1, synced: 0 }),
      };

      const { result } = renderHook(() => useJobQueue(), {
        wrapper: createWrapper(injectedQueue),
      });

      await waitFor(() => {
        expect(result.current.stats).toEqual({ total: 4, pending: 3, failed: 1, synced: 0 });
      });
      expect(injectedQueue.getStats).toHaveBeenCalledWith("0xSmartAccount");
    });

    it("provides initial stats", async () => {
      const { result } = renderHook(() => useJobQueue(), {
        wrapper: createWrapper(),
      });

      await waitFor(() => {
        expect(result.current.stats).toEqual({ total: 0, pending: 0, failed: 0, synced: 0 });
      });
    });

    it("provides isProcessing state", () => {
      const { result } = renderHook(() => useJobQueue(), {
        wrapper: createWrapper(),
      });

      expect(result.current.isProcessing).toBe(false);
    });

    it("provides hasPendingJobs function", async () => {
      mockJobQueue.hasPendingJobs.mockResolvedValue(true);

      const { result } = renderHook(() => useJobQueue(), {
        wrapper: createWrapper(),
      });

      const hasPending = await result.current.hasPendingJobs();
      expect(hasPending).toBe(true);
    });

    it("provides getPendingCount function", async () => {
      mockJobQueue.getPendingCount.mockResolvedValue(5);

      const { result } = renderHook(() => useJobQueue(), {
        wrapper: createWrapper(),
      });

      const count = await result.current.getPendingCount();
      expect(count).toBe(5);
    });
  });

  describe("useQueueStats", () => {
    it("returns queue stats", async () => {
      mockJobQueue.getStats.mockResolvedValue({ total: 10, pending: 3, failed: 1, synced: 6 });

      const { result } = renderHook(() => useQueueStats(), {
        wrapper: createWrapper(),
      });

      await waitFor(() => {
        expect(result.current).toEqual({ total: 10, pending: 3, failed: 1, synced: 6 });
      });
    });
  });

  describe("event subscription", () => {
    it("subscribes to job queue events on mount", () => {
      renderHook(() => useJobQueue(), { wrapper: createWrapper() });

      expect(mockJobQueue.subscribe).toHaveBeenCalled();
    });

    it("unsubscribes from events on unmount", () => {
      const mockUnsubscribe = vi.fn();
      mockJobQueue.subscribe.mockReturnValue(mockUnsubscribe);

      const { unmount } = renderHook(() => useJobQueue(), {
        wrapper: createWrapper(),
      });

      unmount();

      expect(mockUnsubscribe).toHaveBeenCalled();
    });

    it("stops showing work as sending once it goes back to waiting, whatever it waits for", async () => {
      const subscribedHandlers = new Set<(event: QueueEvent) => void>();
      mockJobQueue.subscribe.mockImplementation((handler: (event: QueueEvent) => void) => {
        subscribedHandlers.add(handler);
        return () => {
          subscribedHandlers.delete(handler);
        };
      });
      const work = {
        id: "work-job-1",
        kind: "work",
        chainId: 11155111,
        payload: { actionUID: 1, gardenAddress: "0xgarden", feedback: "", title: "Weeding" },
        createdAt: Date.now(),
        attempts: 0,
        synced: false,
        userAddress: "0xuser",
      } as Job;
      const { result } = renderHook(() => useJobQueue(), { wrapper: createWrapper() });

      for (const waitingReason of ["send-intent-expired", "photo-conversion-pending"]) {
        await act(async () => {
          subscribedHandlers.forEach((handler) =>
            handler({ type: "job_processing", jobId: work.id, job: work })
          );
        });
        await waitFor(() => expect(result.current.isProcessing).toBe(true));
        await act(async () => {
          subscribedHandlers.forEach((handler) =>
            handler({
              type: "job_added",
              jobId: work.id,
              job: { ...work, meta: { waitingForDependency: true, waitingReason } },
            })
          );
        });
        await waitFor(() => expect(result.current.isProcessing).toBe(false));
      }
    });

    it("starts preparation when work or a review is queued", async () => {
      const subscribedHandlers = new Set<(event: QueueEvent) => void>();
      mockJobQueue.subscribe.mockImplementation((handler: (event: QueueEvent) => void) => {
        subscribedHandlers.add(handler);
        return () => subscribedHandlers.delete(handler);
      });
      renderHook(() => useJobQueue(), { wrapper: createWrapper() });
      scheduleUploadPreparation.mockClear();

      for (const kind of ["work", "approval"] as const) {
        await act(async () => {
          subscribedHandlers.forEach((handler) =>
            handler({
              type: "job_added",
              jobId: `${kind}-1`,
              job: {
                id: `${kind}-1`,
                kind,
                payload: {},
                chainId: 11155111,
                userAddress: "0xSmartAccount",
                createdAt: Date.now(),
                attempts: 0,
                synced: false,
              } as Job,
            })
          );
        });
      }

      expect(scheduleUploadPreparation).toHaveBeenCalledTimes(2);
    });

    it("re-reads the drafts when work is queued, discarded or sent, and retires the draft of sent work", async () => {
      const subscribedHandlers = new Set<(event: QueueEvent) => void>();
      mockJobQueue.subscribe.mockImplementation((handler: (event: QueueEvent) => void) => {
        subscribedHandlers.add(handler);
        return () => subscribedHandlers.delete(handler);
      });
      const work = {
        id: "work-job-1",
        kind: "work",
        chainId: 11155111,
        payload: { actionUID: 1, gardenAddress: "0xgarden", feedback: "", clientWorkId: "work-1" },
        createdAt: Date.now(),
        attempts: 0,
        synced: false,
        userAddress: "0xuser",
      } as Job;
      const drafts = { queryKey: queryKeys.drafts.all };
      const emit = (event: QueueEvent) =>
        act(async () => {
          subscribedHandlers.forEach((handler) => handler(event));
          await Promise.resolve();
        });
      renderHook(() => useJobQueue(), { wrapper: createWrapper() });

      await emit({ type: "job_added", jobId: work.id, job: work });
      expect(mockSharedQueryClient.invalidateQueries).toHaveBeenCalledWith(drafts);
      expect(deleteDraftOfQueuedWork).not.toHaveBeenCalled();

      // A failed send keeps the work queued, and its draft hidden behind it.
      mockSharedQueryClient.invalidateQueries.mockClear();
      await emit({ type: "job_failed", jobId: work.id, job: work, error: "network" });
      expect(mockSharedQueryClient.invalidateQueries).not.toHaveBeenCalledWith(drafts);
      expect(queueToasts.jobFailed).toHaveBeenCalledTimes(1);

      // A discard is the person's choice, and it removed the draft itself: nothing says a
      // sync failed, and the provider only reads the drafts again.
      await emit({ type: "job_failed", jobId: work.id, job: work, error: "discarded" });
      expect(mockSharedQueryClient.invalidateQueries).toHaveBeenCalledWith(drafts);
      expect(queueToasts.jobFailed).toHaveBeenCalledTimes(1);
      expect(deleteDraftOfQueuedWork).not.toHaveBeenCalled();

      // Sent by its own Submit: the composer holds the draft, so the list is left alone.
      deleteDraftOfQueuedWork.mockResolvedValueOnce(null);
      mockSharedQueryClient.invalidateQueries.mockClear();
      await emit({ type: "job_completed", jobId: work.id, job: work, txHash: "0xabc" });
      await act(async () => {
        for (let turn = 0; turn < 5; turn++) await Promise.resolve();
      });
      expect(deleteDraftOfQueuedWork).toHaveBeenCalledExactlyOnceWith(work, "retire");
      expect(mockSharedQueryClient.invalidateQueries).not.toHaveBeenCalledWith(drafts);

      // Sent from Your Work: the draft went, or was kept for its changes. Either way the
      // drafts are read again.
      deleteDraftOfQueuedWork.mockResolvedValueOnce("kept");
      await emit({ type: "job_completed", jobId: work.id, job: work, txHash: "0xabc" });
      await waitFor(() =>
        expect(mockSharedQueryClient.invalidateQueries).toHaveBeenCalledWith(drafts)
      );
    });

    // An upload that failed in a garden, as the queue reports it.
    const failed = (kind: "work" | "approval", gardenAddress: string): QueueEvent => ({
      type: "job_failed",
      jobId: `${kind}-in-${gardenAddress}`,
      job: {
        id: `${kind}-in-${gardenAddress}`,
        kind,
        chainId: 11155111,
        payload: { actionUID: 1, gardenAddress, feedback: "" },
        createdAt: Date.now(),
        attempts: 3,
        synced: false,
        userAddress: "0xSmartAccount",
      } as Job,
      error: "network",
    });
    /** Listens to the provider's queue subscription; the result raises an event to it. */
    const listen = () => {
      const subscribedHandlers = new Set<(event: QueueEvent) => void>();
      mockJobQueue.subscribe.mockImplementation((handler: (event: QueueEvent) => void) => {
        subscribedHandlers.add(handler);
        return () => subscribedHandlers.delete(handler);
      });
      return (event: QueueEvent) =>
        act(async () => {
          subscribedHandlers.forEach((handler) => handler(event));
          await Promise.resolve();
        });
    };

    it("says a kept decision was already reviewed when the work was decided elsewhere, not that it failed", async () => {
      const emit = listen();
      renderHook(() => useJobQueue(), { wrapper: createWrapper(mockJobQueue) });

      const decided = failed("approval", "0xgardenb");
      await emit({
        ...decided,
        job: {
          ...decided.job,
          payload: { ...(decided.job!.payload as object), workUID: "0xwork" },
        } as Job,
        error: "unavailable:work-already-decided",
      });

      expect(queueToasts.jobFailed).not.toHaveBeenCalled();
      expect(toastService.info).toHaveBeenCalledWith(
        // This harness loads no messages, so the title reads its id.
        expect.objectContaining({ id: "approval-submit", title: "app.work.detail.alreadyReviewed" })
      );
    });

    it("names the other garden a failed upload waits in, and its action opens the switcher without switching", async () => {
      const emit = listen();
      const onOpenGardenSwitcher = vi.fn();
      const onOpenYourWork = vi.fn();
      renderHook(() => useJobQueue(), {
        wrapper: createWrapper(mockJobQueue, onOpenGardenSwitcher, onOpenYourWork),
      });

      // Garden B's Your Work lists it, which the chip shows only once it switches there.
      await emit(failed("work", "0xgardenb"));
      // It offers the switcher, never Review: Your Work lists the active garden's uploads only.
      expect(queueToasts.jobFailed).toHaveBeenLastCalledWith(
        "work",
        "network",
        { gardenName: "Vida Verde", openSwitcher: expect.any(Function) },
        undefined
      );
      queueToasts.jobFailed.mock.lastCall?.[2]?.openSwitcher();
      expect(onOpenGardenSwitcher).toHaveBeenCalledOnce();
      expect(activeGarden.selectGarden).not.toHaveBeenCalled();

      await emit(failed("approval", "0xgardenb"));
      expect(queueToasts.jobFailed.mock.lastCall?.slice(0, 2)).toEqual(["approval", "network"]);
      expect(queueToasts.jobFailed.mock.lastCall?.[2]?.gardenName).toBe("Vida Verde");

      // The active garden's Your Work lists it already: the toast says to open Your Work, and
      // its Review does.
      await emit(failed("work", "0xgardena"));
      expect(queueToasts.jobFailed).toHaveBeenLastCalledWith(
        "work",
        "network",
        undefined,
        onOpenYourWork
      );
    });

    it.each([
      [
        "load, naming its garden",
        "loaded",
        { gardenName: "Vida Verde", openSwitcher: expect.any(Function) },
      ],
      ["fail to load, as today's toast", "failed", undefined],
    ] as const)("holds a failure outside the active garden until the member's gardens %s", async (_, gardens, elsewhere) => {
      const emit = listen();
      activeGarden.gardens = "loading";
      const { rerender } = renderHook(() => useJobQueue(), {
        wrapper: createWrapper(mockJobQueue, vi.fn(), vi.fn()),
      });

      await emit(failed("work", "0xgardenb"));
      expect(queueToasts.jobFailed).not.toHaveBeenCalled();

      activeGarden.gardens = gardens;
      rerender();
      expect(queueToasts.jobFailed).toHaveBeenCalledOnce();
      // No Review either way: the upload waits in another garden, or its garden is unknown, so
      // Your Work may not list it (CodeRabbit on #1339).
      expect(queueToasts.jobFailed).toHaveBeenLastCalledWith(
        "work",
        "network",
        elsewhere,
        undefined
      );
    });

    it("names the take-up or the link when either stage of a chain gives up (decision 18)", async () => {
      const subscribedHandlers = new Set<(event: QueueEvent) => void>();
      mockJobQueue.subscribe.mockImplementation((handler: (event: QueueEvent) => void) => {
        subscribedHandlers.add(handler);
        return () => subscribedHandlers.delete(handler);
      });
      const chain = queuedTakeUpChain();
      const mine = <T extends Job>(job: T) => ({ ...job, userAddress: "0xSmartAccount" }) as T;
      mockJobQueue.getJobs.mockResolvedValue([mine(chain.work)]);
      renderHook(() => useJobQueue(), { wrapper: createWrapper() });
      const fail = async (job: Job, error: string) => {
        await act(async () => {
          subscribedHandlers.forEach((handler) =>
            handler({ type: "job_failed", jobId: job.id, job, error })
          );
          await Promise.resolve();
        });
      };

      // Each attempt that will be tried again says nothing; one that gave up says which stage.
      await fail(mine({ ...chain.claim, attempts: 1 }), "network");
      expect(queueToasts.takeUpFailed).not.toHaveBeenCalled();
      await fail(mine(chain.claim), "Max retries (5) exceeded");
      await waitFor(() => expect(queueToasts.takeUpFailed).toHaveBeenCalledOnce());

      await fail(mine(chain.link), "identity_conflict:commitment-frozen");
      expect(queueToasts.linkFailed).toHaveBeenCalledOnce();
      // A link stopped because its work was discarded, and a discard, are not failures to name.
      await fail(mine(chain.link), "identity_conflict:source-work-terminal");
      await fail(mine(chain.claim), "discarded");
      expect(queueToasts.linkFailed).toHaveBeenCalledOnce();
      expect(queueToasts.takeUpFailed).toHaveBeenCalledOnce();
    });

    it.each([
      ["passkey", 1],
      // A wallet's creation goes only from its own tap, which already says how it ended.
      ["wallet", 0],
    ])("says a promise gave up, for a %s sign-in, once it will not be tried again", async (authMode, told) => {
      mockUseAuth.mockReturnValue({ authMode, walletAddress: null });
      const subscribedHandlers = new Set<(event: QueueEvent) => void>();
      mockJobQueue.subscribe.mockImplementation((handler: (event: QueueEvent) => void) => {
        subscribedHandlers.add(handler);
        return () => subscribedHandlers.delete(handler);
      });
      const promise = {
        id: "creation-1",
        kind: "commitment",
        payload: { poolId: 7n, direction: 1, metadata: { title: "Repair the pump" } },
        chainId: 42161,
        userAddress: "0xSmartAccount",
        createdAt: 1,
        attempts: 1,
        synced: false,
      } as unknown as Job;
      renderHook(() => useJobQueue(), { wrapper: createWrapper() });
      const fail = (job: Job, error: string) =>
        act(async () => {
          subscribedHandlers.forEach((handler) =>
            handler({ type: "job_failed", jobId: job.id, job, error })
          );
        });

      // One that will be tried again says so on its row, and a discard is the person's own act.
      await fail(promise, "network");
      await fail({ ...promise, attempts: 5 }, "discarded");
      // Nor is a promise of the account that used this phone before told to this one.
      await fail({ ...promise, attempts: 5, userAddress: "0xAccountBefore" }, "network");
      expect(toastService.error).not.toHaveBeenCalled();

      await fail({ ...promise, attempts: 5 }, "network");
      expect(toastService.error).toHaveBeenCalledTimes(told);
      if (told) {
        expect(toastService.error).toHaveBeenCalledWith(
          expect.objectContaining({
            title: "app.toast.queue.jobFailed.title",
            message: "app.toast.queue.jobFailed.promiseMessage",
          })
        );
      }
    });

    it("names no take-up stage for a take-up that no work waits on", async () => {
      const subscribedHandlers = new Set<(event: QueueEvent) => void>();
      mockJobQueue.subscribe.mockImplementation((handler: (event: QueueEvent) => void) => {
        subscribedHandlers.add(handler);
        return () => subscribedHandlers.delete(handler);
      });
      mockJobQueue.getJobs.mockResolvedValue([]);
      const { claim } = queuedTakeUpChain();
      renderHook(() => useJobQueue(), { wrapper: createWrapper() });

      await act(async () => {
        subscribedHandlers.forEach((handler) =>
          handler({
            type: "job_failed",
            jobId: claim.id,
            job: { ...claim, userAddress: "0xSmartAccount" },
            error: "Max retries (5) exceeded",
          })
        );
        await Promise.resolve();
      });

      expect(mockJobQueue.getJobs).toHaveBeenCalled();
      expect(queueToasts.takeUpFailed).not.toHaveBeenCalled();
    });

    it("invalidates recipient-scoped approval reads when an approval job completes", async () => {
      const subscribedHandlers = new Set<(event: QueueEvent) => void>();
      mockJobQueue.subscribe.mockImplementation((handler: (event: QueueEvent) => void) => {
        subscribedHandlers.add(handler);
        return () => {
          subscribedHandlers.delete(handler);
        };
      });

      renderHook(() => useJobQueue(), { wrapper: createWrapper() });

      await act(async () => {
        subscribedHandlers.forEach((handler) =>
          handler({
            type: "job_completed",
            jobId: "approval-job-1",
            txHash: "0xabc",
            job: {
              id: "approval-job-1",
              kind: "approval",
              chainId: 42161,
              payload: {
                actionUID: 1,
                workUID: "work-1",
                gardenAddress: "0xgarden",
                gardenerAddress: "0xgardener",
                approved: true,
                confidence: 1,
                verificationMethod: 1,
              },
              createdAt: Date.now(),
              attempts: 0,
              synced: true,
              userAddress: "0xuser",
            },
          })
        );
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(mockSharedQueryClient.invalidateQueries).toHaveBeenCalledWith(
          { queryKey: queryKeys.approvals.all },
          { cancelRefetch: false }
        );
      });
      // The decision lands only now, so readiness is read again too, on the job's own chain.
      await waitFor(() => {
        expect(mockSharedQueryClient.invalidateQueries).toHaveBeenCalledWith(
          { queryKey: queryKeys.gardens.memberReadinessForGarden("0xgarden", 42161) },
          { cancelRefetch: false }
        );
      });
    });

    it("re-reads the commitment data when a background commitment act lands", async () => {
      // The flush completes wherever the reader happens to be, so the provider,
      // which is always mounted, is what carries the refresh. The rule itself is
      // proven in `commitment-completion-refresh.test.tsx`; this proves it is mounted.
      const invalidate = vi.spyOn(queryClient, "invalidateQueries");
      renderHook(() => useJobQueue(), { wrapper: createWrapper() });

      act(() => {
        const job = { id: "claim-1", kind: "claim", chainId: 42161, payload: {} } as unknown as Job;
        jobQueueEventBus.emit("job:completed", { jobId: job.id, job, txHash: "0xabc" });
      });

      expect(invalidate).toHaveBeenCalledWith({
        queryKey: commitmentPoolingKeys.all(42161),
      });
    });
  });

  describe("auto-flush behavior", () => {
    it.each([
      true,
      false,
    ])("drains a later admission on a worker wake (local wake: %s)", async (localWake) => {
      const { claim } = queuedTakeUpChain();
      mockUsePrimaryAddress.mockReturnValue(claim.userAddress);
      let finishFirstSend: (() => void) | undefined;
      const firstSend = new Promise<JobExecution>((resolve) => {
        finishFirstSend = () => resolve({ status: "complete" });
      });
      const execute = vi
        .fn<JobExecutorRegistry["execute"]>()
        .mockReturnValueOnce(firstSend)
        .mockResolvedValue({ status: "complete" });
      const deps = createJobQueueDependencies({ executors: { execute } });
      const queue = createJobQueue(deps);
      const flush = vi.spyOn(queue, "flush");
      renderHook(() => useJobQueue(), { wrapper: createWrapper(queue) });
      await act(async () => {
        await flush.mock.results[0]?.value;
      });

      let firstId = "";
      let secondId = "";
      try {
        await act(async () => {
          firstId = await queue.addJob("claim", claim.payload, claim.userAddress);
        });
        await waitFor(() => {
          expect(execute.mock.calls.map(([id]) => id)).toEqual([firstId]);
        });
        await act(async () => {
          secondId = await queue.addJob(
            "claim",
            queuedTakeUpChain(10n).claim.payload,
            claim.userAddress,
            undefined,
            { wake: localWake }
          );
          deps.events.emit("background:sync-requested", { source: "service-worker", timestamp: 1 });
        });
        expect(execute.mock.calls.map(([id]) => id)).toEqual([firstId]);
      } finally {
        await act(async () => finishFirstSend?.());
      }

      await waitFor(async () => expect(await queue.getPendingCount(claim.userAddress)).toBe(0));
      expect(execute.mock.calls.map(([id]) => id)).toEqual([firstId, secondId]);
      expect(deps.backgroundSync.request).toHaveBeenCalledTimes(localWake ? 2 : 1);
    });

    it("auto-sends only a passkey's commitment acts; work and decisions wait for Upload all", async () => {
      Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
      mockUseAuth.mockReturnValue({ authMode: "passkey" });

      renderHook(() => useJobQueue(), { wrapper: createWrapper() });

      await waitFor(() => {
        expect(mockJobQueue.flush).toHaveBeenCalledWith(
          expect.objectContaining({ kinds: COMMITMENT_JOB_KINDS })
        );
      });
      const [context] = mockJobQueue.flush.mock.calls[0];
      expect(context.kinds).not.toContain("work");
      expect(context.kinds).not.toContain("approval");
    });

    it("pairs only Add and Send's proof with its send in a flush", () =>
      asListedPasskey(async () => {
        Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
        mockUseAuth.mockReturnValue({ authMode: "passkey" });
        renderHook(() => useJobQueue(), { wrapper: createWrapper() });

        await waitFor(() => expect(mockJobQueue.flush).toHaveBeenCalled());
        const [{ sendsWith }] = mockJobQueue.flush.mock.calls[0];
        const proof = { id: "proof", kind: "evidence", chainId: 42161, payload: {} } as never;
        const send = {
          id: "send",
          kind: "confirmation",
          payload: { action: "submit", afterEvidenceJobId: "proof" },
        } as never;
        const workLink = { id: "link", kind: "workLink", payload: { sourceWorkJobId: "proof" } };
        await expect(sendsWith?.(proof, send)).resolves.toMatchObject({
          maxCalls: 2,
          sponsorship: "required",
        });
        await expect(sendsWith?.(proof, workLink as never)).resolves.toBeNull();
      }));

    it("holds embedded-wallet work and decisions for an explicit upload", async () => {
      Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
      mockUseAuth.mockReturnValue({ authMode: "embedded" });

      renderHook(() => useJobQueue(), { wrapper: createWrapper() });

      await waitFor(() => expect(mockJobQueue.flush).toHaveBeenCalled());
      const [context] = mockJobQueue.flush.mock.calls[0];
      expect(context.kinds).toEqual(COMMITMENT_JOB_KINDS);
      expect(context.kinds).not.toContain("work");
      expect(context.kinds).not.toContain("approval");
    });

    it("does not auto-flush for wallet users", async () => {
      mockUseAuth.mockReturnValue({ authMode: "wallet", walletAddress: "0xWallet123" });
      mockUseUser.mockReturnValue({
        smartAccountAddress: null,
        eoa: { address: "0xWallet123" },
      });
      mockUsePrimaryAddress.mockReturnValue("0xWallet123");
      mockUseTransactionSender.mockReturnValue(null);

      renderHook(() => useJobQueue(), { wrapper: createWrapper() });

      await waitFor(() => {
        expect(mockJobQueue.getStats).toHaveBeenCalled();
      });

      // Flush should not be called for wallet mode
      expect(mockJobQueue.flush).not.toHaveBeenCalled();
    });

    it("waits for canonical online recovery before auto-flushing", async () => {
      const queue = createFakeJobQueueHandle();
      queue.getStats = vi.fn().mockResolvedValue({ total: 0, pending: 0, failed: 0, synced: 0 });
      Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
      await connectivityStore.check();
      expect(connectivityStore.getStatusSnapshot().state).toBe("offline");

      renderHook(() => useJobQueue(), { wrapper: createWrapper(queue) });
      await waitFor(() => expect(queue.getStats).toHaveBeenCalled());
      expect(queue.flush).not.toHaveBeenCalled();

      Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
      await act(() => connectivityStore.check());

      await waitFor(() => expect(queue.flush).toHaveBeenCalledTimes(1));
    });

    it("never auto-flushes on a connection that is online but unconfirmed", async () => {
      const queue = createFakeJobQueueHandle();
      queue.getStats = vi.fn().mockResolvedValue({ total: 0, pending: 0, failed: 0, synced: 0 });
      const confirmed = vi.spyOn(connectivityStore, "isConfirmedOnline").mockReturnValue(false);
      try {
        renderHook(() => useJobQueue(), { wrapper: createWrapper(queue) });
        await waitFor(() => expect(queue.getStats).toHaveBeenCalled());
        await act(() => connectivityStore.check());
        expect(queue.flush).not.toHaveBeenCalled();

        confirmed.mockReturnValue(true);
        await act(() => connectivityStore.check());
        await waitFor(() => expect(queue.flush).toHaveBeenCalledTimes(1));
      } finally {
        confirmed.mockRestore();
      }
    });

    it("confirms the connection before a background sync request flushes", async () => {
      const queue = createFakeJobQueueHandle();
      queue.getStats = vi.fn().mockResolvedValue({ total: 0, pending: 0, failed: 0, synced: 0 });
      let requestSync: (() => void) | undefined;
      vi.mocked(queue.onBackgroundSyncRequested).mockImplementation((listener) => {
        requestSync = listener;
        return () => undefined;
      });
      const confirmed = vi.spyOn(connectivityStore, "isConfirmedOnline").mockReturnValue(false);
      const confirm = vi.spyOn(connectivityStore, "confirmOnline").mockResolvedValue(false);
      try {
        renderHook(() => useJobQueue(), { wrapper: createWrapper(queue) });
        await waitFor(() => expect(requestSync).toBeDefined());
        await act(async () => requestSync?.());
        expect(confirm).toHaveBeenCalled();
        expect(queue.flush).not.toHaveBeenCalled();
      } finally {
        confirmed.mockRestore();
        confirm.mockRestore();
      }
    });

    it("wakes preparation on a background sync request, for a wallet too, and sends nothing", async () => {
      mockUseAuth.mockReturnValue({ authMode: "wallet" });
      const queue = createFakeJobQueueHandle();
      queue.getStats = vi.fn().mockResolvedValue({ total: 0, pending: 0, failed: 0, synced: 0 });
      let requestSync: (() => void) | undefined;
      vi.mocked(queue.onBackgroundSyncRequested).mockImplementation((listener) => {
        requestSync = listener;
        return () => undefined;
      });

      renderHook(() => useJobQueue(), { wrapper: createWrapper(queue) });
      await waitFor(() => expect(requestSync).toBeDefined());
      scheduleUploadPreparation.mockClear();
      await act(async () => requestSync?.());

      expect(scheduleUploadPreparation).toHaveBeenCalledOnce();
      expect(queue.flush).not.toHaveBeenCalled();
    });

    it("surfaces auto-flush failures through lastEvent and queue sync error toast", async () => {
      Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
      mockUseAuth.mockReturnValue({ authMode: "passkey" });
      mockJobQueue.flush.mockRejectedValueOnce(new Error("Queue flush exploded"));

      const { result } = renderHook(() => useJobQueue(), { wrapper: createWrapper() });

      await waitFor(() => {
        expect(queueToasts.syncError).toHaveBeenCalled();
      });

      // A whole batch failed here and the next connectivity event retries it,
      // so this site keeps the batch wording the explicit retry cannot use.
      expect(queueToasts.retryFailed).not.toHaveBeenCalled();
      expect(result.current.lastEvent).toEqual({
        type: "job_failed",
        jobId: "queue-flush",
        error: "Queue flush exploded",
      });
      expect(result.current.isProcessing).toBe(false);
    });
  });

  describe("retrying one job", () => {
    const renderWithQueue = (processed: Awaited<ReturnType<JobQueueHandle["processJob"]>>) => {
      const queue = createFakeJobQueueHandle();
      queue.getStats = vi.fn().mockResolvedValue({ total: 1, pending: 1, failed: 1, synced: 0 });
      vi.mocked(queue.processJob).mockResolvedValue(processed);
      return { queue, ...renderHook(() => useJobQueue(), { wrapper: createWrapper(queue) }) };
    };

    it("sends only the job the person chose, as their own tap", async () => {
      // No automatic flush may run beside it in this test.
      const confirmed = vi.spyOn(connectivityStore, "isConfirmedOnline").mockReturnValue(false);
      try {
        const { queue, result } = renderWithQueue({ success: true, txHash: "0xabc" });

        await act(async () => result.current.retryAndSend("commitment-job-1"));

        expect(queue.retryJob).toHaveBeenCalledWith("commitment-job-1");
        expect(queue.processJob).toHaveBeenCalledWith("commitment-job-1", {
          transactionSender: mockTransactionSender,
          explicit: true,
        });
        expect(queue.flush).not.toHaveBeenCalled();
        expect(queueToasts.syncSuccess).toHaveBeenCalledWith(1);
      } finally {
        confirmed.mockRestore();
      }
    });

    it("settles a creation it submitted in the same tap, since a wallet has no flush to do it later", async () => {
      const confirmed = vi.spyOn(connectivityStore, "isConfirmedOnline").mockReturnValue(false);
      try {
        const { queue, result } = renderWithQueue({ success: true, txHash: "0xabc" });
        // The first pass sends the creation; only the second reads its id back.
        vi.mocked(queue.processJob).mockResolvedValueOnce({
          success: false,
          skipped: true,
          error: "pending_materialization",
          txHash: "0xabc",
        });

        await act(async () => result.current.retryAndSend("commitment-job-1"));

        expect(queue.processJob).toHaveBeenCalledTimes(2);
        expect(queueToasts.syncSuccess).toHaveBeenCalledWith(1);
        expect(queueToasts.stillQueued).not.toHaveBeenCalled();
      } finally {
        confirmed.mockRestore();
      }
    });

    it("names the one act when an explicit retry gives up, and never the whole batch", async () => {
      const confirmed = vi.spyOn(connectivityStore, "isConfirmedOnline").mockReturnValue(false);
      try {
        const { result } = renderWithQueue({
          success: false,
          error: "Max retries (3) exceeded",
        });

        await act(async () => result.current.retryAndSend("commitment-job-1"));

        expect(queueToasts.retryFailed).toHaveBeenCalledOnce();
        expect(queueToasts.syncError).not.toHaveBeenCalled();
      } finally {
        confirmed.mockRestore();
      }
    });

    it("says the job is still queued when it cannot be sent now", async () => {
      const confirmed = vi.spyOn(connectivityStore, "isConfirmedOnline").mockReturnValue(false);
      try {
        const { result } = renderWithQueue({
          success: false,
          error: "connection-unconfirmed",
          skipped: true,
        });

        await act(async () => result.current.retryAndSend("commitment-job-1"));

        expect(queueToasts.stillQueued).toHaveBeenCalledExactlyOnceWith("retrying");
        expect(queueToasts.syncError).not.toHaveBeenCalled();
      } finally {
        confirmed.mockRestore();
      }
    });
  });

  describe("queue confirmation wiring", () => {
    it("hands the confirmation pass its queue, sender, and address, and never flushes for a wallet", async () => {
      mockUseAuth.mockReturnValue({
        authMode: "wallet",
        walletAddress: "0xWallet123",
        externalWalletConnected: true,
      });
      mockUsePrimaryAddress.mockReturnValue("0xWallet123");

      renderHook(() => useJobQueue(), { wrapper: createWrapper() });
      await waitFor(() => {
        expect(mockJobQueue.getStats).toHaveBeenCalled();
      });

      expect(useQueueConfirmationSync).toHaveBeenCalledWith({
        queue: mockJobQueue,
        sender: mockTransactionSender,
        userAddress: "0xWallet123",
        refreshStats: expect.any(Function),
      });
      expect(mockJobQueue.flush).not.toHaveBeenCalled();
    });
  });
});
