/**
 * IndexRoute Tests
 * @vitest-environment happy-dom
 *
 * IndexRoute replaces the old CanvasLayout home-state ladder. It must
 * render exactly one of:
 *   - spinner (loading)
 *   - WalletRequiredConnectShell (embedded auth)
 *   - connect prompt (unauthenticated)
 *   - <Navigate to="/review/work" /> (authenticated + eligible gardens)
 *   - CanvasGardenAccessState (authenticated + zero eligible gardens)
 */

import type React from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders, screen, userEvent } from "../test-utils";
vi.mock("@green-goods/shared/hooks/auth/useWalletModalOpen", () => ({
  useWalletModalOpen: () => false,
  useWalletModal: () => ({ openProviders: vi.fn() }),
}));

vi.mock("@/components/Layout/StewardAccessRequest", () => ({
  StewardAccessRequestContainer: () => <button type="button">Request Steward Access</button>,
}));

const { mockNavigate, mockAuthState, mockEligibleAdminGardens } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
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
      eligibleGardens: [] as Array<{ id: string; name: string; location: string }>,
      resolvedDefaultGarden: null as { id: string; name: string; location: string } | null,
      persistedGardenId: null,
      scopeKey: "0x123:10",
      canCreateGarden: true,
      isLoaded: true,
      isError: false,
      hasStaleBaseList: false,
    },
  },
}));

vi.mock("@/components/Shell", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/Shell")>()),
  AppBar: (props: { gardenChip: React.ReactNode }) => (
    <div data-testid="top-context-bar">{props.gardenChip}</div>
  ),
  MainSheet: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="main-sheet">{children}</div>
  ),
}));

vi.mock("@green-goods/shared/hooks/admin-ui/useAdminAccessState", () => ({
  useAdminAccessState: () => {
    const auth = mockAuthState.current;
    const eligible = mockEligibleAdminGardens.current;
    if (!auth.isReady || (auth.isAuthenticated && !eligible.isLoaded)) {
      return { status: "checking" };
    }
    if (auth.authMode === "embedded") {
      return { status: "embedded-wallet", signOut: auth.signOut };
    }
    if (!auth.isAuthenticated || !auth.eoaAddress) {
      return { status: "disconnected" };
    }
    if (eligible.eligibleGardens.length > 0) {
      return {
        status: "ready",
        eligibleGardens: eligible.eligibleGardens,
        resolvedDefaultGarden: eligible.resolvedDefaultGarden,
        hasStaleBaseList: eligible.hasStaleBaseList,
      };
    }
    if (eligible.isError) {
      return { status: "indexer-error" };
    }
    return { status: "no-access", canCreateGarden: eligible.canCreateGarden };
  },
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

vi.mock("@green-goods/shared/hooks/garden/useEligibleAdminGardens", () => ({
  useEligibleAdminGardens: () => mockEligibleAdminGardens.current,
}));

vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    Navigate: ({ to }: { to: string }) => <div data-testid="navigate" data-to={to} />,
  };
});

vi.mock("@/components/ConnectButton", () => ({
  ConnectButton: () => <button type="button">Connect Wallet</button>,
}));

import IndexRoute from "@/routes/IndexRoute";

describe("IndexRoute", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.current = {
      isAuthenticated: true,
      eoaAddress: "0x1234567890123456789012345678901234567890",
      isReady: true,
      authMode: "wallet",
      signOut: vi.fn(),
    };
    mockEligibleAdminGardens.current = {
      eligibleGardens: [],
      resolvedDefaultGarden: null,
      persistedGardenId: null,
      scopeKey: "0x123:10",
      canCreateGarden: true,
      isLoaded: true,
      isError: false,
      hasStaleBaseList: false,
    };
  });

  it("renders a loading spinner while auth is not ready", () => {
    mockAuthState.current = { ...mockAuthState.current, isReady: false };

    renderWithProviders(
      <MemoryRouter initialEntries={["/"]}>
        <IndexRoute />
      </MemoryRouter>
    );

    expect(screen.getByRole("status", { name: "Opening your workspace…" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /connect wallet/i })).not.toBeInTheDocument();
  });

  it("renders a loading spinner while eligible gardens are still loading", () => {
    mockEligibleAdminGardens.current = {
      ...mockEligibleAdminGardens.current,
      isLoaded: false,
    };

    renderWithProviders(
      <MemoryRouter initialEntries={["/"]}>
        <IndexRoute />
      </MemoryRouter>
    );

    expect(screen.getByRole("status", { name: "Opening your workspace…" })).toBeInTheDocument();
  });

  it("renders the wallet-required shell for embedded auth", () => {
    mockAuthState.current = { ...mockAuthState.current, authMode: "embedded" };

    renderWithProviders(
      <MemoryRouter initialEntries={["/"]}>
        <IndexRoute />
      </MemoryRouter>
    );

    expect(screen.getByTestId("wallet-required-shell")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /sign out & sign in again/i })).toBeInTheDocument();
  });

  it("renders the connect prompt for unauthenticated users", () => {
    mockAuthState.current = {
      ...mockAuthState.current,
      isAuthenticated: false,
      eoaAddress: null,
      authMode: null,
    };

    renderWithProviders(
      <MemoryRouter initialEntries={["/"]}>
        <IndexRoute />
      </MemoryRouter>
    );

    expect(screen.getByRole("button", { name: /connect wallet/i })).toBeInTheDocument();
    // The signed-out Hub is the boot screen's connect surface, with no top bar (PRD-1491).
    expect(screen.getByRole("heading", { name: "Connect to continue" })).toBeInTheDocument();
    expect(screen.queryByTestId("top-context-bar")).toBeNull();
  });

  it("redirects to /review when authenticated with at least one eligible garden", () => {
    mockEligibleAdminGardens.current = {
      ...mockEligibleAdminGardens.current,
      eligibleGardens: [{ id: "garden-1", name: "Garden One", location: "Quito" }],
    };

    renderWithProviders(
      <MemoryRouter initialEntries={["/"]}>
        <IndexRoute />
      </MemoryRouter>
    );

    expect(screen.getByTestId("navigate")).toHaveAttribute("data-to", "/review/work");
  });

  it("opens garden creation from the no-access state when permitted", async () => {
    renderWithProviders(
      <MemoryRouter initialEntries={["/"]}>
        <IndexRoute />
      </MemoryRouter>
    );

    expect(screen.getByTestId("canvas-no-garden-access")).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: /create garden/i }));
    expect(mockNavigate).toHaveBeenCalledWith("/garden/create");
  });

  it("hides garden creation when the wallet lacks permission", () => {
    mockEligibleAdminGardens.current.canCreateGarden = false;
    renderWithProviders(
      <MemoryRouter>
        <IndexRoute />
      </MemoryRouter>
    );
    expect(screen.getByTestId("canvas-no-garden-access")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /create garden/i })).not.toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("renders the indexer-error state when useEligibleAdminGardens reports isError", () => {
    mockEligibleAdminGardens.current = {
      ...mockEligibleAdminGardens.current,
      isError: true,
    };

    renderWithProviders(
      <MemoryRouter initialEntries={["/"]}>
        <IndexRoute />
      </MemoryRouter>
    );

    expect(screen.getByTestId("canvas-indexer-error")).toBeInTheDocument();
    // The no-access copy must NOT show during an indexer outage — that was the
    // gaslight scenario the audit flagged.
    expect(screen.queryByTestId("canvas-no-garden-access")).not.toBeInTheDocument();
  });

  it("redirects to Review when role-confirmed gardens land via the stale-base-list cross-check", () => {
    // Simulates the steward/no-garden symptom: useGardens returned [] but
    // useRole proved a steward garden, so useEligibleAdminGardens injected
    // a stub. IndexRoute must redirect to Review instead of the no-access shell.
    mockEligibleAdminGardens.current = {
      ...mockEligibleAdminGardens.current,
      eligibleGardens: [{ id: "garden-stub", name: "Stub Garden", location: "" }],
      hasStaleBaseList: true,
    };

    renderWithProviders(
      <MemoryRouter initialEntries={["/"]}>
        <IndexRoute />
      </MemoryRouter>
    );

    expect(screen.getByTestId("navigate")).toHaveAttribute("data-to", "/review/work");
  });
});
