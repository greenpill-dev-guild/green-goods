/**
 * @vitest-environment happy-dom
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { GOVERNANCE_ENABLED } from "@green-goods/shared/config/app";
import { createMemoryRouter, RouterProvider, matchRoutes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FabProvider, useFabConfigValue } from "@green-goods/shared/components/Canvas/FabContext";
import { useViewActions } from "@green-goods/shared/components/Canvas/useViewActions";
import { buildReviewViewActions } from "@green-goods/shared/hooks/hub-ui/review/review.utils";
import { getAdminWorkspaceForPath } from "@green-goods/shared/utils/navigation/admin-routes";
import { getNetworkConfig } from "@green-goods/shared/config/blockchain";
import { getCurrentChain } from "@green-goods/shared/hooks/blockchain/useChainConfig";
import { NavigationBar } from "@/components/Shell";
import { adminCanvasRoutes } from "@/routes/views";
import { act, cleanup, renderWithProviders, screen, userEvent, waitFor } from "../test-utils";

vi.mock("@/routes/RequireRole", async () => {
  const { Outlet } = await vi.importActual<typeof import("react-router-dom")>("react-router-dom");
  return {
    default: () => <Outlet />,
  };
});
const viewer = vi.hoisted(() => ({ isProtocolTeam: true, isDeployer: false }));
vi.mock("@green-goods/shared/hooks/gardener/useRole", () => ({
  useRole: () => ({
    ...viewer,
    role: viewer.isDeployer ? "deployer" : "steward",
    isSteward: !viewer.isDeployer,
    loading: false,
  }),
}));

const mockCommunityPermission = vi.hoisted(() => ({ allowed: true }));
vi.mock("@green-goods/shared/hooks/roles/useEffectiveToolbarPermissions", () => ({
  useEffectiveToolbarPermissions: () => ({
    showCommunity: mockCommunityPermission.allowed,
    isLoading: false,
  }),
}));

// Keep the production lazy loaders: distinct module markers detect a route importing the wrong view.
vi.mock("@/views/Review", () => ({ default: () => <div data-testid="route-target">Review</div> }));
vi.mock("@/views/Garden", () => ({ default: () => <div data-testid="route-target">Garden</div> }));
vi.mock("@/views/Community", () => ({
  default: () => <div data-testid="route-target">Community</div>,
}));
vi.mock("@/views/Actions", () => ({
  default: () => <div data-testid="route-target">Actions</div>,
}));
vi.mock("@/views/Profile", () => ({
  default: () => <div data-testid="route-target">Profile</div>,
}));

const routers = new Set<ReturnType<typeof createMemoryRouter>>();
function createAdminCanvasRouter(initialEntry: string) {
  const router = createMemoryRouter([{ path: "/", children: adminCanvasRoutes }], {
    initialEntries: [initialEntry],
  });
  routers.add(router);
  return router;
}

async function renderAdminCanvasRoute(initialEntry: string) {
  const router = createAdminCanvasRouter(initialEntry);
  renderWithProviders(<RouterProvider router={router} />);
  await screen.findByTestId("route-target");
  expect(router.state.errors).toBeNull();
  return router;
}

const reviewCreateActions = [
  ["submit-work", "Submit Work"],
  ["create-assessment", "Create Assessment"],
  ["create-hypercert", "Create Hypercert"],
] as const;

const TestIcon = ({ className }: { className?: string }) => (
  <svg aria-hidden className={className} viewBox="0 0 16 16">
    <path d="M8 2 2 7h2v6h8V7h2L8 2Z" />
  </svg>
);

function ReviewMobileFabHarness({ navigate }: { navigate: (to: string) => void }) {
  const actions = buildReviewViewActions("work", true, true, navigate, {
    gardenId: "0xAAA",
  });
  useViewActions({ actions, isDesktop: false });

  const fab = useFabConfigValue();

  return (
    <NavigationBar
      slots={[
        {
          id: "review",
          label: "Review",
          labelId: "hub.nav.review",
          icon: TestIcon,
          path: "/review",
          visible: true,
        },
        {
          id: "garden",
          label: "Garden",
          labelId: "hub.nav.garden",
          icon: TestIcon,
          path: "/garden",
          visible: true,
        },
      ]}
      activePath="/review"
      onNavigate={vi.fn()}
      fab={fab}
    />
  );
}

describe("admin canvas runtime navigation", () => {
  beforeEach(() => {
    mockCommunityPermission.allowed = true;
    viewer.isProtocolTeam = true;
    viewer.isDeployer = false;
  });

  afterEach(() => {
    cleanup();
    for (const router of routers) router.dispose();
    routers.clear();
  });

  it("route-gates Community along with team campaign Cookies and Actions branches", () => {
    const topLevelRoutes = new Map(adminCanvasRoutes.map((route) => [route.path, route]));
    const cookiesRoute = topLevelRoutes.get("cookies");
    const actionsRoute = topLevelRoutes.get("actions");

    expect(cookiesRoute?.element).toBeTruthy();
    expect(cookiesRoute?.children?.map((route) => (route.index ? "index" : route.path))).toEqual([
      "index",
      "deploy",
    ]);
    expect(actionsRoute?.element).toBeTruthy();
    expect(actionsRoute?.children?.map((route) => (route.index ? "index" : route.path))).toEqual([
      "index",
      "create",
      ":id",
      ":id/edit",
    ]);
    expect(topLevelRoutes.has("actions/create")).toBe(false);
    expect(topLevelRoutes.get("community")?.element).toBeTruthy();
  });

  it.each([
    "/community",
    "/community/members",
    "/community/endowment/vault/deposit?gardenId=0xAAA&item=0xBBB",
    "/garden/members?gardenId=0xAAA",
  ])("redirects an evaluator away from %s to Review", async (entry) => {
    mockCommunityPermission.allowed = false;
    const router = await renderAdminCanvasRoute(entry);

    expect(router.state.location.pathname).toBe("/review/work");
    expect(screen.getByTestId("route-target")).toHaveTextContent("Review");
  });

  it.each([
    ["steward", "/cookies"],
    ["steward", "/cookies/deploy"],
    ["deployer", "/cookies"],
    ["deployer", "/cookies/deploy"],
  ])("ADM-218 denies a non-team %s at %s in place", async (role, entry) => {
    viewer.isProtocolTeam = false;
    viewer.isDeployer = role === "deployer";
    const router = createAdminCanvasRouter(entry);
    renderWithProviders(<RouterProvider router={router} />);

    expect(await screen.findByTestId("unauthorized")).toHaveTextContent(
      "You don't have permission to access this area."
    );
    expect(router.state.location.pathname).toBe(entry);
    expect(screen.queryByTestId("route-target")).not.toBeInTheDocument();
  });

  it.each([
    ["/cookies", "campaigns"],
    ["/cookies/deploy", "create-campaign-jar"],
  ])("ADM-218 sends the protocol team from %s to Payouts at %s", async (entry, item) => {
    const rootGarden = getNetworkConfig(getCurrentChain()).rootGarden?.address;
    const router = await renderAdminCanvasRoute(entry);

    expect(router.state.location.pathname).toBe("/community/payouts");
    const search = new URLSearchParams(router.state.location.search);
    expect(rootGarden).toBeTruthy();
    expect(search.get("gardenId")?.toLowerCase()).toBe(rootGarden?.toLowerCase());
    expect(search.get("item")).toBe(item);
  });

  it("redirects /review to canonical work mode while preserving shareable context", async () => {
    const router = await renderAdminCanvasRoute(
      "/review?view=history&gardenAddress=0xAAA&sort=oldest"
    );

    expect(router.state.location.pathname).toBe("/review/work");

    expect(router.state.location.search).toBe("?gardenAddress=0xAAA&sort=oldest");
  });

  it("redirects /garden to health and drops retired view query state", async () => {
    const router = await renderAdminCanvasRoute(
      "/garden?view=impact&gardenAddress=0xAAA&range=30d&section=activity"
    );

    expect(router.state.location.pathname).toBe("/garden/health");

    expect(router.state.location.search).toBe("?gardenAddress=0xAAA&range=30d&section=activity");
  });

  it("redirects /community to members and drops retired card/pool query state", async () => {
    const router = await renderAdminCanvasRoute(
      "/community?gardenAddress=0xAAA&card=vault&pool=hypercert&item=deposit-1"
    );

    expect(router.state.location.pathname).toBe("/community/members");

    expect(router.state.location.search).toBe("?gardenAddress=0xAAA&item=deposit-1");
  });

  it("serves Manage Members from the Community workspace and redirects the legacy garden path", async () => {
    // Canonical route renders in place — no redirect, workspace stays Community.
    const canonical = await renderAdminCanvasRoute("/community/members?gardenId=0xAAA");
    await waitFor(() => {
      expect(canonical.state.location.pathname).toBe("/community/members");
    });
    expect(canonical.state.location.search).toBe("?gardenId=0xAAA");
    expect(getAdminWorkspaceForPath(canonical.state.location.pathname)).toBe("community");

    // Legacy /garden/members deep links land on the canonical community route
    // with their garden context intact (membership is community-owned — the
    // NavigationBar tab must not flip to Garden).
    cleanup();
    const legacy = await renderAdminCanvasRoute("/garden/members?gardenId=0xAAA");
    await waitFor(() => {
      expect(legacy.state.location.pathname).toBe("/community/members");
    });
    expect(legacy.state.location.search).toBe("?gardenId=0xAAA");
    expect(getAdminWorkspaceForPath(legacy.state.location.pathname)).toBe("community");
  });

  it("opens Edit Garden over Health from its old address, keeping the URL's context", async () => {
    const router = await renderAdminCanvasRoute("/garden/settings?gardenId=0xAAA&range=90d");

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/garden/health");
    });
    expect(router.state.location.search).toBe("?gardenId=0xAAA&range=90d&item=edit-garden");
    expect(screen.getByTestId("route-target")).toHaveTextContent("Garden");
  });

  it.each([
    ["/review/work/submit", "/review/work", "submit-work"],
    ["/review/assess/create", "/review/assess", "create-assessment"],
    ["/review/certify/create", "/review/certify", "create-hypercert"],
  ])("opens %s's flow over its own stage, keeping the URL's context", async (oldPath, stage, item) => {
    const router = await renderAdminCanvasRoute(`${oldPath}?gardenId=0xAAA&sort=oldest`);

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(stage);
    });
    expect(router.state.location.search).toBe(`?gardenId=0xAAA&sort=oldest&item=${item}`);
    expect(screen.getByTestId("route-target")).toHaveTextContent("Review");
  });

  it("opens Review create flows over the stage from the shared action targets", async () => {
    for (const [id] of reviewCreateActions) {
      const router = await renderAdminCanvasRoute("/review/work?gardenId=0xAAA");
      const actions = buildReviewViewActions("work", true, true, router.navigate, {
        gardenId: "0xAAA",
      });

      await act(async () => {
        actions.find((action) => action.id === id)?.onClick();
      });

      await waitFor(() => {
        expect(router.state.location.search).toBe(`?gardenId=0xAAA&item=${id}`);
      });
      expect(router.state.location.pathname).toBe("/review/work");
      expect(screen.getByTestId("route-target")).toHaveTextContent("Review");
      expect(getAdminWorkspaceForPath(router.state.location.pathname)).toBe("review");
      cleanup();
    }
  });

  it("opens Review create flows over the stage from the mobile FAB speed-dial", async () => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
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

    for (const [id, label] of reviewCreateActions) {
      const user = userEvent.setup();
      const router = createAdminCanvasRouter("/review/work?gardenId=0xAAA");

      renderWithProviders(
        <FabProvider>
          <ReviewMobileFabHarness navigate={(to) => void router.navigate(to)} />
          <RouterProvider router={router} />
        </FabProvider>
      );

      await user.click(await screen.findByRole("button", { name: "Open Actions" }));
      await user.click(await screen.findByRole("menuitem", { name: label }));

      await waitFor(() => {
        expect(router.state.location.search).toBe(`?gardenId=0xAAA&item=${id}`);
      });
      expect(router.state.location.pathname).toBe("/review/work");
      expect(screen.getByTestId("route-target")).toHaveTextContent("Review");
      expect(getAdminWorkspaceForPath(router.state.location.pathname)).toBe("review");
      cleanup();
    }
  });

  it.each([
    "/community/endowment/vault",
    "/community/endowment/vault/deposit",
    "/community/endowment/vault/withdraw",
    "/community/resources/vault",
    "/community/resources/vault/deposit",
    "/community/resources/vault/withdraw",
    "/community/treasury/vault",
    "/community/treasury/vault/deposit",
    "/community/treasury/vault/withdraw",
  ])("keeps %s under the Community workspace with garden context", async (path) => {
    const router = await renderAdminCanvasRoute(`${path}?gardenId=0xAAA&item=0xBBB`);
    expect(router.state.location.pathname).toBe(path);
    expect(router.state.location.search).toBe("?gardenId=0xAAA&item=0xBBB");
    expect(screen.getByTestId("route-target")).toHaveTextContent("Community");
    expect(getAdminWorkspaceForPath(router.state.location.pathname)).toBe("community");
  });

  it("keeps /actions as the canonical action registry with shareable filters", async () => {
    const router = await renderAdminCanvasRoute(
      "/actions?sort=recent&domain=1&search=solar&lifecycle=active"
    );

    expect(router.state.location.pathname).toBe("/actions");

    expect(router.state.location.search).toBe(
      "?sort=recent&domain=1&search=solar&lifecycle=active"
    );
  });

  it.each([
    "create",
    "action%3A0xabc%2F1",
    "action%3A0xabc%2F1/edit",
  ])("keeps /actions/%s under Actions with shareable filters", async (child) => {
    const router = await renderAdminCanvasRoute(`/actions/${child}?sort=recent&search=solar`);
    expect(router.state.location.pathname).toBe(`/actions/${child}`);
    expect(router.state.location.search).toBe("?sort=recent&search=solar");
    expect(screen.getByTestId("route-target")).toHaveTextContent("Actions");
  });

  it.each([
    ["/review/work/work-7", "/review/work/work-7", "Review", { workId: "work-7" }],
    ["/review/confirm", "/review/confirm", "Review", {}],
    ["/review/confirm/9", "/review/confirm/9", "Review", { commitmentId: "9" }],
    ["/garden/pool", "/garden/pool", "Garden", {}],
    ["/garden/pool/seed", "/garden/pool/seed", "Garden", {}],
    ["/garden/pool/9", "/garden/pool/9", "Garden", { commitmentId: "9" }],
    ["/community/pools", "/community/coordination", "Community", {}],
    ["/review/assess", "/review/assess", "Review", {}],
    [
      "/review/assess/assessment-7",
      "/review/assess/assessment-7",
      "Review",
      { assessmentId: "assessment-7" },
    ],
    ["/review/certify", "/review/certify", "Review", {}],
    [
      "/review/certify/assessment-7",
      "/review/assess/assessment-7",
      "Review",
      { assessmentId: "assessment-7" },
    ],
    ["/review/history", "/review/work", "Review", {}],
    ["/review/history/event-7", "/review/work", "Review", {}],
    // Review lived under /hub until 2026-11-14; a saved link still lands in its place.
    ["/hub", "/review/work", "Review", {}],
    ["/hub/work/work-7", "/review/work/work-7", "Review", { workId: "work-7" }],
    ["/hub/confirm/9", "/review/confirm/9", "Review", { commitmentId: "9" }],
    [
      "/hub/certify/assessment-7",
      "/review/assess/assessment-7",
      "Review",
      { assessmentId: "assessment-7" },
    ],
    ["/hub/history/event-7", "/review/work", "Review", {}],
    [
      "/garden/impact/hypercerts/cert-7",
      "/garden/impact/hypercerts/cert-7",
      "Garden",
      { hypercertId: "cert-7" },
    ],
    ["/profile", "/profile", "Profile", {}],
    ...[
      "coordination/strategies",
      "coordination/signal-pool/0",
      "governance",
      "governance/strategies",
      "governance/signal-pool/action",
      "coordination/signal-pool/hypercert",
      "governance/signal-pool/0",
    ].map(
      (path) =>
        [
          `/community/${path}`,
          GOVERNANCE_ENABLED ? `/community/${path}` : "/community/coordination",
          "Community",
          GOVERNANCE_ENABLED && path.includes("signal-pool")
            ? { poolType: path.split("/").at(-1) }
            : {},
        ] as const
    ),
  ] as const)("resolves %s to its owning view and preserves context", async (entry, pathname, view, params) => {
    const router = await renderAdminCanvasRoute(`${entry}?gardenId=0xAAA&sort=oldest`);
    expect(router.state.location.pathname).toBe(pathname);
    expect(router.state.location.search).toBe("?gardenId=0xAAA&sort=oldest");
    expect(router.state.matches.at(-1)?.params).toEqual(params);
    expect(screen.getByTestId("route-target")).toHaveTextContent(view);
  });

  // The guide's half of DOCS-037, read from its source beside the redirects above. The published
  // page and the live Hub still need a person to compare them.
  it("keeps the steward guide saying community voting is off for as long as these routes redirect", () => {
    const guide = readFileSync(
      resolve(
        __dirname,
        "../../../../../docs/docs/community/steward-guide/funding-and-governance.mdx"
      ),
      "utf8"
    );
    const voting = guide.split("\n").filter((line) => line.includes("**Community voting"));
    expect(voting.some((line) => line.includes("switched off in the Hub"))).toBe(
      !GOVERNANCE_ENABLED
    );
  });

  it.each([
    "/assessments",
    "/endowments",
    "/gardens",
  ])("does not mount the retired %s route family", (path) => {
    expect(matchRoutes(adminCanvasRoutes, path)).toBeNull();
  });
});
