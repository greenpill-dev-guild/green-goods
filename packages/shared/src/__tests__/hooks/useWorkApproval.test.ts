// jsdom pin (happy-dom A/B): spies on Storage.prototype.setItem; happy-dom's localStorage does not call the spied prototype method.
/**
 * @vitest-environment jsdom
 *
 * useWorkApproval Hook Tests
 *
 * Tests for work approval submission with auth mode branching,
 * toast notifications, and job queue integration.
 */

import {
  dehydrate,
  hydrate,
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { IntlProvider } from "react-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Mock modules
const mockUseUser = vi.fn();
const queueProcessJob = vi.fn();

// Re-exported from the same module, and not what these tests are about.
vi.mock("../../hooks/work/useReviewBatch", () => ({ useReviewBatch: vi.fn() }));

vi.mock("../../hooks/auth/useUser", () => ({
  useUser: () => mockUseUser(),
}));
// useSafeMutation reads the signer mode straight from the auth context to
// decide whether a pending mutation is an external wallet handoff.
vi.mock("../../providers/Auth", () => ({
  useOptionalAuthContext: () => ({ authMode: mockUseUser().authMode }),
}));

vi.mock("../../modules/work/wallet-submission", () => ({
  submitApprovalDirectly: vi.fn(),
}));

vi.mock("../../modules/work/work-submission", () => ({
  submitApprovalToQueue: vi.fn(),
}));

// Mocked at the service, so the hook's localized presets report through it too.
vi.mock("../../components/Toast/toast.service", () => ({
  setToastTranslator: vi.fn(),
  toastService: {
    loading: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    dismiss: vi.fn(),
  },
}));

// The chain recheck before a send reads the work's decision; these tests decide fresh works.
const mockIsDecided = vi.hoisted(() => vi.fn(async (_workUID: string) => false));
vi.mock("../../modules/work/review-chain", () => ({
  createReviewChain: () => ({ isDecided: mockIsDecided }),
}));

vi.mock("../../config/blockchain", () => ({
  DEFAULT_CHAIN_ID: 11155111,
}));

vi.mock("../../config/default-chain", () => ({
  DEFAULT_CHAIN_ID: 11155111,
}));

vi.mock("../../modules/app/analytics-events", () => ({
  trackWorkApprovalStarted: vi.fn(),
  trackWorkApprovalSuccess: vi.fn(),
  trackWorkApprovalFailed: vi.fn(),
  trackWorkApprovalLifecycle: vi.fn(),
  trackWorkRejectionSuccess: vi.fn(),
}));

vi.mock("../../utils/app/haptics", () => ({
  hapticSuccess: vi.fn(),
  hapticError: vi.fn(),
}));

// Mock createMutationErrorHandler to simulate the real error handler calling toastService.error
const mockErrorHandler = vi.fn();
vi.mock("../../utils/errors/mutation-error-handler", () => ({
  createMutationErrorHandler: vi.fn(() => mockErrorHandler),
}));

vi.mock("../../utils/debug", () => ({
  DEBUG_ENABLED: false,
  debugLog: vi.fn(),
  debugWarn: vi.fn(),
  debugError: vi.fn(),
}));

// Mock useTransactionSender to avoid wagmi provider dependency
const mockSender = createMockTransactionSender({
  result: { hash: "0xabc123", sponsored: true },
});

vi.mock("../../hooks/blockchain/useTransactionSender", () => ({
  useTransactionSender: vi.fn(() => mockSender),
}));

import { toastService } from "../../components/toast";
import { queryKeys } from "../../config/query-keys";
import { restoreDurableWorkQuery } from "../../config/query-persistence-work";
import { useWorkApproval } from "../../hooks/work/useWorkApproval";
import en from "../../i18n/en.json";
import {
  trackWorkApprovalFailed,
  trackWorkApprovalLifecycle,
  trackWorkApprovalStarted,
} from "../../modules/app/analytics-events";
import { submitApprovalDirectly } from "../../modules/work/wallet-submission";
import { connectivityStore } from "../../stores/connectivity";
import { submitApprovalToQueue } from "../../modules/work/work-submission";
import { type OverlayWork, resolveGardenWorkRows } from "../../modules/work/local-status-overlay";
import { Confidence, VerificationMethod } from "../../types/domain";
import {
  createMockWork,
  createMockWorkApprovalDraft,
  MOCK_ADDRESSES,
  MOCK_TX_HASH,
} from "../test-utils/mock-factories";
import { createMockTransactionSender } from "../test-utils/transaction-fakes";
import { createTestQueryClient } from "../test-utils/query-client";

const MOCK_CONFIRMED_APPROVAL_RESULT = {
  hash: MOCK_TX_HASH,
  confirmed: true,
};

describe("hooks/work/useWorkApproval", () => {
  let queryClient: QueryClient;

  const createWrapper = () => {
    return ({ children }: { children: ReactNode }) =>
      createElement(
        IntlProvider,
        { locale: "en", messages: en },
        createElement(QueryClientProvider, { client: queryClient }, children)
      );
  };

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    vi.clearAllMocks();
    localStorage.clear();

    // Default: online
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: true,
      writable: true,
    });

    // Default: wallet mode
    mockUseUser.mockReturnValue({
      authMode: "wallet",
      primaryAddress: null,
    });
  });

  afterEach(() => {
    queryClient.clear();
    vi.restoreAllMocks();
  });

  describe("Wallet mode", () => {
    it("does not install a leave-page warning during an intentional wallet handoff", async () => {
      let releaseSubmission: (() => void) | undefined;
      (submitApprovalDirectly as any).mockImplementation(async () => {
        await new Promise<void>((resolve) => {
          releaseSubmission = resolve;
        });
        return MOCK_CONFIRMED_APPROVAL_RESULT;
      });
      const addEventListenerSpy = vi.spyOn(window, "addEventListener");
      const { result } = renderHook(() => useWorkApproval(), { wrapper: createWrapper() });

      let approvalPromise!: ReturnType<typeof result.current.mutateAsync>;
      act(() => {
        approvalPromise = result.current.mutateAsync({
          draft: createMockWorkApprovalDraft({ approved: true }),
          work: createMockWork(),
        });
      });

      await waitFor(() => expect(submitApprovalDirectly).toHaveBeenCalled());
      const beforeUnloadCalls = addEventListenerSpy.mock.calls.filter(
        ([eventName]) => eventName === "beforeunload"
      ).length;

      await act(async () => {
        releaseSubmission?.();
        await approvalPromise;
      });
      expect(beforeUnloadCalls).toBe(0);
    });

    it("presents wallet confirmation while the indexer is still reading", async () => {
      (submitApprovalDirectly as any).mockResolvedValue(MOCK_CONFIRMED_APPROVAL_RESULT);
      const work = createMockWork();
      const onApprovalComplete = vi.fn();
      const activityKey = queryKeys.works.activity(work.gardenAddress, 11155111);
      queryClient.setQueryData(activityKey, []);
      let finishRead!: (rows: []) => void;
      const pendingRead = new Promise<[]>((resolve) => {
        finishRead = resolve;
      });
      const unsubscribe = new QueryObserver(queryClient, {
        queryKey: activityKey,
        queryFn: () => pendingRead,
        staleTime: Infinity,
      }).subscribe(() => {});
      const { result } = renderHook(() => useWorkApproval({ onApprovalComplete }), {
        wrapper: createWrapper(),
      });
      const draft = createMockWorkApprovalDraft({ approved: true, workUID: work.id });
      try {
        act(() => result.current.mutate({ draft, work }));
        await waitFor(() =>
          expect(onApprovalComplete).toHaveBeenCalledWith({
            approved: true,
            gardenId: work.gardenAddress,
            workUID: work.id,
          })
        );
        expect(queryClient.getQueryState(activityKey)?.fetchStatus).toBe("fetching");
      } finally {
        finishRead([]);
        unsubscribe();
      }
    });

    it("sends nothing, and says nothing, when the work can no longer be decided by send time", async () => {
      const { result } = renderHook(
        () => useWorkApproval({ jobQueue: { processJob: queueProcessJob } }),
        { wrapper: createWrapper() }
      );

      await act(async () => {
        await result.current
          .mutateAsync({
            draft: createMockWorkApprovalDraft({ approved: true }),
            work: createMockWork(),
            stillDecidable: () => false,
          })
          .catch(() => undefined);
      });

      expect(submitApprovalDirectly).not.toHaveBeenCalled();
      expect(submitApprovalToQueue).not.toHaveBeenCalled();
      expect(toastService.error).not.toHaveBeenCalled();
      // It raised no toast of its own, and the shared one may still be another decision's.
      expect(toastService.dismiss).not.toHaveBeenCalled();
    });

    it("leaves the approval lifecycle, and any earlier decision it holds, alone on a withdrawal", async () => {
      const { result } = renderHook(
        () => useWorkApproval({ jobQueue: { processJob: queueProcessJob } }),
        { wrapper: createWrapper() }
      );
      const before = result.current.approvalLifecycleStage;

      await act(async () => {
        await result.current
          .mutateAsync({
            draft: createMockWorkApprovalDraft({ approved: true }),
            work: createMockWork(),
            stillDecidable: () => false,
          })
          .catch(() => undefined);
      });

      // Cancelling or failing would clear the one pending record the device keeps.
      expect(result.current.approvalLifecycleStage).toBe(before);
    });

    it("calls submitApprovalDirectly for wallet users", async () => {
      (submitApprovalDirectly as any).mockResolvedValue(MOCK_CONFIRMED_APPROVAL_RESULT);

      const { result } = renderHook(
        () => useWorkApproval({ jobQueue: { processJob: queueProcessJob } }),
        {
          wrapper: createWrapper(),
        }
      );

      const work = createMockWork();
      const draft = createMockWorkApprovalDraft({ approved: true });

      await act(async () => {
        await result.current.mutateAsync({ draft, work });
      });

      expect(submitApprovalDirectly).toHaveBeenCalledWith(
        draft,
        work.gardenAddress,
        work.gardenerAddress,
        11155111,
        expect.objectContaining({ onLifecycle: expect.any(Function) })
      );
      expect(submitApprovalToQueue).not.toHaveBeenCalled();
    });

    it("does not mutate cached wallet work until the transaction confirms", async () => {
      let releaseSubmission: (() => void) | undefined;
      (submitApprovalDirectly as any).mockImplementation(async () => {
        await new Promise<void>((resolve) => {
          releaseSubmission = resolve;
        });
        return MOCK_CONFIRMED_APPROVAL_RESULT;
      });

      const work = createMockWork({ status: "pending" });
      const draft = createMockWorkApprovalDraft({
        actionUID: work.actionUID,
        workUID: work.id,
        approved: false,
      });
      const workQueryKey = queryKeys.works.merged(work.gardenAddress, 11155111);
      queryClient.setQueryData(workQueryKey, [work]);

      const { result } = renderHook(
        () => useWorkApproval({ jobQueue: { processJob: queueProcessJob } }),
        {
          wrapper: createWrapper(),
        }
      );

      let approvalPromise!: ReturnType<typeof result.current.mutateAsync>;
      act(() => {
        approvalPromise = result.current.mutateAsync({ draft, work });
      });

      await waitFor(() => {
        expect(submitApprovalDirectly).toHaveBeenCalled();
      });

      expect(queryClient.getQueryData(workQueryKey)).toEqual([work]);

      await act(async () => {
        releaseSubmission?.();
        await approvalPromise;
      });

      expect(queryClient.getQueryData<Array<{ status: string }>>(workQueryKey)?.[0]?.status).toBe(
        "rejected"
      );
    });

    it("does not roll the visible work collection back when approval cancels an active refetch", async () => {
      let releaseSubmission: (() => void) | undefined;
      (submitApprovalDirectly as any).mockImplementation(async () => {
        await new Promise<void>((resolve) => {
          releaseSubmission = resolve;
        });
        return MOCK_CONFIRMED_APPROVAL_RESULT;
      });

      const work = createMockWork({ id: "work-reviewed", status: "pending" });
      const unrelatedWork = createMockWork({ id: "work-unrelated", status: "pending" });
      const draft = createMockWorkApprovalDraft({
        actionUID: work.actionUID,
        workUID: work.id,
        approved: false,
      });
      const workQueryKey = queryKeys.works.merged(work.gardenAddress, 11155111);
      const cancelQueriesSpy = vi.spyOn(queryClient, "cancelQueries");

      queryClient.setQueryData(workQueryKey, []);
      const activeRefetch = queryClient.fetchQuery({
        queryKey: workQueryKey,
        queryFn: () => new Promise<never>(() => {}),
      });
      void activeRefetch.catch(() => {});
      await waitFor(() =>
        expect(queryClient.getQueryState(workQueryKey)?.fetchStatus).toBe("fetching")
      );

      queryClient.setQueryData(workQueryKey, [work, unrelatedWork]);

      const { result } = renderHook(() => useWorkApproval(), { wrapper: createWrapper() });
      let approvalPromise!: ReturnType<typeof result.current.mutateAsync>;
      act(() => {
        approvalPromise = result.current.mutateAsync({ draft, work });
      });

      try {
        await waitFor(() => expect(submitApprovalDirectly).toHaveBeenCalled());
        expect(queryClient.getQueryData(workQueryKey)).toEqual([work, unrelatedWork]);
        expect(cancelQueriesSpy).toHaveBeenCalledWith(
          { queryKey: workQueryKey },
          { revert: false }
        );
        queryClient.setQueryData(workQueryKey, []);
      } finally {
        await act(async () => {
          releaseSubmission?.();
          await approvalPromise;
        });
      }

      const reconciled =
        queryClient.getQueryData<Array<{ id: string; status: string }>>(workQueryKey);
      expect(reconciled?.map(({ id, status }) => [id, status])).toEqual([
        [work.id, "rejected"],
        [unrelatedWork.id, "pending"],
      ]);
    });

    it("reconciles a confirmed wallet decision when durable approval storage is unavailable", async () => {
      (submitApprovalDirectly as any).mockResolvedValue(MOCK_CONFIRMED_APPROVAL_RESULT);

      const work = createMockWork({ id: "work-reviewed", status: "pending" });
      const unrelatedWork = createMockWork({ id: "work-unrelated", status: "pending" });
      const draft = createMockWorkApprovalDraft({
        actionUID: work.actionUID,
        workUID: work.id,
        approved: false,
      });
      const mergedKey = queryKeys.works.merged(work.gardenAddress, 11155111);
      const onlineKey = queryKeys.works.online(work.gardenAddress, 11155111);
      queryClient.setQueryData(mergedKey, [work, unrelatedWork]);
      queryClient.setQueryData(onlineKey, [work, unrelatedWork]);
      const setItemSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("Storage unavailable", "QuotaExceededError");
      });

      const { result } = renderHook(() => useWorkApproval(), { wrapper: createWrapper() });

      await act(async () => {
        await result.current.mutateAsync({ draft, work });
      });

      expect(setItemSpy).toHaveBeenCalled();
      for (const queryKey of [mergedKey, onlineKey]) {
        const reconciled =
          queryClient.getQueryData<Array<{ id: string; status: string }>>(queryKey);
        expect(reconciled?.map(({ id, status }) => [id, status])).toEqual([
          [work.id, "rejected"],
          [unrelatedWork.id, "pending"],
        ]);
      }
    });

    it("records wallet decisions when receipt confirmation times out", async () => {
      (submitApprovalDirectly as any).mockResolvedValue({
        hash: MOCK_TX_HASH,
        confirmed: false,
      });

      const work = createMockWork({ status: "pending" });
      const draft = createMockWorkApprovalDraft({
        actionUID: work.actionUID,
        workUID: work.id,
        approved: true,
      });
      const mergedKey = queryKeys.works.merged(work.gardenAddress, 11155111);
      const onlineKey = queryKeys.works.online(work.gardenAddress, 11155111);
      queryClient.setQueryData(mergedKey, [work]);
      queryClient.setQueryData(onlineKey, [work]);

      const { result } = renderHook(
        () => useWorkApproval({ jobQueue: { processJob: queueProcessJob } }),
        {
          wrapper: createWrapper(),
        }
      );

      await act(async () => {
        await result.current.mutateAsync({ draft, work });
      });

      expect(queryClient.getQueryData<Array<{ status: string }>>(mergedKey)?.[0]?.status).toBe(
        "approved"
      );
      expect(queryClient.getQueryData<Array<{ status: string }>>(onlineKey)?.[0]?.status).toBe(
        "approved"
      );

      const rejectionDraft = createMockWorkApprovalDraft({
        actionUID: work.actionUID,
        workUID: work.id,
        approved: false,
      });
      await act(async () => {
        await result.current.mutateAsync({ draft: rejectionDraft, work });
      });

      expect(queryClient.getQueryData<Array<{ status: string }>>(mergedKey)?.[0]?.status).toBe(
        "rejected"
      );
      expect(queryClient.getQueryData<Array<{ status: string }>>(onlineKey)?.[0]?.status).toBe(
        "rejected"
      );
    });

    it("keeps an unconfirmed wallet decision pending behind an expiring overlay", async () => {
      // A timed-out receipt records the decision so the steward sees it landed,
      // but it must stay flagged pending and must expire, so a transaction that
      // is later dropped cannot leave the work looking resolved forever.
      (submitApprovalDirectly as any).mockResolvedValue({
        hash: MOCK_TX_HASH,
        confirmed: false,
      });

      const work = createMockWork({ status: "pending" });
      const draft = createMockWorkApprovalDraft({
        actionUID: work.actionUID,
        workUID: work.id,
        approved: true,
      });
      const mergedKey = queryKeys.works.merged(work.gardenAddress, 11155111);
      queryClient.setQueryData(mergedKey, [work]);

      const { result } = renderHook(() => useWorkApproval(), { wrapper: createWrapper() });

      await act(async () => {
        await result.current.mutateAsync({ draft, work });
      });

      const cached =
        queryClient.getQueryData<
          Array<{ status: string; _isPending?: boolean; _pendingUntilMs?: number }>
        >(mergedKey)?.[0];
      expect(cached?.status).toBe("approved");
      expect(cached?._isPending).toBe(true);
      expect(cached?._pendingUntilMs).toBeGreaterThan(Date.now());
    });

    it("holds a confirmed decision with no deadline until the indexer reports it", async () => {
      // The receipt proved the attestation landed, so the indexer reclaims
      // authority by reporting the decision, not by a clock running out.
      (submitApprovalDirectly as any).mockResolvedValue(MOCK_CONFIRMED_APPROVAL_RESULT);

      const work = createMockWork({ status: "pending" });
      const draft = createMockWorkApprovalDraft({
        actionUID: work.actionUID,
        workUID: work.id,
        approved: true,
      });
      const mergedKey = queryKeys.works.merged(work.gardenAddress, 11155111);
      const onlineKey = queryKeys.works.online(work.gardenAddress, 11155111);
      queryClient.setQueryData(mergedKey, [work]);
      queryClient.setQueryData(onlineKey, [work]);

      const { result } = renderHook(() => useWorkApproval(), { wrapper: createWrapper() });

      await act(async () => {
        await result.current.mutateAsync({ draft, work });
      });

      for (const queryKey of [mergedKey, onlineKey]) {
        const cached = queryClient.getQueryData<OverlayWork[]>(queryKey)?.[0];
        expect(cached?.status).toBe("approved");
        expect(cached?._isPending).toBe(false);
        expect(cached?._txHash).toBe(MOCK_TX_HASH);
        expect(cached?._pendingUntilMs).toBeUndefined();
      }
    });

    it("restores an approved work when the review began with only a local garden list", async () => {
      (submitApprovalDirectly as any).mockResolvedValue(MOCK_CONFIRMED_APPROVAL_RESULT);
      const work = createMockWork({ id: `0x${"b".repeat(64)}`, status: "pending" });
      const staleRow = { ...work, approval: null };
      const mergedKey = queryKeys.works.merged(work.gardenAddress, 11155111);
      const localKey = queryKeys.works.local(work.gardenAddress, 11155111);
      queryClient.setQueryData(localKey, [work]);
      queryClient.setQueryData(queryKeys.works.online(work.gardenAddress, 11155111), [staleRow]);
      const { result } = renderHook(() => useWorkApproval(), { wrapper: createWrapper() });
      await act(async () => {
        await result.current.mutateAsync({
          draft: createMockWorkApprovalDraft({ workUID: work.id, approved: true }),
          work,
        });
      });

      const restored = createTestQueryClient();
      const snapshot = dehydrate(queryClient);
      hydrate(restored, { ...snapshot, queries: snapshot.queries.map(restoreDurableWorkQuery) });
      try {
        const { rows } = resolveGardenWorkRows({
          remote: [staleRow],
          saved: restored.getQueryData(localKey),
          overlay: restored.getQueryData(mergedKey),
        });
        expect(rows[0]).toMatchObject({ id: work.id, status: "approved", _txHash: MOCK_TX_HASH });
      } finally {
        restored.clear();
      }
    });

    it("leaves persisted work state unchanged when the wallet rejects the request", async () => {
      const walletError = new Error("User rejected the request");
      (submitApprovalDirectly as any).mockRejectedValue(walletError);

      const work = createMockWork({ status: "pending" });
      const draft = createMockWorkApprovalDraft({
        actionUID: work.actionUID,
        workUID: work.id,
        approved: false,
      });
      const mergedKey = queryKeys.works.merged(work.gardenAddress, 11155111);
      const onlineKey = queryKeys.works.online(work.gardenAddress, 11155111);
      queryClient.setQueryData(mergedKey, [work]);
      queryClient.setQueryData(onlineKey, [work]);

      const { result } = renderHook(() => useWorkApproval(), {
        wrapper: createWrapper(),
      });

      await act(async () => {
        await expect(result.current.mutateAsync({ draft, work })).rejects.toThrow(
          "User rejected the request"
        );
      });

      expect(queryClient.getQueryData(mergedKey)).toEqual([work]);
      expect(queryClient.getQueryData(onlineKey)).toEqual([work]);
      expect(trackWorkApprovalFailed).not.toHaveBeenCalled();
      expect(trackWorkApprovalLifecycle).toHaveBeenCalledWith(
        expect.objectContaining({ stage: "cancelled" })
      );
      expect(localStorage.getItem("gg:pending-work-approval:v1")).toBeNull();
      expect(result.current.approvalLifecycleStage).toBe("cancelled");
    });

    it("invalidates recipient-scoped approval reads after wallet approval succeeds", async () => {
      (submitApprovalDirectly as any).mockResolvedValue(MOCK_CONFIRMED_APPROVAL_RESULT);
      const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

      const { result } = renderHook(() => useWorkApproval(), {
        wrapper: createWrapper(),
      });

      const work = createMockWork();
      const draft = createMockWorkApprovalDraft({ approved: true });

      await act(async () => {
        await result.current.mutateAsync({ draft, work });
      });

      expect(invalidateSpy).toHaveBeenCalledWith(
        { queryKey: queryKeys.approvals.all },
        { cancelRefetch: false }
      );
    });
  });

  describe("Passkey mode", () => {
    it("queues approval and processes inline when online", async () => {
      mockUseUser.mockReturnValue({
        authMode: "passkey",
        primaryAddress: MOCK_ADDRESSES.smartAccount,
      });

      (submitApprovalToQueue as any).mockResolvedValue({
        txHash: "0xoffline_approval",
        jobId: "job-approval-1",
      });

      queueProcessJob.mockResolvedValue({
        success: true,
        txHash: MOCK_TX_HASH,
        skipped: false,
      });

      const { result } = renderHook(
        () => useWorkApproval({ jobQueue: { processJob: queueProcessJob } }),
        { wrapper: createWrapper() }
      );

      const work = createMockWork();
      const draft = createMockWorkApprovalDraft({ approved: true });

      let result_data: { hash: string } | undefined;
      await act(async () => {
        result_data = await result.current.mutateAsync({ draft, work });
      });

      expect(submitApprovalToQueue).toHaveBeenCalledWith(
        draft,
        work,
        11155111,
        MOCK_ADDRESSES.smartAccount
      );
      // A decision tap is the explicit send, so it is not held back as auto-send.
      expect(queueProcessJob).toHaveBeenCalledWith("job-approval-1", {
        transactionSender: mockSender,
        explicit: true,
      });
      expect(result_data?.hash).toBe(MOCK_TX_HASH);
    });

    it("continues refreshing the garden's activity after the approval screen unmounts", async () => {
      // Home's bell lists an off-page submission from the week's read, and Home stays mounted
      // under the work page, so the decision must refresh that read or the row stays new.
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        mockUseUser.mockReturnValue({
          authMode: "passkey",
          primaryAddress: MOCK_ADDRESSES.smartAccount,
        });
        (submitApprovalToQueue as any).mockResolvedValue({
          txHash: "0xoffline_approval",
          jobId: "job-approval-activity",
        });
        queueProcessJob.mockResolvedValue({ success: true, txHash: MOCK_TX_HASH, skipped: false });
        const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
        const work = createMockWork({ status: "pending" });
        const activityKey = JSON.stringify(queryKeys.works.activity(work.gardenAddress, 11155111));
        const activityRefreshes = () =>
          invalidateSpy.mock.calls.filter(
            ([filters]) => JSON.stringify(filters?.queryKey) === activityKey
          ).length;

        const { result, unmount } = renderHook(
          () => useWorkApproval({ jobQueue: { processJob: queueProcessJob } }),
          { wrapper: createWrapper() }
        );
        await act(async () => {
          await result.current.mutateAsync({
            draft: createMockWorkApprovalDraft({ workUID: work.id, approved: true }),
            work,
          });
        });
        expect(activityRefreshes()).toBe(1);
        unmount();

        // The indexer lags, so the follow-ups read the week again at 2, 5 and 15 seconds.
        await act(() => vi.advanceTimersByTimeAsync(15_000));
        expect(activityRefreshes()).toBe(4);
      } finally {
        vi.useRealTimers();
      }
    });

    it("holds an inline-processed decision with no deadline until the indexer reports it", async () => {
      // The bundler waits for inclusion, so a processed hash is a confirmed one.
      mockUseUser.mockReturnValue({
        authMode: "passkey",
        primaryAddress: MOCK_ADDRESSES.smartAccount,
      });
      (submitApprovalToQueue as any).mockResolvedValue({
        txHash: "0xoffline_approval",
        jobId: "job-approval-2",
      });
      queueProcessJob.mockResolvedValue({ success: true, txHash: MOCK_TX_HASH, skipped: false });

      const work = createMockWork({ status: "pending" });
      const draft = createMockWorkApprovalDraft({
        actionUID: work.actionUID,
        workUID: work.id,
        approved: false,
      });
      const mergedKey = queryKeys.works.merged(work.gardenAddress, 11155111);
      queryClient.setQueryData(mergedKey, [work]);

      const { result } = renderHook(
        () => useWorkApproval({ jobQueue: { processJob: queueProcessJob } }),
        { wrapper: createWrapper() }
      );

      await act(async () => {
        await result.current.mutateAsync({ draft, work });
      });

      const cached = queryClient.getQueryData<OverlayWork[]>(mergedKey)?.[0];
      expect(cached?.status).toBe("rejected");
      expect(cached?._isPending).toBe(false);
      expect(cached?._txHash).toBe(MOCK_TX_HASH);
      expect(cached?._pendingUntilMs).toBeUndefined();
    });

    it("keeps an offline decision live with no deadline until its job syncs", async () => {
      Object.defineProperty(navigator, "onLine", { value: false });
      mockUseUser.mockReturnValue({
        authMode: "passkey",
        primaryAddress: MOCK_ADDRESSES.smartAccount,
      });
      (submitApprovalToQueue as any).mockResolvedValue({
        txHash: "0xoffline_xyz",
        jobId: "job-xyz",
      });

      const work = createMockWork({ status: "pending" });
      const draft = createMockWorkApprovalDraft({
        actionUID: work.actionUID,
        workUID: work.id,
        approved: true,
        feedback: "Great canopy photos",
      });
      const mergedKey = queryKeys.works.merged(work.gardenAddress, 11155111);
      queryClient.setQueryData(mergedKey, [work]);

      const { result } = renderHook(() => useWorkApproval(), { wrapper: createWrapper() });

      await act(async () => {
        await result.current.mutateAsync({ draft, work });
      });

      const cached = queryClient.getQueryData<OverlayWork[]>(mergedKey)?.[0];
      expect(cached?.status).toBe("approved");
      expect(cached?.reviewFeedback).toBe("Great canopy photos");
      expect(cached?._isPending).toBe(true);
      expect(cached?._txHash).toBeUndefined();
      expect(cached?._pendingUntilMs).toBeUndefined();
      // Nothing sends a decision on its own any more, so the toast must not promise it.
      expect(toastService.success).toHaveBeenLastCalledWith(
        expect.objectContaining({
          title: en["app.toast.approval.savedOfflineApproval.title"],
          message: en["app.toast.approval.savedOffline.message"],
        })
      );
    });

    it("returns offline hash when offline", async () => {
      Object.defineProperty(navigator, "onLine", { value: false });

      mockUseUser.mockReturnValue({
        authMode: "passkey",
        primaryAddress: MOCK_ADDRESSES.smartAccount,
      });

      (submitApprovalToQueue as any).mockResolvedValue({
        txHash: "0xoffline_xyz",
        jobId: "job-xyz",
      });

      const { result } = renderHook(() => useWorkApproval(), {
        wrapper: createWrapper(),
      });

      const work = createMockWork();
      const draft = createMockWorkApprovalDraft({ approved: false });

      let result_data: { hash: string } | undefined;
      await act(async () => {
        result_data = await result.current.mutateAsync({ draft, work });
      });

      expect(result_data?.hash).toBe("0xoffline_xyz");
      expect(queueProcessJob).not.toHaveBeenCalled();
    });
  });

  describe("Feedback handling", () => {
    it("handles empty feedback correctly", async () => {
      (submitApprovalDirectly as any).mockResolvedValue(MOCK_CONFIRMED_APPROVAL_RESULT);

      const { result } = renderHook(() => useWorkApproval(), {
        wrapper: createWrapper(),
      });

      // A cached reason from an earlier decision must not outlive this one.
      const work = { ...createMockWork({ status: "pending" }), reviewFeedback: "An older reason" };
      const draft = createMockWorkApprovalDraft({
        actionUID: work.actionUID,
        workUID: work.id,
        approved: true,
        feedback: "", // Empty feedback
      });
      const mergedKey = queryKeys.works.merged(work.gardenAddress, 11155111);
      queryClient.setQueryData(mergedKey, [work]);

      await act(async () => {
        await result.current.mutateAsync({ draft, work });
      });

      await waitFor(() => {
        const cached = queryClient.getQueryData<OverlayWork[]>(mergedKey)?.[0];
        expect(cached?.status).toBe("approved");
        expect(cached?.reviewFeedback).toBeUndefined();
      });

      expect(submitApprovalDirectly).toHaveBeenCalledWith(
        expect.objectContaining({ feedback: "" }),
        work.gardenAddress,
        work.gardenerAddress,
        11155111,
        expect.objectContaining({ onLifecycle: expect.any(Function) })
      );
    });

    it("includes feedback for rejection", async () => {
      (submitApprovalDirectly as any).mockResolvedValue(MOCK_CONFIRMED_APPROVAL_RESULT);

      const { result } = renderHook(() => useWorkApproval(), {
        wrapper: createWrapper(),
      });

      const work = createMockWork();
      const draft = createMockWorkApprovalDraft({
        approved: false,
        feedback: "Please improve the planting technique",
      });

      await act(async () => {
        await result.current.mutateAsync({ draft, work });
      });

      expect(submitApprovalDirectly).toHaveBeenCalledWith(
        expect.objectContaining({
          approved: false,
          feedback: "Please improve the planting technique",
        }),
        work.gardenAddress,
        work.gardenerAddress,
        11155111,
        expect.objectContaining({ onLifecycle: expect.any(Function) })
      );
    });

    it("shows a rejection's feedback on the work before the indexer reports it", async () => {
      (submitApprovalDirectly as any).mockResolvedValue(MOCK_CONFIRMED_APPROVAL_RESULT);
      const work = createMockWork({ status: "pending" });
      const draft = createMockWorkApprovalDraft({
        actionUID: work.actionUID,
        workUID: work.id,
        approved: false,
        feedback: "  Photos show a different site  ",
      });
      const mergedKey = queryKeys.works.merged(work.gardenAddress, 11155111);
      queryClient.setQueryData(mergedKey, [work]);

      const { result } = renderHook(() => useWorkApproval(), { wrapper: createWrapper() });

      await act(async () => {
        await result.current.mutateAsync({ draft, work });
      });

      await waitFor(() => {
        const cached = queryClient.getQueryData<OverlayWork[]>(mergedKey)?.[0];
        expect(cached?.status).toBe("rejected");
        expect(cached?.reviewFeedback).toBe("Photos show a different site");
      });
    });
  });

  describe("Toast notifications", () => {
    it("shows success toast on approval", async () => {
      (submitApprovalDirectly as any).mockResolvedValue(MOCK_CONFIRMED_APPROVAL_RESULT);

      const { result } = renderHook(() => useWorkApproval(), {
        wrapper: createWrapper(),
      });

      const work = createMockWork();
      const draft = createMockWorkApprovalDraft({ approved: true });

      await act(async () => {
        await result.current.mutateAsync({ draft, work });
      });

      await waitFor(() => {
        expect(toastService.success).toHaveBeenCalledWith(
          expect.objectContaining({
            id: "approval-submit",
            message: "Transaction confirmed.",
          })
        );
      });
    });

    it("says the decision wasn't sent when the connection is not confirmed, without asking the wallet", async () => {
      // "Connection unstable": the browser reports online but the origin did not answer.
      vi.spyOn(connectivityStore, "confirmOnline").mockResolvedValue(false);

      const { result } = renderHook(() => useWorkApproval(), {
        wrapper: createWrapper(),
      });

      await act(async () => {
        await expect(
          result.current.mutateAsync({
            draft: createMockWorkApprovalDraft({ approved: true }),
            work: createMockWork(),
          })
        ).rejects.toThrow();
      });

      expect(submitApprovalDirectly).not.toHaveBeenCalled();
      expect(toastService.info).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "approval-submit",
          title: en["app.offline.degraded"],
          message: en["app.approval.connectionUnconfirmed"],
        })
      );
      expect(mockErrorHandler).not.toHaveBeenCalled();
      expect(trackWorkApprovalFailed).not.toHaveBeenCalled();
      // Nothing promised a wallet prompt that was never going to be asked for.
      expect(trackWorkApprovalLifecycle).not.toHaveBeenCalledWith(
        expect.objectContaining({ stage: "handoff" })
      );
      expect(toastService.loading).not.toHaveBeenCalledWith(
        expect.objectContaining({ title: en["app.sendStage.wallet"] })
      );
    });

    it("keeps a wallet decision on the device where Upload all is on hand, without involving the wallet", async () => {
      const confirm = vi.spyOn(connectivityStore, "confirmOnline").mockResolvedValue(false);
      mockUseUser.mockReturnValue({ authMode: "wallet", primaryAddress: MOCK_ADDRESSES.user });
      (submitApprovalToQueue as any).mockResolvedValue({
        txHash: "0xoffline_wallet",
        jobId: "job-wallet",
      });
      const work = createMockWork({ status: "pending" });
      const draft = createMockWorkApprovalDraft({
        actionUID: work.actionUID,
        workUID: work.id,
        approved: true,
      });
      const mergedKey = queryKeys.works.merged(work.gardenAddress, 11155111);
      queryClient.setQueryData(mergedKey, [work]);

      const { result } = renderHook(() => useWorkApproval({ queueWalletDecisions: true }), {
        wrapper: createWrapper(),
      });
      await act(async () => {
        await result.current.mutateAsync({ draft, work });
      });

      // One check decides it, and the wallet's own flow never starts.
      expect(confirm).toHaveBeenCalledOnce();
      expect(submitApprovalDirectly).not.toHaveBeenCalled();
      expect(submitApprovalToQueue).toHaveBeenCalledOnce();
      expect(trackWorkApprovalLifecycle).not.toHaveBeenCalledWith(
        expect.objectContaining({ stage: "handoff" })
      );
      expect(toastService.loading).not.toHaveBeenCalledWith(
        expect.objectContaining({ title: en["app.sendStage.wallet"] })
      );
      expect(toastService.success).toHaveBeenLastCalledWith(
        expect.objectContaining({ message: en["app.toast.approval.savedOffline.message"] })
      );
      // It reads as decided at once, like a passkey decision made offline.
      const cached = queryClient.getQueryData<OverlayWork[]>(mergedKey)?.[0];
      expect(cached?.status).toBe("approved");
      expect(cached?._isPending).toBe(true);
    });

    it("refuses a wallet decision with nowhere to queue it without opening the wallet", async () => {
      // Admin submits through this hook but has no Upload all to fall back on.
      const confirm = vi.spyOn(connectivityStore, "confirmOnline").mockResolvedValue(false);
      mockUseUser.mockReturnValue({ authMode: "wallet", primaryAddress: MOCK_ADDRESSES.user });

      const { result } = renderHook(() => useWorkApproval(), { wrapper: createWrapper() });
      await act(async () => {
        await expect(
          result.current.mutateAsync({
            draft: createMockWorkApprovalDraft({ approved: true }),
            work: createMockWork(),
          })
        ).rejects.toThrow();
      });

      // Refused before the wallet, so no prompt is promised and none is handed off.
      expect(confirm).toHaveBeenCalled();
      expect(submitApprovalDirectly).not.toHaveBeenCalled();
      expect(trackWorkApprovalLifecycle).not.toHaveBeenCalledWith(
        expect.objectContaining({ stage: "handoff" })
      );
      expect(toastService.loading).not.toHaveBeenCalledWith(
        expect.objectContaining({ title: en["app.sendStage.wallet"] })
      );
    });

    it("sends no second decision on a work the chain already has decided, and says so", async () => {
      mockIsDecided.mockResolvedValueOnce(true);
      const { result } = renderHook(() => useWorkApproval(), { wrapper: createWrapper() });

      await act(async () => {
        await result.current
          .mutateAsync({
            draft: createMockWorkApprovalDraft({ approved: true }),
            work: createMockWork(),
          })
          .catch(() => undefined);
      });

      expect(submitApprovalDirectly).not.toHaveBeenCalled();
      expect(toastService.info).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "approval-submit",
          title: "This work has already been reviewed.",
        })
      );
      expect(mockErrorHandler).not.toHaveBeenCalled();
      expect(result.current.approvalLifecycleStage).not.toBe("failed");
    });

    it("shows error toast on failure", async () => {
      const error = new Error("Approval failed");
      (submitApprovalDirectly as any).mockRejectedValue(error);

      const { result } = renderHook(() => useWorkApproval(), {
        wrapper: createWrapper(),
      });

      const work = createMockWork();
      const draft = createMockWorkApprovalDraft({ approved: true });

      await act(async () => {
        try {
          await result.current.mutateAsync({ draft, work });
        } catch {
          // Expected to throw
        }
      });

      // Error handling is now delegated to createMutationErrorHandler
      expect(mockErrorHandler).toHaveBeenCalledWith(
        error,
        expect.objectContaining({
          authMode: "wallet",
        })
      );
    });

    it("joins each press's records on one attempt, and names the press before as a retry's", async () => {
      (submitApprovalDirectly as any).mockRejectedValue(new Error("Approval failed"));
      const { result } = renderHook(() => useWorkApproval(), { wrapper: createWrapper() });
      const work = createMockWork({ id: "0xretried-work" });
      const draft = createMockWorkApprovalDraft({ approved: true, workUID: "0xretried-work" });

      for (let press = 0; press < 2; press += 1) {
        await act(async () => {
          await result.current.mutateAsync({ draft, work }).catch(() => undefined);
        });
      }

      const starts = vi.mocked(trackWorkApprovalStarted).mock.calls.map(([event]) => event);
      const failures = vi.mocked(trackWorkApprovalFailed).mock.calls.map(([event]) => event);
      expect(starts).toHaveLength(2);
      expect(starts[0]!.attemptId).toEqual(expect.any(String));
      expect(starts[1]!.attemptId).not.toBe(starts[0]!.attemptId);
      expect(starts[1]).toMatchObject({ retryOfAttemptId: starts[0]!.attemptId });
      expect(failures.map((event) => event.attemptId)).toEqual(
        starts.map((event) => event.attemptId)
      );
    });
  });

  describe("Confidence and verification data flow", () => {
    it("passes confidence through queue for passkey approval", async () => {
      mockUseUser.mockReturnValue({
        authMode: "passkey",
        primaryAddress: MOCK_ADDRESSES.smartAccount,
      });

      (submitApprovalToQueue as any).mockResolvedValue({
        txHash: "0xoffline_conf_test",
        jobId: "job-conf-1",
      });

      queueProcessJob.mockResolvedValue({
        success: true,
        txHash: MOCK_TX_HASH,
        skipped: false,
      });

      const { result } = renderHook(
        () => useWorkApproval({ jobQueue: { processJob: queueProcessJob } }),
        { wrapper: createWrapper() }
      );

      const work = createMockWork();
      const draft = createMockWorkApprovalDraft({
        approved: true,
        confidence: Confidence.HIGH,
        verificationMethod: VerificationMethod.HUMAN,
      });

      await act(async () => {
        await result.current.mutateAsync({ draft, work });
      });

      // Verify the full draft with confidence is passed to the queue
      expect(submitApprovalToQueue).toHaveBeenCalledWith(
        expect.objectContaining({
          confidence: Confidence.HIGH,
          verificationMethod: VerificationMethod.HUMAN,
          approved: true,
        }),
        work,
        11155111,
        MOCK_ADDRESSES.smartAccount
      );
    });

    it("passes NONE confidence for rejection via queue", async () => {
      Object.defineProperty(navigator, "onLine", { value: false });

      mockUseUser.mockReturnValue({
        authMode: "passkey",
        primaryAddress: MOCK_ADDRESSES.smartAccount,
      });

      (submitApprovalToQueue as any).mockResolvedValue({
        txHash: "0xoffline_reject",
        jobId: "job-reject-1",
      });

      const { result } = renderHook(() => useWorkApproval(), {
        wrapper: createWrapper(),
      });

      const work = createMockWork();
      const draft = createMockWorkApprovalDraft({
        approved: false,
        confidence: Confidence.NONE,
        verificationMethod: VerificationMethod.HUMAN,
        feedback: "Work not meeting standards",
      });

      await act(async () => {
        await result.current.mutateAsync({ draft, work });
      });

      expect(submitApprovalToQueue).toHaveBeenCalledWith(
        expect.objectContaining({
          confidence: Confidence.NONE,
          verificationMethod: VerificationMethod.HUMAN,
          approved: false,
          feedback: "Work not meeting standards",
        }),
        work,
        11155111,
        MOCK_ADDRESSES.smartAccount
      );
      // Offline: processJob should not be called
      expect(queueProcessJob).not.toHaveBeenCalled();
    });

    it("passes confidence through wallet direct submission", async () => {
      (submitApprovalDirectly as any).mockResolvedValue(MOCK_CONFIRMED_APPROVAL_RESULT);

      const { result } = renderHook(() => useWorkApproval(), {
        wrapper: createWrapper(),
      });

      const work = createMockWork();
      const draft = createMockWorkApprovalDraft({
        approved: true,
        confidence: Confidence.LOW,
        verificationMethod: VerificationMethod.HUMAN,
      });

      await act(async () => {
        await result.current.mutateAsync({ draft, work });
      });

      expect(submitApprovalDirectly).toHaveBeenCalledWith(
        expect.objectContaining({
          confidence: Confidence.LOW,
          verificationMethod: VerificationMethod.HUMAN,
        }),
        work.gardenAddress,
        work.gardenerAddress,
        11155111,
        expect.objectContaining({ onLifecycle: expect.any(Function) })
      );
    });

    it("includes reviewNotesCID when provided", async () => {
      mockUseUser.mockReturnValue({
        authMode: "passkey",
        primaryAddress: MOCK_ADDRESSES.smartAccount,
      });

      (submitApprovalToQueue as any).mockResolvedValue({
        txHash: "0xoffline_notes",
        jobId: "job-notes-1",
      });

      queueProcessJob.mockResolvedValue({
        success: true,
        txHash: MOCK_TX_HASH,
        skipped: false,
      });

      const { result } = renderHook(
        () => useWorkApproval({ jobQueue: { processJob: queueProcessJob } }),
        { wrapper: createWrapper() }
      );

      const work = createMockWork();
      const draft = createMockWorkApprovalDraft({
        approved: true,
        confidence: Confidence.MEDIUM,
        verificationMethod: VerificationMethod.HUMAN,
        reviewNotesCID: "bafyReviewNotes123",
      });

      await act(async () => {
        await result.current.mutateAsync({ draft, work });
      });

      expect(submitApprovalToQueue).toHaveBeenCalledWith(
        expect.objectContaining({
          confidence: Confidence.MEDIUM,
          verificationMethod: VerificationMethod.HUMAN,
          reviewNotesCID: "bafyReviewNotes123",
        }),
        work,
        11155111,
        MOCK_ADDRESSES.smartAccount
      );
    });
  });
});
