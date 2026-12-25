import { useGardenWorkspaceController } from "@green-goods/shared/hooks/admin-ui/garden/useGardenWorkspaceController";
import enMessages from "@green-goods/shared/i18n/en";
import { createTestQueryClient } from "@green-goods/shared/testing/query-client";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { IntlProvider } from "react-intl";
import { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GardenSettingsFormState } from "@/components/Garden/GardenSettingsEditor";
import { GardenWorkspaceContent } from "./components/GardenWorkspaceContent";
import { SubmitWorkPanel } from "./SubmitWork";

const gardenAddress = "0xAbCdEf1234567890aBcDeF1234567890aBcDeF12";

const { mockCanManageGarden, mockReviewQueue, settingsEditorProbe } = vi.hoisted(() => ({
  mockCanManageGarden: vi.fn(() => true),
  mockReviewQueue: { medianReviewLatencyMs: null, pendingCount: 0 },
  // Captures the dirty-state reporter the workspace passes to the (mocked)
  // settings editor, so tests can drive the dialog's close guard directly.
  settingsEditorProbe: {
    reportDirtyState: undefined as
      | undefined
      | ((
          state: Partial<GardenSettingsFormState> & { isDirty: boolean; isSaving: boolean }
        ) => void),
  },
}));

vi.mock("@green-goods/shared/components/Canvas/useViewActions", () => ({
  useViewActions: ({ actions }: { actions: Array<{ visible?: boolean }> }) => ({
    desktopActions: actions.filter((action) => action.visible !== false),
  }),
}));

vi.mock("@green-goods/shared/hooks/admin-ui/garden/useGardenWorkspaceController", async () => {
  const Router = await import("react-router-dom");
  return {
    useGardenWorkspaceController: () => {
      // Route-faithful stub: the real controller derives the view from the
      // pathname and closes the settings dialog by navigating — the dirty-close
      // guard's router blocker only exists on that navigation path.
      const navigate = Router.useNavigate();
      const location = Router.useLocation();
      return {
        activityFilter: "all",
        assessments: [],
        assessmentsError: null,
        canManage: mockCanManageGarden(),
        canReview: false,
        canvasActivityEvents: [],
        clearSection: vi.fn(),
        community: null,
        containerRef: { current: null },
        derived: {
          overviewAlerts: [],
          domainLabels: [],
          impactBadge: { severity: "none" },
          gardenHealthLabel: "Healthy",
          approvedInRangeCount: 0,
          approvedInLastThirtyDays: 0,
          impactVelocityDelta: 0,
          reviewQueue: mockReviewQueue,
          pendingWorks: [],
          filteredActivityEvents: [],
        },
        desktopActions: [],
        error: null,
        fetching: false,
        fetchingAssessments: false,
        garden: {
          id: gardenAddress,
          tokenAddress: gardenAddress,
          tokenID: "1",
          chainId: 11155111,
          name: "No Domain Garden",
          description: "A garden without domains",
          location: "Earth",
          bannerImage: "",
          domainMask: 0,
          openJoining: true,
          maxGardeners: 42,
          gardeners: [],
          stewards: [],
          evaluators: [],
          funders: [],
          owners: [gardenAddress],
        },
        gardenAddress,
        gardenOptions: [],
        handleSelectGarden: vi.fn(),
        handleSettingsClose: () => navigate("/garden/health"),
        handleTabChange: (nextView: string) =>
          navigate(nextView === "settings" ? "/garden/health?item=edit-garden" : "/garden/health"),
        hypercertId: undefined,
        hypercerts: [],
        // Review Health reads its own weeks; none here, as a read that has not answered.
        reviewHealth: {
          weeks: [],
          state: "loading",
          stale: false,
          isFetching: false,
          retry: vi.fn(),
          openWeek: null,
          openList: "submitted",
          weekHref: () => "/garden/health",
          handleCloseWeek: vi.fn(),
        },
        hypercertSheetCloseTo: "/garden",
        karmaIntegration: {
          status: {
            status: "synced",
            chainId: 42161,
            gardenAddress,
            projectUID: null,
            profileUrl: "https://www.karmahq.org/project/no-domain-garden",
            syncVersion: 1,
            requiredSyncVersion: 1,
            reason: null,
          },
          profileUrl: "https://www.karmahq.org/project/no-domain-garden",
          canReconcile: true,
          isLoading: false,
          isFetching: false,
          isReconciling: false,
          isPending: false,
          error: null,
          reconcile: vi.fn(),
        },
        isOwner: true,
        openSection: vi.fn(),
        range: "30d",
        section: undefined,
        selectedGarden: {
          id: gardenAddress,
          tokenAddress: gardenAddress,
          name: "No Domain Garden",
        },
        selectedItem: undefined,
        setActivityFilter: vi.fn(),
        settingsOpen: new URLSearchParams(location.search).get("item") === "edit-garden",
        treasuryBalance: "0",
        updateOverviewQueryState: vi.fn(),
        view: location.pathname.endsWith("/impact")
          ? "impact"
          : location.pathname.endsWith("/activity")
            ? "activity"
            : "health",
      };
    },
  };
});

vi.mock("@green-goods/shared/hooks/blockchain/useBaseLists", () => ({
  useGardens: () => ({
    data: [
      {
        id: gardenAddress,
        name: "No Domain Garden",
        domainMask: 0,
      },
    ],
  }),
  useActions: () => ({ data: [] }),
}));

vi.mock("@green-goods/shared/hooks/garden/useAdminGardenWorkspaceSelection", () => ({
  useAdminGardenWorkspaceSelection: () => ({
    selectedGarden: {
      id: gardenAddress,
      tokenAddress: gardenAddress,
      name: "No Domain Garden",
    },
    gardenOptions: [],
    handleSelectGarden: vi.fn(),
  }),
}));

vi.mock("@green-goods/shared/hooks/garden/useGardenDerivedState", () => ({
  useGardenDerivedState: () => ({
    overviewAlerts: [],
    domainLabels: [],
    impactBadge: { severity: "none" },
    gardenHealthLabel: "Healthy",
    approvedInRangeCount: 0,
    approvedInLastThirtyDays: 0,
    impactVelocityDelta: 0,
    reviewQueue: mockReviewQueue,
    pendingWorks: [],
    filteredActivityEvents: [],
  }),
}));

vi.mock("@green-goods/shared/hooks/garden/useGardenDetailData", () => ({
  useGardenDetailData: () => ({
    garden: {
      id: gardenAddress,
      tokenAddress: gardenAddress,
      tokenID: "1",
      chainId: 11155111,
      name: "No Domain Garden",
      description: "A garden without domains",
      location: "Earth",
      bannerImage: "",
      domainMask: 0,
      openJoining: true,
      maxGardeners: 42,
      gardeners: [],
      stewards: [],
      evaluators: [],
      funders: [],
      owners: [gardenAddress],
    },
    fetching: false,
    error: null,
    canManage: mockCanManageGarden(),
    canReview: false,
    isOwner: true,
    assessments: [],
    fetchingAssessments: false,
    assessmentsError: null,
    community: null,
    gardenVaults: [],
    endowmentByAsset: [],
    hasEndowment: false,
    allocations: [],
    works: [],
    hypercerts: [],
    roleMembers: {},
  }),
}));

vi.mock("@green-goods/shared/hooks/garden/useGardenDomains", () => ({
  useGardenDomains: () => ({ data: 0n, isLoading: false }),
}));

vi.mock("@green-goods/shared/hooks/garden/useGardenPermissions", () => ({
  useGardenPermissions: () => ({ canManageGarden: mockCanManageGarden }),
}));

vi.mock("@green-goods/shared/hooks/garden/useSetGardenDomains", () => ({
  useSetGardenDomains: () => ({
    mutate: vi.fn(),
    isPending: false,
  }),
}));

vi.mock("@green-goods/shared/hooks/navigation/useCanvasSearchParams", () => ({
  useCanvasSearchParams: () => ({
    searchParams: new URLSearchParams(),
    updateSearch: vi.fn(),
  }),
}));

vi.mock("@green-goods/shared/hooks/ui/useMediaQuery", () => ({
  useMediaQuery: () => true,
  useFocusAfterFlip: () => undefined,
}));

vi.mock("@green-goods/shared/hooks/useSheetWidth", () => ({
  useSheetWidth: () => ({ containerRef: { current: null } }),
}));

vi.mock("@green-goods/shared/hooks/utils/useBeforeUnloadWhilePending", () => ({
  useBeforeUnloadWhilePending: () => undefined,
}));

vi.mock("@green-goods/shared/hooks/work/useWorkMutation", () => ({
  useWorkMutation: () => ({
    error: null,
    isPending: false,
    mutate: vi.fn(),
  }),
}));

vi.mock("@green-goods/shared/providers/Auth", () => ({
  useAuthState: () => ({ isAuthenticated: true, authMode: "wallet" }),
}));

vi.mock("@green-goods/shared/hooks/admin-ui/community/useJoinRequestsWaiting", () => ({
  useJoinRequestsWaiting: () => ({
    joinRequestsWaiting: 0,
    noteJoinRequestsRead: vi.fn(),
    keepJoinRequestCountGrant: vi.fn(),
  }),
}));

vi.mock("@green-goods/shared/stores/useGardenStateStore", () => ({
  useGardenStateStore: (selector: (state: unknown) => unknown) =>
    selector({
      getGardenWorkspaceState: () => ({
        activeMode: "settings",
        filter: "all",
        scrollPosition: 0,
      }),
      setGardenWorkspaceState: vi.fn(),
    }),
}));

vi.mock("@/views/Garden/components/GardenSetupCard", () => ({ GardenSetupPanel: () => null }));

vi.mock("@/components/Garden/GardenSettingsEditor", () => ({
  GardenSettingsEditor: (props: {
    onDirtyStateChange?: typeof settingsEditorProbe.reportDirtyState;
  }) => {
    settingsEditorProbe.reportDirtyState = props.onDirtyStateChange;
    return <div data-testid="garden-settings-editor" />;
  },
}));

function TestProviders({ children }: { children: ReactNode }) {
  const queryClient = createTestQueryClient();

  return (
    <QueryClientProvider client={queryClient}>
      <IntlProvider locale="en" messages={enMessages}>
        {children}
      </IntlProvider>
    </QueryClientProvider>
  );
}

describe("garden domain recovery UI", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCanManageGarden.mockReturnValue(true);
    mockReviewQueue.pendingCount = 0;
  });

  function GardenWorkspaceHarness() {
    const workspace = useGardenWorkspaceController();
    return <GardenWorkspaceContent workspace={workspace} />;
  }

  // Data router (not <MemoryRouter>): the settings dialog's dirty-close guard
  // uses useBlocker, which requires the data-router APIs — same pattern as
  // CreateAssessmentDialog.test.tsx.
  function renderWorkspaceAtSettings() {
    const router = createMemoryRouter(
      [{ path: "/garden/health", element: <GardenWorkspaceHarness /> }],
      { initialEntries: ["/garden/health?item=edit-garden"] }
    );
    render(
      <TestProviders>
        <RouterProvider router={router} />
      </TestProviders>
    );
    return router;
  }

  it("counts Pending Work across the whole garden, not only its newest page", () => {
    // The page holds no pending rows; the garden's whole queue has six waiting.
    mockReviewQueue.pendingCount = 6;
    const router = createMemoryRouter(
      [{ path: "/garden/health", element: <GardenWorkspaceHarness /> }],
      { initialEntries: ["/garden/health"] }
    );
    render(
      <TestProviders>
        <RouterProvider router={router} />
      </TestProviders>
    );

    const pendingWork = screen.getByText("Pending Work").closest('[data-component="FactRow"]');
    expect(pendingWork).not.toBeNull();
    expect(within(pendingWork as HTMLElement).getByText("6")).toBeInTheDocument();
  });

  it("closes pristine garden settings straight to the tab with no discard prompt", async () => {
    const user = userEvent.setup();

    const router = renderWorkspaceAtSettings();

    expect(screen.getByRole("dialog", { name: "Edit Garden" })).toBeVisible();

    await user.keyboard("{Escape}");

    await waitFor(() => expect(router.state.location.search).toBe(""));
    expect(screen.queryByText("Discard Changes?")).not.toBeInTheDocument();
  });

  it("prompts before discarding dirty garden settings and keeps editing on cancel", async () => {
    const user = userEvent.setup();

    const router = renderWorkspaceAtSettings();
    act(() => settingsEditorProbe.reportDirtyState?.({ isDirty: true, isSaving: false }));

    await user.keyboard("{Escape}");

    expect(await screen.findByText("Discard Changes?")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Keep Editing" }));

    expect(screen.getByRole("dialog", { name: "Edit Garden" })).toBeVisible();
    expect(router.state.location.search).toBe("?item=edit-garden");
  });

  it("discards dirty garden settings to the tab on confirm", async () => {
    const user = userEvent.setup();

    const router = renderWorkspaceAtSettings();
    act(() => settingsEditorProbe.reportDirtyState?.({ isDirty: true, isSaving: false }));

    await user.keyboard("{Escape}");
    await user.click(await screen.findByRole("button", { name: "Discard" }));

    await waitFor(() => expect(router.state.location.search).toBe(""));
  });

  it("hard-blocks closing garden settings while a save is in flight", async () => {
    const user = userEvent.setup();

    renderWorkspaceAtSettings();
    act(() => settingsEditorProbe.reportDirtyState?.({ isDirty: true, isSaving: true }));

    await user.keyboard("{Escape}");

    expect(screen.getByRole("dialog", { name: "Edit Garden" })).toBeVisible();
    expect(screen.queryByText("Discard Changes?")).not.toBeInTheDocument();
  });

  it("says how many wallet confirmations a save takes, then shows each write and where it stopped", () => {
    renderWorkspaceAtSettings();
    // Named for the action that opens it, with no description under the title (D8).
    expect(
      screen.queryByText("Update settings, metadata, and on-chain identifiers")
    ).not.toBeInTheDocument();

    const editing = { isSaving: false, hasValidationError: false, canEdit: true };
    act(() =>
      settingsEditorProbe.reportDirtyState?.({
        ...editing,
        isDirty: true,
        dirtyCount: 3,
        run: null,
      })
    );
    expect(screen.getByText("3 changes · 3 wallet confirmations")).toBeVisible();

    act(() =>
      settingsEditorProbe.reportDirtyState?.({
        ...editing,
        isDirty: true,
        dirtyCount: 2,
        run: {
          status: "stopped",
          fields: ["name", "description", "location"],
          progress: {
            name: { state: "saved", hash: "0xabc" },
            description: { state: "failed", hash: null },
            location: { state: "queued", hash: null },
          },
        },
      })
    );

    expect(
      screen.getByText("Stopped at Description. 1 of 3 saved. Your other edits are still here.")
    ).toBeVisible();
    const rows = within(screen.getByTestId("garden-settings-save")).getAllByRole("listitem");
    expect(rows.map((row) => row.getAttribute("data-status"))).toEqual([
      "saved",
      "failed",
      "queued",
    ]);
    expect(screen.getByRole("button", { name: "Try Again" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Keep Editing" })).toBeEnabled();
    // The form waits under the progress, holding the edits Try Again sends.
    expect(screen.getByTestId("garden-settings-editor").parentElement).toHaveClass("hidden");
  });

  it("ends a finished save on All changes saved, and Done closes the dialog", async () => {
    const user = userEvent.setup();

    const router = renderWorkspaceAtSettings();
    act(() =>
      settingsEditorProbe.reportDirtyState?.({
        isDirty: false,
        isSaving: false,
        hasValidationError: false,
        canEdit: true,
        dirtyCount: 0,
        run: {
          status: "complete",
          fields: ["name"],
          progress: { name: { state: "saved", hash: "0xabc" } },
        },
      })
    );

    expect(screen.getByText("All changes saved")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Done" }));

    await waitFor(() => expect(router.state.location.search).toBe(""));
  });

  it("routes Submit Work's empty domain state back to garden settings", async () => {
    const user = userEvent.setup();

    render(
      <TestProviders>
        <MemoryRouter initialEntries={["/review/work/submit"]}>
          <Routes>
            <Route
              path="/review/work/submit"
              element={
                <SubmitWorkPanel
                  layout="page"
                  auth={{
                    authMode: "wallet",
                    isAuthenticated: true,
                    primaryAddress: gardenAddress,
                  }}
                />
              }
            />
            <Route path="/garden/health" element={<div>Garden settings route</div>} />
          </Routes>
        </MemoryRouter>
      </TestProviders>
    );

    expect(screen.getByText("No actions available for this garden's domains")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Configure Domains" }));

    expect(screen.getByText("Garden settings route")).toBeVisible();
  });
});
