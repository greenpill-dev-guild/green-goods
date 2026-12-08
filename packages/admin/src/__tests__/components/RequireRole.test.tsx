import { queryKeys } from "@green-goods/shared/config/query-keys/registry";
import { QueryClient } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { renderWithProviders } from "../test-utils";
import { IntlProvider } from "react-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import RequireRole from "@/routes/RequireRole";

const mockUseRole = vi.fn();

vi.mock("@green-goods/shared/hooks/gardener/useRole", () => ({
  useRole: () => mockUseRole(),
}));

const mockUseStewardReadGrant = vi.fn();

vi.mock("@green-goods/shared/hooks/garden/useGardenJoinRequests", () => ({
  useStewardReadGrant: (options: unknown) => mockUseStewardReadGrant(options),
}));

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>("react-router-dom");
  return {
    ...actual,
    Outlet: () => React.createElement("div", { "data-testid": "outlet" }, "Authorized Content"),
  };
});

const messages: Record<string, string> = {
  "app.admin.auth.unauthorized": "Unauthorized",
  "app.admin.auth.noPermission": "You don't have permission to access this area.",
  "app.admin.auth.requireRole": "To access this area, you need to be:",
  "app.admin.auth.requireDeployer":
    "Added to the deployment registry allowlist for contract management",
  "app.admin.auth.requireSteward": "A steward of at least one garden for garden management",
};

type RoleOverrides = {
  role?: "deployer" | "steward" | "user";
  loading?: boolean;
  deploymentPermissionsError?: boolean;
  isDeployer?: boolean;
  isSteward?: boolean;
  stewardGardens?: Array<{ id: string; name: string }>;
  deploymentPermissions?: {
    canDeploy?: boolean;
    isOwner?: boolean;
    isInAllowlist?: boolean;
  };
};

function buildRoleState(overrides: RoleOverrides = {}) {
  const { deploymentPermissions, ...rest } = overrides;
  return {
    role: "user" as const,
    loading: false,
    isDeployer: false,
    isSteward: false,
    stewardGardens: [] as Array<{ id: string; name: string }>,
    deploymentPermissions: {
      canDeploy: false,
      isOwner: false,
      isInAllowlist: false,
      ...deploymentPermissions,
    },
    ...rest,
  };
}

function renderWithIntl(ui: React.ReactElement) {
  return render(
    <IntlProvider locale="en" messages={messages}>
      {ui}
    </IntlProvider>
  );
}

describe("RequireRole", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders a loading spinner while roles are loading", () => {
    mockUseRole.mockReturnValue(
      buildRoleState({
        loading: true,
      })
    );

    renderWithIntl(<RequireRole allowedRoles={["deployer"]} />);

    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByTestId("outlet")).not.toBeInTheDocument();
  });

  it("renders nested routes when user has an allowed role", () => {
    mockUseRole.mockReturnValue(
      buildRoleState({
        role: "deployer",
        isDeployer: true,
        deploymentPermissions: {
          canDeploy: true,
          isOwner: true,
          isInAllowlist: true,
        },
      })
    );

    renderWithIntl(<RequireRole allowedRoles={["deployer"]} />);

    expect(screen.getByTestId("outlet")).toBeInTheDocument();
    expect(screen.queryByText("Unauthorized")).not.toBeInTheDocument();
  });

  it("shows guidance when a general user is unauthorized", () => {
    mockUseRole.mockReturnValue(buildRoleState());

    renderWithIntl(<RequireRole allowedRoles={["deployer"]} />);

    expect(screen.getByText("Unauthorized")).toBeInTheDocument();
    expect(screen.getByText("You don't have permission to access this area.")).toBeInTheDocument();
    expect(screen.getByText("To access this area, you need to be:")).toBeInTheDocument();
    expect(
      screen.getByText("Added to the deployment registry allowlist for contract management")
    ).toBeInTheDocument();
    expect(screen.queryByTestId("dashboard-layout-skeleton")).not.toBeInTheDocument();
  });

  it("offers a retry, not Unauthorized, when garden-creation permission never answered", () => {
    mockUseRole.mockReturnValue(
      buildRoleState({ role: "steward", isSteward: true, deploymentPermissionsError: true })
    );
    const invalidateQueries = vi.spyOn(QueryClient.prototype, "invalidateQueries");

    renderWithProviders(<RequireRole allowedRoles={["deployer"]} />);

    expect(screen.queryByText("Unauthorized")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: queryKeys.role.all });
    invalidateQueries.mockRestore();
  });

  it("shows an unauthorized message without user guidance for stewards", () => {
    mockUseRole.mockReturnValue(
      buildRoleState({
        role: "steward",
        isSteward: true,
        stewardGardens: [{ id: "1", name: "Test Garden" }],
      })
    );

    renderWithIntl(<RequireRole allowedRoles={["deployer"]} />);

    expect(screen.getByText("Unauthorized")).toBeInTheDocument();
    expect(screen.getByText("You don't have permission to access this area.")).toBeInTheDocument();
    expect(
      screen.queryByText("Added to the deployment registry allowlist for contract management")
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId("outlet")).not.toBeInTheDocument();
  });

  it("asks a steward for the one join-request signature only once the role is known (PRD-1694)", () => {
    mockUseRole.mockReturnValue(buildRoleState({ loading: true }));
    const { rerender } = renderWithIntl(<RequireRole allowedRoles={["steward"]} />);
    expect(mockUseStewardReadGrant).toHaveBeenLastCalledWith({ requestOnSignIn: false });

    mockUseRole.mockReturnValue(buildRoleState({ role: "steward", isSteward: true }));
    rerender(
      <IntlProvider locale="en" messages={messages}>
        <RequireRole allowedRoles={["steward"]} />
      </IntlProvider>
    );
    expect(mockUseStewardReadGrant).toHaveBeenLastCalledWith({ requestOnSignIn: true });

    mockUseRole.mockReturnValue(buildRoleState({ role: "user" }));
    rerender(
      <IntlProvider locale="en" messages={messages}>
        <RequireRole allowedRoles={["steward"]} />
      </IntlProvider>
    );
    expect(mockUseStewardReadGrant).toHaveBeenLastCalledWith({ requestOnSignIn: false });
  });
});
