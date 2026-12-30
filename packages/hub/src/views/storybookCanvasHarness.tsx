import {
  createMemoryRouter,
  matchRoutes,
  RouterProvider,
  type RouteObject,
} from "react-router-dom";
import { useMemo } from "react";
import { CanvasLayout } from "@/components/Layout/CanvasLayout";
import { adminCanvasRoutes } from "@/routes/views";

export const ADMIN_ROUTE_STORY_QUERY_OPTIONS = { timeout: 5000 } as const;

type LazyRouteFn = Extract<NonNullable<RouteObject["lazy"]>, () => unknown>;
type ResolvedLazyRoute = Awaited<ReturnType<LazyRouteFn>>;

const resolvedLazyRoutes = new WeakMap<LazyRouteFn, ResolvedLazyRoute>();
const inflightLazyRoutes = new WeakMap<LazyRouteFn, Promise<ResolvedLazyRoute>>();

function resolveLazyRoute(lazy: LazyRouteFn): Promise<ResolvedLazyRoute> {
  const cached = resolvedLazyRoutes.get(lazy);
  if (cached) return Promise.resolve(cached);

  const pending = inflightLazyRoutes.get(lazy);
  if (pending) return pending;

  const request = Promise.resolve(lazy())
    .then((resolved) => {
      resolvedLazyRoutes.set(lazy, resolved);
      inflightLazyRoutes.delete(lazy);
      return resolved;
    })
    .catch((error) => {
      inflightLazyRoutes.delete(lazy);
      throw error;
    });
  inflightLazyRoutes.set(lazy, request);
  return request;
}

function collectLazyRoutes(routes: RouteObject[], target: Set<LazyRouteFn>): void {
  for (const route of routes) {
    if (typeof route.lazy === "function") {
      target.add(route.lazy);
    }
    if (route.children) {
      collectLazyRoutes(route.children, target);
    }
  }
}

/**
 * Resolve the lazy route view for `initialPath` before the story mounts and
 * `play()` starts. Production `adminCanvasRoutes` keeps its `lazy()` code
 * splits, while Storybook loads the matched view in the story's `loaders`
 * phase (covered by Vitest's `testTimeout`) instead of racing `play()`'s
 * query timeout against Vite on-demand module transformation.
 */
async function preloadAdminCanvasRoute(initialPath: string): Promise<void> {
  const pathname = initialPath.split(/[?#]/, 1)[0] || "/";
  const matches = matchRoutes(adminCanvasRoutes, pathname) ?? [];
  const lazyLoaders = new Set<LazyRouteFn>();

  for (const match of matches) {
    if (typeof match.route.lazy === "function") {
      lazyLoaders.add(match.route.lazy);
    }
  }

  // Redirect routes (for example `/garden/overview` -> `/garden/health`) do not
  // carry `lazy` on the matched entry itself; preload the workspace's routes so
  // the redirect target mounts synchronously too.
  if (lazyLoaders.size === 0 && matches.length > 0) {
    const workspaceRoute = matches[0]?.route;
    if (workspaceRoute) {
      collectLazyRoutes([workspaceRoute], lazyLoaders);
    }
  }

  await Promise.all(Array.from(lazyLoaders, resolveLazyRoute));
}

function readStoryInitialPath(args: unknown): string | undefined {
  if (typeof args !== "object" || args === null || !("initialPath" in args)) {
    return undefined;
  }
  const value = (args as { initialPath?: unknown }).initialPath;
  return typeof value === "string" ? value : undefined;
}

export function createAdminRouteStoryLoader(defaultInitialPath: string) {
  return async ({ args }: { args?: unknown }) => {
    const initialPath = readStoryInitialPath(args) ?? defaultInitialPath;
    await preloadAdminCanvasRoute(initialPath);
    return {};
  };
}

function StorybookCanvasHydrateFallback() {
  return (
    <div
      aria-label="Loading workspace"
      className="flex h-full min-h-[320px] items-center justify-center p-6"
      data-testid="storybook-canvas-hydrate-fallback"
    >
      <div className="h-8 w-8 animate-spin rounded-full border-4 border-stroke-sub border-t-primary-base" />
    </div>
  );
}

function withStorybookRoutes(routes: RouteObject[]): RouteObject[] {
  return routes.map((route) => {
    const lazy = typeof route.lazy === "function" ? route.lazy : undefined;
    const resolved = lazy ? resolvedLazyRoutes.get(lazy) : undefined;

    if (route.index === true) {
      if (resolved) {
        const { lazy: _omit, ...rest } = route;
        return {
          ...rest,
          ...resolved,
          HydrateFallback: route.HydrateFallback ?? StorybookCanvasHydrateFallback,
        };
      }
      return {
        ...route,
        HydrateFallback: route.HydrateFallback ?? StorybookCanvasHydrateFallback,
      };
    }

    const children = route.children ? withStorybookRoutes(route.children) : undefined;
    if (resolved) {
      const { lazy: _omit, ...rest } = route;
      return {
        ...rest,
        ...resolved,
        HydrateFallback: route.HydrateFallback ?? StorybookCanvasHydrateFallback,
        children,
      };
    }

    return {
      ...route,
      HydrateFallback: route.HydrateFallback ?? StorybookCanvasHydrateFallback,
      children,
    };
  });
}

function createStorybookAdminCanvasRouter(initialPath: string) {
  return createMemoryRouter(
    [
      {
        element: <CanvasLayout />,
        HydrateFallback: StorybookCanvasHydrateFallback,
        children: withStorybookRoutes(adminCanvasRoutes),
      },
    ],
    { initialEntries: [initialPath] }
  );
}

export function StorybookAdminCanvasRoute({ initialPath }: { initialPath: string }) {
  const router = useMemo(() => createStorybookAdminCanvasRouter(initialPath), [initialPath]);
  return <RouterProvider router={router} />;
}
