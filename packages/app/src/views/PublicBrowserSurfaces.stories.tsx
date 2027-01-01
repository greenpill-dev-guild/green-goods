import { createStore, delMany } from "idb-keyval";
import type { Meta, StoryObj } from "@storybook/react";
import { createMemoryRouter, RouterProvider, type RouteObject } from "react-router-dom";
import { WeeklyStewardClaim } from "../components/Public/WeeklyStewardClaim";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";
import { withClientAppRuntime } from "../../../shared/.storybook/decorators";
import { CLIENT_ROUTE_IDS, appRoutes } from "../config/routes";
import PublicShell from "../routes/PublicShell";
import Root from "../routes/Root";
import CookiesPage from "./Public/Cookies";
import GardensGallery from "./Public/Gardens";
import PublicHome from "./Public/Home";

function findRouteById(routes: RouteObject[], id: string): RouteObject | undefined {
  for (const route of routes) {
    if (route.id === id) {
      return route;
    }
    const match = route.children ? findRouteById(route.children, id) : undefined;
    if (match) {
      return match;
    }
  }

  return undefined;
}

function findAllRoutesByPath(routes: RouteObject[], path: string): RouteObject[] {
  const matches: RouteObject[] = [];
  for (const route of routes) {
    if (route.path === path) {
      matches.push(route);
    }
    if (route.children) {
      matches.push(...findAllRoutesByPath(route.children, path));
    }
  }
  return matches;
}

function requirePublicRoutePath(routeId: string, expectedPath: string) {
  const publicShell = findRouteById(appRoutes, CLIENT_ROUTE_IDS.publicShell);
  const publicRoute = findRouteById(publicShell?.children ?? [], routeId);

  if (!publicRoute || publicRoute.path !== expectedPath) {
    throw new Error(`Expected ${expectedPath} to remain under ${CLIENT_ROUTE_IDS.publicShell}.`);
  }

  return publicRoute.path;
}

function requirePublicIndexRoute(routeId: string) {
  const publicShell = findRouteById(appRoutes, CLIENT_ROUTE_IDS.publicShell);
  const publicRoute = findRouteById(publicShell?.children ?? [], routeId);

  if (!publicRoute || publicRoute.index !== true) {
    throw new Error(`Expected ${routeId} to remain the public-shell index route.`);
  }
}

function requireRedirectOnlyPublicRoute(routeId: string, expectedPath: string) {
  const publicShell = findRouteById(appRoutes, CLIENT_ROUTE_IDS.publicShell);
  const publicRoute = findRouteById(publicShell?.children ?? [], routeId);

  if (
    !publicRoute ||
    publicRoute.path !== expectedPath ||
    typeof publicRoute.loader !== "function" ||
    publicRoute.lazy
  ) {
    throw new Error(`Expected ${expectedPath} to remain a redirect-only public route.`);
  }
}

// Sentinel: /landing must stay as a legacy redirect under the public shell. If
// a future agent revives the old landing component route, this throws at module
// load before the story renders.
const landingPaths = findAllRoutesByPath(appRoutes, "landing");
if (landingPaths.length !== 1) {
  throw new Error(
    `Expected /landing to appear exactly once in appRoutes (under public-shell); found ${landingPaths.length}.`
  );
}
requirePublicIndexRoute(CLIENT_ROUTE_IDS.publicHome);
requireRedirectOnlyPublicRoute(CLIENT_ROUTE_IDS.publicLanding, "landing");

// The shell already renders the page's one `main`; the sentinel is only its content.
function PublicRouteSentinel({ title }: { title: string }) {
  return (
    <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
      <h1 className="text-2xl font-bold text-text-strong-950">{title}</h1>
    </div>
  );
}

const publicStoryRoutes: RouteObject[] = [
  {
    id: CLIENT_ROUTE_IDS.root,
    element: <Root />,
    children: [
      {
        id: CLIENT_ROUTE_IDS.publicShell,
        element: <PublicShell />,
        children: [
          {
            index: true,
            element: <PublicHome />,
          },
          {
            path: requirePublicRoutePath(CLIENT_ROUTE_IDS.publicGardens, "gardens"),
            element: <GardensGallery />,
          },
          {
            path: requirePublicRoutePath(CLIENT_ROUTE_IDS.publicCookies, "cookies"),
            element: <CookiesPage />,
          },
          {
            path: requirePublicRoutePath(CLIENT_ROUTE_IDS.publicFund, "fund"),
            element: <PublicRouteSentinel title="Fund" />,
          },
          {
            path: requirePublicRoutePath(CLIENT_ROUTE_IDS.publicImpact, "impact"),
            element: <PublicRouteSentinel title="Impact" />,
          },
          {
            path: requirePublicRoutePath(CLIENT_ROUTE_IDS.publicActions, "actions"),
            element: <PublicRouteSentinel title="Actions" />,
          },
        ],
      },
    ],
  },
];

function PublicBrowserRoute({ route }: { route: string }) {
  const router = createMemoryRouter(publicStoryRoutes, {
    initialEntries: [route],
  });

  return (
    <div className="min-h-screen bg-bg-white-0 text-text-strong-950">
      <RouterProvider router={router} />
    </div>
  );
}

// The hero's card rises in on arrival (editorial.css), so its title is not visible on the
// first frame. A check on hero content waits for the entrance instead of racing it, and looks
// the element up on each try.
const HERO_ENTRANCE = { timeout: 3000 };

const meta = {
  title: "Client/Public/BrowserSurfaces",
  tags: ["autodocs", "storybook-ci"],
  parameters: {
    layout: "fullscreen",
  },
  decorators: [withClientAppRuntime],
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const HomeRoute: Story = {
  render: () => <PublicBrowserRoute route="/" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("navigation", { name: "Main navigation" })).toBeVisible();
    // SiteHeader renders the logo link twice (desktop + mobile drawer), so use
    // findAllByRole and assert at least one is visible.
    const logoLinks = await canvas.findAllByRole("link", { name: "Green Goods" });
    expect(logoLinks.length).toBeGreaterThan(0);
    await expect(logoLinks[0]).toBeVisible();
    // Editorial hero title — the lede is part of the rich-formatted H1.
    await waitFor(
      () =>
        expect(
          canvas.getByRole("heading", { name: /good.*intentions.*green.*outcomes/i })
        ).toBeVisible(),
      HERO_ENTRANCE
    );
    expect(canvas.queryByTestId("authenticated-nav")).not.toBeInTheDocument();
  },
};

export const GardensRouteShell: Story = {
  render: () => <PublicBrowserRoute route="/gardens" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("navigation", { name: "Main navigation" })).toBeVisible();
    expect(canvas.queryByTestId("authenticated-nav")).not.toBeInTheDocument();
  },
};

const storyAccount = "0x1111111111111111111111111111111111111111";
const storyJar = "0x2222222222222222222222222222222222222222";
export const WeeklyStewardClaimForm: Story = {
  beforeEach: async () => {
    const scope = [42161, storyJar, storyAccount].join(":");
    await delMany(
      ["draft:" + scope, "payment:" + scope],
      createStore("gg-weekly-claims-v3", "claims")
    );
  },
  render: () => (
    <div className="mx-auto max-w-md p-5">
      <WeeklyStewardClaim
        chainId={42161}
        disabled={false}
        account={storyAccount}
        claim={{ mutate: fn(), isPending: false }}
        jar={{
          jarAddress: storyJar,
          assetAddress: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
          fixedAmount: 24_000_000n,
          withdrawalType: "fixed",
          withdrawalInterval: 604800n,
          oneTimeWithdrawal: false,
          canClaimNow: true,
          isEligible: true,
        }}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("button", { name: "Start claim" }));
    const dialog = within(await screen.findByRole("dialog", { name: /Weekly claim/ }));
    await waitFor(() =>
      expect(dialog.getByRole("button", { name: "Record my story" })).toBeVisible()
    );
    await expect(dialog.getByRole("button", { name: "Next" })).toBeDisabled();
    await expect(dialog.queryByRole("button", { name: "Claim 24 USDC" })).toBeNull();
  },
};

export const CookiesRouteShell: Story = {
  render: () => <PublicBrowserRoute route="/cookies" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("navigation", { name: "Main navigation" })).toBeVisible();
    // The page swaps its loading hero for the loaded one, so the title is looked up afresh.
    await waitFor(
      () =>
        expect(
          canvas.getByRole("heading", { name: /shared.*cookie jars.*seasonal campaign work/i })
        ).toBeVisible(),
      HERO_ENTRANCE
    );
    expect(canvas.queryByTestId("authenticated-nav")).not.toBeInTheDocument();
  },
};

export const FundRouteShell: Story = {
  render: () => <PublicBrowserRoute route="/fund" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("navigation", { name: "Main navigation" })).toBeVisible();
    await expect(await canvas.findByRole("heading", { name: "Fund" })).toBeVisible();
    expect(canvas.queryByTestId("authenticated-nav")).not.toBeInTheDocument();
  },
};

export const ImpactRouteShell: Story = {
  render: () => <PublicBrowserRoute route="/impact" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("navigation", { name: "Main navigation" })).toBeVisible();
    await expect(await canvas.findByRole("heading", { name: "Impact" })).toBeVisible();
    expect(canvas.queryByTestId("authenticated-nav")).not.toBeInTheDocument();
  },
};

export const ActionsRouteShell: Story = {
  render: () => <PublicBrowserRoute route="/actions" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("navigation", { name: "Main navigation" })).toBeVisible();
    await expect(await canvas.findByRole("heading", { name: "Actions" })).toBeVisible();
    expect(canvas.queryByTestId("authenticated-nav")).not.toBeInTheDocument();
  },
};
