/**
 * @vitest-environment happy-dom
 */

import en from "@green-goods/shared/i18n/en.json";
import es from "@green-goods/shared/i18n/es.json";
import pt from "@green-goods/shared/i18n/pt.json";
import { AppProvider } from "@green-goods/shared/providers/App";
import { render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { useIntl } from "react-intl";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildBootHeroCopy } from "../../vite/boot-hero-copy";
import { createPwaManifestBranding } from "../config/pwaManifest";

const INDEX_HTML = readFileSync(resolve(process.cwd(), "index.html"), "utf8");
const CATALOGUES = { en, es, pt } as Record<"en" | "es" | "pt", Record<string, string>>;
const MAIN_SOURCE = readFileSync(resolve(process.cwd(), "src/main.tsx"), "utf8");

function inlineScript(id: string): string {
  const match = INDEX_HTML.match(
    new RegExp(`<script id=["']${id}["'][^>]*>([\\s\\S]*?)<\\/script>`)
  );
  if (!match?.[1]) throw new Error(`Missing inline script ${id}`);
  return match[1];
}

function inlineStyle(id: string): string {
  const match = INDEX_HTML.match(new RegExp(`<style id=["']${id}["'][^>]*>([\\s\\S]*?)<\\/style>`));
  if (!match?.[1]) throw new Error(`Missing inline style ${id}`);
  return match[1];
}

function bootMarkup(): string {
  const match = INDEX_HTML.match(
    /<div id=["']root["'][^>]*><\/div>([\s\S]*?)<script id=["']boot-fallback-controller["']/
  );
  if (!match?.[1]) throw new Error("Missing boot fallback markup");
  return `<div id="root"></div>${match[1]}`;
}

function createStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => Array.from(values.keys())[index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => values.set(key, value),
  } as Storage;
}

interface DetectOptions {
  href: string;
  displayMode?: "standalone" | "window-controls-overlay" | "fullscreen";
  navigator?: Partial<Navigator> & { standalone?: boolean; userAgentData?: { mobile?: boolean } };
  /** The theme boot-theme already resolved, which the detector reads for the status bar. */
  theme?: "light" | "dark";
}

/** The installed app's face link (index.html) and the media it starts with. */
const FACE_LINK = INDEX_HTML.match(/<link\s+id="boot-pwa-face"[\s\S]*?\/>/)?.[0] ?? "";
const INSTALLED_FACE_MEDIA = FACE_LINK.match(/media="([^"]+)"/)?.[1] ?? "";

function runPresentationDetector({
  href,
  displayMode,
  navigator: navigatorOverrides = {},
  theme,
}: DetectOptions): {
  dataset: DOMStringMap;
  faceMedia: string;
  fontPreloads: string[];
  imagePreloads: string[];
  head: HTMLHeadElement;
} {
  const dataset: DOMStringMap = theme ? { theme } : {};
  const face = { media: INSTALLED_FACE_MEDIA };
  const navigator = {
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    platform: "MacIntel",
    maxTouchPoints: 0,
    ...navigatorOverrides,
  } as Navigator;
  const windowLike = {
    location: new URL(href),
    navigator,
    sessionStorage: createStorage(),
    matchMedia: (query: string) => ({
      matches: displayMode ? query === `(display-mode: ${displayMode})` : false,
    }),
  };
  const documentLike = {
    documentElement: { dataset },
    getElementById: (id: string) => (id === "boot-pwa-face" ? face : null),
    // The theme-color meta, when a test placed one in the real document's head.
    querySelector: document.querySelector.bind(document),
    createElement: document.createElement.bind(document),
    head: document.createElement("head"),
  };

  new Function(
    "window",
    "document",
    "navigator",
    "URL",
    inlineScript("boot-presentation-detector")
  )(windowLike, documentLike, navigator, URL);
  new Function("document", inlineScript("boot-pwa-font"))(documentLike);

  const fontPreloads = [
    ...documentLike.head.querySelectorAll<HTMLLinkElement>('link[rel="preload"][as="font"]'),
  ].map((link) => link.getAttribute("href")!);
  const imagePreloads = [
    ...documentLike.head.querySelectorAll<HTMLLinkElement>('link[rel="preload"][as="image"]'),
  ].map((link) => link.getAttribute("href")!);
  return { dataset, faceMedia: face.media, fontPreloads, imagePreloads, head: documentLike.head };
}

function detectBootDataset(options: DetectOptions): DOMStringMap {
  return runPresentationDetector(options).dataset;
}

function detectPresentation(options: DetectOptions): string | undefined {
  return detectBootDataset(options).bootPresentation;
}

type BootWindow = Pick<
  Window,
  "addEventListener" | "clearTimeout" | "setTimeout" | "dispatchEvent" | "crypto"
> & {
  __GG_CLEAR_BOOT_FALLBACK?: () => void;
  __GG_MARK_BOOT_FAILED?: () => void;
  __GG_MARK_REACT_MOUNTED?: () => void;
  localStorage?: Storage;
  location: Pick<Location, "href" | "reload" | "replace">;
};

type BootNavigator = {
  language: string;
  languages?: readonly string[];
  onLine: boolean;
  serviceWorker?: {
    addEventListener: ReturnType<typeof vi.fn>;
    getRegistration: ReturnType<typeof vi.fn>;
    removeEventListener: ReturnType<typeof vi.fn>;
  };
};

function createBootWindow() {
  const location = {
    href: "https://staging.greengoods.app/home",
    reload: vi.fn(),
    replace: vi.fn(),
  };
  const windowLike = {
    addEventListener: window.addEventListener.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
    dispatchEvent: vi.fn(),
    crypto: window.crypto,
    localStorage: createStorage(),
    location,
    setTimeout: window.setTimeout.bind(window),
  } as BootWindow;

  return { location, windowLike };
}

function createServiceWorkerContainer(registration: Record<string, unknown> | null) {
  const listeners: Record<string, EventListener[]> = {};
  const serviceWorker = {
    addEventListener: vi.fn((type: string, listener: EventListener) => {
      listeners[type] = [...(listeners[type] ?? []), listener];
    }),
    getRegistration: vi.fn().mockResolvedValue(registration),
    removeEventListener: vi.fn((type: string, listener: EventListener) => {
      listeners[type] = (listeners[type] ?? []).filter((item) => item !== listener);
    }),
  };

  return {
    dispatchControllerChange: () => {
      listeners.controllerchange?.forEach((listener) => listener(new Event("controllerchange")));
    },
    serviceWorker,
  };
}

function createRegistration({
  installing = null,
  waiting = null,
}: {
  installing?: Record<string, unknown> | null;
  waiting?: Record<string, unknown> | null;
} = {}) {
  const listeners: Record<string, EventListener[]> = {};
  const registration = {
    installing,
    unregister: vi.fn(),
    update: vi.fn().mockResolvedValue(undefined),
    waiting,
    addEventListener: vi.fn((type: string, listener: EventListener) => {
      listeners[type] = [...(listeners[type] ?? []), listener];
    }),
    removeEventListener: vi.fn((type: string, listener: EventListener) => {
      listeners[type] = (listeners[type] ?? []).filter((item) => item !== listener);
    }),
  };

  return {
    dispatchUpdateFound: () => {
      listeners.updatefound?.forEach((listener) => listener(new Event("updatefound")));
    },
    registration,
  };
}

function createWorker(state: ServiceWorkerState = "installed") {
  const listeners: Record<string, EventListener[]> = {};
  const worker = {
    state,
    postMessage: vi.fn(),
    addEventListener: vi.fn((type: string, listener: EventListener) => {
      listeners[type] = [...(listeners[type] ?? []), listener];
    }),
    removeEventListener: vi.fn((type: string, listener: EventListener) => {
      listeners[type] = (listeners[type] ?? []).filter((item) => item !== listener);
    }),
  };

  return {
    dispatchStateChange: () => {
      listeners.statechange?.forEach((listener) => listener(new Event("statechange")));
    },
    worker,
  };
}

/** Runs boot-language, which the head runs before the shell, the app and the first paint. */
function runBootLanguage(
  windowLike: Pick<BootWindow, "localStorage">,
  navigatorLike: Pick<BootNavigator, "language" | "languages">
) {
  new Function("window", "document", "navigator", inlineScript("boot-language"))(
    windowLike,
    document,
    navigatorLike
  );
}

function runController(
  presentation: "website" | "pwa",
  options: {
    navigator?: BootNavigator;
    window?: BootWindow;
    /** The hero copy the build writes into the shell, and the page it is asked for. */
    heroCopy?: unknown;
    bootPath?: string;
  } = {}
) {
  document.body.innerHTML = bootMarkup();
  document.documentElement.dataset.bootPresentation = presentation;
  if (options.heroCopy) {
    (document.getElementById("boot-hero-copy") as HTMLElement).textContent = JSON.stringify(
      options.heroCopy
    );
  }
  if (options.bootPath) document.documentElement.dataset.bootPath = options.bootPath;

  const windowLike = options.window ?? (window as unknown as BootWindow);
  const navigatorLike = options.navigator ?? (navigator as unknown as BootNavigator);

  runBootLanguage(windowLike, navigatorLike);
  new Function(
    "window",
    "document",
    "navigator",
    "MutationObserver",
    "URL",
    inlineScript("boot-fallback-controller")
  )(windowLike, document, navigatorLike, MutationObserver, URL);

  return {
    fallback: document.getElementById("boot-fallback") as HTMLElement,
    website: document.getElementById("boot-fallback-website") as HTMLElement,
    pwa: document.getElementById("boot-fallback-pwa") as HTMLElement,
    pwaActionSlot: document.querySelector(".boot-pwa-action-slot") as HTMLElement,
    websiteRecovery: document.getElementById("boot-website-recovery") as HTMLElement,
    pwaMessage: document.getElementById("boot-pwa-message") as HTMLElement,
    pwaNote: document.getElementById("boot-pwa-note") as HTMLElement,
    pwaReload: document.getElementById("boot-pwa-reload") as HTMLButtonElement,
    clearFallback: windowLike.__GG_CLEAR_BOOT_FALLBACK,
    markBootFailed: windowLike.__GG_MARK_BOOT_FAILED,
    markReactMounted: windowLike.__GG_MARK_REACT_MOUNTED,
  };
}

describe("the installed app's face", () => {
  it("preloads Inter only for website presentation, including public routes in an installed window", () => {
    expect(INDEX_HTML).not.toMatch(/<link[^>]+rel="preload"[^>]+inter-latin-normal/);
    expect(runPresentationDetector({ href: "https://www.greengoods.app/" }).fontPreloads).toContain(
      "%BASE_URL%fonts/inter-latin-normal.woff2"
    );
    expect(
      runPresentationDetector({
        href: "https://www.greengoods.app/gardens",
        displayMode: "standalone",
      }).fontPreloads
    ).toContain("%BASE_URL%fonts/inter-latin-normal.woff2");
    expect(
      runPresentationDetector({
        href: "https://www.greengoods.app/home",
        displayMode: "standalone",
      }).fontPreloads
    ).toEqual([]);
    expect(
      runPresentationDetector({
        href: "https://www.greengoods.app/home",
        navigator: { standalone: true },
      }).fontPreloads
    ).toEqual([]);
    expect(
      runPresentationDetector({ href: "http://localhost:3001/home?presentation=pwa" }).fontPreloads
    ).toEqual([]);
  });

  it("keeps Plus Jakarta Sans off the website's critical path", () => {
    expect(FACE_LINK).toContain("fonts/pwa.css");
    // Only an installed display matches the stylesheet by default, so a
    // browser tab neither waits for its stylesheet nor fetches its font files.
    expect(INSTALLED_FACE_MEDIA.split(",").map((query) => query.trim())).toEqual([
      "(display-mode: standalone)",
      "(display-mode: fullscreen)",
      "(display-mode: window-controls-overlay)",
    ]);
    expect(INDEX_HTML).not.toMatch(/rel="preload"[^>]*Plus\+Jakarta\+Sans/);
  });

  it("turns the face on wherever the PWA presentation is chosen, and only there", () => {
    const faceMedia = (options: DetectOptions) => runPresentationDetector(options).faceMedia;
    expect(faceMedia({ href: "https://www.greengoods.app/home", displayMode: "standalone" })).toBe(
      "all"
    );
    expect(
      faceMedia({ href: "https://www.greengoods.app/home", navigator: { standalone: true } })
    ).toBe("all");
    expect(faceMedia({ href: "http://localhost:3001/home?presentation=pwa" })).toBe("all");
    // A public route stays a website even in an installed window, and so does a browser tab.
    expect(
      faceMedia({ href: "https://www.greengoods.app/gardens", displayMode: "standalone" })
    ).toBe(INSTALLED_FACE_MEDIA);
    expect(faceMedia({ href: "https://www.greengoods.app/" })).toBe(INSTALLED_FACE_MEDIA);
  });
});

describe("presentation-specific boot fallback", () => {
  it("keeps the static document shell structurally valid", () => {
    expect(INDEX_HTML.match(/<body>/g)).toHaveLength(1);
    expect(INDEX_HTML.match(/<\/body>/g)).toHaveLength(1);
    expect(INDEX_HTML).toContain('class="boot-editorial-logo"');
    expect(INDEX_HTML).toContain("data-boot-logo");
  });

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
    document.head.innerHTML = "";
    delete document.documentElement.dataset.theme;
    delete document.documentElement.dataset.bootPresentation;
    delete document.documentElement.dataset.bootPath;
    delete document.documentElement.dataset.bootDevice;
    document.documentElement.removeAttribute("lang");
    delete (window as Window & { __GG_CLEAR_BOOT_FALLBACK?: () => void }).__GG_CLEAR_BOOT_FALLBACK;
    delete (window as Window & { __GG_MARK_BOOT_FAILED?: () => void }).__GG_MARK_BOOT_FAILED;
    delete (window as Window & { __GG_MARK_REACT_MOUNTED?: () => void }).__GG_MARK_REACT_MOUNTED;
  });

  it("keeps production public routes in website mode, including standalone windows", () => {
    expect(detectPresentation({ href: "https://www.greengoods.app/gardens" })).toBe("website");
    expect(
      detectPresentation({
        href: "https://www.greengoods.app/agent/reporting/abcdefghijklmnop",
        displayMode: "standalone",
      })
    ).toBe("website");
    expect(
      detectPresentation({
        href: "https://www.greengoods.app/impact",
        displayMode: "standalone",
      })
    ).toBe("website");
    expect(
      detectPresentation({
        href: "https://www.greengoods.app/terms",
        displayMode: "standalone",
      })
    ).toBe("website");
  });

  it.each([
    "standalone",
    "window-controls-overlay",
    "fullscreen",
  ] as const)("selects the PWA loader for an installed %s app route", (displayMode) => {
    expect(detectPresentation({ href: "https://www.greengoods.app/home", displayMode })).toBe(
      "pwa"
    );
  });

  it("supports iOS standalone and localhost device preview without using viewport width", () => {
    expect(
      detectPresentation({
        href: "https://www.greengoods.app/home",
        navigator: { standalone: true },
      })
    ).toBe("pwa");
    expect(
      detectPresentation({
        href: "http://localhost:3001/",
        navigator: {
          userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile",
          platform: "Linux armv8l",
          maxTouchPoints: 5,
          userAgentData: { mobile: true },
        },
      })
    ).toBe("pwa");
    expect(detectPresentation({ href: "http://localhost:3001/" })).toBe("website");
  });

  it("honors explicit localhost presentation overrides", () => {
    expect(detectPresentation({ href: "http://localhost:3001/?presentation=pwa" })).toBe("pwa");
    expect(
      detectPresentation({
        href: "http://localhost:3001/?presentation=website",
        displayMode: "standalone",
      })
    ).toBe("website");
  });

  it("keys the website skeleton hero variant off the pathname", () => {
    expect(detectBootDataset({ href: "https://www.greengoods.app/" }).bootHero).toBe("fullscreen");
    expect(detectBootDataset({ href: "https://www.greengoods.app/landing" }).bootHero).toBe(
      "fullscreen"
    );
    expect(detectBootDataset({ href: "https://www.greengoods.app/impact" }).bootHero).toBe(
      "banner"
    );
    expect(detectBootDataset({ href: "https://www.greengoods.app/gardens/0xabc" }).bootHero).toBe(
      "banner"
    );
    expect(detectBootDataset({ href: "http://localhost:3001/actions" }).bootHero).toBe("banner");
    expect(
      detectBootDataset({ href: "https://www.greengoods.app/agent/reporting/abcdefghijklmnop" })
        .bootHero
    ).toBe("focused");
    // PWA boots never render the website skeleton, so no variant is stamped.
    expect(
      detectBootDataset({ href: "https://www.greengoods.app/home", displayMode: "standalone" })
        .bootHero
    ).toBeUndefined();
  });

  it("marks the pages whose English title is written as three lines", () => {
    for (const path of ["/", "/landing", "/gardens", "/impact", "/fund", "/actions/"]) {
      expect(detectBootDataset({ href: `https://www.greengoods.app${path}` }).bootTitle).toBe(
        "three-lines"
      );
    }
    // Other heroes wrap on their own, a garden's page among them, so they keep the old bars.
    for (const path of [
      "/cookies",
      "/vaults",
      "/glossary",
      "/strategy",
      "/privacy",
      "/contact",
      "/gardens/0xabc",
    ]) {
      expect(
        detectBootDataset({ href: `https://www.greengoods.app${path}` }).bootTitle
      ).toBeUndefined();
    }
    expect(
      detectBootDataset({ href: "https://www.greengoods.app/home", displayMode: "standalone" })
        .bootTitle
    ).toBeUndefined();
  });

  it("reveals the website skeleton after 200ms with no loading live region", () => {
    const { fallback, website } = runController("website");

    expect(fallback).toHaveAttribute("hidden");
    vi.advanceTimersByTime(199);
    expect(fallback).toHaveAttribute("hidden");
    vi.advanceTimersByTime(1);

    expect(fallback).not.toHaveAttribute("hidden");
    expect(fallback).toHaveAttribute("data-state", "loading");
    expect(website).toHaveAttribute("aria-hidden", "true");
    expect(fallback).not.toHaveAttribute("role");
    expect(fallback).not.toHaveAttribute("aria-live");
  });

  // A static page's hero is fixed copy, which the build writes into the shell: the first
  // frame is then the page itself, so nothing is held back and nothing is swapped later.
  it("draws a static page's real hero at once, in place of the bars", () => {
    const { fallback, website } = runController("website", {
      heroCopy: buildBootHeroCopy(CATALOGUES, false),
      bootPath: "/",
    });

    expect(fallback).not.toHaveAttribute("hidden");
    expect(fallback).toHaveAttribute("data-hero-copy");
    expect(website).toHaveAttribute("aria-hidden", "true");
    const title = document.getElementById("boot-hero-title") as HTMLElement;
    expect(Array.from(title.children).map((line) => line.textContent)).toEqual([
      "From good",
      "intentions to",
      "green outcomes",
    ]);
    expect(Array.from(title.querySelectorAll("em")).map((word) => word.textContent)).toEqual([
      "good",
      "green",
    ]);
    expect(document.getElementById("boot-hero-lede")).toHaveTextContent(
      CATALOGUES.en["public.home.hero.lede"]
    );
    const actions = Array.from(document.querySelectorAll("#boot-hero-actions .boot-hero-button"));
    expect(
      actions.map((action) => [action.textContent, action.getAttribute("data-emphasis")])
    ).toEqual([
      ["Explore Gardens", "primary"],
      ["Support a Garden", "secondary"],
    ]);
    expect(
      Array.from(document.querySelectorAll(".boot-hero-nav-link")).map((link) => link.textContent)
    ).toEqual(["Gardens", "Impact", "Fund", "Actions"]);
    expect(document.getElementById("boot-hero-image")).toHaveAttribute(
      "src",
      "%BASE_URL%images/hero-home-optimized.avif"
    );
    // The fallback is a picture of the page for a moment: nothing in it takes focus.
    // Only the slow-load Reload is a control, and it stays hidden until a slow load.
    expect(
      document.querySelector("#boot-website-skeleton :is(a, button):not(#boot-hero-reload)")
    ).toBeNull();
    expect(document.getElementById("boot-hero-recovery")).toHaveAttribute("hidden");
  });

  it("leads a phone's home hero with the install action, as the app does", () => {
    document.documentElement.dataset.bootDevice = "mobile";
    runController("website", { heroCopy: buildBootHeroCopy(CATALOGUES, false), bootPath: "/" });

    expect(
      Array.from(document.querySelectorAll("#boot-hero-actions .boot-hero-button")).map(
        (action) => action.textContent
      )
    ).toEqual(["Install App", "Explore Gardens"]);
    // The app decides between Install App and Open App, so the shell holds the install
    // label back on a phone (its text only sizes the capsule) and never swaps one for the other.
    const [install, explore] = Array.from(
      document.querySelectorAll("#boot-hero-actions .boot-hero-button")
    );
    expect(install).toHaveAttribute("data-label-pending");
    expect(install.firstElementChild).toHaveTextContent("Install App");
    expect(explore).not.toHaveAttribute("data-label-pending");
    expect(document.querySelector("#boot-hero-cta .boot-hero-button")).toHaveAttribute(
      "data-label-pending"
    );
  });

  it("keeps a static page's real hero on a slow load and says so in the card", () => {
    const { fallback, websiteRecovery } = runController("website", {
      heroCopy: buildBootHeroCopy(CATALOGUES, false),
      bootPath: "/",
    });

    vi.advanceTimersByTime(4500);

    expect(fallback).toHaveAttribute("data-state", "recovery");
    // The readable hero stays; the notice takes the actions' place inside the card.
    expect(document.getElementById("boot-website-skeleton")).not.toHaveAttribute("hidden");
    expect(document.getElementById("boot-hero-title")).toHaveTextContent("intentions to");
    expect(websiteRecovery).toHaveAttribute("hidden");
    expect(document.getElementById("boot-hero-actions")).toHaveAttribute("hidden");
    const notice = document.getElementById("boot-hero-recovery") as HTMLElement;
    expect(notice).not.toHaveAttribute("hidden");
    expect(notice).toHaveAttribute("role", "alert");
    expect(notice).toHaveTextContent("This page is taking longer than expected.");
    expect(notice.querySelector("button")).toHaveTextContent("Reload");
    // The notice, its Reload and the hero's text reach assistive technology; the header's
    // inert links stay hidden.
    expect(notice.closest('[aria-hidden="true"]')).toBeNull();
    expect(document.getElementById("boot-hero-title")?.closest('[aria-hidden="true"]')).toBeNull();
    expect(
      document.getElementById("boot-hero-nav")?.closest('[aria-hidden="true"]')
    ).not.toBeNull();
  });

  it("keeps the hero on a slow load that a failed script triggers", () => {
    runController("website", { heroCopy: buildBootHeroCopy(CATALOGUES, false), bootPath: "/" });

    window.dispatchEvent(new ErrorEvent("error", { error: new Error("chunk failed") }));

    expect(document.getElementById("boot-hero-title")).toHaveTextContent("intentions to");
    expect(document.getElementById("boot-hero-recovery")).not.toHaveAttribute("hidden");
    expect(document.getElementById("boot-website-recovery")).toHaveAttribute("hidden");
  });

  it("keeps the bars and their delay for a page whose hero is not fixed copy", () => {
    const { fallback } = runController("website", {
      heroCopy: buildBootHeroCopy(CATALOGUES, false),
      bootPath: "/gardens/0xabc",
    });

    expect(fallback).toHaveAttribute("hidden");
    vi.advanceTimersByTime(200);
    expect(fallback).not.toHaveAttribute("hidden");
    expect(fallback).not.toHaveAttribute("data-hero-copy");
    expect(document.getElementById("boot-hero-copy-slot")).toHaveAttribute("hidden");
  });

  it("keeps the bars when the written copy cannot be read", () => {
    // A title that is not a list of lines throws while drawing; the bars stay.
    const { fallback } = runController("website", {
      heroCopy: {
        pages: { "/": { image: "images/x.webp", copy: { en: { title: "x", lede: "y" } } } },
      },
      bootPath: "/",
    });

    expect(fallback).toHaveAttribute("hidden");
    vi.advanceTimersByTime(200);
    expect(fallback).not.toHaveAttribute("hidden");
    expect(fallback).not.toHaveAttribute("data-hero-copy");
    // The bars and the header's bars are untouched, and the slow-load timer still runs.
    expect(document.querySelectorAll(".boot-skeleton-title-line")).toHaveLength(3);
    expect(document.querySelectorAll(".boot-skeleton-nav")).toHaveLength(4);
    expect(document.getElementById("boot-hero-copy-slot")).toHaveAttribute("hidden");
    vi.advanceTimersByTime(4300);
    expect(fallback).toHaveAttribute("data-state", "recovery");
    expect(document.getElementById("boot-website-recovery")).not.toHaveAttribute("hidden");
  });

  it("shows the PWA loader immediately", () => {
    const { fallback, pwa, pwaMessage } = runController("pwa");
    const slots = Array.from(pwa.querySelectorAll("[data-boot-slot]")).map((slot) =>
      slot.getAttribute("data-boot-slot")
    );

    expect(fallback).not.toHaveAttribute("hidden");
    expect(pwa).toHaveAttribute("role", "status");
    expect(pwa).toHaveAttribute("aria-live", "polite");
    expect(pwaMessage).toHaveTextContent("Green Goods is loading.");
    expect(fallback).toHaveAttribute("lang", "en");
    expect(pwa.querySelector("img")).toHaveAttribute("src", "%BASE_URL%icon.png");
    // The scaffold sign-in uses, slot for slot: the logo, the line, the action and the note.
    expect(slots).toEqual(["logo", "message", "action", "note"]);
  });

  it("does not request the App's boot logo in Website mode", () => {
    // Static HTML has no src or preload, so the parser never fetches icon.png.
    expect(INDEX_HTML).not.toMatch(/<link[^>]+rel=["']preload["'][^>]+icon\.png/);
    document.body.innerHTML = bootMarkup();
    const staticLogo = document.querySelector("#boot-fallback-pwa img");
    expect(staticLogo).toHaveAttribute("data-boot-logo");
    expect(staticLogo).not.toHaveAttribute("src");

    // Head detection adds no icon.png preload on Website routes, including standalone public URLs.
    const websiteCases: DetectOptions[] = [
      { href: "https://www.greengoods.app/" },
      { href: "https://www.greengoods.app/gardens" },
      { href: "https://www.greengoods.app/gardens", displayMode: "standalone" },
      { href: "http://localhost:3001/?presentation=website", displayMode: "standalone" },
    ];
    for (const options of websiteCases) {
      const detected = runPresentationDetector(options);
      expect(detected.dataset.bootPresentation).toBe("website");
      expect(detected.imagePreloads).not.toContain("%BASE_URL%icon.png");
    }

    // Running the boot controller in Website mode never hydrates src, including in recovery.
    const { pwa } = runController("website", {
      heroCopy: buildBootHeroCopy(CATALOGUES, false),
      bootPath: "/",
    });
    const logo = pwa.querySelector("img");
    expect(logo).toHaveAttribute("data-boot-logo");
    expect(logo).not.toHaveAttribute("src");

    vi.advanceTimersByTime(4500);
    expect(logo).not.toHaveAttribute("src");
    expect(document.querySelector('img[src*="icon.png"]')).toBeNull();
  });

  it("preloads the App's boot logo and sets src in App mode", () => {
    expect(INDEX_HTML.indexOf('id="boot-presentation-detector"')).toBeLessThan(
      INDEX_HTML.indexOf(FACE_LINK)
    );
    expect(INDEX_HTML.indexOf(FACE_LINK)).toBeLessThan(INDEX_HTML.indexOf('id="boot-pwa-font"'));
    const appCases: DetectOptions[] = [
      { href: "https://www.greengoods.app/home", displayMode: "standalone" },
      { href: "https://www.greengoods.app/home", displayMode: "window-controls-overlay" },
      { href: "https://www.greengoods.app/home", displayMode: "fullscreen" },
      { href: "https://www.greengoods.app/home", navigator: { standalone: true } },
      { href: "http://localhost:3001/home?presentation=pwa" },
    ];
    for (const options of appCases) {
      const detected = runPresentationDetector(options);
      expect(detected.dataset.bootPresentation).toBe("pwa");
      expect(detected.imagePreloads).toEqual(["%BASE_URL%icon.png"]);
      const preload = detected.head.querySelector<HTMLLinkElement>(
        'link[rel="preload"][as="image"]'
      );
      expect(preload).toHaveAttribute("href", "%BASE_URL%icon.png");
      // No crossorigin attribute so the preload matches <img src> without a second fetch.
      expect(preload).not.toHaveAttribute("crossorigin");
    }

    const { pwa } = runController("pwa");
    expect(pwa.querySelector("img")).toHaveAttribute("src", "%BASE_URL%icon.png");
  });

  it("still shows the boot logo on an installed offline reload in App mode", async () => {
    // The installed worker precaches icon.png so an offline reload serves the logo locally.
    expect(createPwaManifestBranding("production").includeAssets).toContain("icon.png");

    const detected = runPresentationDetector({
      href: "https://www.greengoods.app/home/",
      displayMode: "standalone",
      navigator: { onLine: false },
    });
    expect(detected.dataset.bootPresentation).toBe("pwa");
    expect(detected.imagePreloads).toEqual(["%BASE_URL%icon.png"]);

    const { registration } = createRegistration();
    const { serviceWorker } = createServiceWorkerContainer(registration);
    const { windowLike } = createBootWindow();
    windowLike.location.href = "https://www.greengoods.app/home/";

    const { fallback, pwa, pwaMessage, pwaReload } = runController(
      detected.dataset.bootPresentation as "pwa",
      {
        navigator: { language: "en", onLine: false, serviceWorker },
        window: windowLike,
      }
    );
    const logo = pwa.querySelector("img");

    // Immediately hydrated and unhidden on reload, then revealed once the viewport settles.
    expect(fallback).not.toHaveAttribute("hidden");
    expect(pwa).not.toHaveAttribute("hidden");
    expect(logo).toHaveAttribute("src", "%BASE_URL%icon.png");

    vi.advanceTimersByTime(150);
    expect(pwa).toHaveAttribute("data-revealed");
    expect(logo).toHaveAttribute("src", "%BASE_URL%icon.png");

    // Even if the offline reload stalls into recovery, the logo stays shown.
    vi.advanceTimersByTime(4350);
    pwaReload.click();
    await vi.waitFor(() => expect(fallback).toHaveAttribute("data-state", "stalled"));
    expect(pwaMessage).toHaveTextContent("You’re offline.");
    expect(pwa).not.toHaveAttribute("hidden");
    expect(pwa).toHaveAttribute("data-revealed");
    expect(logo).toHaveAttribute("src", "%BASE_URL%icon.png");
  });

  it("themes the PWA loader from the app canvas and keeps its color off the document", () => {
    const styles = inlineStyle("boot-fallback-styles");
    const documentRule = styles.match(
      /html\[data-boot-presentation="pwa"\],\s*html\[data-boot-presentation="pwa"\] body\s*{([^}]*)}/s
    )?.[1];

    // The loader stays up until auth is ready, then hands off to html, body,
    // and SplashScaffold, which all paint the app's canvas (bg-canvas: linen,
    // and the warm dark floor). It takes the same token so the selected theme
    // holds through boot and the handoff has no seam.
    expect(styles).toMatch(
      /html\[data-boot-presentation="pwa"\] #boot-fallback\s*{[^}]*--boot-canvas:\s*var\(--color-bg-canvas, #faf8f5\)/s
    );
    expect(styles).toMatch(
      /html\[data-boot-presentation="pwa"\]\[data-theme="dark"\] #boot-fallback\s*{[^}]*--boot-canvas:\s*var\(--color-bg-canvas, #110c08\)[^}]*--boot-action:\s*var\(--color-primary-action, #c2f5da\)[^}]*--boot-action-fg:\s*var\(--color-primary-action-foreground, #0c0a09\)/s
    );
    expect(styles).toMatch(
      /\.boot-pwa-shell\s*{[^}]*background:\s*var\(--boot-canvas\)[^}]*color:\s*var\(--boot-ink\)/s
    );
    expect(styles).not.toMatch(
      /(?:html\[data-boot-presentation="pwa"\][^{]*#boot-fallback|\.boot-pwa-shell)\s*{[^}]*--color-static-/s
    );
    expect(documentRule).toBeUndefined();
  });

  // The module-level behavior is covered in shared theme.test.ts; this is the
  // smoke case that the pre-paint copy in index.html does the same thing.
  it("points theme-color at the selected theme before first paint", () => {
    const metas = INDEX_HTML.match(/<meta name="theme-color"[^>]*>/g);
    if (metas?.length !== 1) throw new Error(`Expected one theme-color meta, got ${metas?.length}`);
    document.head.innerHTML = metas[0]
      .replaceAll("%PWA_THEME_COLOR_LIGHT%", "#ffffff")
      .replaceAll("%PWA_THEME_COLOR_DARK%", "#0c0a09")
      .replaceAll("%PWA_APP_THEME_COLOR_LIGHT%", "#faf8f5")
      .replaceAll("%PWA_APP_THEME_COLOR_DARK%", "#110c08");
    const storage = createStorage();
    storage.setItem("theme", "dark");
    const themeColor = () =>
      document.head.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content;

    new Function("window", "document", "localStorage", inlineScript("boot-theme"))(
      { matchMedia: () => ({ matches: false }) },
      document,
      storage
    );

    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(themeColor()).toBe("#0c0a09");

    // The website keeps its white ground; an installed launch gives the bar the
    // app's own ground for the theme boot-theme chose.
    runPresentationDetector({ href: "http://localhost:3001/gardens", theme: "dark" });
    expect(themeColor()).toBe("#0c0a09");
    runPresentationDetector({ href: "http://localhost:3001/home?presentation=pwa", theme: "dark" });
    expect(themeColor()).toBe("#110c08");
    runPresentationDetector({
      href: "http://localhost:3001/home?presentation=pwa",
      theme: "light",
    });
    expect(themeColor()).toBe("#faf8f5");
  });

  it("keeps every slot in place in every state, so the logo and the line never move", () => {
    const styles = inlineStyle("boot-fallback-styles");
    const zoomStyles = styles.match(
      /@media \(max-width: 240px\)\s*{([\s\S]*?)}\s*\/\* Nav visibility mirrors/
    )?.[1];
    const { fallback, pwa, pwaActionSlot, pwaMessage, pwaNote, pwaReload } = runController("pwa");
    const slots = Array.from(pwa.querySelectorAll<HTMLElement>("[data-boot-slot]"));
    const expectSlotsReserved = () => {
      for (const slot of slots) expect(slot).not.toHaveAttribute("hidden");
    };

    // Loading: the action slot is empty, not gone. Hiding it would move the shared anchor.
    expectSlotsReserved();
    expect(pwaReload).toHaveAttribute("hidden");
    expect(pwaNote).toHaveAttribute("hidden");

    vi.advanceTimersByTime(4500);

    expect(fallback).toHaveAttribute("data-state", "recovery");
    expectSlotsReserved();
    expect(pwaActionSlot).toContainElement(pwaReload);
    expect(pwaReload).not.toHaveAttribute("hidden");
    expect(pwaReload).toHaveTextContent("Try Again");
    expect(pwaMessage).toHaveTextContent("Taking longer to load.");
    expect(pwaNote).toHaveAttribute("hidden");

    // The scene scrolls instead of clipping on a short screen, and never locks the document.
    expect(styles).toMatch(/\.boot-pwa-shell\s*{[^}]*overflow-x:\s*hidden[^}]*overflow-y:\s*auto/s);
    expect(styles).not.toMatch(
      /html\[data-boot-presentation="pwa"\] body\s*{[^}]*height:\s*100%[^}]*margin:\s*0[^}]*overflow:\s*hidden/s
    );
    // At 200% zoom reading the line outranks holding its slot.
    expect(zoomStyles).toBeDefined();
    expect(zoomStyles).toMatch(
      /\.boot-pwa-message-slot\s*{[^}]*height:\s*auto[^}]*min-height:\s*2rem/s
    );
    expect(zoomStyles).toMatch(
      /\.boot-pwa-action-slot \.boot-reload-button\s*{[^}]*padding-inline:\s*0\.75rem[^}]*font-size:\s*0\.875rem[^}]*white-space:\s*normal/s
    );
  });

  it("separates React mount from final PWA readiness", () => {
    expect(MAIN_SOURCE).toContain("__GG_MARK_REACT_MOUNTED");
    expect(MAIN_SOURCE).not.toContain("__GG_CLEAR_BOOT_FALLBACK");
  });

  it("remembers PWA readiness when content arrives after the ready signal", async () => {
    const { clearFallback, fallback } = runController("pwa");

    clearFallback?.();
    expect(fallback).not.toHaveAttribute("hidden");

    document.getElementById("root")?.append(document.createElement("main"));
    await vi.advanceTimersByTimeAsync(0);
    expect(fallback).toHaveAttribute("data-state", "cleared");

    await vi.advanceTimersByTimeAsync(200);
    expect(fallback).toHaveAttribute("hidden");
  });

  it("declares the page's language in the head, before anything paints", () => {
    const head = INDEX_HTML.slice(0, INDEX_HTML.indexOf("<body>"));
    expect(head).toContain('<script id="boot-language">');
  });

  // The app's own choice: the stored language, else the first browser language with copy, else English.
  it.each([
    { stored: null, browser: ["es-MX"], language: "es", message: "Green Goods se está cargando." },
    { stored: null, browser: ["pt-BR"], language: "pt", message: "Green Goods está carregando." },
    {
      stored: null,
      browser: ["fr-FR", "pt-BR"],
      language: "pt",
      message: "Green Goods está carregando.",
    },
    { stored: "pt", browser: ["es-MX"], language: "pt", message: "Green Goods está carregando." },
    { stored: "fr", browser: ["es-MX"], language: "en", message: "Green Goods is loading." },
  ])("declares $language for the page and its shell for a stored $stored and a browser on $browser", ({
    stored,
    browser,
    language,
    message,
  }) => {
    const localStorage = createStorage();
    if (stored) localStorage.setItem("gg-language", stored);
    const { fallback, pwaMessage } = runController("pwa", {
      navigator: { language: browser[0], languages: browser, onLine: true },
      window: { ...createBootWindow().windowLike, localStorage },
    });

    expect(document.documentElement).toHaveAttribute("lang", language);
    expect(pwaMessage).toHaveTextContent(message);
    expect(fallback).toHaveAttribute("lang", language);
  });

  // PRD-1493: a language chosen on the Hub reaches the App's first paint through the shared cookie.
  it("declares the language chosen on another Green Goods site before this site's own", () => {
    const localStorage = createStorage();
    localStorage.setItem("gg-language", "en");
    document.cookie = "gg-language=es; Path=/";
    try {
      const { pwaMessage } = runController("pwa", {
        navigator: { language: "en-GB", languages: ["en-GB"], onLine: true },
        window: { ...createBootWindow().windowLike, localStorage },
      });
      expect(document.documentElement).toHaveAttribute("lang", "es");
      expect(pwaMessage).toHaveTextContent("Green Goods se está cargando.");
    } finally {
      document.cookie = "gg-language=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT";
    }
  });

  // PRD-1494: a chat's link to a reporting page names the chat's language, and when the person
  // chose it, if they did. A choice beats a guess and the later choice wins, as the app decides.
  // Anywhere else, or for a language with no copy, the parameter is ignored.
  const SITE_CHOICE_SECONDS = Math.floor(Date.now() / 1000) - 10 * 24 * 60 * 60;
  it.each([
    { path: "/agent/reporting/abc123?lang=pt", stored: null, language: "pt" },
    // Decoded as the app's parser decodes it, so both screens see the same language.
    { path: "/agent/reporting/abc123?lang=%70t", stored: null, language: "pt" },
    {
      path: `/agent/reporting/abc123?lang=pt&chosen=${SITE_CHOICE_SECONDS}`,
      stored: null,
      language: "pt",
    },
    { path: "/agent/reporting/abc123?lang=pt", stored: "es", language: "es" },
    {
      path: `/agent/reporting/abc123?lang=pt&chosen=${SITE_CHOICE_SECONDS + 60}`,
      stored: "es",
      language: "pt",
    },
    {
      path: `/agent/reporting/abc123?lang=pt&chosen=${SITE_CHOICE_SECONDS - 60}`,
      stored: "es",
      language: "es",
    },
    { path: "/agent/reporting/abc123?lang=pt&chosen=99999999999", stored: "es", language: "es" },
    { path: "/agent/reporting/abc123?lang=fr", stored: "es", language: "es" },
    { path: "/gardens?lang=pt", stored: "es", language: "es" },
  ])("declares $language on $path for a reader who stored $stored", ({
    path,
    stored,
    language,
  }) => {
    const localStorage = createStorage();
    if (stored) {
      localStorage.setItem("gg-language", stored);
      localStorage.setItem("gg-language-at", String(SITE_CHOICE_SECONDS * 1000));
    }
    const { windowLike } = createBootWindow();
    const { pathname, search } = new URL(path, "https://greengoods.app");
    runController("website", {
      navigator: { language: "en-GB", languages: ["en-GB"], onLine: true },
      window: {
        ...windowLike,
        localStorage,
        location: { ...windowLike.location, pathname, search } as BootWindow["location"],
      },
    });

    expect(document.documentElement).toHaveAttribute("lang", language);
  });

  it("keeps to the browser language when storage cannot be read", () => {
    const { windowLike } = createBootWindow();
    Object.defineProperty(windowLike, "localStorage", {
      get() {
        throw new DOMException("Access is denied for this document.", "SecurityError");
      },
    });
    const { fallback, pwaMessage } = runController("pwa", {
      navigator: { language: "es-MX", onLine: true },
      window: windowLike,
    });

    expect(document.documentElement).toHaveAttribute("lang", "es");
    expect(pwaMessage).toHaveTextContent("Green Goods se está cargando.");
    expect(fallback).toHaveAttribute("lang", "es");
  });

  it("clears before the website delay when React mounts quickly", () => {
    const { clearFallback, fallback } = runController("website");
    document.getElementById("root")?.append(document.createElement("main"));

    clearFallback?.();
    vi.advanceTimersByTime(200);

    expect(fallback).toHaveAttribute("hidden");
    expect(fallback).not.toHaveAttribute("data-leaving");
    expect(fallback).not.toHaveAttribute("aria-hidden");
  });

  it("keeps the drawn website hero laid out for 2000ms after hand-over", () => {
    const { fallback, markReactMounted } = runController("website", {
      heroCopy: buildBootHeroCopy(CATALOGUES, false),
      bootPath: "/",
    });
    document.getElementById("root")?.append(document.createElement("main"));

    markReactMounted?.();

    expect(fallback).toHaveAttribute("data-presentation", "website");
    expect(fallback).toHaveAttribute("data-state", "cleared");
    expect(fallback).toHaveAttribute("data-leaving");
    expect(fallback).toHaveAttribute("aria-hidden", "true");
    expect(fallback).not.toHaveAttribute("hidden");
    expect(inlineStyle("boot-fallback-styles")).toMatch(
      /#boot-fallback\[data-presentation="website"\]\[data-leaving\]\s*{\s*visibility:\s*hidden;\s*}/
    );

    vi.advanceTimersByTime(1999);
    expect(fallback).not.toHaveAttribute("hidden");
    vi.advanceTimersByTime(1);
    expect(fallback).toHaveAttribute("hidden");
  });

  it("does not hide the website fallback after 2000ms when state is no longer cleared", () => {
    const { fallback, markReactMounted } = runController("website", {
      heroCopy: buildBootHeroCopy(CATALOGUES, false),
      bootPath: "/",
    });
    document.getElementById("root")?.append(document.createElement("main"));

    markReactMounted?.();
    expect(fallback).toHaveAttribute("data-state", "cleared");
    expect(fallback).not.toHaveAttribute("hidden");

    fallback.dataset.state = "loading";
    vi.advanceTimersByTime(2000);

    expect(fallback).not.toHaveAttribute("hidden");
  });

  it("keeps one PWA surface through React mount until app readiness", () => {
    const { clearFallback, fallback, markReactMounted, pwa } = runController("pwa");
    document.getElementById("root")?.append(document.createElement("main"));

    markReactMounted?.();
    vi.advanceTimersByTime(4500);

    expect(fallback).not.toHaveAttribute("hidden");
    expect(fallback).toHaveAttribute("data-state", "loading");
    expect(pwa).toHaveAttribute("aria-busy", "true");

    clearFallback?.();

    // The scene fades out over the app, already drawn underneath, and then leaves the page.
    expect(fallback).toHaveAttribute("data-state", "cleared");
    expect(fallback).toHaveAttribute("data-leaving");
    expect(fallback).toHaveAttribute("aria-hidden", "true");
    expect(fallback).not.toHaveAttribute("hidden");
    expect(inlineStyle("boot-fallback-styles")).toMatch(
      /#boot-fallback\[data-presentation="pwa"\]\[data-leaving\]\s*{\s*opacity:\s*0;\s*pointer-events:\s*none;/
    );
    vi.advanceTimersByTime(199);
    expect(fallback).not.toHaveAttribute("hidden");
    vi.advanceTimersByTime(1);
    expect(fallback).toHaveAttribute("hidden");
  });

  it("fades over sign-in only once sign-in's own logo can paint", async () => {
    const { clearFallback, fallback } = runController("pwa");
    const logo = document.createElement("img");
    logo.setAttribute("src", "/icon.png");
    let decoded: () => void = () => {};
    logo.decode = () =>
      new Promise<void>((resolve) => {
        decoded = resolve;
      });
    document.getElementById("root")?.append(logo);

    clearFallback?.();
    expect(fallback).toHaveAttribute("data-state", "cleared");
    expect(fallback).not.toHaveAttribute("data-leaving");

    decoded();
    await vi.advanceTimersByTimeAsync(0);
    expect(fallback).toHaveAttribute("data-leaving");
    await vi.advanceTimersByTimeAsync(200);
    expect(fallback).toHaveAttribute("hidden");
  });

  it("waits no more than 400ms for sign-in's logo", () => {
    const { clearFallback, fallback } = runController("pwa");
    const logo = document.createElement("img");
    logo.setAttribute("src", "/icon.png");
    logo.decode = () => new Promise<void>(() => {});
    document.getElementById("root")?.append(logo);

    clearFallback?.();
    vi.advanceTimersByTime(399);
    expect(fallback).not.toHaveAttribute("data-leaving");
    vi.advanceTimersByTime(1);
    expect(fallback).toHaveAttribute("data-leaving");
  });

  it("still leaves sign-in when the logo's decode() throws", () => {
    const { clearFallback, fallback } = runController("pwa");
    const logo = document.createElement("img");
    logo.setAttribute("src", "/icon.png");
    logo.decode = () => {
      throw new Error("decode unavailable");
    };
    document.getElementById("root")?.append(logo);

    expect(() => clearFallback?.()).not.toThrow();
    expect(fallback).toHaveAttribute("data-leaving");
    vi.advanceTimersByTime(200);
    expect(fallback).toHaveAttribute("hidden");
  });

  it("shows the logo and line once the window holds still", () => {
    const { pwa } = runController("pwa");

    // Chrome resizes a reloading installed app as it starts drawing it under the
    // system bars. The canvas is up at once; the logo waits for the window to settle.
    expect(pwa).not.toHaveAttribute("hidden");
    expect(pwa).not.toHaveAttribute("data-revealed");
    vi.advanceTimersByTime(100);
    window.dispatchEvent(new Event("resize"));
    vi.advanceTimersByTime(149);
    expect(pwa).not.toHaveAttribute("data-revealed");
    vi.advanceTimersByTime(1);
    expect(pwa).toHaveAttribute("data-revealed");
  });

  it("never holds the logo back past 600ms", () => {
    const { pwa } = runController("pwa");

    for (let elapsed = 0; elapsed < 600; elapsed += 100) {
      expect(pwa).not.toHaveAttribute("data-revealed");
      vi.advanceTimersByTime(100);
      window.dispatchEvent(new Event("resize"));
    }
    expect(pwa).toHaveAttribute("data-revealed");
  });

  it("shows a startup failure at once", () => {
    const { fallback, pwa } = runController("pwa");

    window.dispatchEvent(new ErrorEvent("error", { error: new Error("startup failed") }));

    expect(fallback).toHaveAttribute("data-state", "recovery");
    expect(pwa).toHaveAttribute("data-revealed");
    window.localStorage.removeItem("gg-crash-reports");
  });

  it("breathes the logo while the scene is busy, on the page's clock", () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(5000);
    const { pwa } = runController("pwa");

    expect(pwa).toHaveAttribute("aria-busy", "true");
    // 5000ms into the page is 200ms into its third 2400ms breath.
    expect(pwa.style.getPropertyValue("--boot-breathe-delay")).toBe("-200ms");

    // Taking longer to load: the scene asks for a decision and stops breathing.
    vi.advanceTimersByTime(4500);
    expect(pwa).toHaveAttribute("aria-busy", "false");
    now.mockRestore();
  });

  it("reveals React error recovery after a mounted PWA boot fails", () => {
    const { fallback, markBootFailed, markReactMounted } = runController("pwa");
    document.getElementById("root")?.append(document.createElement("main"));

    markReactMounted?.();
    markBootFailed?.();
    markReactMounted?.();
    vi.advanceTimersByTime(200);

    expect(fallback).toHaveAttribute("hidden");
    expect(fallback).toHaveAttribute("data-state", "cleared");
  });

  it("turns a slow website load into an actionable editorial recovery state", () => {
    const { fallback, websiteRecovery } = runController("website");

    vi.advanceTimersByTime(4500);

    expect(fallback).not.toHaveAttribute("hidden");
    expect(fallback).toHaveAttribute("data-state", "recovery");
    expect(websiteRecovery).not.toHaveAttribute("hidden");
    expect(websiteRecovery).toHaveAttribute("role", "alert");
    expect(websiteRecovery).toHaveTextContent("This page is taking longer than expected.");
    expect(websiteRecovery.querySelector("button")).toHaveTextContent("Reload");
    expect(websiteRecovery.querySelector("a")).toHaveAttribute("href", "/");
  });

  it("does not claim stale app files while a mounted app waits on auth", () => {
    // Login renders null until auth restoration resolves, so #root stays empty
    // ON PURPOSE. React calling in still proves the bundle arrived, so the
    // update prompt would be a false claim — and its reload would restart a
    // sign-in already in progress.
    const { fallback, markReactMounted, pwaMessage } = runController("pwa");

    markReactMounted?.();
    vi.advanceTimersByTime(4500);

    expect(fallback).not.toHaveAttribute("hidden");
    expect(fallback).toHaveAttribute("data-state", "loading");
    expect(pwaMessage).toHaveTextContent("Green Goods is loading.");
  });

  it("still finishes the PWA handoff once a waiting app finally paints", () => {
    const { clearFallback, fallback, markReactMounted } = runController("pwa");

    markReactMounted?.();
    vi.advanceTimersByTime(4500);
    // The observer is still connected while the root is empty, so the real
    // mount signal is not lost by the early call above.
    document.getElementById("root")?.append(document.createElement("main"));
    markReactMounted?.();
    expect(fallback).toHaveAttribute("data-state", "loading");

    clearFallback?.();
    vi.advanceTimersByTime(200);
    expect(fallback).toHaveAttribute("hidden");
    expect(fallback).toHaveAttribute("data-state", "cleared");
  });

  it("applies a waiting worker and restarts only once, even if activation is late", async () => {
    const { worker, dispatchStateChange } = createWorker();
    const { registration } = createRegistration({ waiting: worker });
    const { serviceWorker } = createServiceWorkerContainer(registration);
    const { location, windowLike } = createBootWindow();
    const { fallback, pwaMessage, pwaReload } = runController("pwa", {
      navigator: { language: "en", onLine: true, serviceWorker },
      window: windowLike,
    });
    vi.advanceTimersByTime(4500);

    pwaReload.click();
    pwaReload.click();
    await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(1));
    expect(worker.postMessage).toHaveBeenCalledWith({ type: "ACTIVATE_BOOT_UPDATE" }, [
      expect.objectContaining({ postMessage: expect.any(Function) }),
    ]);
    expect(fallback).toHaveAttribute("data-state", "applying");
    expect(location.reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(pwaMessage).toHaveTextContent("The update is taking longer.");
    worker.state = "activated";
    dispatchStateChange();
    dispatchStateChange();
    expect(location.reload).toHaveBeenCalledTimes(1);
    expect(registration.unregister).not.toHaveBeenCalled();
  });

  it("follows an installing worker before requesting activation", async () => {
    const installing = createWorker("installing");
    const { registration } = createRegistration();
    registration.update.mockImplementation(async () => {
      registration.installing = installing.worker;
    });
    const { serviceWorker } = createServiceWorkerContainer(registration);
    const { windowLike } = createBootWindow();
    const { pwaMessage, pwaReload, markReactMounted } = runController("pwa", {
      navigator: { language: "en", onLine: true, serviceWorker },
      window: windowLike,
    });
    vi.advanceTimersByTime(4500);

    pwaReload.click();
    await vi.waitFor(() => expect(pwaMessage).toHaveTextContent("Downloading an update…"));
    expect(installing.worker.postMessage).not.toHaveBeenCalled();

    registration.waiting = installing.worker;
    installing.worker.state = "installed";
    installing.dispatchStateChange();

    expect(installing.worker.postMessage).toHaveBeenCalledWith({ type: "ACTIVATE_BOOT_UPDATE" }, [
      expect.objectContaining({ postMessage: expect.any(Function) }),
    ]);
    markReactMounted?.();
  });

  it("keeps an offline user and their app data safe when no update is waiting", async () => {
    const { registration } = createRegistration();
    const { serviceWorker } = createServiceWorkerContainer(registration);
    const { location, windowLike } = createBootWindow();
    const navigatorLike: BootNavigator = { language: "en", onLine: false, serviceWorker };
    const { fallback, pwaMessage, pwaNote, pwaReload } = runController("pwa", {
      navigator: navigatorLike,
      window: windowLike,
    });
    vi.advanceTimersByTime(4500);

    pwaReload.click();
    await vi.waitFor(() => expect(fallback).toHaveAttribute("data-state", "stalled"));

    expect(pwaMessage).toHaveTextContent("You’re offline.");
    expect(pwaNote).toHaveTextContent("Saved screens may still be available.");
    expect(pwaReload).toHaveTextContent("Try Again");
    expect(pwaReload).toHaveAttribute("aria-disabled", "false");
    expect(registration.update).not.toHaveBeenCalled();
    expect(registration.unregister).not.toHaveBeenCalled();
    expect(location.reload).not.toHaveBeenCalled();

    navigatorLike.onLine = true;
    pwaReload.click();
    await vi.waitFor(() => expect(registration.update).toHaveBeenCalledTimes(1));
  });

  it.each([
    false,
    true,
  ])("retries loading when no update exists (registered=%s)", async (registered) => {
    const { registration } = createRegistration();
    const { serviceWorker } = createServiceWorkerContainer(registered ? registration : null);
    const { location, windowLike } = createBootWindow();
    const { pwaReload } = runController("pwa", {
      navigator: { language: "en", onLine: true, serviceWorker },
      window: windowLike,
    });
    vi.advanceTimersByTime(4500);
    pwaReload.click();

    await vi.waitFor(() =>
      expect(location.replace).toHaveBeenCalledWith(expect.stringContaining("/home?gg_reload="))
    );
    expect(registration.unregister).not.toHaveBeenCalled();
  });

  it("records startup and update-check failures for later delivery without logging the URL or exception", async () => {
    const { registration } = createRegistration();
    registration.update.mockRejectedValue(new Error("private URL and input"));
    const { serviceWorker } = createServiceWorkerContainer(registration);
    const { windowLike } = createBootWindow();
    const { pwaReload } = runController("pwa", {
      navigator: { language: "en", onLine: true, serviceWorker },
      window: windowLike,
    });
    vi.advanceTimersByTime(4500);
    pwaReload.click();

    await vi.waitFor(() => {
      const raw = windowLike.localStorage!.getItem("gg-crash-reports")!;
      expect(JSON.parse(raw)).toEqual([
        expect.objectContaining({
          properties: expect.objectContaining({ error_message: "startup_slow" }),
        }),
        expect.objectContaining({
          properties: expect.objectContaining({ error_message: "update_check_failed" }),
        }),
      ]);
      expect(raw).not.toContain("private URL and input");
      expect(raw).not.toContain("staging.greengoods.app");
    });
  });

  it("uses transparent recovery artwork and ships every recovery state in three languages", () => {
    const { pwa } = runController("pwa");
    const controller = inlineScript("boot-fallback-controller");

    expect(pwa.querySelector("img")).toHaveAttribute("src", "%BASE_URL%icon.png");
    expect(INDEX_HTML).toContain('applying: "Actualizando Green Goods…"');
    expect(INDEX_HTML).toContain('applying: "Atualizando o Green Goods…"');
    expect(INDEX_HTML).toContain('retry: "Intentar de nuevo"');
    expect(INDEX_HTML).toContain('retry: "Tentar novamente"');
    expect(INDEX_HTML).toContain(
      'offlineNote: "Las pantallas guardadas pueden seguir disponibles."'
    );
    expect(INDEX_HTML).toContain('offlineNote: "As telas salvas ainda podem estar disponíveis."');
    expect(controller).not.toContain(".unregister(");
    expect(controller).not.toContain("caches.delete");
    expect(controller).not.toContain("deleteDatabase");
    expect(controller).not.toContain("localStorage.clear");
    expect(controller).not.toContain("sessionStorage.clear");
  });

  it("removes update listeners while preserving the PWA surface when React mounts", async () => {
    const { worker, dispatchStateChange } = createWorker();
    const { registration } = createRegistration({ waiting: worker });
    const { serviceWorker } = createServiceWorkerContainer(registration);
    const { location, windowLike } = createBootWindow();
    const { clearFallback, fallback, markReactMounted, pwaReload } = runController("pwa", {
      navigator: { language: "en", onLine: true, serviceWorker },
      window: windowLike,
    });
    vi.advanceTimersByTime(4500);
    pwaReload.click();
    await vi.waitFor(() => expect(fallback).toHaveAttribute("data-state", "applying"));

    document.getElementById("root")?.append(document.createElement("main"));
    markReactMounted?.();
    worker.state = "activated";
    dispatchStateChange();

    expect(fallback).not.toHaveAttribute("hidden");
    expect(fallback).toHaveAttribute("data-state", "loading");
    expect(location.reload).not.toHaveBeenCalled();

    clearFallback?.();
    expect(fallback).toHaveAttribute("data-state", "cleared");
  });
});

function CloseLabel() {
  return (
    <p>{useIntl().formatMessage({ id: "app.common.close", defaultMessage: "fallback copy" })}</p>
  );
}

describe("the page's language from the loading screen into the app", () => {
  beforeAll(async () => {
    // Transform the catalogue once, up front, so a cold transform on a busy machine never eats
    // into the wait below. A load from the warm cache still lands after the first render.
    await import("@green-goods/shared/i18n/pt.json");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    document.documentElement.removeAttribute("lang");
  });

  it("keeps a Portuguese reader's language from the first paint until their copy lands", async () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["pt-BR", "en-US"]);
    runBootLanguage(window, navigator);
    expect(document.documentElement).toHaveAttribute("lang", "pt");

    const setLanguage = vi.spyOn(document.documentElement, "lang", "set");
    render(
      <AppProvider allowPosthogKeyFallback={false}>
        <CloseLabel />
      </AppProvider>
    );
    // The Portuguese catalogue is still loading, so the copy on screen is the fallback.
    expect(screen.getByText("fallback copy")).toBeInTheDocument();
    expect(document.documentElement).toHaveAttribute("lang", "pt");

    expect(await screen.findByText("Fechar")).toBeInTheDocument();
    // The app declared nothing else on the way, so the page never said English.
    expect(new Set(setLanguage.mock.calls.map(([language]) => language))).toEqual(new Set(["pt"]));
  });
});
