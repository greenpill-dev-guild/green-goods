import { MAX_RETRIES } from "../../modules/job-queue/queue-policy";
import type { Address } from "../../types/domain";
import { jobQueueDB } from "../../modules/job-queue/db";
import {
  AwaitingWorkConfirmation,
  WorkTransactionReverted,
} from "../../modules/work/work-confirmation";
import { IntlProvider } from "react-intl";
vi.mock("../../modules/job-queue/draft-db", () => ({
  draftDB: { getDraft: vi.fn(), updateDraft: vi.fn() },
}));
/**
 * @vitest-environment happy-dom
 *
 * useWorkMutation Hook Tests
 *
 * Tests for work submission mutation with auth mode branching,
 * online/offline detection, and job queue integration.
 */

import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const workMutationStoreMocks = vi.hoisted(() => ({
  activeDraftId: null as string | null,
  openWorkDashboard: vi.fn(),
  setSubmissionCompleted: vi.fn(),
  ensureWorkSubmissionJourneyId: vi.fn(() => "journey-123"),
}));
const queueProcessJob = vi.fn();
const policyRequest = vi.hoisted(() => vi.fn());
vi.mock("../../hooks/work/useUploadPolicy", () => ({
  useUploadPolicy: (owner: `0x${string}`) => ({
    request: () => policyRequest(owner),
    prompt: null,
  }),
}));
// Mock modules
vi.mock("../../modules/job-queue/default-instance", () => ({
  jobQueue: {
    addJob: async (
      kind: string,
      payload: unknown,
      userAddress: string,
      meta: Record<string, unknown>
    ) =>
      jobQueueDB.addJob({
        kind,
        payload,
        userAddress,
        meta,
        chainId: meta.chainId as number,
      } as Parameters<typeof jobQueueDB.addJob>[0]),
  },
}));

vi.mock("../../modules/work/wallet-submission", () => ({
  submitWorkDirectly: vi.fn(),
}));

vi.mock("../../modules/work/work-submission", () => ({
  submitWorkToQueue: vi.fn(),
}));

vi.mock("../../modules/work/simulate", () => ({
  simulateWorkSubmission: vi.fn(),
}));

vi.mock("../../components/toast", () => ({
  toastService: {
    loading: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    dismiss: vi.fn(),
  },
  workToasts: {
    submitting: vi.fn(),
    savedOffline: vi.fn(),
    success: vi.fn(),
    dismiss: vi.fn(),
  },
  walletProgressToasts: {
    success: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
  },
  showWalletProgress: vi.fn(),
}));

vi.mock("../../stores/useUIStore", () => ({
  useUIStore: vi.fn(() => workMutationStoreMocks.openWorkDashboard),
}));

vi.mock("../../stores/useWorkFlowStore", () => ({
  useWorkFlowStore: {
    getState: vi.fn(() => ({
      activeDraftId: workMutationStoreMocks.activeDraftId,
      setSubmissionCompleted: workMutationStoreMocks.setSubmissionCompleted,
      ensureWorkSubmissionJourneyId: workMutationStoreMocks.ensureWorkSubmissionJourneyId,
    })),
  },
}));

vi.mock("../../config/blockchain", () => ({
  DEFAULT_CHAIN_ID: 11155111,
}));

vi.mock("../../config/default-chain", () => ({
  DEFAULT_CHAIN_ID: 11155111,
}));

vi.mock("../../utils/action/parsers", () => ({
  findActionByUID: vi.fn(() => ({ title: "Test Action" })),
  getActionTitle: vi.fn(() => "Test Action"),
}));

vi.mock("../../utils/debug", () => ({
  DEBUG_ENABLED: false,
  debugLog: vi.fn(),
  debugWarn: vi.fn(),
  debugError: vi.fn(),
}));

vi.mock("../../modules/app/error-tracking", () => ({
  trackContractError: vi.fn(),
  trackUploadError: vi.fn(),
  addBreadcrumb: vi.fn(),
}));

vi.mock("../../modules/app/analytics-events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../modules/app/analytics-events")>()),
  trackWorkSubmissionStarted: vi.fn(),
  trackWorkSubmissionSuccess: vi.fn(),
  trackWorkSubmissionOffline: vi.fn(),
  trackWorkSubmissionFailed: vi.fn(),
  trackWorkWalletRequestStarted: vi.fn(),
  trackWorkWalletRequestExpired: vi.fn(),
  trackWorkWalletRequestFailed: vi.fn(),
}));

// Mock useTransactionSender to avoid wagmi provider dependency
const mockSender = createMockTransactionSender({
  result: { hash: "0xabc123", sponsored: true },
});

vi.mock("../../hooks/blockchain/useTransactionSender", () => ({
  useTransactionSender: vi.fn(() => mockSender),
}));

vi.mock("../../utils/errors/contract-errors", () => ({
  parseContractError: vi.fn((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    if (message.toLowerCase().includes("request expired")) {
      return {
        raw: message,
        name: "WalletRequestExpired",
        message: "Wallet request expired before it was confirmed.",
        action: "Submit again from Review when you're ready.",
        isKnown: true,
        recoverable: true,
        suggestedAction: "retry",
      };
    }
    return {
      raw: message,
      name: "UnknownError",
      message: "Something went wrong",
      isKnown: false,
      recoverable: true,
      suggestedAction: "retry",
    };
  }),
  parseAndFormatError: vi.fn((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    if (message.toLowerCase().includes("request expired")) {
      return {
        title: "Wallet Request Expired",
        message:
          "Wallet request expired before it was confirmed. Submit again from Review when you're ready.",
        parsed: {
          raw: message,
          name: "WalletRequestExpired",
          message: "Wallet request expired before it was confirmed.",
          action: "Submit again from Review when you're ready.",
          isKnown: true,
          recoverable: true,
          suggestedAction: "retry",
        },
      };
    }
    return {
      title: "Error",
      message: "Something went wrong",
      parsed: { isKnown: false, name: "UnknownError", recoverable: true },
    };
  }),
  isNotGardenMemberError: vi.fn(() => false),
  isAlreadyGardenerError: vi.fn(() => false),
  formatErrorForToast: vi.fn(() => ({ title: "Error", message: "Something went wrong" })),
}));

import { toastService, walletProgressToasts, workToasts } from "../../components/toast";
import { worksKeys } from "../../config/query-keys/work";
import { useWorkMutation } from "../../hooks/work/useWorkMutation";
import { setTelemetryAccount } from "../../modules/app/telemetry-context";
import {
  trackWorkSubmissionFailed,
  trackWorkSubmissionOffline,
  trackWorkSubmissionStarted,
  trackWorkSubmissionSuccess,
  trackWorkWalletRequestExpired,
  trackWorkWalletRequestStarted,
} from "../../modules/app/analytics-events";
import { submitWorkDirectly } from "../../modules/work/wallet-submission";
import { WorkSubmissionError } from "../../modules/work/wallet-submission/types";
import { submitWorkToQueue } from "../../modules/work/work-submission";
import { connectivityStore } from "../../stores/connectivity";
import { ConnectionNeededError } from "../../utils/errors/unsent-failures";
import {
  createMockAction,
  createMockFiles,
  createMockWorkDraft,
  MOCK_ADDRESSES as BASE_ADDRESSES,
  MOCK_TX_HASH,
} from "../test-utils/mock-factories";
import { createMockTransactionSender } from "../test-utils/transaction-fakes";
import { mock } from "../test-utils/render-helpers";
import { uploadConsent } from "../test-utils/upload-policy";

const MOCK_ADDRESSES = {
  ...BASE_ADDRESSES,
  user: "0x1111111111111111111111111111111111111111",
  smartAccount: "0x3333333333333333333333333333333333333333",
} as const;

describe("hooks/work/useWorkMutation", () => {
  let queryClient: QueryClient;

  const createWrapper = () => {
    return ({ children }: { children: ReactNode }) =>
      createElement(IntlProvider, {
        locale: "en",
        messages: {},
        children: createElement(QueryClientProvider, { client: queryClient }, children),
      });
  };

  beforeEach(() => {
    workMutationStoreMocks.activeDraftId = null;
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false, networkMode: "always" },
      },
    });
    vi.clearAllMocks();
    policyRequest.mockImplementation(async (owner) => uploadConsent(owner));
    vi.spyOn(jobQueueDB, "addJob");
    workMutationStoreMocks.ensureWorkSubmissionJourneyId.mockReturnValue("journey-123");

    // Default: online
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: true,
      writable: true,
    });
    onlineManager.setOnline(true);
  });

  afterEach(() => {
    queryClient.clear();
  });

  const defaultOptions = {
    authMode: "wallet" as const,
    gardenAddress: MOCK_ADDRESSES.garden,
    actionUID: 1,
    actions: [createMockAction({ id: "1" })],
    userAddress: MOCK_ADDRESSES.user,
  };

  it("checks an already-recorded send intent without requiring new upload consent", async () => {
    const { result } = renderHook(() => useWorkMutation(defaultOptions), {
      wrapper: createWrapper(),
    });
    await act(async () => {
      await result.current.mutateAsync({
        draft: createMockWorkDraft({
          uploadCheckpoint: {
            submittedAt: "2026-11-05T00:00:00.000Z",
            files: {},
            broadcastPending: true,
          },
        }),
        images: [],
      });
    });
    expect(policyRequest).not.toHaveBeenCalled();
    expect(submitWorkDirectly).not.toHaveBeenCalled();
  });
  it("claims and sends nothing while sharing consent waits, then cancels cleanly", async () => {
    const { UploadPolicyCancelledError } = await import("../../modules/work/upload-policy");
    let decline!: (error: Error) => void;
    policyRequest.mockReturnValue(
      new Promise((_resolve, reject) => {
        decline = reject;
      })
    );
    const { result } = renderHook(() => useWorkMutation(defaultOptions), {
      wrapper: createWrapper(),
    });
    const beforeAdmission = vi.fn(async () => true);
    let outcome!: Promise<unknown>;
    act(() => {
      outcome = result.current
        .mutateAsync({ draft: createMockWorkDraft(), images: [], beforeAdmission })
        .catch((error) => error);
    });
    await waitFor(() => expect(policyRequest).toHaveBeenCalledOnce());
    expect(beforeAdmission).not.toHaveBeenCalled();
    expect(jobQueueDB.addJob).not.toHaveBeenCalled();
    expect(submitWorkDirectly).not.toHaveBeenCalled();
    expect(submitWorkToQueue).not.toHaveBeenCalled();
    await act(async () => {
      decline(new UploadPolicyCancelledError());
      await outcome;
    });
    expect(beforeAdmission).not.toHaveBeenCalled();
    expect(jobQueueDB.addJob).not.toHaveBeenCalled();
    expect(submitWorkDirectly).not.toHaveBeenCalled();
  });
  it("tells a Terms accepted after the person left the flow apart from a declined one", async () => {
    let accept!: () => void;
    policyRequest.mockImplementation(
      (owner) =>
        new Promise((resolve) => {
          accept = () => resolve(uploadConsent(owner));
        })
    );
    workMutationStoreMocks.activeDraftId = "original-draft";
    const { result } = renderHook(() => useWorkMutation(defaultOptions), {
      wrapper: createWrapper(),
    });
    let outcome!: Promise<unknown>;
    act(() => {
      outcome = result.current
        .mutateAsync({ draft: createMockWorkDraft(), images: [] })
        .catch((error) => error);
    });
    await waitFor(() => expect(policyRequest).toHaveBeenCalledOnce());
    workMutationStoreMocks.activeDraftId = "different-draft";
    let rejected: unknown;
    await act(async () => {
      accept();
      rejected = await outcome;
    });
    expect(rejected).toMatchObject({ name: "UploadPolicyCancelledError", stage: "flow-left" });
    expect(submitWorkDirectly).not.toHaveBeenCalled();
  });
  it("retries a terminal unsent admin failure with corrected work and a fresh identity", async () => {
    const failure = new WorkSubmissionError("Cannot encode work", "transaction");
    vi.mocked(submitWorkDirectly)
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce(MOCK_TX_HASH);
    const onError = vi.fn();
    const { result } = renderHook(
      () =>
        useWorkMutation({
          ...defaultOptions,
          completeClientFlow: false,
          allowOfflineQueue: false,
          retainSubmission: true,
          onError,
        }),
      { wrapper: createWrapper() }
    );
    await act(async () => {
      await expect(
        result.current.mutateAsync({ draft: createMockWorkDraft(), images: [] })
      ).rejects.toBe(failure);
    });
    expect(result.current.isError).toBe(true);
    expect(onError).toHaveBeenCalledWith(failure);
    const firstId = vi.mocked(submitWorkDirectly).mock.calls[0][6]?.clientWorkId;
    const failed = (await jobQueueDB.getJobs({ userAddress: defaultOptions.userAddress })).find(
      (job) => (job.payload as { clientWorkId?: string }).clientWorkId === firstId
    );
    expect(failed).toMatchObject({ attempts: MAX_RETRIES, lastError: "Cannot encode work" });

    const corrected = createMockWorkDraft({ feedback: "Corrected work details" });
    await act(async () => {
      await result.current.mutateAsync({ draft: corrected, images: [] });
    });
    expect(submitWorkDirectly).toHaveBeenCalledTimes(2);
    expect(vi.mocked(submitWorkDirectly).mock.calls[1][0].feedback).toBe("Corrected work details");
    expect(result.current.lastSubmissionOutcome).toMatchObject({
      kind: "direct",
      txHash: MOCK_TX_HASH,
    });
    expect(result.current.lastSubmissionOutcome?.clientWorkId).not.toBe(firstId);
    expect(await jobQueueDB.getJob(failed!.id)).toMatchObject({ attempts: MAX_RETRIES });
  });

  it.each([
    ["wallet cancellation", Object.assign(new Error("User rejected the request"), { code: 4001 })],
    ["transient network failure", new Error("Network request failed")],
  ])("keeps the admitted identity after a recoverable %s", async (_label, failure) => {
    vi.mocked(submitWorkDirectly)
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce(MOCK_TX_HASH);
    const { result } = renderHook(
      () =>
        useWorkMutation({
          ...defaultOptions,
          completeClientFlow: false,
          allowOfflineQueue: false,
          retainSubmission: true,
        }),
      { wrapper: createWrapper() }
    );
    await act(async () => {
      await expect(
        result.current.mutateAsync({ draft: createMockWorkDraft(), images: [] })
      ).rejects.toBe(failure);
    });
    const firstId = vi.mocked(submitWorkDirectly).mock.calls[0][6]?.clientWorkId;
    await act(async () => {
      await result.current.mutateAsync({ draft: createMockWorkDraft(), images: [] });
    });
    expect(submitWorkDirectly).toHaveBeenCalledTimes(2);
    expect(result.current.lastSubmissionOutcome?.clientWorkId).toBe(firstId);
  });

  it("admits one work when a Submit with no draft is declined and sent again, and new work for the next journey", async () => {
    // The flow chose the garden's only action and nothing else was added, so autosave kept no
    // draft (the active draft is null) and the work has no identity of its own from a draft.
    const declined = Object.assign(new Error("User rejected the request"), { code: 4001 });
    vi.mocked(submitWorkDirectly)
      .mockRejectedValueOnce(declined)
      .mockResolvedValueOnce(MOCK_TX_HASH);
    const { result } = renderHook(() => useWorkMutation(defaultOptions), {
      wrapper: createWrapper(),
    });
    await act(async () => {
      await expect(
        result.current.mutateAsync({ draft: createMockWorkDraft(), images: [] })
      ).rejects.toBe(declined);
    });
    await act(async () => {
      await result.current.mutateAsync({ draft: createMockWorkDraft(), images: [] });
    });

    expect(submitWorkDirectly).toHaveBeenCalledTimes(2);
    const admitted: string[] = await Promise.all(
      vi.mocked(jobQueueDB.addJob).mock.results.map((admission) => admission.value)
    );
    expect(new Set(admitted).size).toBe(1);
    // The second Submit sent the work the queue held, so no copy waits to be sent again.
    expect(await jobQueueDB.getJob(admitted[0])).toBeUndefined();

    // The next journey is new work: it is sent, not answered with the first work's send.
    workMutationStoreMocks.ensureWorkSubmissionJourneyId.mockReturnValue("journey-456");
    vi.mocked(submitWorkDirectly).mockResolvedValueOnce(MOCK_TX_HASH);
    await act(async () => {
      await result.current.mutateAsync({ draft: createMockWorkDraft(), images: [] });
    });
    expect(submitWorkDirectly).toHaveBeenCalledTimes(3);
  });

  it("keeps an ambiguous send intent for reconciliation without sending again", async () => {
    vi.mocked(submitWorkDirectly).mockImplementationOnce(
      async (_draft, _garden, _action, _title, _chain, _images, options) => {
        await options?.onCheckpoint?.({
          submittedAt: new Date().toISOString(),
          files: {},
          broadcastPending: true,
          broadcastPendingAt: new Date().toISOString(),
        });
        throw new Error("Network request failed");
      }
    );
    const { result } = renderHook(
      () =>
        useWorkMutation({
          ...defaultOptions,
          completeClientFlow: false,
          allowOfflineQueue: false,
          retainSubmission: true,
        }),
      { wrapper: createWrapper() }
    );
    await act(async () => {
      await result.current.mutateAsync({ draft: createMockWorkDraft(), images: [] });
    });
    const first = result.current.lastSubmissionOutcome;
    expect(first?.kind).toBe("awaiting-confirmation");
    await act(async () => {
      await result.current.mutateAsync({ draft: createMockWorkDraft(), images: [] });
    });
    expect(result.current.lastSubmissionOutcome).toEqual(first);
    expect(submitWorkDirectly).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["pending receipt", new AwaitingWorkConfirmation(MOCK_TX_HASH)],
    ["unavailable receipt", new Error("Network request failed")],
  ])("keeps the admin identity for an %s and gives Submit Another a new identity", async (_label, failure) => {
    const broadcast = vi.fn();
    vi.mocked(submitWorkDirectly).mockImplementation(
      async (_draft, _garden, _action, _title, _chain, _images, options) => {
        if (!options?.checkpoint?.transactionHash) {
          broadcast();
          await options?.onBroadcast?.(MOCK_TX_HASH);
        }
        throw failure;
      }
    );
    const { result } = renderHook(
      () =>
        useWorkMutation({
          ...defaultOptions,
          completeClientFlow: false,
          allowOfflineQueue: false,
          retainSubmission: true,
        }),
      { wrapper: createWrapper() }
    );
    await act(async () => {
      await result.current.mutateAsync({ draft: createMockWorkDraft(), images: [] });
    });
    const first = result.current.lastSubmissionOutcome;
    expect(first?.kind).toBe("awaiting-confirmation");
    await act(async () => {
      await result.current.mutateAsync({ draft: createMockWorkDraft(), images: [] });
    });
    expect(result.current.lastSubmissionOutcome?.clientWorkId).toBe(first?.clientWorkId);
    expect(broadcast).toHaveBeenCalledTimes(1);
    act(() => result.current.reset());
    expect(result.current.lastSubmissionOutcome).toBeNull();
    await act(async () => {
      await result.current.mutateAsync({ draft: createMockWorkDraft(), images: [] });
    });
    expect(result.current.lastSubmissionOutcome?.clientWorkId).not.toBe(first?.clientWorkId);
    expect(broadcast).toHaveBeenCalledTimes(2);
  });

  it("keeps a recorded admin send awaiting when its check has no confirmed connection, and says so", async () => {
    vi.mocked(submitWorkDirectly).mockImplementationOnce(
      async (_draft, _garden, _action, _title, _chain, _images, options) => {
        await options?.onBroadcast?.(MOCK_TX_HASH);
        throw new AwaitingWorkConfirmation(MOCK_TX_HASH);
      }
    );
    const { result } = renderHook(
      () =>
        useWorkMutation({
          ...defaultOptions,
          completeClientFlow: false,
          allowOfflineQueue: false,
          retainSubmission: true,
        }),
      { wrapper: createWrapper() }
    );
    await act(async () => {
      await result.current.mutateAsync({ draft: createMockWorkDraft(), images: [] });
    });
    expect(result.current.lastSubmissionOutcome?.kind).toBe("awaiting-confirmation");

    vi.mocked(toastService.info).mockClear();
    const confirm = vi.spyOn(connectivityStore, "confirmOnline").mockResolvedValue(false);
    try {
      await act(async () => {
        await result.current.mutateAsync({ draft: createMockWorkDraft(), images: [] });
      });
    } finally {
      confirm.mockRestore();
    }
    expect(result.current.lastSubmissionOutcome).toMatchObject({
      kind: "awaiting-confirmation",
      reason: "connection-unconfirmed",
    });
    expect(toastService.info).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Still confirming…",
        message: "app.work.confirmationUnchecked",
      })
    );
    expect(submitWorkDirectly).toHaveBeenCalledTimes(1);
  });

  it("clears the awaiting outcome when the same submission is confirmed reverted", async () => {
    const failure = new WorkTransactionReverted(MOCK_TX_HASH);
    vi.mocked(submitWorkDirectly)
      .mockImplementationOnce(
        async (_draft, _garden, _action, _title, _chain, _images, options) => {
          await options?.onBroadcast?.(MOCK_TX_HASH);
          throw new AwaitingWorkConfirmation(MOCK_TX_HASH);
        }
      )
      .mockRejectedValueOnce(failure);
    const onError = vi.fn();
    const { result } = renderHook(
      () =>
        useWorkMutation({
          ...defaultOptions,
          completeClientFlow: false,
          allowOfflineQueue: false,
          retainSubmission: true,
          onError,
        }),
      { wrapper: createWrapper() }
    );
    await act(async () => {
      await result.current.mutateAsync({ draft: createMockWorkDraft(), images: [] });
    });
    expect(result.current.lastSubmissionOutcome?.kind).toBe("awaiting-confirmation");
    await act(async () => {
      await expect(
        result.current.mutateAsync({ draft: createMockWorkDraft(), images: [] })
      ).rejects.toBe(failure);
    });
    expect(result.current.isError).toBe(true);
    expect(onError).toHaveBeenCalledWith(failure);
    expect(result.current.lastSubmissionOutcome).toBeNull();
    expect(result.current.getLastSubmissionOutcome()).toBeNull();
    expect(submitWorkDirectly).toHaveBeenCalledTimes(2);
  });

  it("keeps the sent outcome available for linking when the active draft changes", async () => {
    let finish!: (hash: `0x${string}`) => void;
    const pendingSend = new Promise<`0x${string}`>((resolve) => {
      finish = resolve;
    });
    vi.mocked(submitWorkDirectly).mockReturnValueOnce(pendingSend);
    const onSuccess = vi.fn();
    workMutationStoreMocks.activeDraftId = "original-draft";
    const { result } = renderHook(() => useWorkMutation({ ...defaultOptions, onSuccess }), {
      wrapper: createWrapper(),
    });
    let submitting!: Promise<unknown>;
    act(() => {
      submitting = result.current.mutateAsync({ draft: createMockWorkDraft(), images: [] });
    });
    await waitFor(() => expect(submitWorkDirectly).toHaveBeenCalled());
    workMutationStoreMocks.activeDraftId = "different-draft";
    await act(async () => {
      finish("0xsent");
      await submitting;
    });
    expect(result.current.getLastSubmissionOutcome()).toMatchObject({
      kind: "direct",
      txHash: "0xsent",
      clientWorkId: expect.any(String),
    });
    expect(onSuccess).not.toHaveBeenCalled();
    expect(workMutationStoreMocks.setSubmissionCompleted).not.toHaveBeenCalled();
    // The screen moved on, but the Submit still has its ending on record (PRD-1495).
    expect(trackWorkSubmissionSuccess).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ authMode: "wallet", wasOffline: false })
    );
  });

  it("ends a Submit with the action and garden its press was for, after the flow changed action", async () => {
    let finish!: (hash: `0x${string}`) => void;
    vi.mocked(submitWorkDirectly).mockReturnValueOnce(
      new Promise<`0x${string}`>((resolve) => {
        finish = resolve;
      })
    );
    const { result, rerender } = renderHook(
      ({ actionUID }) => useWorkMutation({ ...defaultOptions, actionUID }),
      { initialProps: { actionUID: 1 }, wrapper: createWrapper() }
    );
    let submitting!: Promise<unknown>;
    act(() => {
      submitting = result.current.mutateAsync({ draft: createMockWorkDraft(), images: [] });
    });
    await waitFor(() => expect(submitWorkDirectly).toHaveBeenCalled());
    rerender({ actionUID: 2 });
    await act(async () => {
      finish(MOCK_TX_HASH);
      await submitting;
    });

    // One attempt id joins the start and its ending (PRD-1601); the ending keeps the press's
    // action and garden (PRD-1508).
    const [started] = vi.mocked(trackWorkSubmissionStarted).mock.calls[0]!;
    expect(started).toMatchObject({ actionUID: 1, gardenAddress: MOCK_ADDRESSES.garden });
    expect(trackWorkSubmissionSuccess).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        attemptId: started.attemptId,
        actionUID: 1,
        gardenAddress: MOCK_ADDRESSES.garden,
      })
    );
    expect(started.attemptId).toEqual(expect.any(String));
    // The send's uploads name the same press on their signing requests.
    expect(vi.mocked(submitWorkDirectly).mock.calls[0]?.[6]).toMatchObject({
      attemptId: started.attemptId,
    });
  });

  it("keeps a Submit's success when its record cannot be made", async () => {
    // The record runs inside the mutation's callbacks, where a throw would turn success into failure.
    vi.mocked(trackWorkSubmissionSuccess).mockImplementationOnce(() => {
      throw new Error("record failed");
    });
    mock(submitWorkDirectly).mockResolvedValue(MOCK_TX_HASH);
    const onSuccess = vi.fn();
    const onError = vi.fn();
    const { result } = renderHook(
      () => useWorkMutation({ ...defaultOptions, onSuccess, onError }),
      { wrapper: createWrapper() }
    );

    await act(async () => {
      await result.current.mutateAsync({ draft: createMockWorkDraft(), images: [] });
    });

    expect(trackWorkSubmissionSuccess).toHaveBeenCalledOnce();
    expect(onSuccess).toHaveBeenCalledWith(MOCK_TX_HASH);
    expect(onError).not.toHaveBeenCalled();
  });

  it("still answers a Submit pressed before sign-in placed the account when it fails", async () => {
    let fail!: (error: Error) => void;
    vi.mocked(submitWorkDirectly).mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        fail = reject;
      })
    );
    const onError = vi.fn();
    // Auth is not ready yet, so sign-in has not placed the account the screen already has.
    void setTelemetryAccount(null);
    try {
      const { result } = renderHook(() => useWorkMutation({ ...defaultOptions, onError }), {
        wrapper: createWrapper(),
      });
      let submitting!: Promise<unknown>;
      act(() => {
        submitting = result.current.mutateAsync({ draft: createMockWorkDraft(), images: [] });
      });
      await waitFor(() => expect(submitWorkDirectly).toHaveBeenCalled());
      void setTelemetryAccount(MOCK_ADDRESSES.user);
      await act(async () => {
        const rejected = expect(submitting).rejects.toThrow("execution reverted");
        fail(new Error("execution reverted"));
        await rejected;
      });

      expect(trackWorkSubmissionFailed).toHaveBeenCalledTimes(1);
      expect(onError).toHaveBeenCalledTimes(1);
    } finally {
      void setTelemetryAccount(null);
    }
  });

  it("records nothing and shows nothing when a Submit fails after its account signed out", async () => {
    let fail!: (error: Error) => void;
    vi.mocked(submitWorkDirectly).mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        fail = reject;
      })
    );
    const onError = vi.fn();
    void setTelemetryAccount(MOCK_ADDRESSES.user);
    try {
      const { result } = renderHook(() => useWorkMutation({ ...defaultOptions, onError }), {
        wrapper: createWrapper(),
      });
      let submitting!: Promise<unknown>;
      act(() => {
        submitting = result.current.mutateAsync({ draft: createMockWorkDraft(), images: [] });
      });
      await waitFor(() => expect(submitWorkDirectly).toHaveBeenCalled());
      // The submitting screen still holds the old session; nobody is signed in now.
      void setTelemetryAccount(null);
      await act(async () => {
        const rejected = expect(submitting).rejects.toThrow("execution reverted");
        fail(new Error("execution reverted"));
        await rejected;
      });

      expect(trackWorkSubmissionFailed).not.toHaveBeenCalled();
      expect(onError).not.toHaveBeenCalled();
    } finally {
      void setTelemetryAccount(null);
    }
  });

  it("records nothing and shows nothing when a Submit fails after another account signed in", async () => {
    let fail!: (error: Error) => void;
    vi.mocked(submitWorkDirectly).mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        fail = reject;
      })
    );
    const onError = vi.fn();
    void setTelemetryAccount(MOCK_ADDRESSES.user);
    try {
      const { result } = renderHook(() => useWorkMutation({ ...defaultOptions, onError }), {
        wrapper: createWrapper(),
      });
      let submitting!: Promise<unknown>;
      act(() => {
        submitting = result.current.mutateAsync({ draft: createMockWorkDraft(), images: [] });
      });
      await waitFor(() => expect(submitWorkDirectly).toHaveBeenCalled());
      // The submitting screen still holds the old session; the person signed in is someone else.
      void setTelemetryAccount(MOCK_ADDRESSES.gardener);
      await act(async () => {
        const rejected = expect(submitting).rejects.toThrow("execution reverted");
        fail(new Error("execution reverted"));
        await rejected;
      });

      expect(trackWorkSubmissionFailed).not.toHaveBeenCalled();
      expect(onError).not.toHaveBeenCalled();
      expect(walletProgressToasts.error).not.toHaveBeenCalled();
      expect(toastService.error).not.toHaveBeenCalled();
    } finally {
      void setTelemetryAccount(null);
    }
  });

  it("records a Submit that failed after the person left the flow, without telling them", async () => {
    let fail!: (error: Error) => void;
    vi.mocked(submitWorkDirectly).mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        fail = reject;
      })
    );
    const onError = vi.fn();
    workMutationStoreMocks.activeDraftId = "original-draft";
    const { result } = renderHook(() => useWorkMutation({ ...defaultOptions, onError }), {
      wrapper: createWrapper(),
    });
    let submitting!: Promise<unknown>;
    act(() => {
      submitting = result.current.mutateAsync({ draft: createMockWorkDraft(), images: [] });
    });
    await waitFor(() => expect(submitWorkDirectly).toHaveBeenCalled());
    workMutationStoreMocks.activeDraftId = "different-draft";
    await act(async () => {
      const rejected = expect(submitting).rejects.toThrow("execution reverted");
      fail(new Error("execution reverted"));
      await rejected;
    });

    expect(trackWorkSubmissionFailed).toHaveBeenCalledOnce();
    expect(onError).not.toHaveBeenCalled();
    expect(walletProgressToasts.error).not.toHaveBeenCalled();
    expect(toastService.error).not.toHaveBeenCalled();
  });

  it.each([
    "confirms",
    "reverts",
  ])("does not affect the new account when an earlier wallet request %s", async (outcome) => {
    let finish!: (hash: `0x${string}`) => void;
    let fail!: (error: Error) => void;
    vi.mocked(submitWorkDirectly).mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          finish = resolve;
          fail = reject;
        })
    );
    const onSuccess = vi.fn();
    const onError = vi.fn();
    const { result, rerender } = renderHook(
      ({ address }) =>
        useWorkMutation({ ...defaultOptions, userAddress: address, onSuccess, onError }),
      {
        initialProps: { address: MOCK_ADDRESSES.user as Address },
        wrapper: createWrapper(),
      }
    );
    let pending!: Promise<unknown>;
    act(() => {
      pending = result.current.mutateAsync({ draft: createMockWorkDraft(), images: [] });
    });
    await waitFor(() => expect(submitWorkDirectly).toHaveBeenCalled());
    rerender({ address: MOCK_ADDRESSES.garden });
    await act(async () => {
      if (outcome === "confirms") {
        finish(MOCK_TX_HASH);
        await pending;
      } else {
        const failure = new WorkTransactionReverted(MOCK_TX_HASH);
        const rejected = expect(pending).rejects.toBe(failure);
        fail(failure);
        await rejected;
      }
    });
    expect(workMutationStoreMocks.setSubmissionCompleted).not.toHaveBeenCalled();
    expect(workMutationStoreMocks.openWorkDashboard).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(result.current.getLastSubmissionOutcome()).toBeNull();
  });

  describe("Wallet mode - online", () => {
    it("calls submitWorkDirectly when online", async () => {
      mock(submitWorkDirectly).mockResolvedValue(MOCK_TX_HASH);

      const { result } = renderHook(() => useWorkMutation(defaultOptions), {
        wrapper: createWrapper(),
      });

      const draft = createMockWorkDraft();
      const images = createMockFiles(2);

      await act(async () => {
        await result.current.mutateAsync({ draft, images });
      });

      expect(submitWorkDirectly).toHaveBeenCalledWith(
        expect.objectContaining({ ...draft, uploadConsent: uploadConsent(MOCK_ADDRESSES.user) }),
        MOCK_ADDRESSES.garden,
        1,
        "Test Action",
        11155111,
        images,
        expect.objectContaining({ onProgress: expect.any(Function) })
      );
      expect(submitWorkToQueue).not.toHaveBeenCalled();
    });

    // The network confirming the send is not the wallet being asked (PRD-1552).
    it("does not count the network confirming as a wallet request", async () => {
      mock(submitWorkDirectly).mockImplementation(
        async (_draft, _garden, _actionUID, _actionTitle, _chainId, _images, options) => {
          options?.onProgress?.("confirming", "Confirming…");
          return MOCK_TX_HASH;
        }
      );

      const { result } = renderHook(() => useWorkMutation(defaultOptions), {
        wrapper: createWrapper(),
      });

      await act(async () => {
        await result.current.mutateAsync({
          draft: createMockWorkDraft(),
          images: createMockFiles(2),
        });
      });

      expect(trackWorkWalletRequestStarted).not.toHaveBeenCalled();
    });

    it("tracks when the wallet request starts", async () => {
      mock(submitWorkDirectly).mockImplementation(
        async (_draft, _garden, _actionUID, _actionTitle, _chainId, _images, options) => {
          options?.onProgress?.("wallet", "Confirm in your wallet");
          return MOCK_TX_HASH;
        }
      );

      const { result } = renderHook(() => useWorkMutation(defaultOptions), {
        wrapper: createWrapper(),
      });

      await act(async () => {
        await result.current.mutateAsync({
          draft: createMockWorkDraft(),
          images: createMockFiles(2),
        });
      });

      expect(trackWorkWalletRequestStarted).toHaveBeenCalledWith(
        expect.objectContaining({
          workSubmissionJourneyId: "journey-123",
          authMode: "wallet",
          chainId: 11155111,
          actionUID: 1,
          imageCount: 2,
          submissionPhase: "wallet_request",
        })
      );
    });

    it("exposes wallet progress to reusable hook consumers", async () => {
      const onProgress = vi.fn();
      mock(submitWorkDirectly).mockImplementation(
        async (_draft, _garden, _actionUID, _actionTitle, _chainId, _images, options) => {
          options?.onProgress?.("uploading", "Uploading media...");
          return MOCK_TX_HASH;
        }
      );

      const { result } = renderHook(() => useWorkMutation({ ...defaultOptions, onProgress }), {
        wrapper: createWrapper(),
      });

      await act(async () => {
        await result.current.mutateAsync({
          draft: createMockWorkDraft(),
          images: createMockFiles(1),
        });
      });

      expect(onProgress).toHaveBeenCalledWith("uploading", "Uploading media...");
    });

    it("lets admin-style consumers opt out of client completion side effects", async () => {
      const onSuccess = vi.fn();
      const onSettled = vi.fn();
      mock(submitWorkDirectly).mockResolvedValue(MOCK_TX_HASH);

      const { result } = renderHook(
        () =>
          useWorkMutation({
            ...defaultOptions,
            completeClientFlow: false,
            onSuccess,
            onSettled,
          }),
        { wrapper: createWrapper() }
      );

      await act(async () => {
        await result.current.mutateAsync({
          draft: createMockWorkDraft(),
          images: createMockFiles(1),
        });
      });

      expect(onSuccess).toHaveBeenCalledWith(MOCK_TX_HASH);
      expect(onSettled).toHaveBeenCalled();
      expect(workMutationStoreMocks.setSubmissionCompleted).not.toHaveBeenCalled();
      expect(workMutationStoreMocks.openWorkDashboard).not.toHaveBeenCalled();
    });
  });

  describe("Wallet mode - offline", () => {
    it("queues via submitWorkToQueue when offline", async () => {
      Object.defineProperty(navigator, "onLine", { value: false });
      onlineManager.setOnline(false);

      mock(submitWorkToQueue).mockResolvedValue({
        txHash: "0xoffline_123",
        jobId: "job-123",
        clientWorkId: "work-123",
      });

      const { result } = renderHook(() => useWorkMutation(defaultOptions), {
        wrapper: createWrapper(),
      });

      const draft = createMockWorkDraft();
      const images = createMockFiles(1);

      await act(async () => {
        await result.current.mutateAsync({ draft, images });
      });

      expect(jobQueueDB.addJob).toHaveBeenCalled();
      expect(submitWorkDirectly).not.toHaveBeenCalled();
      expect(workToasts.savedOffline).toHaveBeenCalled();
      // "Saved offline" already explains it; the unstable-connection note is not repeated.
      expect(toastService.info).not.toHaveBeenCalled();
      expect(
        queryClient.getQueryData<{ gardenerAddress: string }[]>(
          worksKeys.merged(MOCK_ADDRESSES.garden, 11155111)
        )?.[0]?.gardenerAddress
      ).toBe(MOCK_ADDRESSES.user);
    });

    it("keeps work queued on an unconfirmed connection and says nothing was sent", async () => {
      // The browser reports online, but the origin has not confirmed the connection.
      const confirm = vi.spyOn(connectivityStore, "confirmOnline").mockResolvedValue(false);
      try {
        const { result } = renderHook(() => useWorkMutation(defaultOptions), {
          wrapper: createWrapper(),
        });

        await act(async () => {
          await result.current.mutateAsync({
            draft: createMockWorkDraft(),
            images: createMockFiles(1),
          });
        });

        expect(jobQueueDB.addJob).toHaveBeenCalled();
        expect(submitWorkDirectly).not.toHaveBeenCalled();
        expect(workToasts.savedOffline).not.toHaveBeenCalled();
        expect(toastService.info).toHaveBeenCalledWith(
          expect.objectContaining({
            title: "app.offline.degraded",
            message: "app.work.queuedConnectionUnconfirmed",
          })
        );
      } finally {
        confirm.mockRestore();
      }
    });

    it("lets admin-style consumers disable offline queue fallback", async () => {
      Object.defineProperty(navigator, "onLine", { value: false });
      onlineManager.setOnline(false);

      const { result } = renderHook(
        () => useWorkMutation({ ...defaultOptions, allowOfflineQueue: false }),
        {
          wrapper: createWrapper(),
        }
      );

      await act(async () => {
        await expect(
          result.current.mutateAsync({
            draft: createMockWorkDraft(),
            images: createMockFiles(1),
          })
        ).rejects.toThrow(ConnectionNeededError);
      });

      expect(submitWorkToQueue).not.toHaveBeenCalled();
      expect(submitWorkDirectly).not.toHaveBeenCalled();
      expect(workToasts.savedOffline).not.toHaveBeenCalled();
    });
  });

  describe("Passkey mode - online", () => {
    it("queues and processes inline when online with smart account", async () => {
      mock(submitWorkToQueue).mockResolvedValue({
        txHash: "0xoffline_abc",
        jobId: "job-abc",
        clientWorkId: "work-abc",
      });

      queueProcessJob.mockResolvedValue({
        success: true,
        txHash: MOCK_TX_HASH,
        skipped: false,
      });

      const { result } = renderHook(
        () =>
          useWorkMutation({
            ...defaultOptions,
            authMode: "passkey",
            userAddress: MOCK_ADDRESSES.smartAccount,
            dependencies: { jobQueue: { processJob: queueProcessJob } },
          }),
        { wrapper: createWrapper() }
      );

      const draft = createMockWorkDraft();
      const images = createMockFiles(1);

      let txHash: string | undefined;
      await act(async () => {
        txHash = await result.current.mutateAsync({ draft, images });
      });

      expect(jobQueueDB.addJob).toHaveBeenCalled();
      // Submit is the person's tap, so the send is explicit.
      expect(queueProcessJob).toHaveBeenCalledWith(expect.any(String), {
        transactionSender: mockSender,
        assertOwnership: expect.any(Function),
        explicit: true,
      });
      expect(txHash).toBe(MOCK_TX_HASH);
    });
  });

  describe("Passkey mode - offline", () => {
    it("queues without processing when offline", async () => {
      Object.defineProperty(navigator, "onLine", { value: false });
      onlineManager.setOnline(false);

      mock(submitWorkToQueue).mockResolvedValue({
        txHash: "0xoffline_xyz",
        jobId: "job-xyz",
        clientWorkId: "work-xyz",
      });

      const { result } = renderHook(
        () =>
          useWorkMutation({
            ...defaultOptions,
            authMode: "passkey",
            userAddress: MOCK_ADDRESSES.smartAccount,
          }),
        { wrapper: createWrapper() }
      );

      const draft = createMockWorkDraft();
      const images = createMockFiles(1);

      let txHash: string | undefined;
      await act(async () => {
        txHash = await result.current.mutateAsync({ draft, images });
      });

      expect(jobQueueDB.addJob).toHaveBeenCalled();
      expect(queueProcessJob).not.toHaveBeenCalled();
      expect(txHash).toMatch(/^0xoffline_/);
    });
  });

  describe("Success handling", () => {
    it("shows success toast for wallet mode", async () => {
      // Mock submitWorkDirectly to call the onProgress callback with "complete"
      mock(submitWorkDirectly).mockImplementation(
        async (_draft, _garden, _actionUID, _actionTitle, _chainId, _images, options) => {
          // Simulate the wallet submission calling onProgress("complete")
          if (options?.onProgress) {
            options.onProgress("complete", "Work submitted successfully!");
          }
          return MOCK_TX_HASH;
        }
      );

      const { result } = renderHook(() => useWorkMutation(defaultOptions), {
        wrapper: createWrapper(),
      });

      await act(async () => {
        await result.current.mutateAsync({
          draft: createMockWorkDraft(),
          images: [],
        });
      });

      // Wallet mode uses walletProgressToasts.success() via onProgress("complete") callback
      await waitFor(() => {
        expect(walletProgressToasts.success).toHaveBeenCalled();
      });
    });

    it("returns offline hash for queued work", async () => {
      Object.defineProperty(navigator, "onLine", { value: false });
      onlineManager.setOnline(false);

      mock(submitWorkToQueue).mockResolvedValue({
        txHash: "0xoffline_queued",
        jobId: "job-q",
        clientWorkId: "work-q",
      });

      const { result } = renderHook(() => useWorkMutation(defaultOptions), {
        wrapper: createWrapper(),
      });

      let txHash: string | undefined;
      await act(async () => {
        txHash = await result.current.mutateAsync({
          draft: createMockWorkDraft(),
          images: [],
        });
      });

      expect(txHash).toMatch(/^0xoffline_/);
      expect(txHash?.startsWith("0xoffline_")).toBe(true);
      // Saved for later is not a success: the queue sends it (PRD-1495).
      expect(trackWorkSubmissionOffline).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ reason: "offline" })
      );
      expect(trackWorkSubmissionSuccess).not.toHaveBeenCalled();
    });
  });

  describe("Error handling", () => {
    it("does not insert optimistic work without a user address", async () => {
      Object.defineProperty(navigator, "onLine", { value: false });
      onlineManager.setOnline(false);
      const { result } = renderHook(
        () => useWorkMutation({ ...defaultOptions, userAddress: null }),
        { wrapper: createWrapper() }
      );

      await act(async () => {
        await expect(
          result.current.mutateAsync({ draft: createMockWorkDraft(), images: [] })
        ).rejects.toThrow("User address is required for work submission");
      });

      expect(
        queryClient.getQueryData(worksKeys.merged(MOCK_ADDRESSES.garden, 11155111))
      ).toBeUndefined();
    });

    it("shows error toast on submission failure", async () => {
      const error = new Error("Submission failed");
      mock(submitWorkDirectly).mockRejectedValue(error);

      const { result } = renderHook(() => useWorkMutation(defaultOptions), {
        wrapper: createWrapper(),
      });

      await act(async () => {
        try {
          await result.current.mutateAsync({
            draft: createMockWorkDraft(),
            images: [],
          });
        } catch {
          // Expected to throw
        }
      });

      // Wait for error state to be set
      await waitFor(() => {
        expect(result.current.isError).toBe(true);
      });
    });

    it("falls back to queue for transient IPFS failures", async () => {
      // Simulate an IPFS upload failure — the error message contains "gateway"/"timeout"
      // which would previously match isNetworkError and silently queue the work.
      const uploadError = new WorkSubmissionError(
        "Transaction timed out - please try again",
        "upload",
        "batch-123",
        new Error("Failed to verify Pinata gateway availability: 504 Gateway Timeout")
      );
      mock(submitWorkDirectly).mockRejectedValue(uploadError);

      const { result } = renderHook(() => useWorkMutation(defaultOptions), {
        wrapper: createWrapper(),
      });

      await act(async () => {
        try {
          await result.current.mutateAsync({
            draft: createMockWorkDraft(),
            images: createMockFiles(1),
          });
        } catch {
          // Expected to throw — upload errors should surface, not silently queue
        }
      });

      expect(jobQueueDB.addJob).toHaveBeenCalledOnce();
      await waitFor(() => expect(result.current.isSuccess).toBe(true));
    });

    it("falls back to queue for transaction-phase network errors", async () => {
      // Simulate a genuine network error during the transaction phase
      const txError = new WorkSubmissionError(
        "Network error - please check your connection",
        "transaction",
        "batch-456",
        new Error("network connection failed")
      );
      mock(submitWorkDirectly).mockRejectedValue(txError);
      mock(submitWorkToQueue).mockResolvedValue({
        txHash: "0xoffline_fallback",
        jobId: "job-fallback",
        clientWorkId: "work-fallback",
      });

      const { result } = renderHook(() => useWorkMutation(defaultOptions), {
        wrapper: createWrapper(),
      });

      let txHash: string | undefined;
      await act(async () => {
        txHash = await result.current.mutateAsync({
          draft: createMockWorkDraft(),
          images: createMockFiles(1),
        });
      });

      // Transaction-phase network errors SHOULD fall back to queue
      expect(jobQueueDB.addJob).toHaveBeenCalled();
      expect(txHash).toMatch(/^0xoffline_/);
    });

    it("does not fall back to queue for transaction errors when disabled", async () => {
      const txError = new WorkSubmissionError(
        "Network error - please check your connection",
        "transaction",
        "batch-no-queue",
        new Error("network connection failed")
      );
      mock(submitWorkDirectly).mockRejectedValue(txError);

      const { result } = renderHook(
        () => useWorkMutation({ ...defaultOptions, allowOfflineQueue: false }),
        {
          wrapper: createWrapper(),
        }
      );

      await act(async () => {
        await expect(
          result.current.mutateAsync({
            draft: createMockWorkDraft(),
            images: createMockFiles(1),
          })
        ).rejects.toThrow("Network error");
      });

      expect(submitWorkToQueue).not.toHaveBeenCalled();
      await waitFor(() => {
        expect(result.current.isError).toBe(true);
      });
    });

    it("reports an expired wallet request and hands the work the queue kept to Your Work", async () => {
      const expiredError = new WorkSubmissionError(
        "Wallet request expired",
        "transaction",
        "batch-expired",
        new Error("request expired")
      );
      mock(submitWorkDirectly).mockRejectedValue(expiredError);

      const { result } = renderHook(() => useWorkMutation(defaultOptions), {
        wrapper: createWrapper(),
      });

      await act(async () => {
        try {
          await result.current.mutateAsync({
            draft: createMockWorkDraft(),
            images: createMockFiles(2),
          });
        } catch {
          // Expected to throw: the send failed, though the queue already holds the work.
        }
      });

      expect(submitWorkToQueue).not.toHaveBeenCalled();
      // Your Work's Pending offers the queued work again, so its draft retires as after a send.
      expect(workMutationStoreMocks.setSubmissionCompleted).toHaveBeenCalledWith(true);
      expect(trackWorkWalletRequestExpired).toHaveBeenCalledWith(
        expect.objectContaining({
          workSubmissionJourneyId: "journey-123",
          authMode: "wallet",
          chainId: 11155111,
          actionUID: 1,
          imageCount: 2,
          submissionPhase: "transaction",
          parsedErrorFamily: "WalletRequestExpired",
        })
      );
      expect(walletProgressToasts.error).toHaveBeenCalledWith(
        expect.stringContaining("Wallet request expired"),
        true
      );
      await waitFor(() => {
        expect(result.current.isError).toBe(true);
      });
    });

    it("keeps admitted work visible to local reads after a transient send failure", async () => {
      // Simulate a transaction-phase network error that triggers queue fallback
      const txError = new WorkSubmissionError(
        "Network error - please check your connection",
        "transaction",
        "batch-789",
        new Error("network timeout")
      );
      mock(submitWorkDirectly).mockRejectedValue(txError);
      mock(submitWorkToQueue).mockResolvedValue({
        txHash: "0xoffline_optimistic",
        jobId: "job-opt",
        clientWorkId: "work-opt",
      });

      const { result } = renderHook(() => useWorkMutation(defaultOptions), {
        wrapper: createWrapper(),
      });

      await act(async () => {
        await result.current.mutateAsync({
          draft: createMockWorkDraft(),
          images: createMockFiles(1),
        });
      });

      const admitted = await jobQueueDB.getJobs({
        userAddress: defaultOptions.userAddress!,
        kind: "work",
        synced: false,
      });
      expect(admitted.length).toBeGreaterThan(0);
      expect(result.current.getLastSubmissionOutcome()?.kind).toBe("queued");
    });
  });
});
