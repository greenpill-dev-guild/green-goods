import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { IntlProvider } from "react-intl";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@green-goods/shared/hooks/app/useOnlineStatus", () => ({ useOnlineStatus: () => true }));

const mockNavigate = vi.fn();
const mockUseGardens = vi.fn();
const mockUseWorks = vi.fn();
const mockUseUser = vi.fn();
const mockCanManageGarden = vi.fn();
const mockIsUserAddress = vi.fn();
const mockUseWorkApprovalActions = vi.fn();
const mockUseWorkDetailController = vi.fn();
const mockUseAttributions = vi.fn();
const mockUseCommitment = vi.fn();
const mockUseWorkDecisions = vi.fn();
const mockWorkViewSectionProps: { current: Record<string, unknown> | null } = { current: null };
const mockUseQueuedWorkActions = vi.fn();
const mockUseWorkUploads = vi.fn();

vi.mock("@green-goods/shared/hooks/app/useNavigateToTop", () => ({
  useNavigateToTop: () => mockNavigate,
}));

vi.mock("@green-goods/shared/hooks/app/useOffline", () => ({
  useOffline: () => ({ isOnline: true, pendingCount: 0, syncStatus: "idle", refetch: vi.fn() }),
}));

vi.mock("@green-goods/shared/hooks/utils/useTimeout", () => ({
  useTimeout: () => ({
    set: (fn: () => void) => fn,
  }),
}));

vi.mock("@green-goods/shared/hooks/auth/useUser", () => ({
  useUser: (...args: unknown[]) => mockUseUser(...args),
}));

vi.mock("@green-goods/shared/hooks/client-ui/work/useWorkDetailController", () => ({
  useWorkDetailController: () => mockUseWorkDetailController(),
}));

vi.mock("@green-goods/shared/hooks/work/useQueuedWorkActions", () => ({
  useQueuedWorkActions: (...args: unknown[]) => mockUseQueuedWorkActions(...args),
}));

vi.mock("@green-goods/shared/hooks/work/useWorkUploads", () => ({
  useWorkUploads: () => mockUseWorkUploads(),
}));

vi.mock("../../views/Home/Garden/WorkUploadFooter", () => ({
  WorkUploadFooter: ({
    onRetry,
    onDiscard,
  }: {
    onRetry: () => void;
    onDiscard: () => Promise<void>;
  }) =>
    createElement(
      "div",
      { "data-testid": "work-upload-footer" },
      createElement("button", { type: "button", onClick: onRetry }, "Upload now"),
      createElement("button", { type: "button", onClick: () => void onDiscard() }, "Discard")
    ),
}));

vi.mock("@green-goods/shared/commitment-pooling", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@green-goods/shared/commitment-pooling")>()),
  useCommitment: (...args: unknown[]) => mockUseCommitment(...args),
  useCommitmentMetadataFor: () => ({ version: 1, title: "Prune the north beds" }),
  useCommitmentWorkDecisions: (...args: unknown[]) => mockUseWorkDecisions(...args),
  useCommitmentWorkAttributionsForWork: (...args: unknown[]) => mockUseAttributions(...args),
  useCommitmentPool: () => ({ pool: null }),
}));

vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-query")>()),
  useQueryClient: () => ({
    invalidateQueries: vi.fn(),
  }),
}));

vi.mock("@/components/Features/Work", () => ({
  WorkViewSkeleton: () => createElement("div", null, "Skeleton"),
}));

vi.mock("@/components/Navigation", () => ({
  TopNav: ({ onBackClick }: { onBackClick?: () => void }) =>
    createElement(
      "button",
      { type: "button", onClick: onBackClick, "data-testid": "work-back" },
      "Back"
    ),
}));

vi.mock("../../views/Home/Garden/WorkViewSection", () => ({
  WorkViewSection: (props: Record<string, unknown>) => {
    mockWorkViewSectionProps.current = props;
    return createElement(
      "div",
      { "data-testid": "work-view-mode" },
      String(props.viewingMode ?? ""),
      props.notice as React.ReactNode,
      props.fulfills as React.ReactNode,
      props.footer as React.ReactNode
    );
  },
}));

import { toastService } from "@green-goods/shared/components/Toast/toast.service";
import { GardenWork } from "../../views/Home/Garden/Work";

describe("Home garden work detail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWorkViewSectionProps.current = null;
    mockUseGardens.mockReturnValue({ data: [], isLoading: false });
    mockUseWorks.mockReturnValue({ works: [] });
    mockUseQueuedWorkActions.mockReturnValue({
      tryAgain: vi.fn(),
      isTryingAgain: false,
      discard: vi.fn(async () => true),
      isDiscarding: false,
    });
    mockUseWorkUploads.mockReturnValue({
      decisionFor: () => undefined,
      preparationOf: vi.fn(() => "working"),
    });
    mockUseAttributions.mockReturnValue({ attributions: [] });
    mockUseCommitment.mockReturnValue({ detail: null });
    mockUseWorkDecisions.mockReturnValue({ byWorkUID: new Map(), readAvailable: true });
    mockUseUser.mockReturnValue({ user: null, smartAccountClient: null });
    mockCanManageGarden.mockReturnValue(false);
    mockIsUserAddress.mockReturnValue(false);
    mockUseWorkApprovalActions.mockReturnValue({
      feedbackMode: null,
      inlineFeedback: "",
      setInlineFeedback: vi.fn(),
      confidence: "NONE",
      setConfidence: vi.fn(),
      optimisticStatus: null,
      effectiveStatus: "pending",
      handleApprovePress: vi.fn(),
      handleRejectPress: vi.fn(),
      handleCancelFeedback: vi.fn(),
      handleSubmitApproval: vi.fn(),
      workApprovalMutation: { mutate: vi.fn(), isPending: false },
    });
    mockUseWorkDetailController.mockReturnValue({
      ...mockUseWorkApprovalActions(),
      actionTitle: null,
      back: () => mockNavigate("/home/garden-1"),
      canViewAttestation: false,
      chainId: 11155111,
      downloadData: vi.fn(),
      downloadMedia: vi.fn(),
      garden: undefined,
      gardenId: "garden-1",
      gardensLoading: false,
      isActionExpired: false,
      isOfflineWork: false,
      isOnline: true,
      isRetrying: false,
      metadataError: null,
      metadataStatus: "idle",
      onChainWorkId: null,
      retry: vi.fn(),
      retryMetadata: vi.fn(),
      share: vi.fn(),
      viewAttestation: vi.fn(),
      viewingMode: "viewer",
      work: undefined,
      workMetadata: null,
    });
  });

  it("gives the gardener's own queued work its upload footer, and leaves after a discard", async () => {
    mockUseUser.mockReturnValue({
      user: { id: "0x2222222222222222222222222222222222222222" },
      smartAccountClient: null,
    });
    const queuedWork = {
      id: "job-1",
      actionUID: "1",
      gardenerAddress: "0x2222222222222222222222222222222222222222",
      status: "offline",
      metadata: JSON.stringify({ submissionState: "blocked", blockedReason: "NotActiveAction" }),
      createdAt: Date.now(),
      media: [],
    };
    mockUseWorkDetailController.mockReturnValue({
      ...mockUseWorkDetailController(),
      isOfflineWork: true,
      viewingMode: "gardener",
      work: queuedWork,
    });

    render(
      createElement(
        MemoryRouter,
        { initialEntries: ["/home/garden-1/work/job-1"] },
        createElement(
          IntlProvider,
          { locale: "en", messages: {} },
          createElement(
            Routes,
            null,
            createElement(Route, {
              path: "/home/:id/work/:workId",
              element: createElement(GardenWork),
            })
          )
        )
      )
    );

    expect(mockUseQueuedWorkActions).toHaveBeenCalledWith("job-1");
    // The notice and the bar tell one story: what preparation is doing for this work.
    expect(mockUseWorkUploads.mock.results.at(-1)?.value.preparationOf).toHaveBeenCalledWith(
      "job-1"
    );
    const { notice, footer } = mockWorkViewSectionProps.current as {
      notice: { props: { preparation: string } };
      footer: { props: { preparation: string } };
    };
    expect([notice.props.preparation, footer.props.preparation]).toEqual(["working", "working"]);
    fireEvent.click(screen.getByRole("button", { name: "Upload now" }));
    expect(mockUseWorkDetailController.mock.results.at(-1)?.value.retry).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/home/garden-1"));
  });

  it("uploads one queued review from its work detail", () => {
    const uploadOne = vi.fn(async () => ({ status: "uploaded", sent: 1, flagged: 0 }));
    mockUseWorkUploads.mockReturnValue({
      decisionFor: () => ({ jobId: "decision-1", status: { state: "ready" } }),
      uploadOne,
      isUploading: false,
    });
    mockUseWorkDetailController.mockReturnValue({
      ...mockUseWorkDetailController(),
      viewingMode: "steward",
      effectiveStatus: "pending",
      work: {
        id: `0x${"a".repeat(64)}`,
        actionUID: "1",
        gardenerAddress: "0x2222222222222222222222222222222222222222",
        status: "pending",
        metadata: "",
        createdAt: Date.now(),
        media: [],
      },
    });

    render(
      createElement(
        MemoryRouter,
        { initialEntries: ["/home/garden-1/work/queued-review"] },
        createElement(
          IntlProvider,
          { locale: "en", messages: {} },
          createElement(
            Routes,
            null,
            createElement(Route, {
              path: "/home/:id/work/:workId",
              element: createElement(GardenWork),
            })
          )
        )
      )
    );

    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("decision-upload-now"));
    expect(uploadOne).toHaveBeenCalledWith("decision-1");
  });

  // Renders a steward's pending work whose decision waits on this device, and returns its button.
  function renderQueuedDecision(state: string, uploads: Record<string, unknown>) {
    mockUseWorkUploads.mockReturnValue({
      isUploading: false,
      pausedForDataSaver: false,
      ...uploads,
      decisionFor: () => ({ jobId: "decision-1", status: { state } }),
    });
    mockUseWorkDetailController.mockReturnValue({
      ...mockUseWorkDetailController(),
      viewingMode: "steward",
      effectiveStatus: "pending",
      work: {
        id: `0x${"a".repeat(64)}`,
        actionUID: "1",
        gardenerAddress: "0x2222222222222222222222222222222222222222",
        status: "pending",
        metadata: "",
        createdAt: Date.now(),
        media: [],
      },
    });
    render(
      createElement(
        MemoryRouter,
        { initialEntries: ["/home/garden-1/work/queued-review"] },
        createElement(
          IntlProvider,
          { locale: "en", messages: {} },
          createElement(
            Routes,
            null,
            createElement(Route, {
              path: "/home/:id/work/:workId",
              element: createElement(GardenWork),
            })
          )
        )
      )
    );
    return screen.getByTestId("decision-upload-now");
  }

  it.each([
    ["sent", false, "app.uploads.sendUnconfirmedTitle", "app.uploads.checkAgain", "checkOne"],
    ["ready", false, "app.uploads.state.waiting", "app.home.work.uploadNow", "uploadOne"],
    ["preparing", false, "app.uploads.state.preparing", "app.uploads.state.preparing", null],
    ["preparing", true, "app.uploads.state.preparing", "app.uploads.prepareNow", "prepareNow"],
    ["failed", false, "app.uploads.notUploadedTitle", "app.common.tryAgain", "retryOne"],
  ] as const)(
    "offers a queued %s decision (Data Saver paused: %s) its own upload action",
    (state, pausedForDataSaver, statusId, labelId, method) => {
      const uploads = {
        pausedForDataSaver,
        checkOne: vi.fn(async () => undefined),
        uploadOne: vi.fn(async () => undefined),
        retryOne: vi.fn(async () => undefined),
        prepareNow: vi.fn(),
      };
      const button = renderQueuedDecision(state, uploads);

      expect(screen.getAllByRole("status").some((node) => node.textContent === statusId)).toBe(
        true
      );
      expect(button).toHaveTextContent(labelId);
      if (method === null) {
        expect(button).toBeDisabled();
        return;
      }
      fireEvent.click(button);
      if (method === "prepareNow") expect(uploads.prepareNow).toHaveBeenCalledOnce();
      else expect(uploads[method]).toHaveBeenCalledWith("decision-1");
    }
  );

  it.each([
    ["failed", "retryOne", true],
    ["ready", "uploadOne", false],
  ] as const)(
    "reports a rejected %s decision upload (%s) with its own toast: %s",
    async (state, method, toasted) => {
      const error = new Error("upload refused");
      const toastError = vi.spyOn(toastService, "error").mockReturnValue("toast-1");
      try {
        const uploads = {
          retryOne: vi.fn(async () => Promise.reject(error)),
          uploadOne: vi.fn(async () => Promise.reject(error)),
        };
        fireEvent.click(renderQueuedDecision(state, uploads));
        await waitFor(() => expect(uploads[method]).toHaveBeenCalledWith("decision-1"));
        await new Promise((resolve) => setTimeout(resolve, 0));

        if (toasted) {
          expect(toastError).toHaveBeenCalledWith({
            title: "app.uploads.failedTitle",
            message: "app.uploads.failedMessage",
            context: "work decision upload",
            error,
          });
        } else {
          // uploadOne reports its own mutation error.
          expect(toastError).not.toHaveBeenCalled();
        }
      } finally {
        toastError.mockRestore();
      }
    }
  );

  it("stays on a queued work whose discard the queue refused", async () => {
    mockUseUser.mockReturnValue({
      user: { id: "0x2222222222222222222222222222222222222222" },
      smartAccountClient: null,
    });
    mockUseQueuedWorkActions.mockReturnValue({
      ...mockUseQueuedWorkActions(),
      discard: vi.fn(async () => false),
    });
    mockUseWorkDetailController.mockReturnValue({
      ...mockUseWorkDetailController(),
      isOfflineWork: true,
      viewingMode: "gardener",
      work: {
        id: "job-1",
        actionUID: "1",
        gardenerAddress: "0x2222222222222222222222222222222222222222",
        status: "offline",
        metadata: JSON.stringify({ submissionState: "retry-required" }),
        createdAt: Date.now(),
        media: [],
      },
    });

    render(
      createElement(
        MemoryRouter,
        { initialEntries: ["/home/garden-1/work/job-1"] },
        createElement(
          IntlProvider,
          { locale: "en", messages: {} },
          createElement(
            Routes,
            null,
            createElement(Route, {
              path: "/home/:id/work/:workId",
              element: createElement(GardenWork),
            })
          )
        )
      )
    );

    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    await waitFor(() =>
      expect(mockUseQueuedWorkActions.mock.results.at(-1)?.value.discard).toHaveBeenCalled()
    );
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("asks for no queued work actions on a work that already reached the chain", () => {
    mockUseWorkDetailController.mockReturnValue({
      ...mockUseWorkDetailController(),
      isOfflineWork: false,
      viewingMode: "gardener",
      work: {
        id: `0x${"ab".repeat(32)}`,
        actionUID: "1",
        gardenerAddress: "0x2222222222222222222222222222222222222222",
        status: "pending",
        createdAt: Date.now(),
        media: [],
      },
    });

    render(
      createElement(
        MemoryRouter,
        { initialEntries: ["/home/garden-1/work/work-1"] },
        createElement(
          IntlProvider,
          { locale: "en", messages: {} },
          createElement(
            Routes,
            null,
            createElement(Route, {
              path: "/home/:id/work/:workId",
              element: createElement(GardenWork),
            })
          )
        )
      )
    );

    expect(mockUseQueuedWorkActions).toHaveBeenCalledWith(undefined);
    expect(screen.queryByTestId("work-upload-footer")).not.toBeInTheDocument();
  });

  it("falls back to the route garden id when back navigation state is missing", () => {
    render(
      createElement(
        MemoryRouter,
        { initialEntries: ["/home/garden-1/work/work-1"] },
        createElement(
          IntlProvider,
          { locale: "en", messages: {} },
          createElement(
            Routes,
            null,
            createElement(Route, {
              path: "/home/:id/work/:workId",
              element: createElement(GardenWork),
            })
          )
        )
      )
    );

    fireEvent.click(screen.getByTestId("work-back"));

    expect(mockNavigate).toHaveBeenCalledWith("/home/garden-1");
  });

  it.each([
    { name: "a failed read", workLoadError: true, says: "Couldn't load this work", retries: true },
    {
      name: "a missing work",
      workLoadError: false,
      says: "Work submission not found.",
      retries: false,
    },
  ])("says what happened to $name, and offers the read again only when it failed", (state) => {
    const retryWorkLoad = vi.fn();
    mockUseWorkDetailController.mockReturnValue({
      ...mockUseWorkDetailController(),
      workLoading: false,
      workLoadError: state.workLoadError,
      retryWorkLoad,
    });
    render(
      createElement(
        MemoryRouter,
        { initialEntries: ["/home/garden-1/work/work-1"] },
        createElement(
          IntlProvider,
          { locale: "en", messages: {} },
          createElement(
            Routes,
            null,
            createElement(Route, {
              path: "/home/:id/work/:workId",
              element: createElement(GardenWork),
            })
          )
        )
      )
    );

    expect(screen.getByRole("heading", { name: state.says })).toBeInTheDocument();
    const retry = screen.queryByRole("button", { name: "Try Again" });
    if (state.retries) {
      fireEvent.click(retry as HTMLElement);
      expect(retryWorkLoad).toHaveBeenCalledOnce();
    } else {
      expect(retry).toBeNull();
    }
  });

  it("does not show approval mode for evaluator-only access", () => {
    mockUseUser.mockReturnValue({
      user: { id: "0x1111111111111111111111111111111111111111" },
      smartAccountClient: null,
    });
    mockUseGardens.mockReturnValue({
      data: [
        {
          id: "garden-1",
          owners: [],
          stewards: [],
          evaluators: ["0x1111111111111111111111111111111111111111"],
        },
      ],
      isLoading: false,
    });
    mockUseWorks.mockReturnValue({
      works: [
        {
          id: "work-1",
          actionUID: "1",
          gardenerAddress: "0x2222222222222222222222222222222222222222",
          status: "pending",
          createdAt: Date.now(),
          media: [],
        },
      ],
    });
    mockCanManageGarden.mockReturnValue(false);
    mockUseWorkDetailController.mockReturnValue({
      ...mockUseWorkDetailController(),
      viewingMode: "viewer",
      work: mockUseWorks().works[0],
    });

    render(
      createElement(
        MemoryRouter,
        { initialEntries: ["/home/garden-1/work/work-1"] },
        createElement(
          IntlProvider,
          { locale: "en", messages: {} },
          createElement(
            Routes,
            null,
            createElement(Route, {
              path: "/home/:id/work/:workId",
              element: createElement(GardenWork),
            })
          )
        )
      )
    );

    expect(screen.getByTestId("work-view-mode")).toHaveTextContent("viewer");
  });

  it("shows approval mode for owner or steward access", () => {
    mockUseUser.mockReturnValue({
      user: { id: "0x3333333333333333333333333333333333333333" },
      smartAccountClient: null,
    });
    mockUseGardens.mockReturnValue({
      data: [
        {
          id: "garden-1",
          owners: [],
          stewards: ["0x3333333333333333333333333333333333333333"],
          evaluators: [],
        },
      ],
      isLoading: false,
    });
    mockUseWorks.mockReturnValue({
      works: [
        {
          id: "work-1",
          actionUID: "1",
          gardenerAddress: "0x2222222222222222222222222222222222222222",
          status: "pending",
          createdAt: Date.now(),
          media: [],
        },
      ],
    });
    mockCanManageGarden.mockReturnValue(true);
    mockUseWorkDetailController.mockReturnValue({
      ...mockUseWorkDetailController(),
      viewingMode: "steward",
      work: mockUseWorks().works[0],
    });

    render(
      createElement(
        MemoryRouter,
        { initialEntries: ["/home/garden-1/work/work-1"] },
        createElement(
          IntlProvider,
          { locale: "en", messages: {} },
          createElement(
            Routes,
            null,
            createElement(Route, {
              path: "/home/:id/work/:workId",
              element: createElement(GardenWork),
            })
          )
        )
      )
    );

    expect(screen.getByTestId("work-view-mode")).toHaveTextContent("steward");
    expect(screen.getByTestId("work-approval-action-bar")).toHaveClass(
      "rounded-t-[var(--radius-lg)]"
    );
  });

  it("tells a garden's only steward that their own pending work needs another steward", () => {
    const steward = "0x3333333333333333333333333333333333333333";
    const renderOwnWork = (garden: { stewards: string[]; owners: string[] } | undefined) => {
      mockUseUser.mockReturnValue({ user: { id: steward }, smartAccountClient: null });
      mockUseWorkDetailController.mockReturnValue({
        ...mockUseWorkDetailController(),
        viewingMode: "steward",
        garden: garden ? { id: "garden-1", evaluators: [], ...garden } : undefined,
        work: {
          id: "0xwork",
          actionUID: "1",
          gardenerAddress: steward,
          status: "pending",
          createdAt: Date.now(),
          media: [],
        },
      });
      return render(
        createElement(
          MemoryRouter,
          { initialEntries: ["/home/garden-1/work/0xwork"] },
          createElement(
            IntlProvider,
            { locale: "en", messages: {}, onError: () => {} },
            createElement(
              Routes,
              null,
              createElement(Route, {
                path: "/home/:id/work/:workId",
                element: createElement(GardenWork),
              })
            )
          )
        )
      );
    };

    // The contract refuses an approval from the work's own submitter, and nobody else here may
    // review, so the page says what to do instead of offering acts the chain would refuse.
    const sole = renderOwnWork({
      stewards: [steward.toUpperCase().replace("0X", "0x")],
      owners: [],
    });
    expect(screen.getByText("app.work.detail.soleReviewer.title")).toBeInTheDocument();
    expect(screen.getByText("app.work.detail.soleReviewer.body")).toBeInTheDocument();
    expect(screen.queryByTestId("work-approval-action-bar")).toBeNull();
    sole.unmount();

    // An owner reviews work too (`isOperator` reads stewards and owners): that reviewer decides it,
    // so the page says so the way the Hub does, still with no acts the chain would refuse
    // (PRD-1617, `SelfAttestation`).
    const withOwner = renderOwnWork({
      stewards: [steward],
      owners: ["0x4444444444444444444444444444444444444444"],
    });
    expect(screen.queryByText("app.work.detail.soleReviewer.title")).toBeNull();
    expect(screen.getByText("app.work.detail.reviewBlocked.selfReviewTitle")).toBeInTheDocument();
    expect(screen.queryByTestId("work-approval-action-bar")).toBeNull();
    withOwner.unmount();
    renderOwnWork({
      stewards: [steward, "0x5555555555555555555555555555555555555555"],
      owners: [steward],
    });
    expect(screen.queryByText("app.work.detail.soleReviewer.title")).toBeNull();
    expect(screen.getByText("app.work.detail.reviewBlocked.selfReviewMessage")).toBeInTheDocument();
    expect(screen.queryByTestId("work-approval-action-bar")).toBeNull();
  });

  it("holds a steward's own work without a notice until its garden says who else reviews", () => {
    const steward = "0x3333333333333333333333333333333333333333";
    mockUseUser.mockReturnValue({ user: { id: steward }, smartAccountClient: null });
    mockUseWorkDetailController.mockReturnValue({
      ...mockUseWorkDetailController(),
      viewingMode: "steward",
      garden: undefined,
      work: {
        id: "0xwork",
        actionUID: "1",
        gardenerAddress: steward,
        status: "pending",
        createdAt: Date.now(),
        media: [],
      },
    });
    render(
      createElement(
        MemoryRouter,
        { initialEntries: ["/home/garden-1/work/0xwork"] },
        createElement(
          IntlProvider,
          { locale: "en", messages: {}, onError: () => {} },
          createElement(
            Routes,
            null,
            createElement(Route, {
              path: "/home/:id/work/:workId",
              element: createElement(GardenWork),
            })
          )
        )
      )
    );
    expect(screen.queryByTestId("work-approval-action-bar")).toBeNull();
    expect(screen.queryByText("app.work.detail.reviewBlocked.selfReviewTitle")).toBeNull();
    expect(screen.queryByText("app.work.detail.soleReviewer.title")).toBeNull();
  });

  it("still offers another steward Approve and Reject on a steward's pending work", () => {
    const submitter = "0x3333333333333333333333333333333333333333";
    mockUseUser.mockReturnValue({
      user: { id: "0x5555555555555555555555555555555555555555" },
      smartAccountClient: null,
    });
    mockUseWorkDetailController.mockReturnValue({
      ...mockUseWorkDetailController(),
      viewingMode: "steward",
      garden: {
        id: "garden-1",
        evaluators: [],
        owners: [],
        stewards: [submitter, "0x5555555555555555555555555555555555555555"],
      },
      work: {
        id: "0xwork",
        actionUID: "1",
        gardenerAddress: submitter,
        status: "pending",
        createdAt: Date.now(),
        media: [],
      },
    });
    render(
      createElement(
        MemoryRouter,
        { initialEntries: ["/home/garden-1/work/0xwork"] },
        createElement(
          IntlProvider,
          { locale: "en", messages: {}, onError: () => {} },
          createElement(
            Routes,
            null,
            createElement(Route, {
              path: "/home/:id/work/:workId",
              element: createElement(GardenWork),
            })
          )
        )
      )
    );
    expect(screen.getByTestId("work-approval-action-bar")).toBeInTheDocument();
    expect(screen.queryByText("app.work.detail.reviewBlocked.selfReviewTitle")).toBeNull();
  });

  it("joins rejection feedback and actions into one reachable surface", () => {
    const setInlineFeedback = vi.fn();
    const handleCancelFeedback = vi.fn();
    mockUseWorkDetailController.mockReturnValue({
      ...mockUseWorkDetailController(),
      feedbackMode: "reject",
      inlineFeedback: "",
      setInlineFeedback,
      handleCancelFeedback,
      viewingMode: "steward",
      work: {
        id: "work-1",
        actionUID: "1",
        gardenerAddress: "0x2222222222222222222222222222222222222222",
        status: "pending",
        createdAt: Date.now(),
        media: [],
      },
    });

    render(
      createElement(
        MemoryRouter,
        { initialEntries: ["/home/garden-1/work/work-1"] },
        createElement(
          IntlProvider,
          { locale: "en", messages: {} },
          createElement(
            Routes,
            null,
            createElement(Route, {
              path: "/home/:id/work/:workId",
              element: createElement(GardenWork),
            })
          )
        )
      )
    );

    const feedbackDrawer = screen.getByTestId("work-feedback-sheet");
    const actionBar = screen.getByTestId("work-approval-action-bar");
    // The drawer renders the shared sheet header (DL-028): title, description, Close.
    const drawerDialog = screen.getByRole("dialog", { name: "Add Feedback" });
    expect(drawerDialog).toBe(feedbackDrawer);
    expect(drawerDialog).toHaveAccessibleDescription("Required when you reject work.");
    expect(
      feedbackDrawer.querySelector('[data-component="SheetHeader"][data-slot="root"]')
    ).toHaveAttribute("data-standalone");
    expect(screen.getByTestId("work-feedback-close")).toHaveAccessibleName("Close");
    const feedback = screen.getByRole("textbox", { name: "Feedback" });
    const cancel = screen.getByRole("button", { name: "Cancel" });

    expect(feedbackDrawer).toHaveClass("rounded-t-[var(--radius-lg)]", "border-b-0");
    expect(actionBar).not.toHaveClass(
      "rounded-t-[var(--radius-lg)]",
      "border-t",
      "shadow-[var(--shadow-float)]"
    );
    expect(screen.getByRole("button", { name: "Submit" })).toBeDisabled();

    feedback.focus();
    expect(feedback).toHaveFocus();
    fireEvent.change(feedback, { target: { value: "Please add a clearer completion photo." } });
    expect(setInlineFeedback).toHaveBeenCalledWith("Please add a clearer completion photo.");

    cancel.focus();
    expect(cancel).toHaveFocus();
    fireEvent.click(cancel);
    expect(handleCancelFeedback).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["awaitingApproval", "Linked · waiting for approval"],
    ["readyToReconcile", "Approved · waiting for a steward to count it"],
    ["needsFreshReview", "Approved again · needs a fresh review"],
    ["counted", "Counted toward this commitment"],
    ["unavailable", "Counting status unavailable"],
  ] as const)(
    "shows the %s state on the Work detail with a way to its commitment",
    (state, label) => {
      mockUseWorks.mockReturnValue({
        works: [
          {
            id: "0x" + "ab".repeat(32),
            actionUID: "1",
            gardenerAddress: "0x2222222222222222222222222222222222222222",
            status: "approved",
            createdAt: Date.now(),
            media: [],
          },
        ],
      });
      mockUseAttributions.mockReturnValue({
        attributions: [
          {
            workUID: "0x" + "ab".repeat(32),
            commitmentId: 9n,
            requirementIndex: 1,
            linked: true,
          },
        ],
      });
      mockUseCommitment.mockReturnValue({
        detail: { commitment: { commitmentId: 9n, unitLabel: "hours", targetUnits: 6n } },
      });
      mockUseWorkDecisions.mockReturnValue({
        byWorkUID: new Map([["0x" + "ab".repeat(32), { state }]]),
        readAvailable: true,
      });
      mockUseWorkDetailController.mockReturnValue({
        ...mockUseWorkDetailController(),
        canViewAttestation: true,
        onChainWorkId: "0x" + "ab".repeat(32),
        work: mockUseWorks().works[0],
      });

      render(
        createElement(
          MemoryRouter,
          { initialEntries: ["/home/garden-1/work/" + "0x" + "ab".repeat(32)] },
          createElement(
            IntlProvider,
            {
              locale: "en",
              messages: {
                "app.work.fulfills.label": "Fulfills",
                "app.work.fulfills.value": "{name} · row {row}",
                "app.commitment.work.awaitingApproval": "Linked · waiting for approval",
                "app.commitment.work.readyToReconcile":
                  "Approved · waiting for a steward to count it",
                "app.commitment.work.needsFreshReview": "Approved again · needs a fresh review",
                "app.commitment.work.counted": "Counted toward this commitment",
                "app.commitment.work.unavailable": "Counting status unavailable",
              },
            },
            createElement(
              Routes,
              null,
              createElement(Route, {
                path: "/home/:id/work/:workId",
                element: createElement(GardenWork),
              })
            )
          )
        )
      );

      // The attribution is read only for a work that is on chain.
      expect(mockUseAttributions).toHaveBeenCalledWith(
        expect.objectContaining({ workUID: "0x" + "ab".repeat(32) })
      );
      const row = screen.getByRole("button", { name: /Prune the north beds · row 2/ });
      expect(row).toHaveTextContent("Fulfills");
      expect(row).toHaveAccessibleDescription(label);
      const status = screen.getByRole("status");
      expect(status).toHaveTextContent(label);
      expect(status.closest("button")).toBeNull();
      fireEvent.click(row);
      expect(mockNavigate).toHaveBeenCalledWith("/home/garden-1/commitments/9");
    }
  );
});
