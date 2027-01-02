import type { PendingProof } from "@green-goods/shared/hooks/app-ui/commitment/usePendingProof";
import type {
  ItemPreparation,
  UploadProgress,
} from "@green-goods/shared/hooks/work/useWorkUploads";
import en from "@green-goods/shared/i18n/en.json";
import type { WorkDashboardReturnState } from "@green-goods/shared/stores/useUIStore";
import type { Work } from "@green-goods/shared/types/domain";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { IntlProvider } from "react-intl";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockNavigate = vi.hoisted(() => vi.fn());
const mockUseMyWorks = vi.fn();
const mockUseMyOnlineWorks = vi.fn();
let mockReviewerGardenIds: string[] = [];
let mockReviewerGardensLoading = false;
let mockProofs: PendingProof[] = [];
let mockDrafts: Array<Record<string, unknown>> = [];
let mockActions: Array<{ id: string; title: string }> = [];
/** The garden the chip on Home has chosen; null before a member has one. */
let mockActiveGarden: { id: string; name: string } | null = null;
let mockUploadOptions: unknown;
/** The gardens each review read asked for: reviewer gardens, and gardens waiting reviews name. */
let mockNeedsReviewReads: string[][] = [];
/** Gardens whose review read fails; a read that asks for one of them fails whole. */
let mockFailedReviewGardens: string[] = [];
/** The member's gardens, which the chip can switch to; a garden the member left is not one. */
let mockMemberGardenIds: string[] = [];
let mockQueueUnreadable = false;
let mockInitialPendingFilter: string | undefined;
let mockReturnState: WorkDashboardReturnState | undefined;
const mockQueueRefresh = vi.fn();
let mockOnPhone = 0;
const mockDiscardWork = vi.fn(async () => true);
let mockIsOnline = true;
const ok = async () => ({ status: "success" });
let mockNeedsReviewState: {
  allWorks: Work[];
  works: Work[];
  decidedHere: Work[];
  ready: boolean;
  isLoading: boolean;
  isFetching: boolean;
  isError: boolean;
  savedAt: number | undefined;
  refetch: ReturnType<typeof vi.fn>;
} = {
  allWorks: [],
  works: [],
  decidedHere: [],
  ready: true,
  isLoading: false,
  isFetching: false,
  isError: false,
  savedAt: undefined,
  refetch: vi.fn(async () => true),
};
let mockWorkApprovalsState = {
  completedApprovals: [] as Array<Record<string, unknown>>,
  isLoading: false,
  hasError: false,
  errorMessage: undefined as string | undefined,
  dataUpdatedAt: 0,
  refetch: vi.fn(ok),
};
let mockMyApprovalsRefetch = vi.fn(ok);
/** Runs the approvals read for real, so its own retries and timing show. */
let mockRunsApprovalsRead = false;
const mockReadApprovals = vi.fn<() => Promise<never>>();
let mockMyApprovalsQueryState: {
  unreadGarden?: string;
  data:
    | Array<{
        workUID: string;
        actionUID: string;
        gardenerAddress: string;
        feedback?: string;
        createdAt: number;
        approved: boolean;
      }>
    | undefined;
  isLoading: boolean;
  isFetching: boolean;
  isError: boolean;
  isSuccess: boolean;
  dataUpdatedAt?: number;
} = {
  data: [],
  isLoading: false,
  isFetching: false,
  isError: false,
  isSuccess: true,
};

function idleUploads() {
  return {
    readyCount: 0,
    preparingCount: 0,
    attentionCount: 0,
    queuedCount: 0,
    pausedForDataSaver: false,
    isPreparing: false,
    isUploading: false,
    waitingDecisionWorkIds: new Set<string>() as ReadonlySet<string>,
    waitingDecisionGardenIds: [] as string[],
    decisionFor: () => undefined,
    statusOf: () => undefined,
    preparationOf: (_jobId: string) => "working" as ItemPreparation,
    uploadProgressOf: (_jobId: string) => undefined as UploadProgress | undefined,
    upload: vi.fn(async () => undefined),
    prepareNow: vi.fn(),
  };
}
let mockUploads = idleUploads();

function work(overrides: Partial<Work> & { id: string }): Work {
  return {
    title: overrides.id,
    actionUID: 1,
    gardenerAddress: "0xdef",
    gardenAddress: "0x00000000000000000000000000000000000000a1",
    feedback: "",
    metadata: "",
    media: [],
    createdAt: 1_700_000_100,
    status: "pending",
    ...overrides,
  } as Work;
}

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock("@green-goods/shared/utils/blockchain/address", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@green-goods/shared/utils/blockchain/address")>()),
  compareAddresses: (left?: string, right?: string) =>
    Boolean(left && right && left.toLowerCase() === right.toLowerCase()),
  isUserAddress: (address?: string, activeAddress?: string) =>
    Boolean(address && activeAddress && address.toLowerCase() === activeAddress.toLowerCase()),
}));

vi.mock("@green-goods/shared/config/query-keys/constants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@green-goods/shared/config/query-keys/constants")>()),
  STALE_TIME_MEDIUM: 30_000,
}));

vi.mock("@green-goods/shared/hooks/work/useAggregatedApprovals", async (load) => {
  const actual =
    await load<typeof import("@green-goods/shared/hooks/work/useAggregatedApprovals")>();
  return {
    useGardenApprovals: (...args: Parameters<typeof actual.useGardenApprovals>) =>
      mockRunsApprovalsRead
        ? actual.useGardenApprovals(...args)
        : {
            ...mockMyApprovalsQueryState,
            isRead: (garden: string) =>
              mockMyApprovalsQueryState.data !== undefined &&
              garden !== mockMyApprovalsQueryState.unreadGarden,
            refetch: mockMyApprovalsRefetch,
          },
  };
});

vi.mock("@green-goods/shared/utils/time", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@green-goods/shared/utils/time")>()),
  filterByTimeRange: (items: unknown[]) => items,
}));

vi.mock("@green-goods/shared/modules/app/logger", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@green-goods/shared/modules/app/logger")>();
  return { ...actual, logger: { ...actual.logger, error: vi.fn() } };
});

vi.mock("@green-goods/shared/config/query-keys/registry", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@green-goods/shared/config/query-keys/registry")>();
  return {
    ...actual,
    queryKeys: {
      ...actual.queryKeys,
      approvals: {
        ...actual.queryKeys.approvals,
        byMyWorkGardens: (...args: unknown[]) => ["approvals", "mine", ...args],
      },
    },
  };
});

vi.mock("@green-goods/shared/components/Spinner", () => ({
  Spinner: ({ label }: { label?: string }) => createElement("div", { role: "status" }, label),
}));

vi.mock("@green-goods/shared/components/Toast/toast.service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@green-goods/shared/components/Toast/toast.service")>();
  return { ...actual, toastService: { ...actual.toastService, error: vi.fn() } };
});

vi.mock("@green-goods/shared/hooks/work/useDrafts", () => ({
  useDrafts: () => ({ drafts: mockDrafts, deleteDraft: vi.fn(), isDeleting: false }),
  useDraftThumbnail: () => ({ ref: { current: null }, url: null }),
}));

// The scope rule is proven in Shared; here the active garden's own items show, and so do items
// in a garden the member left, while another of the member's gardens waits for the chip.
vi.mock("@green-goods/shared/hooks/garden/useActiveGarden", () => ({
  useActiveGarden: () => ({
    garden: mockActiveGarden,
    inScope: (gardens: readonly (string | null | undefined)[]) =>
      !mockActiveGarden ||
      gardens.some((garden) => garden?.toLowerCase() === mockActiveGarden?.id) ||
      !gardens.some((garden) => garden && mockMemberGardenIds.includes(garden.toLowerCase())),
  }),
}));

vi.mock("@green-goods/shared/hooks/app-ui/commitment/usePendingProof", () => ({
  usePendingProof: () => ({ items: mockProofs, isUnavailable: mockQueueUnreadable }),
  discardPendingProof: vi.fn(async () => true),
}));

vi.mock("@green-goods/shared/hooks/commitment-pooling/useCommitmentJobs", () => ({
  useCommitmentJobs: () => ({ sendsFromTap: false }),
}));

vi.mock("@green-goods/shared/hooks/commitment-pooling/useCommitmentQueueState", () => ({
  useCommitmentQueueState: () => ({
    linkedWorkIds: new Set<string>(),
    failedLinkWorkIds: new Set<string>(),
    refresh: mockQueueRefresh,
  }),
}));

vi.mock("@green-goods/shared/hooks/commitment-pooling/useCommitmentPooling", () => ({
  useLinkedWorkUIDs: () => ({ linked: new Set<string>() }),
}));

vi.mock("@green-goods/shared/hooks/blockchain/useBaseLists", () => ({
  useActions: () => ({ data: mockActions }),
}));

vi.mock("@green-goods/shared/hooks/work/useYourWorkCount", () => ({
  useYourWorkCount: () => ({ count: mockOnPhone }),
}));

vi.mock("@green-goods/shared/hooks/auth/usePrimaryAddress", () => ({
  usePrimaryAddress: () => "0xabc",
}));

vi.mock("@green-goods/shared/hooks/work/useQueuedWorkActions", () => ({
  useQueuedWorkActions: () => ({ discard: mockDiscardWork, isDiscarding: false }),
}));

vi.mock("@green-goods/shared/hooks/utils/useFocusTrap", () => ({
  useFocusTrap: vi.fn(),
}));

vi.mock("@green-goods/shared/hooks/work/useMyWorks", () => ({
  useMyWorks: (...args: unknown[]) => mockUseMyWorks(...args),
}));

vi.mock("@green-goods/shared/hooks/work/useReviewerGardenIds", () => ({
  useReviewerGardenIds: () => ({
    reviewerGardenIds: mockReviewerGardenIds,
    isLoading: mockReviewerGardensLoading,
  }),
}));

// A garden's read lists only that garden's works.
vi.mock("@green-goods/shared/hooks/work/useNeedsReview", () => ({
  useNeedsReview: (gardenIds: string[]) => {
    mockNeedsReviewReads.push(gardenIds);
    const read = new Set(gardenIds.map((garden) => garden.toLowerCase()));
    const inRead = (item: Work) => read.has(item.gardenAddress.toLowerCase());
    return {
      ...mockNeedsReviewState,
      isError: mockNeedsReviewState.isError || mockFailedReviewGardens.some((g) => read.has(g)),
      allWorks: mockNeedsReviewState.allWorks.filter(inRead),
      works: mockNeedsReviewState.works.filter(inRead),
      decidedHere: mockNeedsReviewState.decidedHere.filter(inRead),
    };
  },
}));

vi.mock("@green-goods/shared/hooks/app/useOnlineStatus", () => ({
  useOnlineStatus: () => mockIsOnline,
}));

vi.mock("@green-goods/shared/hooks/utils/useTimeout", () => ({
  useTimeout: () => ({ set: vi.fn((fn: () => void) => fn()), clear: vi.fn() }),
}));

const mockRegisterOpenSheet = vi.fn(() => () => undefined);

vi.mock("@green-goods/shared/stores/useUIStore", () => ({
  useUIStore: (
    selector: (s: {
      dashboardNavigationId: string;
      workDashboardReturnState?: WorkDashboardReturnState;
      workDashboardInitialTab?: string;
      workDashboardInitialPendingFilter?: string;
      rememberWorkDashboard: () => void;
      registerOpenSheet: () => () => void;
    }) => unknown
  ) =>
    selector({
      dashboardNavigationId: "dashboard-session",
      workDashboardReturnState: mockReturnState,
      workDashboardInitialTab: mockReturnState?.tab,
      workDashboardInitialPendingFilter: mockInitialPendingFilter,
      rememberWorkDashboard: vi.fn(),
      registerOpenSheet: mockRegisterOpenSheet,
    }),
}));

vi.mock("@green-goods/shared/hooks/auth/useUser", () => ({
  useUser: () => ({ user: { id: "0xabc" } }),
}));

vi.mock("@green-goods/shared/hooks/work/useWorkApprovals", () => ({
  useWorkApprovals: () => mockWorkApprovalsState,
}));

vi.mock("@green-goods/shared/hooks/work/useWorkUploads", () => ({
  useWorkUploads: (options: unknown) => {
    mockUploadOptions = options;
    return mockUploads;
  },
}));

vi.mock("@tanstack/react-query", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-query")>();
  return {
    ...actual,
    useQuery: (options: Parameters<typeof actual.useQuery>[0]) =>
      mockRunsApprovalsRead
        ? actual.useQuery({ ...options, queryFn: mockReadApprovals })
        : { ...mockMyApprovalsQueryState, refetch: mockMyApprovalsRefetch },
    useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  };
});

vi.mock("../../components/Cards", () => ({
  // Which drafts are listed is the subject here; the card's own anatomy has its own tests.
  DraftCard: ({ actionTitle, onResume }: { actionTitle?: string; onResume: () => void }) =>
    createElement("button", { type: "button", onClick: onResume }, actionTitle ?? "Untitled"),
  MinimalWorkCard: ({
    work,
    onClick,
    presentation,
  }: {
    work: { title: string; feedback?: string };
    onClick: () => void;
    presentation?: { statusLabel?: string; contextLabel?: string; supportingText?: string };
  }) =>
    createElement(
      "button",
      { type: "button", onClick },
      createElement("span", null, work.title),
      work.feedback ? createElement("span", null, work.feedback) : null,
      presentation?.statusLabel && createElement("span", null, presentation.statusLabel),
      presentation?.contextLabel && createElement("span", null, presentation.contextLabel),
      presentation?.supportingText && createElement("span", null, presentation.supportingText)
    ),
}));

import { toastService } from "@green-goods/shared/components/Toast/toast.service";
import { queryClient } from "@green-goods/shared/config/react-query";

import { WorkDashboard } from "../../views/Home/WorkDashboard";

function renderDashboard(onClose = vi.fn()) {
  const view = render(
    createElement(
      MemoryRouter,
      { initialEntries: ["/home"] },
      createElement(
        IntlProvider,
        { locale: "en", messages: en },
        createElement(
          QueryClientProvider,
          { client: queryClient },
          createElement(WorkDashboard, { onClose })
        )
      )
    )
  );
  return { ...view, onClose };
}

describe("WorkDashboard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockReviewerGardenIds = [];
    mockReviewerGardensLoading = false;
    mockNeedsReviewReads = [];
    mockFailedReviewGardens = [];
    mockMemberGardenIds = [
      "0x00000000000000000000000000000000000000a1",
      "0x00000000000000000000000000000000000000b2",
    ];
    mockProofs = [];
    mockDrafts = [];
    mockActions = [];
    mockActiveGarden = null;
    mockUploadOptions = undefined;
    mockQueueUnreadable = false;
    mockInitialPendingFilter = undefined;
    mockReturnState = undefined;
    mockOnPhone = 0;
    mockIsOnline = true;
    mockUploads = idleUploads();
    mockNeedsReviewState = {
      allWorks: [],
      works: [],
      decidedHere: [],
      ready: true,
      isLoading: false,
      isFetching: false,
      isError: false,
      savedAt: undefined,
      refetch: vi.fn(async () => true),
    };
    mockWorkApprovalsState = {
      completedApprovals: [],
      isLoading: false,
      hasError: false,
      errorMessage: undefined,
      dataUpdatedAt: 0,
      refetch: vi.fn(ok),
    };
    mockMyApprovalsRefetch = vi.fn(ok);
    mockRunsApprovalsRead = false;
    mockReadApprovals.mockReset();
    mockMyApprovalsQueryState = {
      data: [],
      isLoading: false,
      isFetching: false,
      isError: false,
      isSuccess: true,
    };
    mockUseMyWorks.mockReturnValue({
      data: [
        work({
          id: "job-1",
          title: "Queued tree planting",
          gardenerAddress: "0xabc",
          createdAt: 1_700_000_000,
          status: "syncing",
        }),
      ],
      isLoading: false,
      isFetching: false,
      isError: false,
      refetch: vi.fn(ok),
    });
    mockUseMyOnlineWorks.mockReturnValue({
      data: [],
      isLoading: false,
      isFetching: false,
      isError: false,
      refetch: vi.fn(),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    queryClient.clear();
    document.getElementById("app-scroll")?.remove();
    document.documentElement.classList.remove("modal-open");
  });

  it("opens on Pending and shows offline-included submitted work after submission", () => {
    renderDashboard();

    // Drafts fold into Pending (D3).
    expect(screen.queryByTestId("tab-drafts")).not.toBeInTheDocument();
    expect(screen.getByTestId("tab-pending")).toBeInTheDocument();
    expect(screen.getByTestId("tab-completed")).toBeInTheDocument();
    expect(screen.queryByTestId("tab-recent")).not.toBeInTheDocument();
    // The dashboard rides the shared bottom sheet and its header names the dialog (DL-028).
    expect(screen.getByTestId("app-sheet")).toHaveAttribute("data-component", "PwaSheet");
    expect(screen.getByRole("dialog", { name: "Your Work" })).toBeInTheDocument();
    expect(screen.getByText("Queued tree planting")).toBeInTheDocument();
    expect(mockUseMyWorks).toHaveBeenCalledWith({ includeOffline: true });
    expect(mockUseMyOnlineWorks).not.toHaveBeenCalled();
  });

  describe("older work of the member's own", () => {
    const loadOlder = vi.fn(async () => true);
    const showOlder = () => screen.queryByRole("button", { name: "Show older work" });
    const withOlder = (data: Work[]) =>
      mockUseMyWorks.mockReturnValue({
        data,
        isLoading: false,
        isError: false,
        refetch: vi.fn(ok),
        hasOlder: true,
        isLoadingOlder: false,
        loadOlder,
      });
    const sent = () => work({ id: "0xsent", title: "Sent work", gardenerAddress: "0xabc" });

    it.each([
      true,
      false,
    ])("shows an older garden's approvals error with earlier results: %s", async (earlier) => {
      const gardenAddress = "0x00000000000000000000000000000000000000a2";
      const unknown = work({
        id: "0xlast",
        title: "Last garden",
        gardenerAddress: "0xabc",
        gardenAddress,
      });
      mockUseMyWorks.mockReturnValue({
        data: earlier ? [sent(), unknown] : [unknown],
        isLoading: false,
        isError: false,
        refetch: vi.fn(ok),
        hasOlder: false,
      });
      mockMyApprovalsQueryState = {
        ...mockMyApprovalsQueryState,
        data: [],
        isError: true,
        isSuccess: false,
        unreadGarden: gardenAddress,
      };
      renderDashboard();
      expect(screen.queryByText("Last garden")).not.toBeInTheDocument();
      expect(showOlder()).not.toBeInTheDocument();
      if (earlier) {
        expect(screen.getByText("Sent work")).toBeInTheDocument();
        expect(screen.getByText("Couldn't refresh. Try again.")).toBeInTheDocument();
      } else {
        expect(screen.getByText("Unable to load work")).toBeInTheDocument();
      }
      fireEvent.click(screen.getByRole("button", { name: earlier ? "Refresh" : "Retry" }));
      await waitFor(() => expect(mockMyApprovalsRefetch).toHaveBeenCalledOnce());
    });

    it("is offered under Pending's sent work and read on request", async () => {
      withOlder([sent()]);
      renderDashboard();
      expect(screen.getByText("Sent work")).toBeInTheDocument();
      fireEvent.click(showOlder()!);
      await waitFor(() => expect(loadOlder).toHaveBeenCalledTimes(1));
      expect(toastService.error).not.toHaveBeenCalled();
    });

    it("is offered where the page read left nothing pending, and says when it fails", async () => {
      withOlder([]);
      loadOlder.mockResolvedValueOnce(false);
      renderDashboard();
      fireEvent.click(showOlder()!);
      await waitFor(() => expect(toastService.error).toHaveBeenCalledTimes(1));
    });

    it("is not offered offline, for work still on the phone, or for reviews you gave", () => {
      withOlder([sent()]);
      mockIsOnline = false;
      const offline = renderDashboard();
      expect(showOlder()).toBeNull();
      offline.unmount();

      mockIsOnline = true;
      mockInitialPendingFilter = "upload";
      renderDashboard();
      expect(showOlder()).toBeNull();
      fireEvent.click(screen.getByTestId("tab-completed"));
      expect(showOlder()).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText("Completed work filter"), {
        target: { value: "reviewedByYou" },
      });
      expect(showOlder()).toBeNull();
    });
  });

  it("names the active garden and lists only its work, the rest waiting until the chip switches", () => {
    const here = "0x00000000000000000000000000000000000000a1";
    const there = "0x00000000000000000000000000000000000000b2";
    const proof = (id: string, title: string, savedGarden: string): PendingProof => ({
      id,
      source: "queued",
      commitmentId: 7n,
      garden: savedGarden as `0x${string}`,
      savedGarden: savedGarden as `0x${string}`,
      commitment: null,
      title,
      savedAt: Date.now(),
      contents: { photos: 1, videos: 0, documents: 0, voiceNotes: 0, links: 0, words: false },
      waitingReason: null,
      failed: false,
      sending: false,
      discardable: true,
      firstPhoto: null,
    });
    const draft = (id: string, actionUID: number, gardenAddress: string) => ({
      id,
      actionUID,
      gardenAddress,
      images: [],
      thumbnailUrl: null,
      currentStep: "media",
      firstIncompleteStep: "media",
      updatedAt: Date.now(),
    });
    mockActions = [
      { id: "42161-11", title: "Compost Turn" },
      { id: "42161-12", title: "Seed Swap" },
    ];
    mockReviewerGardenIds = [here, there];
    mockNeedsReviewState = {
      ...mockNeedsReviewState,
      works: [
        work({ id: "0xreview-here", title: "Review here", gardenAddress: here }),
        work({ id: "0xreview-there", title: "Review there", gardenAddress: there }),
      ],
    };
    mockUseMyWorks.mockReturnValue({
      data: [
        work({ id: "job-here", title: "Queued here", gardenerAddress: "0xabc", status: "syncing" }),
        work({
          id: "job-there",
          title: "Queued there",
          gardenerAddress: "0xabc",
          gardenAddress: there,
          status: "syncing",
        }),
      ],
      isLoading: false,
      isError: false,
      refetch: vi.fn(ok),
    });
    mockDrafts = [draft("draft-here", 11, here), draft("draft-there", 12, there)];
    mockProofs = [
      proof("proof-here", "Proof here", here),
      proof("proof-there", "Proof there", there),
    ];
    const items = {
      [here]: ["Queued here", "Compost Turn", "Proof here"],
      [there]: ["Queued there", "Seed Swap", "Proof there"],
    };
    const sheet = () => screen.getByRole("dialog", { name: "Your Work" });

    mockActiveGarden = { id: here, name: "TAS HUB" };
    const first = renderDashboard();

    // The garden line takes the description's place under the title.
    expect(sheet()).toHaveAccessibleDescription("In TAS HUB");
    for (const title of items[here]) expect(screen.getByText(title)).toBeInTheDocument();
    for (const title of items[there]) expect(screen.queryByText(title)).not.toBeInTheDocument();
    // Upload all sends what this list shows, never another garden's work.
    const { inScope } = mockUploadOptions as { inScope: (gardens: string[]) => boolean };
    expect(inScope([here])).toBe(true);
    expect(inScope([there])).toBe(false);
    // Reviews are read for this garden only, so another garden's slow read never holds the list.
    expect(mockNeedsReviewReads).toContainEqual([here]);
    expect(mockNeedsReviewReads.flat()).not.toContain(there);
    fireEvent.click(screen.getByTestId("tab-toReview"));
    expect(screen.getByText("Review here")).toBeInTheDocument();
    expect(screen.queryByText("Review there")).not.toBeInTheDocument();
    first.unmount();

    // Nothing was lost: switching the chip lists the other garden's.
    mockActiveGarden = { id: there, name: "Vida Verde" };
    mockNeedsReviewReads = [];
    renderDashboard();

    expect(sheet()).toHaveAccessibleDescription("In Vida Verde");
    expect(mockNeedsReviewReads).toContainEqual([there]);
    expect(mockNeedsReviewReads.flat()).not.toContain(here);
    for (const title of items[there]) expect(screen.getByText(title)).toBeInTheDocument();
    for (const title of items[here]) expect(screen.queryByText(title)).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("tab-toReview"));
    expect(screen.getByText("Review there")).toBeInTheDocument();
    expect(screen.queryByText("Review here")).not.toBeInTheDocument();
  });

  it("keeps queued submissions visible when review-side queries fail", () => {
    mockNeedsReviewState = { ...mockNeedsReviewState, isError: true, ready: false };
    mockWorkApprovalsState = {
      ...mockWorkApprovalsState,
      hasError: true,
      errorMessage: "Approvals unavailable",
    };

    renderDashboard();

    expect(screen.getByText("Queued tree planting")).toBeInTheDocument();
    expect(screen.queryByText("Error loading data. Please try again.")).not.toBeInTheDocument();
  });

  it("keeps queued submissions visible while review-side queries are loading", () => {
    mockNeedsReviewState = { ...mockNeedsReviewState, isLoading: true, isFetching: true };
    mockWorkApprovalsState = { ...mockWorkApprovalsState, isLoading: true };

    renderDashboard();

    expect(screen.getByText("Queued tree planting")).toBeInTheDocument();
    expect(screen.queryByText("Loading your work...")).not.toBeInTheDocument();
  });

  describe("To Review (DL-149)", () => {
    const garden = "0x00000000000000000000000000000000000000a1";
    const waiting = () => [
      work({ id: "0xwaiting", title: "Waiting planting" }),
      work({ id: "0xwaiting2", title: "Waiting mulching" }),
    ];
    const nothingOfMine = () =>
      mockUseMyWorks.mockReturnValue({
        data: [],
        isLoading: false,
        isError: false,
        refetch: vi.fn(ok),
      });
    const toReview = () => screen.getByTestId("tab-toReview");

    it("moves the review queue out of Pending, counted on its own tab beside the member's own", () => {
      mockReviewerGardenIds = [garden];
      mockOnPhone = 3;
      mockNeedsReviewState = {
        ...mockNeedsReviewState,
        works: waiting(),
        decidedHere: [
          work({ id: "0xdecided", title: "Just approved planting", status: "approved" }),
        ],
      };

      renderDashboard();

      // Pending holds the member's own: its count is the Home badge's, and no row is the queue's.
      expect(screen.getByTestId("tab-pending")).toHaveTextContent("3");
      expect(screen.getByText("Queued tree planting")).toBeInTheDocument();
      expect(screen.queryByText("Waiting planting")).not.toBeInTheDocument();
      expect(screen.getByText("1 item")).toBeInTheDocument();
      const filter = screen.getByRole("combobox", { name: "Pending work filter" });
      expect(filter).not.toHaveTextContent("Needs review");

      expect(toReview()).toHaveTextContent("2");
      fireEvent.click(toReview());
      expect(screen.getByText("2 to review")).toHaveAttribute("role", "status");
      const row = screen.getByText("Waiting planting").closest("[data-component='PendingCard']");
      if (!(row instanceof HTMLElement)) throw new Error("The work to review has no row");
      expect(within(row).getByText("To review")).toBeInTheDocument();
      expect(screen.getByText("Waiting mulching")).toBeInTheDocument();
      expect(screen.queryByText("Queued tree planting")).not.toBeInTheDocument();

      // A review made here files under Completed, as it did from Pending.
      expect(screen.queryByText("Just approved planting")).not.toBeInTheDocument();
      fireEvent.click(screen.getByTestId("tab-completed"));
      expect(screen.getByText("Just approved planting")).toBeInTheDocument();
    });

    it("shows only to someone who may review here, and a return to it gives way once that is known", () => {
      mockInitialPendingFilter = "all";
      mockReturnState = {
        tab: "toReview",
        pendingFilter: "all",
        completedFilter: "all",
        timeFilter: "month",
        scrollTop: 0,
      };
      mockReviewerGardensLoading = true;
      const view = renderDashboard();
      // Still read: it holds its place rather than dropping a steward back to Pending.
      expect(toReview()).toHaveAttribute("aria-current", "true");
      expect(screen.getByText("Loading your work...")).toBeInTheDocument();

      mockReviewerGardensLoading = false;
      view.rerender(
        createElement(
          MemoryRouter,
          { initialEntries: ["/home"] },
          createElement(
            IntlProvider,
            { locale: "en", messages: en },
            createElement(WorkDashboard, { onClose: view.onClose })
          )
        )
      );
      expect(screen.queryByTestId("tab-toReview")).not.toBeInTheDocument();
      expect(screen.getByTestId("tab-pending")).toHaveAttribute("aria-current", "true");
      expect(screen.getByText("Queued tree planting")).toBeInTheDocument();
    });

    it("stays with nothing waiting, with no count and its own empty state", () => {
      mockReviewerGardenIds = [garden];

      renderDashboard();

      expect(toReview()).toHaveTextContent(/^To Review$/);
      fireEvent.click(toReview());
      expect(screen.getByText("Nothing to review")).toBeInTheDocument();
      expect(screen.getByText("Work waiting for your review shows up here.")).toBeInTheDocument();
    });

    it("names no count while older work may wait beyond the rows read, as Home's duty row does", () => {
      mockReviewerGardenIds = [garden];
      mockNeedsReviewState = { ...mockNeedsReviewState, works: waiting(), ready: false };

      renderDashboard();

      expect(toReview()).toHaveTextContent(/^To Review$/);
      fireEvent.click(toReview());
      expect(screen.getByText("Waiting planting")).toBeInTheDocument();
      expect(screen.queryByText("2 to review")).not.toBeInTheDocument();
    });

    it("never calls the queue empty while older work may wait beyond the rows read", () => {
      mockReviewerGardenIds = [garden];
      mockNeedsReviewState = { ...mockNeedsReviewState, works: [], ready: false };

      renderDashboard();
      fireEvent.click(toReview());

      expect(screen.getByText("Nothing to review in recent work")).toBeInTheDocument();
      expect(screen.queryByText("Nothing to review")).not.toBeInTheDocument();
    });

    it.each([
      ["while its read runs", { isLoading: true }, "Loading your work..."],
      ["when its read fails", { isError: true }, "Unable to load work"],
    ] as const)("answers by its own read %s, whatever Pending holds", (_case, read, expected) => {
      mockReviewerGardenIds = [garden];
      mockNeedsReviewState = { ...mockNeedsReviewState, ...read, ready: false };

      renderDashboard();

      // Pending does not wait on the queue's read.
      expect(screen.getByText("Queued tree planting")).toBeInTheDocument();
      expect(screen.queryByText(expected)).not.toBeInTheDocument();
      fireEvent.click(toReview());
      expect(screen.getByText(expected)).toBeInTheDocument();
    });

    it("says when the queue was read while offline, as Pending says of its own", () => {
      mockIsOnline = false;
      nothingOfMine();
      mockReviewerGardenIds = [garden];
      mockNeedsReviewState = {
        ...mockNeedsReviewState,
        works: waiting(),
        savedAt: Date.now() - 60_000,
      };

      renderDashboard();
      fireEvent.click(toReview());

      expect(screen.getByText(/^Offline · /)).toHaveAttribute("role", "status");
      expect(screen.queryByRole("button", { name: "Refresh" })).not.toBeInTheDocument();
    });

    it("opens the work from its row, remembering the tab for Back", async () => {
      mockReviewerGardenIds = [garden];
      mockNeedsReviewState = { ...mockNeedsReviewState, works: waiting(), allWorks: waiting() };

      renderDashboard();
      fireEvent.click(toReview());
      fireEvent.click(screen.getByText("Waiting planting"));

      await waitFor(() =>
        expect(mockNavigate).toHaveBeenCalledWith("/home", {
          replace: true,
          state: {
            dashboardEntry: expect.objectContaining({
              snapshot: expect.objectContaining({ tab: "toReview" }),
            }),
          },
        })
      );
    });
  });

  it("offers Upload all only in Pending while online, and only with All and To upload", () => {
    mockUploads = { ...idleUploads(), readyCount: 2, queuedCount: 2 };
    mockUseMyWorks.mockReturnValue({
      data: [
        work({ id: "job-1", title: "Queued tree planting", gardenerAddress: "0xabc" }),
        work({ id: "0xsent", title: "Sent planting", gardenerAddress: "0xabc" }),
      ],
      isLoading: false,
      isError: false,
      refetch: vi.fn(ok),
    });

    renderDashboard();

    const uploadAll = screen.getByTestId("upload-all");
    expect(uploadAll).toHaveTextContent("Upload all");
    const actions = screen.getByTestId("sheet-list-actions");
    expect(within(actions).getByRole("button", { name: "Refresh" })).toBeInTheDocument();
    expect(within(actions).getByTestId("upload-all")).toBe(uploadAll);
    expect(within(actions).queryByRole("combobox", { name: "Pending work filter" })).toBeNull();
    fireEvent.click(uploadAll);
    expect(mockUploads.upload).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByTestId("tab-completed"));
    expect(screen.queryByTestId("upload-all")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("tab-pending"));
    expect(screen.getByTestId("upload-all")).toHaveTextContent("Upload all");

    const filter = screen.getByRole("combobox", { name: "Pending work filter" });
    expect([...filter.querySelectorAll("option")].map((option) => option.textContent)).toEqual([
      "All",
      "To upload",
      "In review",
    ]);
    fireEvent.change(filter, { target: { value: "review" } });
    expect(screen.getByText("1 in review")).toBeInTheDocument();
    expect(screen.queryByTestId("upload-all")).not.toBeInTheDocument();
    fireEvent.change(filter, { target: { value: "upload" } });
    expect(screen.getByText("1 to upload")).toBeInTheDocument();
    expect(screen.getByTestId("upload-all")).toHaveTextContent("Upload all");
  });

  it("does not offer an upload control while offline", () => {
    mockUploads = { ...idleUploads(), readyCount: 2, queuedCount: 2 };
    mockIsOnline = false;
    renderDashboard();
    expect(screen.queryByTestId("upload-all")).not.toBeInTheDocument();
  });

  it("shows no upload bar when nothing waits to upload", () => {
    mockUploads = { ...idleUploads(), attentionCount: 1, queuedCount: 1 };

    renderDashboard();

    expect(screen.queryByTestId("upload-all")).not.toBeInTheDocument();
  });

  it("marks a decision made here as waiting to upload until Upload all sends it", () => {
    mockReviewerGardenIds = ["0x00000000000000000000000000000000000000a1"];
    mockNeedsReviewState = {
      ...mockNeedsReviewState,
      decidedHere: [
        work({ id: "0xDECIDED", title: "Queued approval", status: "approved" }),
        work({ id: "0xsent", title: "Sent approval", status: "approved" }),
      ],
    };
    mockUploads = {
      ...idleUploads(),
      readyCount: 1,
      queuedCount: 1,
      waitingDecisionWorkIds: new Set(["0xdecided"]),
      waitingDecisionGardenIds: ["0x00000000000000000000000000000000000000a1"],
    };

    renderDashboard();
    const queued = screen.getByText("Queued approval").closest("[data-component='PendingCard']");
    if (!(queued instanceof HTMLElement)) throw new Error("The queued review has no row");
    expect(within(queued).getByText("Your review")).toBeInTheDocument();
    expect(within(queued).getByText("To upload")).toBeInTheDocument();
    expect(within(queued).getByText("Your review isn't sent yet")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("tab-completed"));
    expect(screen.queryByRole("button", { name: /Queued approval/ })).not.toBeInTheDocument();
    const sent = screen.getByRole("button", { name: /Sent approval/ });
    expect(within(sent).queryByText("Your review isn't sent yet")).not.toBeInTheDocument();
  });

  it("lists a review queued for a garden the member left, as the badge counts it", () => {
    const here = "0x00000000000000000000000000000000000000a1";
    const left = "0x00000000000000000000000000000000000000c3";
    mockActiveGarden = { id: here, name: "TAS HUB" };
    // The member reviews here only; they reviewed in the other garden before leaving it.
    mockReviewerGardenIds = [here];
    mockNeedsReviewState = {
      ...mockNeedsReviewState,
      decidedHere: [
        work({
          id: "0xLEFT-REVIEW",
          title: "Review from a garden I left",
          status: "approved",
          gardenAddress: left,
        }),
      ],
    };
    mockUploads = {
      ...idleUploads(),
      attentionCount: 1,
      queuedCount: 1,
      waitingDecisionWorkIds: new Set(["0xleft-review"]),
      waitingDecisionGardenIds: [left],
    };
    mockOnPhone = 1;

    renderDashboard();

    expect(mockNeedsReviewReads).toContainEqual([left]);
    const row = screen
      .getByText("Review from a garden I left")
      .closest("[data-component='PendingCard']");
    if (!(row instanceof HTMLElement)) throw new Error("The queued review has no row");
    expect(within(row).getByText("Your review")).toBeInTheDocument();
  });

  it.each([
    ["editing", "Nothing pending"],
    ["upload", "Unable to load work"],
  ] as const)("answers an empty %s filter alone for a left garden's failed review read", (filter, expected) => {
    const here = "0x00000000000000000000000000000000000000a1";
    const left = "0x00000000000000000000000000000000000000c3";
    mockActiveGarden = { id: here, name: "TAS HUB" };
    mockReviewerGardenIds = [here];
    // The review waiting to upload names a garden the member left, and that garden won't read.
    mockFailedReviewGardens = [left];
    mockUploads = {
      ...idleUploads(),
      attentionCount: 1,
      queuedCount: 1,
      waitingDecisionWorkIds: new Set(["0xleft-review"]),
      waitingDecisionGardenIds: [left],
    };
    mockUseMyWorks.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
      refetch: vi.fn(ok),
    });
    mockInitialPendingFilter = filter;

    renderDashboard();

    expect(screen.getByText(expected)).toBeInTheDocument();
  });

  it("keeps an on-chain submission out of Pending until its review read lands", () => {
    mockUseMyWorks.mockReturnValue({
      data: [
        work({
          id: "job-1",
          title: "Queued tree planting",
          gardenerAddress: "0xabc",
          status: "offline",
        }),
        work({ id: "0xonchain", title: "Submitted planting", gardenerAddress: "0xabc" }),
      ],
      isLoading: false,
      isError: false,
      refetch: vi.fn(ok),
    });
    mockMyApprovalsQueryState = { ...mockMyApprovalsQueryState, data: undefined, isError: true };

    renderDashboard();

    expect(screen.getByText("Queued tree planting")).toBeInTheDocument();
    expect(screen.queryByText("Submitted planting")).not.toBeInTheDocument();
  });

  it("re-reads everything the dashboard shows from one Refresh", async () => {
    const refetchMyWorks = vi.fn(ok);
    mockUseMyWorks.mockReturnValue({
      data: [work({ id: "0xmine", title: "My planting", gardenerAddress: "0xabc" })],
      isLoading: false,
      isError: false,
      refetch: refetchMyWorks,
    });

    renderDashboard();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    await waitFor(() => expect(mockNeedsReviewState.refetch).toHaveBeenCalledOnce());
    expect(mockQueueRefresh).toHaveBeenCalledOnce();
    expect(refetchMyWorks).toHaveBeenCalledOnce();
    expect(mockWorkApprovalsState.refetch).toHaveBeenCalledOnce();
    expect(mockMyApprovalsRefetch).toHaveBeenCalledOnce();
    expect(toastService.error).not.toHaveBeenCalled();
  });

  it("shows a toast when a refresh someone asked for fails", async () => {
    mockNeedsReviewState = { ...mockNeedsReviewState, refetch: vi.fn(async () => false) };

    renderDashboard();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));

    await waitFor(() =>
      expect(toastService.error).toHaveBeenCalledWith(
        expect.objectContaining({ message: "Couldn't refresh. Try again." })
      )
    );
  });

  it("says when the list was saved while offline and hides Refresh", () => {
    mockIsOnline = false;
    mockUseMyWorks.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
      lastSuccessfulRefresh: Date.now() - 60_000,
      refetch: vi.fn(ok),
    });

    renderDashboard();

    expect(screen.getByText(/^Offline · /)).toHaveAttribute("role", "status");
    expect(screen.queryByRole("button", { name: "Refresh" })).not.toBeInTheDocument();
  });

  it("says nothing is pending, with the count and no filter, once every read is in", () => {
    mockUseMyWorks.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
      refetch: vi.fn(ok),
    });

    renderDashboard();

    expect(screen.getByText("0 items")).toHaveAttribute("role", "status");
    expect(screen.getByText("Nothing pending")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Pending work filter" })).toBeNull();
  });

  it("names each queued work's own upload count or wait on its row, where a screen reader hears it", () => {
    const preparing = (id: string, title: string) =>
      work({
        id,
        title,
        gardenerAddress: "0xabc",
        status: "offline",
        metadata: JSON.stringify({ submissionState: "preparing" }),
      });
    mockUseMyWorks.mockReturnValue({
      data: [preparing("job-1", "Queued tree planting"), preparing("job-2", "Queued mulching")],
      isLoading: false,
      isError: false,
      refetch: vi.fn(ok),
    });
    mockUploads = {
      ...idleUploads(),
      preparationOf: (jobId) => (jobId === "job-2" ? "retrying" : "working"),
      uploadProgressOf: () => ({ uploaded: 2, total: 3 }),
    };

    renderDashboard();

    expect(
      screen.getByRole("button", { name: /Queued tree planting.*2 of 3 files uploaded/ })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Queued mulching.*Couldn't get it ready/ })
    ).toBeInTheDocument();
  });

  it("asks before discarding unsent work from its row", async () => {
    mockUseMyWorks.mockReturnValue({
      data: [
        work({
          id: "job-1",
          title: "Queued tree planting",
          gardenerAddress: "0xabc",
          status: "offline",
          metadata: JSON.stringify({ submissionState: "ready" }),
        }),
      ],
      isLoading: false,
      isError: false,
      refetch: vi.fn(ok),
    });

    renderDashboard();
    fireEvent.click(screen.getByRole("button", { name: "Discard Queued tree planting" }));
    expect(mockDiscardWork).not.toHaveBeenCalled();

    const dialog = await screen.findByTestId("confirm-dialog");
    expect(dialog).toHaveTextContent("Discard this work?");
    fireEvent.click(within(dialog).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(mockDiscardWork).toHaveBeenCalledOnce());
  });

  it("lists unsent proof by its promise and opens the promise from its row", async () => {
    const onClose = vi.fn();
    mockOnPhone = 2;
    mockProofs = [
      {
        id: "proof-job",
        source: "queued",
        commitmentId: 7n,
        garden: "0x00000000000000000000000000000000000000a1",
        savedGarden: "0x00000000000000000000000000000000000000a1",
        commitment: null,
        title: "Repair the north fence panel",
        savedAt: Date.now(),
        contents: { photos: 2, videos: 0, documents: 0, voiceNotes: 0, links: 0, words: false },
        waitingReason: null,
        failed: false,
        sending: false,
        discardable: true,
        firstPhoto: null,
      },
    ];

    renderDashboard(onClose);

    expect(screen.getByTestId("tab-pending")).toHaveTextContent("2");
    const row = screen
      .getByText("Repair the north fence panel")
      .closest("[data-component='PendingCard']");
    if (!(row instanceof HTMLElement)) throw new Error("The proof has no row");
    expect(within(row).getByText("Proof")).toBeInTheDocument();
    expect(within(row).getByText("Nothing sent yet")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Repair the north fence panel"));
    expect(onClose).not.toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith(
      "/home/0x00000000000000000000000000000000000000a1/commitments/7",
      {
        state: {
          from: "dashboard",
          dashboardOrigin: expect.any(Object),
          dashboardBack: expect.objectContaining({ path: "/home", scope: expect.any(String) }),
        },
        viewTransition: false,
      }
    );
  });

  it("reopens a proof draft where it was left, with Back leading to Your Work", async () => {
    mockProofs = [
      {
        id: "proof-draft",
        source: "draft",
        commitmentId: 7n,
        garden: "0x00000000000000000000000000000000000000a1",
        savedGarden: "0x00000000000000000000000000000000000000a1",
        commitment: null,
        title: "Repair the north fence panel",
        savedAt: Date.now(),
        contents: { photos: 1, videos: 0, documents: 0, voiceNotes: 0, links: 0, words: false },
        waitingReason: null,
        failed: false,
        sending: false,
        discardable: true,
        firstPhoto: null,
      },
    ];

    renderDashboard();
    fireEvent.click(screen.getByText("Repair the north fence panel"));

    expect(mockNavigate).toHaveBeenCalledWith(
      "/home/0x00000000000000000000000000000000000000a1/commitments/7/proof",
      {
        state: {
          from: "dashboard",
          dashboardOrigin: expect.any(Object),
          dashboardBack: expect.objectContaining({ path: "/home", scope: expect.any(String) }),
        },
        viewTransition: false,
      }
    );
  });

  it("offers no Retry on a failed load while offline", () => {
    mockIsOnline = false;
    mockUseMyWorks.mockReturnValue({
      data: [],
      isLoading: false,
      isError: true,
      refetch: vi.fn(ok),
    });

    renderDashboard();

    expect(screen.getByText("Unable to load work")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Refresh" })).not.toBeInTheDocument();
  });

  it.each([
    ["review", { isLoading: true }, "Loading your work..."],
    ["review", { isError: true, data: undefined }, "Unable to load work"],
    // Drafts are on this phone, so their filter never waits on the record.
    ["editing", { isLoading: true }, "Nothing pending"],
  ] as const)("answers an empty %s filter by its own reads, whatever else is listed", (filter, read, expected) => {
    // Your own queued work is listed meanwhile, under another filter.
    mockInitialPendingFilter = filter;
    mockMyApprovalsQueryState = { ...mockMyApprovalsQueryState, ...read };

    renderDashboard();

    expect(screen.getByText(expected)).toBeInTheDocument();
  });

  it("says the review read failed after about 25 s of timeouts, as the shared rule says", async () => {
    vi.useFakeTimers();
    mockRunsApprovalsRead = true;
    mockInitialPendingFilter = "review";
    // Each read runs out Shared's 12 s request timeout.
    mockReadApprovals.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          const timeout = Object.assign(new Error("timed out"), { name: "TimeoutError" });
          setTimeout(() => reject(timeout), 12_000);
        })
    );

    renderDashboard();

    // Two 12 s timeouts and the 1 s wait between them.
    await act(() => vi.advanceTimersByTimeAsync(24_900));
    expect(screen.getByText("Loading your work...")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(screen.getByText("Unable to load work")).toBeInTheDocument();
    expect(mockReadApprovals).toHaveBeenCalledTimes(2);
  });

  it("says the list could not load when this phone's queue can't be read, and reads it again offline", () => {
    // The record answered with nothing, but queued proof may still be on this phone.
    mockIsOnline = false;
    mockQueueUnreadable = true;
    mockUseMyWorks.mockReturnValue({
      data: [],
      isLoading: false,
      isError: false,
      refetch: vi.fn(ok),
    });

    renderDashboard();

    expect(screen.getByText("Unable to load work")).toBeInTheDocument();
    expect(screen.queryByText("Nothing pending")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mockQueueRefresh).toHaveBeenCalledOnce();
  });

  it("keeps Completed loading while the gardener's own work is still being read", () => {
    mockUseMyWorks.mockReturnValue({
      data: undefined,
      isLoading: true,
      isFetching: true,
      isError: false,
      refetch: vi.fn(ok),
    });

    renderDashboard();
    fireEvent.click(screen.getByTestId("tab-completed"));

    expect(screen.getByText("Loading your work...")).toBeInTheDocument();
    expect(screen.queryByText("No completed work")).not.toBeInTheDocument();
  });

  it("opens the original work route from the My work reviewed completed filter", async () => {
    const onClose = vi.fn(() => {
      const scroller = document.getElementById("work-dashboard-scroll");
      if (scroller) scroller.scrollTop = 0;
    });
    mockUseMyWorks.mockReturnValue({
      data: [
        {
          id: "reviewed-work",
          title: "Reviewed planting",
          actionUID: "1",
          gardenerAddress: "0xabc",
          gardenAddress: "garden-42",
          feedback: "",
          metadata: "",
          media: [],
          createdAt: 1_700_000_100,
          status: "pending",
        },
      ],
      isLoading: false,
      isFetching: false,
      isError: false,
      refetch: vi.fn(),
    });
    mockMyApprovalsQueryState = {
      data: [
        {
          workUID: "reviewed-work",
          actionUID: "1",
          gardenerAddress: "0xabc",
          feedback: "Looks good",
          createdAt: 1_700_000_200,
          approved: true,
        },
      ],
      isLoading: false,
      isFetching: false,
      isError: false,
      isSuccess: true,
    };

    renderDashboard(onClose);

    fireEvent.click(screen.getByTestId("tab-completed"));
    // Completed opens on All, so a gardener sees their reviewed work without filtering.
    expect(screen.getByText("Reviewed planting")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: /completed work filter/i }), {
      target: { value: "myWorkReviewed" },
    });
    const scroller = document.getElementById("work-dashboard-scroll");
    if (!scroller) throw new Error("WorkDashboard scroll owner is missing");
    scroller.scrollTop = 217;
    fireEvent.click(screen.getByText("Reviewed planting"));
    expect(onClose).not.toHaveBeenCalled();

    expect(onClose).not.toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith("/home", {
      replace: true,
      state: {
        dashboardEntry: expect.objectContaining({
          snapshot: expect.objectContaining({
            tab: "completed",
            completedFilter: "myWorkReviewed",
            scrollTop: 217,
          }),
        }),
      },
    });
    expect(mockNavigate).toHaveBeenCalledWith("/home/garden-42/work/reviewed-work", {
      state: {
        from: "dashboard",
        returnTo: "/home",
        workStatus: "approved",
        dashboardOrigin: expect.any(Object),
        dashboardBack: expect.objectContaining({ path: "/home", scope: expect.any(String) }),
      },
      viewTransition: false,
    });
  });

  it("restores scroll when late content fits, then lets the reader scroll freely", async () => {
    mockReturnState = {
      tab: "pending",
      pendingFilter: "all",
      completedFilter: "all",
      timeFilter: "month",
      scrollTop: 420,
    };
    // Model browser clamping while this sheet's child lists are still loading.
    let capacity = 0;
    const positions = new WeakMap<Element, number>();
    const original = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
    Object.defineProperty(Element.prototype, "scrollTop", {
      configurable: true,
      get() {
        return positions.get(this) ?? 0;
      },
      set(value: number) {
        positions.set(
          this,
          this.id === "work-dashboard-scroll" ? Math.min(value, capacity) : value
        );
      },
    });
    try {
      const view = renderDashboard();
      expect(screen.getByTestId("app-sheet")).toHaveAttribute("data-entry-motion", "instant");
      expect(screen.getByTestId("app-sheet-overlay").style.viewTransitionName).toBe(
        "work-dashboard"
      );
      const scroller = document.getElementById("work-dashboard-scroll");
      if (!scroller) throw new Error("WorkDashboard scroll owner is missing");
      expect(scroller.scrollTop).toBe(0);
      capacity = 800;
      scroller.append(document.createElement("p"));
      await waitFor(() => expect(scroller.scrollTop).toBe(420));
      scroller.scrollTop = 170;
      scroller.append(document.createElement("p"));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(scroller.scrollTop).toBe(170);
      view.unmount();
    } finally {
      if (original) Object.defineProperty(Element.prototype, "scrollTop", original);
      else Reflect.deleteProperty(Element.prototype, "scrollTop");
    }
  });

  it("hands clamped scroll restoration to the reader before later row updates", async () => {
    mockReturnState = {
      tab: "pending",
      pendingFilter: "all",
      completedFilter: "all",
      timeFilter: "month",
      scrollTop: 420,
    };
    const positions = new WeakMap<Element, number>();
    const original = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
    Object.defineProperty(Element.prototype, "scrollTop", {
      configurable: true,
      get() {
        return positions.get(this) ?? 0;
      },
      set(value: number) {
        positions.set(this, this.id === "work-dashboard-scroll" ? Math.min(value, 150) : value);
      },
    });
    try {
      const view = renderDashboard();
      const scroller = document.getElementById("work-dashboard-scroll");
      if (!scroller) throw new Error("WorkDashboard scroll owner is missing");
      expect(scroller.scrollTop).toBe(150);
      fireEvent.wheel(scroller, { deltaY: -80 });
      scroller.scrollTop = 70;
      scroller.append(document.createElement("p"));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(scroller.scrollTop).toBe(70);
      view.unmount();
    } finally {
      if (original) Object.defineProperty(Element.prototype, "scrollTop", original);
      else Reflect.deleteProperty(Element.prototype, "scrollTop");
    }
  });

  it("owns dashboard scrolling explicitly and resets that owner on tab changes", () => {
    const appScroll = document.createElement("div");
    appScroll.id = "app-scroll";
    appScroll.scrollTop = 900;
    document.body.append(appScroll);

    renderDashboard();

    const dashboardScroll = document.getElementById("work-dashboard-scroll");
    expect(dashboardScroll).not.toBeNull();
    if (!dashboardScroll) throw new Error("WorkDashboard scroll owner is missing");
    dashboardScroll.scrollTop = 420;

    fireEvent.click(screen.getByTestId("tab-completed"));

    expect(dashboardScroll.scrollTop).toBe(0);
    expect(appScroll.scrollTop).toBe(900);
    expect(dashboardScroll.querySelector(".overflow-y-auto")).toBeNull();
    // A tabbed workspace holds the full sheet tier so tab switches never resize
    // it (DL-014), and it registers as open so the AppBar steps aside (DL-015).
    expect(screen.getByTestId("app-sheet")).toHaveAttribute("data-sheet-size", "full");
    expect(screen.getByTestId("app-sheet")).toHaveAttribute("data-entry-motion", "slide");
    expect(mockRegisterOpenSheet).toHaveBeenCalled();
  });

  it("closes from Escape while focus is inside the dialog", () => {
    const { onClose } = renderDashboard();
    const closeButton = screen.getByTestId("app-sheet-close");
    closeButton.focus();

    fireEvent.keyDown(closeButton, { key: "Escape" });

    expect(onClose).toHaveBeenCalledOnce();
  });

  it("does not show original submission feedback as review feedback", () => {
    mockUseMyWorks.mockReturnValue({
      data: [
        {
          id: "reviewed-work",
          title: "Reviewed planting",
          actionUID: "1",
          gardenerAddress: "0xabc",
          gardenAddress: "garden-42",
          feedback: "Original field notes from the submitter",
          metadata: "",
          media: [],
          createdAt: 1_700_000_100,
          status: "pending",
        },
      ],
      isLoading: false,
      isFetching: false,
      isError: false,
      refetch: vi.fn(),
    });
    mockMyApprovalsQueryState = {
      data: [
        {
          workUID: "reviewed-work",
          actionUID: "1",
          gardenerAddress: "0xabc",
          createdAt: 1_700_000_200,
          approved: true,
        },
      ],
      isLoading: false,
      isFetching: false,
      isError: false,
      isSuccess: true,
    };

    renderDashboard();

    fireEvent.click(screen.getByTestId("tab-completed"));
    fireEvent.change(screen.getByRole("combobox", { name: /completed work filter/i }), {
      target: { value: "myWorkReviewed" },
    });

    expect(screen.getByText("Reviewed planting")).toBeInTheDocument();
    expect(screen.queryByText("Original field notes from the submitter")).not.toBeInTheDocument();
  });
});
