/**
 * CanvasLayout Tests
 * @vitest-environment happy-dom
 */

import type React from "react";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderWithProviders, screen, waitFor } from "../test-utils";
import userEvent from "@testing-library/user-event";
import type { AdminAccessState } from "@green-goods/shared/hooks/admin-ui/useAdminAccessState";
import type { EligibleAdminGardensResult } from "@green-goods/shared/hooks/garden/useEligibleAdminGardens";
import { useSheetOrchestratorStore } from "@green-goods/shared/stores/useSheetOrchestratorStore";
import type { Address, Garden } from "@green-goods/shared/types/domain";

vi.mock("@green-goods/shared/hooks/auth/useWalletModalOpen", () => ({
  useWalletModalOpen: () => false,
  useWalletModal: () => ({ openProviders: vi.fn() }),
}));

vi.mock("@/components/Layout/StewardAccessRequest", () => ({
  StewardAccessRequestContainer: () => <button type="button">Request Steward Access</button>,
}));

const {
  mockUseGardenUrlSync,
  mockUseStaleGardenGuard,
  mockEnsureBaseLists,
  mockCommitmentCompletionRefresh,
  mockSetUrlGarden,
  mockSetSelectedGarden,
  mockGardenChipProps,
  mockAppBarProps,
  mockNavigationBarProps,
  mockAuthState,
  mockEligibleAdminGardens,
  mockAdminAccessState,
  mockRouteLeftSheetConfig,
} = vi.hoisted(() => ({
  mockUseGardenUrlSync: vi.fn(),
  mockUseStaleGardenGuard: vi.fn(),
  mockEnsureBaseLists: vi.fn(),
  mockCommitmentCompletionRefresh: vi.fn(),
  mockSetUrlGarden: vi.fn(),
  mockSetSelectedGarden: vi.fn(),
  mockGardenChipProps: vi.fn(),
  mockAppBarProps: vi.fn(),
  mockNavigationBarProps: vi.fn(),
  mockRouteLeftSheetConfig: {
    current: null as null | {
      title: string;
      content: React.ReactNode;
      closeTo: string;
    },
  },
  mockAuthState: {
    current: {
      isAuthenticated: true,
      eoaAddress: "0x1234567890123456789012345678901234567890" as string | null,
      isReady: true,
      authMode: "wallet" as "wallet" | "embedded" | null,
      signOut: vi.fn(),
    },
  },
  mockEligibleAdminGardens: {
    current: {
      eligibleGardens: [
        {
          id: "garden-1",
          chainId: 1,
          tokenAddress: "0x1111111111111111111111111111111111111111",
          tokenID: 1n,
          name: "Garden One",
          description: "",
          location: "Quito",
          bannerImage: "",
          gardeners: [],
          stewards: [],
          evaluators: [],
          owners: [],
          funders: [],
          communities: [],
          assessments: [],
          works: [],
          createdAt: 0,
        },
      ],
      resolvedDefaultGarden: {
        id: "garden-1",
        chainId: 1,
        tokenAddress: "0x1111111111111111111111111111111111111111",
        tokenID: 1n,
        name: "Garden One",
        description: "",
        location: "Quito",
        bannerImage: "",
        gardeners: [],
        stewards: [],
        evaluators: [],
        owners: [],
        funders: [],
        communities: [],
        assessments: [],
        works: [],
        createdAt: 0,
      },
      persistedGardenId: null,
      scopeKey: "0x123:10",
      canCreateGarden: true,
      isLoaded: true,
      isError: false,
      deploymentPermissionsError: false,
      hasStaleBaseList: false,
    } as EligibleAdminGardensResult,
  },
  mockAdminAccessState: {
    current: {
      status: "ready" as const,
      eligibleGardens: [
        {
          id: "garden-1",
          chainId: 1,
          tokenAddress: "0x1111111111111111111111111111111111111111",
          tokenID: 1n,
          name: "Garden One",
          description: "",
          location: "Quito",
          bannerImage: "",
          gardeners: [],
          stewards: [],
          evaluators: [],
          owners: [],
          funders: [],
          communities: [],
          assessments: [],
          works: [],
          createdAt: 0,
        },
      ],
      resolvedDefaultGarden: {
        id: "garden-1",
        chainId: 1,
        tokenAddress: "0x1111111111111111111111111111111111111111",
        tokenID: 1n,
        name: "Garden One",
        description: "",
        location: "Quito",
        bannerImage: "",
        gardeners: [],
        stewards: [],
        evaluators: [],
        owners: [],
        funders: [],
        communities: [],
        assessments: [],
        works: [],
        createdAt: 0,
      },
      hasStaleBaseList: false,
    } as AdminAccessState,
  },
}));

function createGardenFixture({
  id = "garden-1",
  name = "Garden One",
  location = "Quito",
  tokenAddress = "0x1111111111111111111111111111111111111111",
}: {
  id?: string;
  name?: string;
  location?: string;
  tokenAddress?: Address;
} = {}): Garden {
  return {
    id,
    chainId: 1,
    tokenAddress,
    tokenID: 1n,
    name,
    description: "",
    location,
    bannerImage: "",
    gardeners: [],
    stewards: [],
    evaluators: [],
    owners: [],
    funders: [],
    communities: [],
    assessments: [],
    works: [],
    createdAt: 0,
  };
}

vi.mock("@/components/Shell", () => ({
  NavigationBar: ({
    slots,
    activePath,
    onNavigate,
  }: {
    slots: Array<{ id: string; label: string; visible: boolean; path: string }>;
    activePath: string;
    onNavigate: (path: string) => void;
  }) => {
    mockNavigationBarProps({ slots, activePath, onNavigate });
    return (
      <div data-testid="navigation-bar">
        <div data-testid="active-path">{activePath}</div>
        <ul>
          {slots
            .filter((slot) => slot.visible)
            .map((slot) => (
              <li key={slot.id}>{slot.label}</li>
            ))}
        </ul>
      </div>
    );
  },
  AppBar: (props: {
    gardenChip: React.ReactNode;
    onOpenSearch?: () => void;
    onOpenNotifications?: () => void;
    onOpenSettings?: () => void;
    onOpenProfile?: () => void;
    profileImageSrc?: string;
  }) => {
    mockAppBarProps(props);
    return (
      <div data-testid="top-context-bar">
        <div data-testid="top-context-garden">{props.gardenChip}</div>
        {props.onOpenSettings ? (
          <button type="button" onClick={props.onOpenSettings}>
            Open Settings
          </button>
        ) : null}
        {props.onOpenNotifications ? (
          <button type="button" onClick={props.onOpenNotifications}>
            Open Notifications
          </button>
        ) : null}
        {props.onOpenProfile ? (
          <button type="button" onClick={props.onOpenProfile}>
            Open Profile
          </button>
        ) : null}
      </div>
    );
  },
  MainSheet: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="main-sheet">{children}</div>
  ),
}));

vi.mock("@green-goods/shared/components/Canvas/GardenChip", () => ({
  GardenChip: (props: {
    gardens: Array<{ id: string; name: string }>;
    selectedGarden: { id: string; name: string } | null;
    onSelectGarden: (garden: { id: string; name: string } | null) => void;
    showCreateGardenAction?: boolean;
  }) => {
    mockGardenChipProps(props);
    return (
      <div>
        <div>Garden Chip</div>
        {props.gardens.map((garden) => (
          <button key={garden.id} type="button" onClick={() => props.onSelectGarden(garden)}>
            Select {garden.name}
          </button>
        ))}
        <button type="button" onClick={() => props.onSelectGarden(null)}>
          Select All Gardens
        </button>
      </div>
    );
  },
}));

vi.mock("@green-goods/shared/components/Canvas/NotificationPanel", () => ({
  NotificationPanel: ({
    items = [],
    sections = [],
    scopeLabel,
    isLoading = false,
  }: {
    items?: Array<{ id: string; title: string }>;
    sections?: Array<{ id: string; title: string; items: Array<{ id: string; title: string }> }>;
    scopeLabel?: string;
    isLoading?: boolean;
  }) => {
    const allItems = [...items, ...sections.flatMap((section) => section.items)];
    return (
      <div
        data-testid="notification-panel"
        data-count={String(allItems.length)}
        data-loading={String(isLoading)}
      >
        {scopeLabel ? <div>{scopeLabel}</div> : null}
        {allItems.map((item) => (
          <div key={item.id}>{item.title}</div>
        ))}
      </div>
    );
  },
}));

vi.mock("@green-goods/shared/hooks/admin-ui/useAdminAccessState", () => ({
  useAdminAccessState: () => mockAdminAccessState.current,
}));

vi.mock("@green-goods/shared/hooks/app/useOffline", () => ({
  useOffline: () => ({ isOnline: true }),
}));

// The shell aligns a phone wallet's network through wagmi; these shells have no wallet.
vi.mock("@green-goods/shared/hooks/blockchain/useWalletNetworkAlignment", () => ({
  useWalletNetworkAlignment: () => undefined,
}));

vi.mock("@green-goods/shared/hooks/auth/usePrimaryAddress", () => ({
  usePrimaryAddress: () => mockAuthState.current.eoaAddress,
}));

vi.mock("@green-goods/shared/hooks/admin-ui/auth/useAdminLoginController", () => ({
  useAdminLoginController: () => ({
    mode: "entry",
    changeMode: vi.fn(),
    username: "",
    setUsername: vi.fn(),
    error: null,
    isSigningIn: false,
    canSignInByName: false,
    hasStoredCredential: false,
    storedUsername: null,
    continueByName: vi.fn(),
    signInWithStoredPasskey: vi.fn(),
    // Email sign-in off: the entry keeps a wallet second.
    codeSignIn: { enabled: false },
    walletReleaseStalled: false,
  }),
}));

vi.mock("@green-goods/shared/hooks/auth/useAuth", () => ({
  useAuth: () => mockAuthState.current,
}));

vi.mock("@green-goods/shared/providers/Auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@green-goods/shared/providers/Auth")>()),
  useAuthState: () => mockAuthState.current,
}));

const { mockUseRole, mockUseStewardReadGrant } = vi.hoisted(() => ({
  mockUseRole: vi.fn(() => ({
    isSteward: true,
    isProtocolTeam: false,
    isProductLead: false,
    loading: false,
  })),
  mockUseStewardReadGrant: vi.fn(),
}));

vi.mock("@green-goods/shared/hooks/gardener/useRole", () => ({
  useRole: () => mockUseRole(),
}));

vi.mock("@green-goods/shared/hooks/garden/useGardenJoinRequests", () => ({
  useStewardReadGrant: (options: unknown) => mockUseStewardReadGrant(options),
}));

vi.mock("@green-goods/shared/hooks/blockchain/prefetch", () => ({
  ensureBaseLists: mockEnsureBaseLists,
}));

vi.mock("@green-goods/shared/hooks/commitment-pooling/useCommitmentCompletionRefresh", () => ({
  useCommitmentCompletionRefresh: mockCommitmentCompletionRefresh,
}));

vi.mock("@green-goods/shared/hooks/garden/useAdminGardenWorkspaceSelection", () => ({
  useAdminGardenWorkspaceSelection: () => ({
    eligibleGardens: mockEligibleAdminGardens.current.eligibleGardens,
    selectedGarden: mockEligibleAdminGardens.current.resolvedDefaultGarden,
    setSelectedGarden: mockSetSelectedGarden,
    gardenOptions: mockEligibleAdminGardens.current.eligibleGardens.map((garden) => ({
      id: garden.id,
      name: garden.name,
      location: garden.location,
    })),
    handleSelectGarden: vi.fn(),
  }),
}));

vi.mock("@green-goods/shared/hooks/garden/useEligibleAdminGardens", () => ({
  useEligibleAdminGardens: () => mockEligibleAdminGardens.current,
}));

vi.mock("@green-goods/shared/hooks/garden/useGardenDerivedState", () => ({
  useGardenDerivedState: ({
    openSection,
  }: {
    openSection: (tab: "work", section: string) => void;
  }) => ({
    overviewAlerts: [
      {
        key: "work-critical",
        severity: "critical",
        label: "3 work submissions need review",
        onAction: () => openSection("work", "queue"),
      },
    ],
    activityEvents: [],
    reviewQueue: {
      waitingByBand: { under2d: 0, days2to7: 0, weeks1to2: 0, over2w: 0 },
      waitingByBandComplete: true,
      waitingOverWeekCount: 0,
    },
  }),
}));

// The Hub bell's changes since this device last showed the sheet (PRD-1536).
vi.mock("@green-goods/shared/hooks/garden/useGardenNotifications", () => ({
  useHubGardenChanges: () => ({
    changes: [
      {
        kind: "joined",
        id: "role:r1",
        at: Math.floor(Date.now() / 1000),
        isNew: true,
        account: "0x3333333333333333333333333333333333333333",
        role: "gardener",
      },
    ],
    canManage: true,
    joinRequestsWaiting: undefined,
    isLoading: false,
    isError: false,
    markSeen: () => {},
  }),
}));

vi.mock("@green-goods/shared/hooks/garden/useGardenDetailData", () => ({
  useGardenDetailData: (id?: string) => ({
    garden: id ? { id: "garden-1", name: "Garden One", chainId: 10 } : undefined,
    fetching: false,
    error: null,
    assessments: [],
    fetchingAssessments: false,
    assessmentsError: null,
    roleMembers: {
      owner: [],
      steward: [],
      evaluator: [],
      gardener: [],
      funder: [],
      community: [],
    },
    gardenVaults: [],
    vaultsLoading: false,
    endowmentByAsset: [],
    hasEndowment: false,
    allocations: [],
    allocationsLoading: false,
    works: [],
    worksLoading: false,
    hypercerts: [],
    hypercertsLoading: false,
  }),
}));

vi.mock("@green-goods/shared/hooks/navigation/useGardenUrlSync", () => ({
  useGardenUrlSync: mockUseGardenUrlSync,
}));

vi.mock("@green-goods/shared/hooks/roles/useEffectiveToolbarPermissions", () => ({
  useEffectiveToolbarPermissions: () => ({
    showWork: true,
    showGarden: true,
    showCommunity: true,
    showActions: true,
    isLoading: false,
  }),
}));

vi.mock("@green-goods/shared/stores/useAdminStore", () => ({
  useAdminStore: (
    selector: (state: {
      selectedGarden: null;
      setSelectedGarden: typeof mockSetSelectedGarden;
    }) => unknown
  ) =>
    selector({
      selectedGarden: null,
      setSelectedGarden: mockSetSelectedGarden,
    }),
  useStaleGardenGuard: mockUseStaleGardenGuard,
}));

vi.mock("@green-goods/shared/utils/relativeTime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@green-goods/shared/utils/relativeTime")>();
  return { ...actual, formatRelativeTime: () => "5 minutes ago" };
});
vi.mock("@green-goods/shared/hooks/profile/useProfileAvatar", () => ({
  useResolvedProfileAvatar: () => ({
    avatarUri: "https://cdn.example/avatar.webp",
    error: null,
    isLoading: false,
    record: null,
    source: "app",
  }),
}));

vi.mock("@/components/Layout/CommandPalette", () => ({
  CommandPalette: () => null,
}));

vi.mock("@/components/ConnectButton", () => ({
  ConnectButton: () => <button type="button">Connect Wallet</button>,
}));

vi.mock("@/components/Layout/PageTransition", async () => {
  const ReactModule = await import("react");
  // useRouteBackedLeftSheetConfig was re-homed from @green-goods/shared to the
  // admin-local left-sheet channel; import it from there so it publishes into
  // the same provider instance CanvasLayout mounts.
  const { useRouteBackedLeftSheetConfig } = await import("@/components/Layout/leftSheetChannel");

  return {
    PageTransition: () => {
      useRouteBackedLeftSheetConfig(mockRouteLeftSheetConfig.current);
      return ReactModule.createElement("div", null, "Page Transition");
    },
  };
});

vi.mock("@/components/Layout/AccountProfilePanel", () => ({
  AccountProfilePanel: () => <div>Profile Panel</div>,
  AccountProfilePanelContainer: () => <div>Profile Panel</div>,
}));

vi.mock("@/components/Layout/AccountSettingsPanel", () => ({
  AccountSettingsPanel: () => <div>Settings Panel</div>,
}));

import { CanvasLayout } from "@/components/Layout/CanvasLayout";
import CanvasShell from "@/routes/CanvasShell";

describe("CanvasLayout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    mockAuthState.current = {
      isAuthenticated: true,
      eoaAddress: "0x1234567890123456789012345678901234567890",
      isReady: true,
      authMode: "wallet",
      signOut: vi.fn(),
    };
    mockEligibleAdminGardens.current = {
      eligibleGardens: [createGardenFixture()],
      resolvedDefaultGarden: createGardenFixture(),
      persistedGardenId: null,
      scopeKey: "0x123:10",
      canCreateGarden: true,
      isLoaded: true,
      isError: false,
      deploymentPermissionsError: false,
      hasStaleBaseList: false,
    };
    mockUseGardenUrlSync.mockReturnValue({
      gardenId: null,
      tab: null,
      item: null,
      setGarden: mockSetUrlGarden,
      setTab: vi.fn(),
      setFilter: vi.fn(),
      openItem: vi.fn(),
      closeItem: vi.fn(),
    });
    mockRouteLeftSheetConfig.current = null;
    useSheetOrchestratorStore.setState({
      activeSheet: null,
      activeContentId: null,
      viewStates: {},
    });
  });

  it.each(["/review", "/garden", "/community"])(
    "redirects %s to home after the wallet loses every eligible garden",
    async (route) => {
      mockEligibleAdminGardens.current = {
        ...mockEligibleAdminGardens.current,
        eligibleGardens: [],
        resolvedDefaultGarden: null,
      };
      const router = createMemoryRouter(
        [
          { path: "/", element: <div>Access home</div> },
          { path: "*", element: <CanvasLayout /> },
        ],
        { initialEntries: [route] }
      );
      renderWithProviders(<RouterProvider router={router} />);
      await waitFor(() => expect(router.state.location.pathname).toBe("/"));
      expect(router.state.historyAction).toBe("REPLACE");
      router.dispose();
    }
  );

  it("mounts canvas state sync hooks and exposes Actions in the toolbar", () => {
    renderWithProviders(
      <MemoryRouter initialEntries={["/actions"]}>
        <CanvasLayout />
      </MemoryRouter>
    );

    expect(mockUseGardenUrlSync).toHaveBeenCalled();
    expect(mockUseStaleGardenGuard).not.toHaveBeenCalled();
    expect(screen.getByText("Actions")).toBeInTheDocument();
    expect(screen.getByTestId("active-path")).toHaveTextContent("/actions");
  });

  it.each([
    ["/review/work/attestation-1", "/review"],
    ["/review/work/submit", "/review"],
    ["/community/endowment/vault", "/community"],
    ["/garden/impact/hypercerts/hc-123", "/garden"],
    ["/actions/action-1", "/actions"],
    ["/profile", "/profile"],
  ])("maps %s to the %s navigation slot", (route, expectedActivePath) => {
    renderWithProviders(
      <MemoryRouter initialEntries={[route]}>
        <CanvasLayout />
      </MemoryRouter>
    );

    expect(screen.getByTestId("active-path")).toHaveTextContent(expectedActivePath);
  });

  it("keeps NavigationBar props stable across Review tab route changes", async () => {
    const router = createMemoryRouter([{ path: "*", element: <CanvasLayout /> }], {
      initialEntries: ["/review/work"],
    });

    renderWithProviders(<RouterProvider router={router} />);

    expect(screen.getByTestId("active-path")).toHaveTextContent("/review");
    expect(mockNavigationBarProps).toHaveBeenCalledTimes(1);
    const firstProps = mockNavigationBarProps.mock.calls[0]?.[0];

    await act(async () => {
      await router.navigate("/review/assess");
    });
    await act(async () => {
      await router.navigate("/review/certify");
    });
    await act(async () => {
      await router.navigate("/review/confirm");
    });

    expect(screen.getByTestId("active-path")).toHaveTextContent("/review");
    expect(mockNavigationBarProps).toHaveBeenCalledTimes(1);
    expect(mockNavigationBarProps.mock.calls[0]?.[0].slots).toBe(firstProps.slots);
    expect(mockNavigationBarProps.mock.calls[0]?.[0].activePath).toBe("/review");
    expect(mockNavigationBarProps.mock.calls[0]?.[0].onNavigate).toBe(firstProps.onNavigate);
  });

  // One chip on both surfaces: the Hub's avatar is the garden's banner too (DL-124).
  it("hands the chip the selected garden's banner for its avatar", () => {
    mockEligibleAdminGardens.current = {
      ...mockEligibleAdminGardens.current,
      resolvedDefaultGarden: {
        ...createGardenFixture(),
        bannerImage: "https://cdn.example/garden-one.webp",
      },
    };

    renderWithProviders(
      <MemoryRouter initialEntries={["/review"]}>
        <CanvasLayout />
      </MemoryRouter>
    );

    expect(mockGardenChipProps).toHaveBeenLastCalledWith(
      expect.objectContaining({
        selectedGarden: {
          id: "garden-1",
          name: "Garden One",
          bannerImage: "https://cdn.example/garden-one.webp",
        },
      })
    );
  });

  it("renders AppBar above the main workspace and keeps NavigationBar pure", () => {
    renderWithProviders(
      <MemoryRouter initialEntries={["/review"]}>
        <CanvasLayout />
      </MemoryRouter>
    );

    expect(screen.getByTestId("top-context-bar")).toBeInTheDocument();
    expect(screen.getByTestId("top-context-garden")).toHaveTextContent("Garden Chip");
    expect(screen.getByTestId("navigation-bar")).toBeInTheDocument();
    expect(mockGardenChipProps).toHaveBeenCalledWith(
      expect.objectContaining({
        gardens: [{ id: "garden-1", name: "Garden One" }],
        showCreateGardenAction: false,
      })
    );
    expect(mockAppBarProps.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        onOpenSearch: expect.any(Function),
        onOpenNotifications: expect.any(Function),
        profileImageSrc: "https://cdn.example/avatar.webp",
      })
    );
  });

  it("switches gardens through the URL-aware selector", async () => {
    const user = userEvent.setup();
    const gardenOne = createGardenFixture({
      id: "garden-1",
      tokenAddress: "0x1111111111111111111111111111111111111111",
      name: "Garden One",
      location: "Quito",
    });
    const gardenTwo = createGardenFixture({
      id: "garden-2",
      tokenAddress: "0x2222222222222222222222222222222222222222",
      name: "Garden Two",
      location: "Lisbon",
    });
    mockEligibleAdminGardens.current = {
      eligibleGardens: [gardenOne, gardenTwo],
      resolvedDefaultGarden: gardenOne,
      persistedGardenId: null,
      scopeKey: "0x123:10",
      canCreateGarden: true,
      isLoaded: true,
      isError: false,
      deploymentPermissionsError: false,
      hasStaleBaseList: false,
    };

    renderWithProviders(
      <MemoryRouter
        initialEntries={["/review/work?gardenAddress=0x1111111111111111111111111111111111111111"]}
      >
        <CanvasLayout />
      </MemoryRouter>
    );

    await user.click(screen.getByRole("button", { name: "Select Garden Two" }));

    expect(mockSetUrlGarden).toHaveBeenCalledWith(gardenTwo);
    expect(mockSetSelectedGarden).not.toHaveBeenCalledWith(gardenTwo);
  });

  it("passes onOpenProfile to AppBar on desktop", () => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query === "(min-width: 600px)",
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    renderWithProviders(
      <MemoryRouter initialEntries={["/review"]}>
        <CanvasLayout />
      </MemoryRouter>
    );

    expect(mockAppBarProps.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        onOpenProfile: expect.any(Function),
        onOpenSettings: expect.any(Function),
      })
    );
  });

  it("opens settings content in a side sheet from the desktop settings trigger", async () => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query === "(min-width: 600px)",
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    const user = userEvent.setup();

    renderWithProviders(
      <MemoryRouter initialEntries={["/review"]}>
        <CanvasLayout />
      </MemoryRouter>
    );

    await user.click(screen.getByRole("button", { name: "Open Settings" }));

    await waitFor(() => {
      expect(screen.getByTestId("admin-side-sheet-content")).toBeInTheDocument();
    });
    expect(screen.getByRole("dialog").className).toContain("sm:top-[var(--admin-sheet-top)]");
    expect(screen.getByRole("dialog").className).toContain("sm:bottom-[var(--admin-sheet-bottom)]");
    expect(screen.getByRole("dialog").className).toContain("sm:w-[var(--admin-side-sheet-width)]");
  });

  it("opens profile content in a side sheet from the desktop profile trigger", async () => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query === "(min-width: 600px)",
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    const user = userEvent.setup();

    renderWithProviders(
      <MemoryRouter initialEntries={["/review"]}>
        <CanvasLayout />
      </MemoryRouter>
    );

    await user.click(screen.getByRole("button", { name: "Open Profile" }));

    await waitFor(() => {
      expect(screen.getByTestId("admin-side-sheet-content")).toBeInTheDocument();
    });
  });

  it("opens data-backed notifications content in a side sheet", async () => {
    const user = userEvent.setup();

    renderWithProviders(
      <MemoryRouter initialEntries={["/review"]}>
        <CanvasLayout />
      </MemoryRouter>
    );

    await user.click(screen.getByRole("button", { name: "Open Notifications" }));

    await waitFor(() => {
      expect(screen.getByTestId("admin-side-sheet-content")).toBeInTheDocument();
    });
    expect(screen.getByTestId("notification-panel")).toHaveAttribute("data-loading", "false");
    expect(screen.getByText("3 work submissions need review")).toBeInTheDocument();
    expect(screen.getByText(/joined as Gardener/)).toBeInTheDocument();
  });

  it("keeps notifications empty until a garden detail record exists", async () => {
    mockEligibleAdminGardens.current = {
      eligibleGardens: [],
      resolvedDefaultGarden: null,
      persistedGardenId: null,
      scopeKey: "0x123:10",
      canCreateGarden: true,
      isLoaded: true,
      isError: false,
      deploymentPermissionsError: false,
      hasStaleBaseList: false,
    };

    const user = userEvent.setup();

    renderWithProviders(
      <MemoryRouter initialEntries={["/review"]}>
        <CanvasLayout />
      </MemoryRouter>
    );

    await user.click(screen.getByRole("button", { name: "Open Notifications" }));

    await waitFor(() => {
      expect(screen.getByTestId("admin-side-sheet-content")).toBeInTheDocument();
    });
    expect(screen.getByTestId("notification-panel")).toHaveAttribute("data-count", "0");
  });

  it("clears stale unregistered right-sheet content", async () => {
    useSheetOrchestratorStore.getState().openSheet("right", "legacy-right-panel");

    renderWithProviders(
      <MemoryRouter initialEntries={["/review"]}>
        <CanvasLayout />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(useSheetOrchestratorStore.getState().activeSheet).toBeNull();
    });
    expect(screen.queryByTestId("admin-side-sheet-content")).not.toBeInTheDocument();
  });

  it("rings the skip link in the Hub's focus role, not the browser's own ring", () => {
    renderWithProviders(
      <MemoryRouter initialEntries={["/review"]}>
        <CanvasLayout />
      </MemoryRouter>
    );

    // One solid 2px ring in the workspace tone, 2px off the link's fill (DL-098).
    const skipLink = screen.getByRole("link", { name: "Skip to Content" });
    expect(skipLink).toHaveAttribute("href", "#main-content");
    expect(skipLink.className).toContain("focus-visible:outline-2");
    expect(skipLink.className).toContain("focus-visible:outline-offset-2");
    expect(skipLink.className).toContain("focus-visible:outline-[rgb(var(--tone-focus-ring,");
  });

  it("does not apply pl-20 padding on main content", () => {
    renderWithProviders(
      <MemoryRouter initialEntries={["/review"]}>
        <CanvasLayout />
      </MemoryRouter>
    );

    const main = document.getElementById("main-content");
    expect(main).toBeTruthy();
    expect(main?.className).not.toContain("pl-20");
  });

  it("applies bottom padding for nav clearance", () => {
    renderWithProviders(
      <MemoryRouter initialEntries={["/review"]}>
        <CanvasLayout />
      </MemoryRouter>
    );

    const main = document.getElementById("main-content");
    expect(main?.getAttribute("style")).toContain("padding-bottom");
  });

  it("takes its side gutter and width cap from the shell tokens, never a fixed value", () => {
    renderWithProviders(
      <MemoryRouter initialEntries={["/review"]}>
        <CanvasLayout />
      </MemoryRouter>
    );

    // The phone gutter reaches the page through these two tokens (index.css).
    const main = document.getElementById("main-content");
    expect(main?.style.paddingInline).toMatch(/^var\(--admin-main-inline-gutter,/);
    expect(main?.style.maxWidth).toMatch(/^var\(--admin-main-max-width,/);
  });

  it("renders a left-inspector config as a centered dialog", async () => {
    mockRouteLeftSheetConfig.current = {
      title: "Mobile inspector",
      content: <div>Inspector content</div>,
      closeTo: "/actions",
    };

    renderWithProviders(
      <MemoryRouter initialEntries={["/actions/action-1"]}>
        <CanvasLayout />
      </MemoryRouter>
    );

    // Left/bottom sheets retired — the left-inspector config now renders as a
    // AdminDialog (full-screen scrim, not bounded to the sheet layer).
    const dialog = await screen.findByTestId("admin-dialog-body");
    expect(dialog).toHaveTextContent("Inspector content");
  });
});

function renderCanvasShell(initialEntry = "/review/work") {
  const router = createMemoryRouter([{ path: "*", element: <CanvasShell /> }], {
    initialEntries: [initialEntry],
  });
  renderWithProviders(<RouterProvider router={router} />);
  return router;
}

describe("CanvasShell access states", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAdminAccessState.current = {
      status: "ready",
      eligibleGardens: [createGardenFixture()],
      resolvedDefaultGarden: createGardenFixture(),
      hasStaleBaseList: false,
    };
  });

  it("renders the shared disconnected state for direct canvas bookmarks", () => {
    mockAdminAccessState.current = { status: "disconnected" };

    renderCanvasShell("/review/work");

    expect(screen.getByRole("button", { name: /connect wallet/i })).toBeInTheDocument();
    // The signed-out Hub is the boot screen's connect surface, with no top bar (PRD-1491).
    expect(screen.getByRole("heading", { name: "Connect to continue" })).toBeInTheDocument();
    expect(screen.queryByTestId("top-context-bar")).toBeNull();
    expect(screen.queryByText("Page Transition")).not.toBeInTheDocument();
  });

  it("renders the shared embedded-wallet state for direct canvas bookmarks", () => {
    const signOut = vi.fn();
    mockAdminAccessState.current = { status: "embedded-wallet", signOut };

    renderCanvasShell("/review/work");

    expect(screen.getByTestId("wallet-required-shell")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /sign out & sign in again/i })).toBeInTheDocument();
    expect(screen.queryByText("Page Transition")).not.toBeInTheDocument();
  });

  it("renders the shared no-access state for direct canvas bookmarks", () => {
    mockAdminAccessState.current = { status: "no-access", canCreateGarden: false };

    renderCanvasShell("/review/work");

    expect(screen.getByTestId("canvas-no-garden-access")).toBeInTheDocument();
    expect(screen.queryByText("Page Transition")).not.toBeInTheDocument();
  });

  it("renders the shared indexer-error state for direct canvas bookmarks", () => {
    mockAdminAccessState.current = { status: "indexer-error" };

    renderCanvasShell("/review/work");

    expect(screen.getByTestId("canvas-indexer-error")).toBeInTheDocument();
    expect(screen.queryByText("Page Transition")).not.toBeInTheDocument();
  });

  it("carries the refresh that follows a sent commitment act, because the admin has no queue provider", () => {
    // The act is sent from a dialog that closes as soon as it lands, so anything
    // mounted there is gone before the indexer catches up. The shell outlives it.
    // What the refresh does is proven in shared's commitment-completion-refresh test.
    renderCanvasShell("/review/work");

    expect(mockCommitmentCompletionRefresh).toHaveBeenCalled();
  });

  it("asks a steward for the one join-request signature once the role is known, and never a gardener (PRD-1694)", () => {
    const role = (overrides: Record<string, unknown>) => ({
      isSteward: false,
      isProtocolTeam: false,
      isProductLead: false,
      loading: false,
      ...overrides,
    });

    mockUseRole.mockReturnValue(role({ isSteward: true, loading: true }));
    renderCanvasShell("/review/work");
    expect(mockUseStewardReadGrant).toHaveBeenLastCalledWith({ requestOnSignIn: false });

    for (const [overrides, asks] of [
      [{ isSteward: true }, true],
      [{ isSteward: true, role: "deployer" }, true],
      [{ isProtocolTeam: true }, true],
      [{ isProductLead: true }, true],
      [{ role: "deployer" }, false],
      [{ role: "user" }, false],
    ] as const) {
      mockUseStewardReadGrant.mockClear();
      mockUseRole.mockReturnValue(role(overrides));
      renderCanvasShell("/review/work");
      expect(mockUseStewardReadGrant).toHaveBeenLastCalledWith({ requestOnSignIn: asks });
    }
  });

  it("keeps CanvasLayout as the ready shell for direct canvas bookmarks", () => {
    renderCanvasShell("/review/work");

    expect(mockEnsureBaseLists).toHaveBeenCalled();
    expect(screen.getByText("Page Transition")).toBeInTheDocument();
    expect(screen.getByTestId("navigation-bar")).toBeInTheDocument();
  });
});
