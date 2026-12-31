import { clearPersistedQueryClient } from "@green-goods/shared/config/query-persistence-clear";
import { logger } from "@green-goods/shared/modules/app/logger";
import { hasSessionRestoreEvidence } from "@green-goods/shared/modules/auth/session";
import { initTheme } from "@green-goods/shared/utils/styles/theme";
import type { ComponentType } from "react";
import type { Root } from "react-dom/client";
import { ADMIN_LEGACY_QUERY_PERSISTENCE, ADMIN_QUERY_PERSISTENCE_DB } from "./bootConstants";
import { resolveBootLocale } from "./bootCopy";
import {
  isEmailSignInOfferedAtBoot,
  requestOtherWaysAtBoot,
  requestPasskeyAtBoot,
} from "./bootPasskeyRequest";

/**
 * Paint a recoverable shell before application imports and guard optional services.
 * Only fresh guests defer startup; saved or uncertain sessions restore normally.
 */

type BootStage = "theme" | "load-root" | "render" | "error-handlers" | "ipfs" | "runtime";

interface BootFailure {
  stage: BootStage;
  message: string;
  at: number;
}

interface BootDiagnostics {
  failures: BootFailure[];
}

type AdminRootComponent = ComponentType<{
  connectWalletOnReady?: boolean;
  onWorkspaceReady?: () => void;
}>;

export interface AdminBootServices {
  loadRoot: (connectWalletOnReady: boolean) => Promise<{ default: AdminRootComponent }>;
  initTheme: () => (() => void) | undefined;
  initErrorHandlers: () => void | Promise<void>;
  initIpfs: () => Promise<unknown>;
}

export interface BootAdminOptions {
  /** Defaults to `#root`. Tests pass their own container. */
  container?: HTMLElement | null;
  services?: Partial<AdminBootServices>;
}

export type BootOutcome =
  | { status: "mounted"; diagnostics: BootDiagnostics; unmount: () => void }
  | {
      status: "failed";
      stage: BootStage;
      error: unknown;
      diagnostics: BootDiagnostics;
      unmount: () => void;
    };

declare global {
  interface Window {
    __ADMIN_ROOT__?: Root;
    __GG_ADMIN_BOOT__?: BootDiagnostics;
  }
}

const MAX_RECORDED_FAILURES = 20;

const defaultServices: AdminBootServices = {
  loadRoot: (connectWalletOnReady) => {
    const root = import("./AdminRoot");
    // Returning sessions and passkey entry keep parallel workspace downloads.
    // Auth mounting never waits for this optional preload; the lazy boundary
    // still handles a failed workspace import when it is rendered.
    if (!connectWalletOnReady) {
      void import("./AdminWorkspace").catch((error: unknown) => {
        logger.warn("[admin-boot] Workspace preload failed", { error });
      });
    }
    return root;
  },
  initTheme,
  initErrorHandlers: async () => {
    // Catches unhandled errors and promise rejections that escape Error
    // Boundaries and forwards them to PostHog exception tracking.
    const { initGlobalErrorHandlers } = await import(
      "@green-goods/shared/modules/app/error-events"
    );
    initGlobalErrorHandlers();
  },
  initIpfs: async () => {
    const { initializeIpfsFromEnv } = await import("@green-goods/shared/modules/data/ipfs/client");
    return initializeIpfsFromEnv();
  },
};

function describe(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

function recordFailure(diagnostics: BootDiagnostics, stage: BootStage, error: unknown): void {
  const failure: BootFailure = { stage, message: describe(error), at: Date.now() };
  if (diagnostics.failures.length < MAX_RECORDED_FAILURES) diagnostics.failures.push(failure);
  logger.error("[admin-boot] startup step failed", {
    source: "bootAdmin",
    stage,
    message: failure.message,
  });
}

let diagnosticsInstalled = false;

/** Early error capture stays available while optional telemetry waits for the workspace. */
function installBootDiagnostics(): BootDiagnostics {
  // One record per boot; the page-level listeners are installed once and
  // always write into whichever boot is current.
  const diagnostics: BootDiagnostics = { failures: [] };
  window.__GG_ADMIN_BOOT__ = diagnostics;
  if (!diagnosticsInstalled) {
    diagnosticsInstalled = true;
    const current = () => window.__GG_ADMIN_BOOT__ ?? diagnostics;
    window.addEventListener("error", (event) => {
      recordFailure(current(), "runtime", event.error ?? event.message);
    });
    window.addEventListener("unhandledrejection", (event) => {
      recordFailure(current(), "runtime", event.reason);
    });
  }
  return diagnostics;
}

function attempt<T>(diagnostics: BootDiagnostics, stage: BootStage, run: () => T): T | undefined {
  try {
    return run();
  } catch (error) {
    recordFailure(diagnostics, stage, error);
    return undefined;
  }
}

async function attemptAsync(
  diagnostics: BootDiagnostics,
  stage: BootStage,
  run: () => unknown
): Promise<void> {
  try {
    await run();
  } catch (error) {
    recordFailure(diagnostics, stage, error);
  }
}

function afterFirstPaint(task: () => void): void {
  const raf =
    typeof window.requestAnimationFrame === "function"
      ? window.requestAnimationFrame.bind(window)
      : (callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 0);
  raf(() => window.setTimeout(task, 0));
}

function reload(): void {
  window.location.reload();
}

async function resetAndReload(): Promise<void> {
  await clearPersistedQueryClient({
    dbName: ADMIN_QUERY_PERSISTENCE_DB,
    legacy: ADMIN_LEGACY_QUERY_PERSISTENCE,
  });
  reload();
}

/** Last resort when React itself cannot render: plain DOM, no dependencies. */
function renderStaticRecovery(container: HTMLElement, error: unknown): void {
  container.replaceChildren();
  const card = document.createElement("div");
  card.setAttribute("role", "alert");
  card.dataset.component = "AdminBootRecovery";
  card.dataset.state = "failed";
  card.style.cssText =
    "min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:1.5rem;text-align:center;font-family:system-ui,sans-serif";
  const title = document.createElement("h1");
  title.textContent = "Green Goods Hub could not start";
  const body = document.createElement("p");
  body.textContent = describe(error);
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Reload";
  button.addEventListener("click", reload);
  card.append(title, body, button);
  container.append(card);
}

/** Start optional services sequentially after the workspace paints. */
async function startOptionalServices(
  services: AdminBootServices,
  diagnostics: BootDiagnostics
): Promise<void> {
  await attemptAsync(diagnostics, "error-handlers", services.initErrorHandlers);
  await attemptAsync(diagnostics, "ipfs", services.initIpfs);
}

function watchSession(recheckSession: () => void) {
  window.addEventListener("storage", recheckSession);
  window.addEventListener("pageshow", recheckSession);
  document.addEventListener("visibilitychange", recheckSession);
  return () => {
    window.removeEventListener("storage", recheckSession);
    window.removeEventListener("pageshow", recheckSession);
    document.removeEventListener("visibilitychange", recheckSession);
  };
}

type Entry = "wallet" | "otherWays" | "passkey";

/** The build uses BootConnect itself for these two native actions. A guest
 * needs neither React DOM nor wallet code before making a choice. */
function guestEntry(
  container: HTMLElement,
  mount: (entry: Entry | undefined, lifetime: AbortSignal) => Promise<BootOutcome>
): (() => void) | null {
  const method = isEmailSignInOfferedAtBoot() ? "otherWays" : "wallet";
  const template = document.getElementById(`guest-${resolveBootLocale()}-${method}`);
  if (!(template instanceof HTMLTemplateElement) || hasSessionRestoreEvidence()) return null;

  const page = template.content.cloneNode(true) as DocumentFragment;
  const passkey = page.querySelector<HTMLButtonElement>('[data-hub-entry="passkey"]');
  const alternative = page.querySelector<HTMLButtonElement>(`[data-hub-entry="${method}"]`);
  if (!passkey || !alternative) return null;

  const events = new AbortController();
  const lifetime = new AbortController();
  const start = (entry?: Entry) => {
    if (events.signal.aborted) return;
    events.abort();
    stop();
    passkey.disabled = true;
    alternative.disabled = true;
    void mount(entry, lifetime.signal);
  };
  const recheck = () => {
    if (hasSessionRestoreEvidence()) start();
  };
  const stop = watchSession(recheck);
  passkey.addEventListener("click", () => start("passkey"), { once: true, signal: events.signal });
  alternative.addEventListener("click", () => start(method), { once: true, signal: events.signal });
  container.replaceChildren(page);
  recheck();
  return () => {
    events.abort();
    stop();
    lifetime.abort();
    container.replaceChildren();
  };
}

export async function bootAdmin(options: BootAdminOptions = {}): Promise<BootOutcome> {
  const services: AdminBootServices = { ...defaultServices, ...options.services };
  const container = options.container ?? document.getElementById("root");
  if (!container) throw new Error("Root container not found");

  const diagnostics = installBootDiagnostics();
  const cleanupTheme = attempt(diagnostics, "theme", services.initTheme);

  const mount = (entry?: Entry, lifetime?: AbortSignal) =>
    mountRuntime(container, options, services, diagnostics, entry, lifetime);
  const stopGuest = guestEntry(container, mount);
  const outcome: BootOutcome = stopGuest
    ? { status: "mounted", diagnostics, unmount: stopGuest }
    : await mount();
  const unmount = () => {
    cleanupTheme?.();
    outcome.unmount();
  };
  if (import.meta.hot && !options.container) import.meta.hot.dispose(unmount);
  return { ...outcome, unmount };
}

async function mountRuntime(
  container: HTMLElement,
  options: BootAdminOptions,
  services: AdminBootServices,
  diagnostics: BootDiagnostics,
  entry?: Entry,
  lifetime?: AbortSignal
): Promise<BootOutcome> {
  const shell = document.getElementById(`opening-${resolveBootLocale()}`);
  if (shell instanceof HTMLTemplateElement)
    container.replaceChildren(shell.content.cloneNode(true));
  // Keep JSX's implicit runtime out of the guest graph too. In this build it
  // shares the React DOM chunk with createRoot.
  const runtime = await Promise.all([
    import("react-dom/client"),
    import("./BootSurface"),
    import("react"),
  ]).catch((error: unknown) => {
    recordFailure(diagnostics, "load-root", error);
    if (!lifetime?.aborted) renderStaticRecovery(container, error);
    return { error };
  });
  if ("error" in runtime)
    return {
      status: "failed",
      stage: "load-root",
      error: runtime.error,
      diagnostics,
      unmount: () => container.replaceChildren(),
    };
  if (lifetime?.aborted) return { status: "mounted", diagnostics, unmount: () => undefined };
  const [
    { createRoot },
    { BootConnect, BootShell, BootErrorBoundary, BootRecovery },
    { createElement, StrictMode },
  ] = runtime;

  // Reuse the HMR-preserved root only on the default container; a caller that
  // supplies its own container gets its own root.
  const reuse = options.container ? undefined : window.__ADMIN_ROOT__;
  let root: Root;
  try {
    root = reuse ?? createRoot(container);
    root.render(createElement(BootShell));
  } catch (error) {
    recordFailure(diagnostics, "render", error);
    renderStaticRecovery(container, error);
    return { status: "failed", stage: "render", error, diagnostics, unmount: () => undefined };
  }
  if (!options.container) window.__ADMIN_ROOT__ = root;

  let disposed = false;
  let stopWatching = () => {};
  const unmount = () => {
    if (disposed) return;
    disposed = true;
    stopWatching();
    root.unmount();
    if (!options.container) delete window.__ADMIN_ROOT__;
  };

  lifetime?.addEventListener("abort", unmount, { once: true });
  const recovery = (error: unknown) =>
    createElement(BootRecovery, { error, onReload: reload, onReset: () => void resetAndReload() });

  const mounted = (): BootOutcome => ({ status: "mounted", diagnostics, unmount });
  let pending: Promise<BootOutcome> | null = null;
  let connectRequested = false;
  let optionalServicesScheduled = false;
  const onWorkspaceReady = () => {
    if (disposed || optionalServicesScheduled) return;
    optionalServicesScheduled = true;
    afterFirstPaint(() => {
      if (!disposed) void startOptionalServices(services, diagnostics);
    });
  };

  const loadApplication = async (): Promise<BootOutcome> => {
    root.render(createElement(BootShell));
    let RootComponent: AdminRootComponent;
    try {
      RootComponent = (await services.loadRoot(connectRequested && !hasSessionRestoreEvidence()))
        .default;
    } catch (error) {
      recordFailure(diagnostics, "load-root", error);
      if (!disposed) root.render(recovery(error));
      stopWatching();
      return { status: "failed", stage: "load-root", error, diagnostics, unmount };
    }
    if (disposed) return mounted();
    stopWatching();
    // Check again before mounting: another tab may have saved a session during download.
    const connectWalletOnReady = connectRequested && !hasSessionRestoreEvidence();
    root.render(
      createElement(
        StrictMode,
        null,
        createElement(BootErrorBoundary, {
          fallback: recovery,
          onError: (error: Error) => recordFailure(diagnostics, "render", error),
          children: createElement(RootComponent, { connectWalletOnReady, onWorkspaceReady }),
        })
      )
    );
    return mounted();
  };

  const startApplication = (connect = false): Promise<BootOutcome> => {
    if (!pending && !disposed) {
      connectRequested = connect;
      pending = loadApplication();
    }
    return pending ?? Promise.resolve(mounted());
  };

  if (hasSessionRestoreEvidence()) return startApplication();
  if (entry) {
    if (entry === "passkey") requestPasskeyAtBoot();
    if (entry === "otherWays") requestOtherWaysAtBoot();
    return startApplication(entry === "wallet");
  }

  // Reuse AuthGate's loopback-only URL/session override. Production removes
  // this entire branch, including its otherwise heavy provider import.
  if (import.meta.env.DEV) {
    let mockOverride = false;
    await attemptAsync(diagnostics, "load-root", async () => {
      const { hasMockAuthOverride } = await import("@green-goods/shared/providers/AuthGate");
      mockOverride = hasMockAuthOverride();
    });
    if (disposed) return mounted();
    if (mockOverride) return startApplication();
  }

  const recheckSession = () => {
    if (hasSessionRestoreEvidence()) {
      connectRequested = false;
      void startApplication();
    }
  };
  stopWatching = watchSession(recheckSession);
  root.render(
    createElement(BootConnect, {
      onConnect: () => void startApplication(true),
      onPasskey: () => {
        requestPasskeyAtBoot();
        void startApplication();
      },
      onOtherWays: isEmailSignInOfferedAtBoot()
        ? () => {
            requestOtherWaysAtBoot();
            void startApplication();
          }
        : undefined,
    })
  );
  recheckSession();
  return pending ?? mounted();
}
