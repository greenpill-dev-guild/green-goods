import type { Decorator } from "@storybook/react";
import {
  QueryClient,
  QueryClientProvider,
  type QueryKey,
} from "@tanstack/react-query";
import React, { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { IntlProvider, type IntlShape, useIntl } from "react-intl";
import {
  createMemoryRouter,
  MemoryRouter,
  type MemoryRouterProps,
  RouterProvider,
} from "react-router-dom";
import { useGlobals } from "storybook/preview-api";
import { custom } from "viem";
import { WagmiProvider, createConfig, mock } from "wagmi";
import { arbitrum, arbitrumSepolia, mainnet, sepolia } from "wagmi/chains";
import toast from "react-hot-toast";
import { createProofToasts } from "../src/components/Toast/presets/proof";
import { createQueueToasts } from "../src/components/Toast/presets/queue";
import { ToastViewport } from "../src/components/Toast/ToastViewport";
import { JobQueueProvider } from "../src/providers/JobQueue";
import { WorkProvider } from "../src/providers/Work";
import { AppContext, supportedLanguages } from "../src/providers/App";
import { DevAuthProvider } from "../src/providers/DevAuthProvider";
import {
  DEV_MOCK_AUTH_ADDRESSES,
  type DevMockAuthRole,
} from "../src/providers/DevAuthProvider";
import { useAdminStore, type Garden as AdminStoreGarden } from "../src/stores/useAdminStore";
import { type ListingSubmission, listingSubmissionKey, useListingSubmissionStore } from "../src/stores/useListingSubmissionStore";
import { resetAdminStoryState } from "./adminStoryIsolation";
import { STORYBOOK_NOW_SECONDS } from "./fixtures";
import messages from "../src/i18n/en.json";
import es from "../src/i18n/es.json";
import pt from "../src/i18n/pt.json";

export { DEV_MOCK_AUTH_ADDRESSES };

/**
 * Freeze wall-clock time inside the Storybook preview iframe so fixture
 * timestamps align with components that still call `Date.now()` or
 * `new Date()` (e.g. `ActiveListingsTable` activity checks,
 * `formatRelativeTime`). Applied once at module load — the preview
 * iframe is an isolated realm, so this does NOT leak to the Storybook
 * manager UI or anything outside Storybook.
 *
 * Covers the three entry points components use:
 *   - `Date.now()`
 *   - `new Date()` (zero-arg → frozen instant)
 *   - `Date()` as a function (rare, but mirrors native behavior)
 *
 * All other Date constructor forms (`new Date(ms)`,
 * `new Date("2026-05-01")`) pass through unchanged, so explicit fixture
 * dates still work.
 */
function installFrozenClock(): void {
  // Idempotent — guards against double-install if the preview reloads
  // module graph (HMR).
  const w = globalThis as typeof globalThis & {
    __greenGoodsStorybookClockInstalled?: boolean;
  };
  if (w.__greenGoodsStorybookClockInstalled) return;
  w.__greenGoodsStorybookClockInstalled = true;

  const FROZEN_MS = STORYBOOK_NOW_SECONDS * 1000;
  const NativeDate = globalThis.Date;

  const FrozenDate = function (this: unknown, ...args: unknown[]) {
    if (!(this instanceof FrozenDate)) {
      // `Date()` called as a function returns a string — mirror native behavior.
      return new NativeDate(FROZEN_MS).toString();
    }
    if (args.length === 0) {
      return new NativeDate(FROZEN_MS);
    }
    // biome-ignore lint/suspicious/noExplicitAny: constructor passthrough
    return new (NativeDate as any)(...(args as [unknown]));
  } as unknown as DateConstructor;

  Object.defineProperty(FrozenDate, "prototype", {
    value: NativeDate.prototype,
  });
  Object.setPrototypeOf(FrozenDate, NativeDate);
  FrozenDate.UTC = NativeDate.UTC;
  FrozenDate.parse = NativeDate.parse;
  FrozenDate.now = () => FROZEN_MS;

  globalThis.Date = FrozenDate;
}

// Install at module load so every story — including those that don't
// opt into any decorator — renders against the fixed clock.
if (typeof window !== "undefined") {
  installFrozenClock();
}

function createStorybookQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        staleTime: Infinity,
      },
    },
  });
}

const MESSAGES = { en: messages, es, pt } as const;
type StorybookLocale = keyof typeof MESSAGES;

/** Every story reads in the toolbar's language (`globals.locale`); English until one is picked. */
export const withI18n: Decorator = (Story, context) => {
  const picked = context.globals.locale as string | undefined;
  const locale: StorybookLocale = picked && picked in MESSAGES ? (picked as StorybookLocale) : "en";
  return (
    <IntlProvider locale={locale} messages={MESSAGES[locale]}>
      <Story />
    </IntlProvider>
  );
};

export const withQueryClient: Decorator = (Story, context) => {
  const queryClient = useMemo(() => createStorybookQueryClient(), [context.id]);

  useEffect(() => {
    return () => {
      queryClient.clear();
    };
  }, [queryClient]);

  return (
    <QueryClientProvider client={queryClient}>
      <Story />
    </QueryClientProvider>
  );
};

export const withAdminStoryIsolation: Decorator = (Story, context) => {
  useMemo(() => {
    resetAdminStoryState();
    return context.id;
  }, [context.id]);

  return <Story />;
};

/**
 * Surface parity. One Storybook build serves shared, admin, and client stories,
 * so each surface's tokens must load only for that surface's stories. The
 * surface is stamped on <html> as `data-surface` (so dialogs and sheets that
 * portal out of the story still match) and the CSS in `surfaces.css` keys off
 * it: the admin M3 type scale, Plus Jakarta Sans, and the Tier 1a colour
 * aliases for `admin`; the client typography rules for `app` and `website`;
 * and `data-site="website"` (the public shell's attribute, DL-026) around
 * website stories so the shared buttons take the capsule corner and semibold
 * label (DL-089).
 *
 * `withSurface` runs globally (preview.tsx) and infers the surface from the
 * story title — `Admin/*` → admin, `Client/Public/*` and `Public/*` → website,
 * everything else → app. A story overrides it with `parameters.surface`, which
 * keeps a single surface root: a root nested by a story decorator would be
 * overwritten by this outer one, whose layout effect runs after its child's.
 */
export type StorySurface = "app" | "website" | "admin";

export function surfaceForTitle(title: string): StorySurface {
  if (/^(Admin\/|Design System\/Admin)/.test(title)) return "admin";
  if (/^(Client\/Public\/|Public\/|Design System\/Website)/.test(title)) return "website";
  return "app";
}

function SurfaceRoot({ surface, children }: { surface: StorySurface; children: React.ReactNode }) {
  useLayoutEffect(() => {
    document.documentElement.dataset.surface = surface;
    return () => {
      delete document.documentElement.dataset.surface;
    };
  }, [surface]);

  if (surface === "website") {
    return (
      <div data-site="website" className="contents">
        {children}
      </div>
    );
  }
  return <>{children}</>;
}

export const withSurface: Decorator = (Story, context) => {
  const surface =
    (context.parameters.surface as StorySurface | undefined) ?? surfaceForTitle(context.title);
  return (
    <SurfaceRoot surface={surface}>
      <Story />
    </SurfaceRoot>
  );
};

export const withTheme: Decorator = (Story) => {
  const [{ theme }] = useGlobals();
  const currentTheme = theme || "light";

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", currentTheme);
  }, [currentTheme]);

  return (
    <div data-theme={currentTheme} className="storybook-browser-preview">
      <Story />
    </div>
  );
};

export function withRouter(initialEntries: MemoryRouterProps["initialEntries"] = ["/"]): Decorator {
  return (Story) => (
    <MemoryRouter initialEntries={initialEntries}>
      <Story />
    </MemoryRouter>
  );
}

/**
 * A data router around the story, mounted at `path`. Components with a
 * dirty-close guard block navigation through `useBlocker`, which only a data
 * router provides; `withRouter`'s `MemoryRouter` makes them throw.
 */
export function withDataRouter(path = "/"): Decorator {
  return (Story) => (
    <RouterProvider
      router={createMemoryRouter([{ path, element: <Story /> }], { initialEntries: [path] })}
    />
  );
}

interface CanvasFrameOptions {
  className?: string;
  heightClassName?: string;
  workspace?: "home" | "review" | "garden" | "community" | "actions" | "profile";
}

export function withCanvasFrame({
  className = "",
  heightClassName = "min-h-[560px]",
  workspace = "review",
}: CanvasFrameOptions = {}): Decorator {
  return (Story) => (
    <div
      data-workspace={workspace}
      className={`storybook-canvas-frame ${heightClassName} ${className}`.trim()}
    >
      <Story />
    </div>
  );
}

const installedPwaContext = {
  isMobile: true,
  isInstalled: true,
  isInstalling: false,
  isPwaPresentation: true,
  isStandalone: true,
  installState: "installed",
  installedAppEvidence: { status: "installed", source: "standalone" },
  presentationMode: "pwa",
  wasInstalled: true,
  platform: "ios",
  locale: "en",
  availableLocales: supportedLanguages,
  isLocaleCatalogueLoading: false,
  deferredPrompt: null,
  promptInstall: () => {},
  handleInstallCheck: () => {},
  switchLanguage: () => {},
} satisfies React.ContextType<typeof AppContext>;

function InstalledPwaFrame({
  children,
  className = "",
  heightClassName = "min-h-[720px]",
}: {
  children: React.ReactNode;
  className?: string;
  heightClassName?: string;
}) {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const originalMatchMedia = window.matchMedia.bind(window);

    window.matchMedia = (query: string) => {
      if (query.includes("display-mode: standalone")) {
        return {
          matches: true,
          media: query,
          onchange: null,
          addListener: () => {},
          removeListener: () => {},
          addEventListener: () => {},
          removeEventListener: () => {},
          dispatchEvent: () => false,
        };
      }
      return originalMatchMedia(query);
    };

    document.documentElement.dataset.displayMode = "standalone";
    document.body.classList.add("storybook-installed-pwa");

    return () => {
      window.matchMedia = originalMatchMedia;
      delete document.documentElement.dataset.displayMode;
      document.body.classList.remove("storybook-installed-pwa");
    };
  }, []);

  return (
    <AppContext.Provider value={installedPwaContext}>
      <div className={`storybook-installed-pwa-frame ${heightClassName} ${className}`.trim()}>
        {children}
      </div>
    </AppContext.Provider>
  );
}

export function withInstalledPwa({
  className = "",
  heightClassName = "min-h-[720px]",
}: {
  className?: string;
  heightClassName?: string;
} = {}): Decorator {
  return (Story) => (
    <InstalledPwaFrame className={className} heightClassName={heightClassName}>
      <Story />
    </InstalledPwaFrame>
  );
}

export const withAdminPrimitiveFrame: Decorator = (Story) => (
  <div
    data-workspace="review"
    className="admin-m3 storybook-canvas-frame min-h-[520px] overflow-auto p-6 text-[rgb(var(--m3-on-surface))] sm:p-8"
  >
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 rounded-[var(--m3-shape-lg)] border border-[rgb(var(--m3-outline-variant))] bg-[rgb(var(--m3-surface))] p-6 shadow-[var(--m3-elevation-1)]">
      <Story />
    </div>
  </div>
);

/**
 * Non-networking RPC transport for Storybook. Every call resolves instantly to
 * a benign response so `useReadContract` / module-address lookups settle into
 * the undefined/empty state the reading hooks already fall back to (they catch
 * the read failure, log it, and continue) — WITHOUT a real network round-trip.
 *
 * The previous `http()` transport (no URL) pointed at each chain's default
 * public RPC. In Storybook's network-isolated CI sandbox those calls fail with
 * "Failed to fetch" after a delay, which both spams the console and — because
 * the reads hang before failing — leaves components stuck in loading/error
 * states long enough to break interaction-test assertions. An instant mock
 * transport keeps reads deterministic and offline. `eth_call` returns empty
 * data ("0x"), which viem surfaces as "no data" → the hooks' existing catch
 * path yields undefined, exactly the intended "reads resolve to empty" behavior.
 */
function storybookMockTransport(chainId: number) {
  return custom({
    request: async ({ method }: { method: string }) => {
      switch (method) {
        case "eth_chainId":
          return `0x${chainId.toString(16)}`;
        case "net_version":
          return String(chainId);
        case "eth_blockNumber":
        case "eth_gasPrice":
        case "eth_estimateGas":
        case "eth_getBalance":
          return "0x0";
        case "eth_call":
          // Empty return data — the reading hooks treat this as undefined.
          return "0x";
        default:
          return null;
      }
    },
  });
}

/**
 * Minimal WagmiProvider for Storybook. Uses a mock connector so that
 * `useAccount`, `useReadContract`, and wagmi mutation hooks resolve
 * without throwing. Contract reads return undefined → components render
 * their loading / empty states. Writes are inert. Multicall batching is off so
 * each read is its own `eth_call` and one empty response can't fail a batch.
 */
const STORYBOOK_MOCK_ADDRESS = DEV_MOCK_AUTH_ADDRESSES.steward;

function createStorybookWagmiConfig(address: `0x${string}` = STORYBOOK_MOCK_ADDRESS) {
  return createConfig({
    chains: [arbitrum, arbitrumSepolia, mainnet, sepolia],
    batch: { multicall: false },
    connectors: [
      mock({
        accounts: [address],
        features: { reconnect: true },
      }),
    ],
    transports: {
      [arbitrum.id]: storybookMockTransport(arbitrum.id),
      [arbitrumSepolia.id]: storybookMockTransport(arbitrumSepolia.id),
      [mainnet.id]: storybookMockTransport(mainnet.id),
      [sepolia.id]: storybookMockTransport(sepolia.id),
    },
  });
}

const storybookWagmiConfig = createStorybookWagmiConfig();

export const withWagmi: Decorator = (Story) => (
  <WagmiProvider config={storybookWagmiConfig} reconnectOnMount={false}>
    <Story />
  </WagmiProvider>
);

/**
 * Combined decorator for stories that render real components which read
 * auth + wagmi state. Applies `withWagmi` then `withDevAuth`. Must sit
 * inside `withQueryClient` / `withI18n` (the global preview decorators
 * already provide those).
 */
export const withAdminIdentity: Decorator = (Story, context) => (
  <WagmiProvider config={storybookWagmiConfig} reconnectOnMount={false}>
    <DevAuthProvider>
      <Story {...context} />
    </DevAuthProvider>
  </WagmiProvider>
);

export function withAdminIdentityRole(role: Exclude<DevMockAuthRole, "disconnected">): Decorator {
  return (Story, context) => {
    const config = useMemo(() => createStorybookWagmiConfig(DEV_MOCK_AUTH_ADDRESSES[role]), [role]);

    return (
      <WagmiProvider config={config} reconnectOnMount={false}>
        <DevAuthProvider mockRole={role}>
          <Story {...context} />
        </DevAuthProvider>
      </WagmiProvider>
    );
  };
}

/**
 * Auth context with nobody signed in: no address and no chosen username. For a component that
 * only reads the username from auth and takes its account from a mocked data hook.
 */
export const withSignedOutAuth: Decorator = (Story, context) => (
  <DevAuthProvider mockRole="disconnected">
    <Story {...context} />
  </DevAuthProvider>
);

/**
 * An installed-app screen, edge to edge on the app's white ground. The preview
 * pads every story and paints its own neutral; a page captured beside a design
 * frame has to fill the viewport the way the client draws it.
 */
export const withAppPage: Decorator = (Story) => (
  <div className="-m-[var(--gg-space-md)] min-h-dvh bg-bg-white-0 text-text-strong-950">
    <Story />
  </div>
);

/**
 * Client runtime harness for protected PWA/client stories that render the real
 * shell widgets. It mirrors the auth + queue + work providers used by
 * `AppShell` while keeping wallet reads mocked and inert.
 */
export const withClientAppRuntime: Decorator = (Story, context) => (
  <WagmiProvider config={storybookWagmiConfig} reconnectOnMount={false}>
    <DevAuthProvider>
      <JobQueueProvider>
        <WorkProvider>
          <Story {...context} />
        </WorkProvider>
      </JobQueueProvider>
    </DevAuthProvider>
  </WagmiProvider>
);

/**
 * Wrap a story in a fresh `QueryClientProvider` whose cache is
 * pre-seeded with the provided [queryKey, data] pairs. The seeded
 * provider shadows the global one for this subtree, so real hooks that
 * read via React Query will return the seeded data synchronously on
 * first render.
 *
 * Use for stories that render real components driven by React Query
 * (not wagmi's internal `useReadContract`). Examples: shared hooks like
 * `useHypercertListings`, `useTradeHistory`, `useVaultEvents`,
 * `useMarketplaceApprovals`.
 *
 * Pair with `withAdminIdentity` when the underlying hook also reads
 * auth or wagmi state.
 */
export function withSeededQueryClient(
  seeds: ReadonlyArray<readonly [QueryKey, unknown]>,
): Decorator {
  return (Story, context) => {
    const client = useMemo(() => {
      const c = new QueryClient({
        defaultOptions: {
          queries: { retry: false, staleTime: Infinity },
        },
      });
      for (const [key, data] of seeds) {
        c.setQueryData(key, data);
      }
      return c;
    }, [context.id]);

    useEffect(() => {
      return () => {
        client.clear();
      };
    }, [client]);

    return (
      <QueryClientProvider client={client}>
        <Story />
      </QueryClientProvider>
    );
  };
}

export function withPendingListing(submission: ListingSubmission): Decorator {
  return (Story, context) => {
    useLayoutEffect(() => {
      const store = useListingSubmissionStore.getState();
      store.record(submission);
      const key = listingSubmissionKey(submission.account, submission.chainId, submission.garden, submission.hypercertId);
      return () => {
        if (useListingSubmissionStore.getState().pending[key] === submission)
          useListingSubmissionStore.getState().clear(key);
      };
    }, [context.id]);
    return <Story {...context} />;
  };
}

export function withSelectedAdminGarden(garden: AdminStoreGarden): Decorator {
  return (Story, context) => {
    useState(() => {
      useAdminStore.setState({ selectedGarden: garden });
      return garden.id;
    });

    useEffect(() => {
      useAdminStore.setState({ selectedGarden: garden });
    }, [garden]);

    return <Story {...context} />;
  };
}

/** The proof toast a frame shows, raised through the real preset. */
export type ProofToastMoment =
  | "adding"
  | "addingSendToo"
  | "confirming"
  | "added"
  | "sent"
  | "savedOffline"
  | "notAdded"
  | "takingLonger"
  | "couldNotAdd";

/**
 * One toast held in place over a frame. The app's toasts leave after a few
 * seconds; a frame holds its moment, so the same toast is raised again in
 * place before it would go, and is gone at once when the story ends.
 */
function HeldToast({ show }: { show: (formatMessage: IntlShape["formatMessage"]) => void }) {
  const { formatMessage } = useIntl();
  useEffect(() => {
    show(formatMessage);
    const hold = window.setInterval(() => show(formatMessage), 1500);
    return () => {
      window.clearInterval(hold);
      toast.remove();
    };
  }, [formatMessage, show]);
  return <ToastViewport toastOptions={{ style: { borderRadius: "var(--radius-md)" } }} />;
}

/** A client page with one toast over it, raised through the app's own call. */
export function withHeldToast(show: (formatMessage: IntlShape["formatMessage"]) => void): Decorator {
  return (Story) => (
    <>
      <Story />
      <HeldToast show={show} />
    </>
  );
}

function showProofToast(moment: ProofToastMoment, formatMessage: IntlShape["formatMessage"]) {
  const toasts = createProofToasts(formatMessage);
  if (moment === "adding") toasts.adding({ sendToo: false });
  else if (moment === "addingSendToo") toasts.adding({ sendToo: true });
  else if (moment === "confirming") toasts.confirming();
  else if (moment === "added") toasts.added({ sent: false, leads: true });
  else if (moment === "sent") toasts.added({ sent: true, leads: true });
  else if (moment === "savedOffline") toasts.savedOffline();
  else if (moment === "notAdded") toasts.notAdded();
  else if (moment === "takingLonger") toasts.takingLonger();
  else toasts.couldNotAdd(() => undefined);
}

/** A client page with one proof toast over it, where the app's viewport draws it. */
export function withProofToast(moment: ProofToastMoment): Decorator {
  return withHeldToast((formatMessage) => showProofToast(moment, formatMessage));
}

/**
 * A client page with the queue's failure toast over it, for an upload that waits in another of
 * the member's gardens: it names the garden and offers the switcher (PWA Home step 12).
 */
export function withQueueFailureToast(kind: "work" | "approval", gardenName: string): Decorator {
  return withHeldToast((formatMessage) =>
    createQueueToasts(formatMessage).jobFailed(kind, undefined, {
      gardenName,
      openSwitcher: () => undefined,
    })
  );
}
