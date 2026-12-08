import { getDocumentScrollPosition } from "@green-goods/shared/hooks/ui/useDocumentScrollLock";
import { toastService } from "@green-goods/shared/components/Toast/toast.service";
import { consumeAppLaunchFallback } from "@green-goods/shared/utils/app/browser";
import { setBrowserReplayPath } from "@green-goods/shared/modules/app/posthog";
import { useIntl } from "react-intl";
import { lazy, Suspense, type SyntheticEvent, useEffect, useLayoutEffect, useRef } from "react";
import { Outlet, useLocation, useNavigationType } from "react-router-dom";
import { SiteHeader } from "@/components/Navigation/SiteHeader";
import { publicCuration } from "@/content/publicCuration";
import { markPublicContentReady } from "@/config/publicStartup";

const FocusedShell = lazy(() =>
  import("@/components/Navigation/FocusedSiteHeader").then((module) => ({
    default: module.FocusedShell,
  }))
);

const PUBLIC_SCROLL_PRESERVED_SEARCH_PARAMS = new Set(["manage"]);
const PUBLIC_SCROLL_DISMISSED_ON_MANAGEMENT_OPEN_SEARCH_PARAMS = new Set(["intent"]);

type PublicScrollPosition = {
  left: number;
  top: number;
};

type PublicRouteSnapshot = {
  hash: string;
  pathname: string;
  search: string;
};

function scrollPublicRootToTop() {
  window.scrollTo({ top: 0, left: 0, behavior: "auto" });
}

function readPublicScrollPosition(): PublicScrollPosition {
  return getDocumentScrollPosition();
}

function restorePublicScrollPosition(position: PublicScrollPosition) {
  window.scrollTo({ top: position.top, left: position.left, behavior: "auto" });
}

function scrollToHashTarget(hash: string): boolean {
  if (!hash) return false;
  const rawTargetId = hash.replace(/^#/, "");
  let targetId = rawTargetId;
  try {
    targetId = decodeURIComponent(rawTargetId);
  } catch {
    targetId = rawTargetId;
  }
  if (!targetId) return false;
  const target = document.getElementById(targetId);
  if (!target) return false;
  target.scrollIntoView({ block: "start", behavior: "auto" });
  return true;
}

function getChangedSearchParamNames(previousSearch: string, nextSearch: string): Set<string> {
  const previous = new URLSearchParams(previousSearch);
  const next = new URLSearchParams(nextSearch);
  const names = new Set([...previous.keys(), ...next.keys()]);
  const changed = new Set<string>();

  for (const name of names) {
    if (previous.getAll(name).join("\u0000") !== next.getAll(name).join("\u0000")) {
      changed.add(name);
    }
  }

  return changed;
}

function shouldPreservePublicSearchScroll(previousSearch: string, nextSearch: string): boolean {
  const previousParams = new URLSearchParams(previousSearch);
  const nextParams = new URLSearchParams(nextSearch);
  const changedParamNames = getChangedSearchParamNames(previousSearch, nextSearch);
  if (changedParamNames.size === 0) return false;

  if (
    Array.from(changedParamNames).every((name) => PUBLIC_SCROLL_PRESERVED_SEARCH_PARAMS.has(name))
  ) {
    return true;
  }

  const didOpenManagement =
    previousParams.get("manage") !== nextParams.get("manage") &&
    nextParams.get("manage") === "endowments";

  if (!didOpenManagement) return false;

  return Array.from(changedParamNames).every(
    (name) =>
      PUBLIC_SCROLL_PRESERVED_SEARCH_PARAMS.has(name) ||
      (PUBLIC_SCROLL_DISMISSED_ON_MANAGEMENT_OPEN_SEARCH_PARAMS.has(name) &&
        previousParams.has(name) &&
        !nextParams.has(name))
  );
}

function useLatestPublicScrollPositionRef() {
  const scrollPositionRef = useRef<PublicScrollPosition>({ left: 0, top: 0 });
  const interactionScrollPositionRef = useRef<PublicScrollPosition | null>(null);

  useEffect(() => {
    const scrollTarget = window;
    const updateScrollPosition = () => {
      scrollPositionRef.current = readPublicScrollPosition();
    };
    const captureInteractionScrollPosition = () => {
      interactionScrollPositionRef.current = readPublicScrollPosition();
    };

    updateScrollPosition();
    scrollTarget.addEventListener("scroll", updateScrollPosition, { passive: true });
    document.addEventListener("pointerdown", captureInteractionScrollPosition, {
      capture: true,
      passive: true,
    });
    document.addEventListener("click", captureInteractionScrollPosition, {
      capture: true,
      passive: true,
    });
    document.addEventListener("keydown", captureInteractionScrollPosition, { capture: true });

    return () => {
      scrollTarget.removeEventListener("scroll", updateScrollPosition);
      document.removeEventListener("pointerdown", captureInteractionScrollPosition, {
        capture: true,
      });
      document.removeEventListener("click", captureInteractionScrollPosition, { capture: true });
      document.removeEventListener("keydown", captureInteractionScrollPosition, { capture: true });
    };
  }, []);

  return { interactionScrollPositionRef, scrollPositionRef };
}

function usePublicRouteScrollReset() {
  const { hash, key, pathname, search } = useLocation();
  const navigationType = useNavigationType();
  const previousRouteRef = useRef<PublicRouteSnapshot | null>(null);
  // Preserve editorial management transitions alongside history-entry positions.
  const positionsRef = useRef<Map<string, PublicScrollPosition>>(new Map());
  const previousKeyRef = useRef<string | null>(null);
  const { interactionScrollPositionRef, scrollPositionRef } = useLatestPublicScrollPositionRef();

  useLayoutEffect(() => {
    const previousRoute = previousRouteRef.current;
    previousRouteRef.current = { hash, pathname, search };

    // Bank the outgoing entry's position before anything moves the container.
    // `scrollPositionRef` still holds where the previous route was left.
    if (previousKeyRef.current && previousKeyRef.current !== key) {
      positionsRef.current.set(previousKeyRef.current, scrollPositionRef.current);
    }
    const restoringKey = previousKeyRef.current === key ? null : key;
    previousKeyRef.current = key;

    const isInitialRender = previousRoute === null;
    const didPathnameChange = previousRoute?.pathname !== pathname;
    const didHashChange = previousRoute?.hash !== hash;
    const didSearchChange = previousRoute?.search !== search;

    if (
      !isInitialRender &&
      !didPathnameChange &&
      !didHashChange &&
      didSearchChange &&
      shouldPreservePublicSearchScroll(previousRoute.search, search)
    ) {
      const preservedPosition = interactionScrollPositionRef.current ?? scrollPositionRef.current;
      interactionScrollPositionRef.current = null;
      restorePublicScrollPosition(preservedPosition);
      const frame = requestAnimationFrame(() => restorePublicScrollPosition(preservedPosition));
      return () => cancelAnimationFrame(frame);
    }

    if (!isInitialRender && !didPathnameChange && !didHashChange && !didSearchChange) return;

    if (scrollToHashTarget(hash)) return;

    // Back/forward returns the reader to where they were. That was free while
    // `/gardens/:id` was a modal over a never-unmounting grid; as a route it is
    // not. PUSH and REPLACE still start at the top, and the initial render
    // reports POP, so it stays excluded.
    if (navigationType === "POP" && !isInitialRender) {
      const saved = restoringKey ? positionsRef.current.get(restoringKey) : undefined;
      // No banked position means this entry predates the current mount — a hard
      // reload mid-history, or a shell remount. Falling through to the top is
      // right: keeping the outgoing route's offset would drop the reader into
      // the middle of a page they have not seen.
      if (!saved) {
        scrollPublicRootToTop();
        interactionScrollPositionRef.current = null;
        scrollPositionRef.current = { left: 0, top: 0 };
        return;
      }
      // The scroll listener is asynchronous, so without this a fast
      // Back → Forward → Back banks the pre-restore position for this entry.
      scrollPositionRef.current = saved;
      // The incoming route has not painted yet, so the container has no height
      // to scroll within. Re-apply across the next two frames.
      restorePublicScrollPosition(saved);
      let second = 0;
      const first = requestAnimationFrame(() => {
        restorePublicScrollPosition(saved);
        second = requestAnimationFrame(() => restorePublicScrollPosition(saved));
      });
      return () => {
        cancelAnimationFrame(first);
        if (second) cancelAnimationFrame(second);
      };
    }

    scrollPublicRootToTop();
    interactionScrollPositionRef.current = null;
    scrollPositionRef.current = { left: 0, top: 0 };
  }, [
    hash,
    interactionScrollPositionRef,
    key,
    navigationType,
    pathname,
    scrollPositionRef,
    search,
  ]);
}

const prefetchedHeroImages = new Set<string>();

/** Warm only the link a reader is approaching; never compete with arrival for every hero. */
function prefetchPublicHeroOnIntent(event: SyntheticEvent) {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (connection?.saveData) return;

  const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
  if (!(link instanceof HTMLAnchorElement) || link.origin !== window.location.origin) return;
  const hashRouting = import.meta.env.VITE_USE_HASH_ROUTER === "true";
  if (hashRouting && !link.hash.startsWith("#/")) return;
  const pathname = hashRouting ? new URL(link.hash.slice(1), link.origin).pathname : link.pathname;
  const view = pathname.slice(1) as keyof typeof publicCuration.viewHeroImages;
  const src = pathname === "/" ? publicCuration.heroImagePath : publicCuration.viewHeroImages[view];
  if (typeof src !== "string" || prefetchedHeroImages.has(src)) return;

  prefetchedHeroImages.add(src);
  const image = new Image();
  image.decoding = "async";
  image.fetchPriority = "low";
  image.onerror = () => prefetchedHeroImages.delete(src);
  image.src = src;
}

/** Chat reporting ceremony pages use the focused shell instead of the editorial one. */
const FOCUSED_SHELL_PREFIX = "/agent/reporting/";

/**
 * PublicShell — layout wrapper for public routes (no auth required).
 *
 * Provides the SiteHeader (top navigation) and a main content area.
 * Used for the public-facing website experience (browser mode).
 */
export default function PublicShell() {
  useEffect(markPublicContentReady, []);
  const { pathname } = useLocation();
  const focused = pathname.startsWith(FOCUSED_SHELL_PREFIX);
  useLayoutEffect(() => {
    setBrowserReplayPath(pathname);
  }, [pathname]);
  usePublicRouteScrollReset();
  const { formatMessage } = useIntl();
  const fallbackPositionRef = useRef<PublicScrollPosition | null>(null);
  useEffect(() => {
    const position = fallbackPositionRef.current ?? consumeAppLaunchFallback();
    if (!position) return;
    fallbackPositionRef.current = position;
    const frame = requestAnimationFrame(() => {
      window.scrollTo({ ...position, behavior: "instant" });
      fallbackPositionRef.current = null;
      toastService.info({
        id: "app-launch-unavailable",
        message: formatMessage({
          id: "public.install.openFailed",
          defaultMessage: "Couldn’t open Green Goods. Open it from your apps.",
        }),
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [formatMessage]);

  // Reporting ceremony pages are transactional: no site navigation or install prompt. The focused
  // shell sets the website's surface itself (DL-121).
  if (focused) {
    return (
      <Suspense fallback={null}>
        <FocusedShell>
          <Outlet />
        </FocusedShell>
      </Suspense>
    );
  }

  return (
    // data-site gives shared buttons the website corner and weight (DL-026), including in
    // dialogs that portal out of this shell.
    <div
      className="flex min-h-screen flex-col bg-bg-white-0"
      data-site="website"
      onPointerOver={prefetchPublicHeroOnIntent}
      onPointerDown={prefetchPublicHeroOnIntent}
      onFocusCapture={prefetchPublicHeroOnIntent}
    >
      <SiteHeader />
      {/* The page's ground. This shell is one screen tall and the page runs past it, so until
          now the root's background was what showed behind a section that has not faded in
          yet. The root now takes the hero's and the footer's colour for the pull past either
          end of the page (index.css), so the white ground is painted here, under every
          section, and the root is seen only past the page's ends. */}
      <main className="vt-main flex flex-1 flex-col bg-bg-white-0">
        <Outlet />
      </main>
    </div>
  );
}
