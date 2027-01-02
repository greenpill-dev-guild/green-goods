/** @vitest-environment happy-dom */

import type { Locale } from "@green-goods/shared/providers/App";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../bootstrapPublic", () => ({ default: () => null }));
vi.mock("../../bootstrapPwa", () => ({ default: () => null }));
vi.mock("../../routes/Root", () => ({ default: () => null }));
vi.mock("../../routes/PublicShell", () => ({ default: () => null }));
vi.mock("../../views/Public/Home", () => ({ default: () => null }));
vi.mock("../../views/Public/publicLocaleCatalogue", () => ({
  importPublicLocaleCatalogue: vi.fn(async (locale: Locale) => ({ locale, messages: {} })),
}));

import {
  type ClientBootstrapLoaders,
  getBootPresentation,
  loadClientBootstrap,
} from "../../config/bootstrap";

const PublicBootstrapStub = () => null;
const PwaBootstrapStub = () => null;

function createMockLoaders() {
  return {
    loadPublicBootstrap: vi.fn(async () => ({ default: PublicBootstrapStub })),
    loadPwaBootstrap: vi.fn(async () => ({ default: PwaBootstrapStub })),
    loadRootRoute: vi.fn(async () => ({ default: () => null })),
    loadPublicShell: vi.fn(async () => ({ default: () => null })),
    loadPublicHome: vi.fn(async () => ({ default: () => null })),
    loadPublicLocale: vi.fn(async (locale: Locale) => ({ locale, messages: {} })),
    loadPwaLocale: vi.fn(async () => ({ default: {} })),
  } satisfies ClientBootstrapLoaders;
}

function setLocation(pathname: string, hash = "") {
  window.location.pathname = pathname;
  window.location.hash = hash;
  window.location.href = `http://localhost:3000${pathname}${hash}`;
}

describe("client bootstrap selection", () => {
  beforeEach(() => {
    document.documentElement.lang = "en";
    setLocation("/");
  });

  afterEach(async () => {
    await vi.dynamicImportSettled();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.documentElement.lang = "";
    setLocation("/");
  });

  it("selects the installed bootstrap only for the PWA detector value", () => {
    const root = document.createElement("html");
    root.dataset.bootPresentation = "pwa";
    expect(getBootPresentation(root)).toBe("pwa");

    root.dataset.bootPresentation = "website";
    expect(getBootPresentation(root)).toBe("public");
  });

  it("loads only the selected presentation module", async () => {
    const publicBootstrap = await loadClientBootstrap("public");
    const pwaBootstrap = await loadClientBootstrap("pwa");

    expect(publicBootstrap.default).not.toBe(pwaBootstrap.default);
  });

  it("warms root route, visitor locale, and homepage routes on /", async () => {
    document.documentElement.lang = "es";
    setLocation("/");
    const loaders = createMockLoaders();

    await expect(loadClientBootstrap("public", loaders)).resolves.toEqual({
      default: PublicBootstrapStub,
    });

    expect(loaders.loadPublicBootstrap).toHaveBeenCalledTimes(1);
    expect(loaders.loadRootRoute).toHaveBeenCalledTimes(1);
    expect(loaders.loadPublicLocale).toHaveBeenCalledWith("es");
    expect(loaders.loadPublicShell).toHaveBeenCalledTimes(1);
    expect(loaders.loadPublicHome).toHaveBeenCalledTimes(1);
    expect(loaders.loadPwaBootstrap).not.toHaveBeenCalled();
    expect(loaders.loadPwaLocale).not.toHaveBeenCalled();
  });

  it.each([false, true])("omits homepage routes off / with hash routing %s", async (hash) => {
    vi.stubEnv("VITE_USE_HASH_ROUTER", String(hash));
    document.documentElement.lang = "pt-BR";
    if (hash) setLocation("/", "#/gardens");
    else setLocation("/gardens");
    const loaders = createMockLoaders();

    await expect(loadClientBootstrap("public", loaders)).resolves.toEqual({
      default: PublicBootstrapStub,
    });

    expect(loaders.loadRootRoute).toHaveBeenCalledTimes(1);
    expect(loaders.loadPublicLocale).toHaveBeenCalledWith("pt");
    expect(loaders.loadPublicShell).not.toHaveBeenCalled();
    expect(loaders.loadPublicHome).not.toHaveBeenCalled();
  });

  it.each([
    ["fr", "unsupported"],
    ["", "unset"],
  ])("falls back to English when document lang is %s (%s)", async (lang) => {
    document.documentElement.lang = lang;
    setLocation("/fund");
    const loaders = createMockLoaders();

    await loadClientBootstrap("public", loaders);

    expect(loaders.loadRootRoute).toHaveBeenCalledTimes(1);
    expect(loaders.loadPublicLocale).toHaveBeenCalledWith("en");
  });

  it.each([
    ["en", "en"],
    ["es-MX", "es"],
    ["pt", "pt"],
  ] as const)("warms the root route and %s locale catalogue with the installed PWA bootstrap", async (lang, expectedLocale) => {
    document.documentElement.lang = lang;
    const loaders = createMockLoaders();

    await expect(loadClientBootstrap("pwa", loaders)).resolves.toEqual({
      default: PwaBootstrapStub,
    });

    expect(loaders.loadPwaBootstrap).toHaveBeenCalledTimes(1);
    expect(loaders.loadRootRoute).toHaveBeenCalledTimes(1);
    expect(loaders.loadPwaLocale).toHaveBeenCalledWith(expectedLocale);
    expect(loaders.loadPublicBootstrap).not.toHaveBeenCalled();
    expect(loaders.loadPublicLocale).not.toHaveBeenCalled();
    expect(loaders.loadPublicShell).not.toHaveBeenCalled();
    expect(loaders.loadPublicHome).not.toHaveBeenCalled();
  });

  it("leaves deferred catalogues untouched while the device is offline", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    document.documentElement.lang = "es";
    const loaders = createMockLoaders();
    await loadClientBootstrap("pwa", loaders);
    expect(loaders.loadRootRoute).toHaveBeenCalledOnce();
    expect(loaders.loadPwaLocale).not.toHaveBeenCalled();
  });

  it("fetches a deferred catalogue without evaluating a failed module", async () => {
    document.documentElement.lang = "pt";
    const meta = document.createElement("meta");
    meta.name = "pwa-locale-pt";
    meta.content = "assets/pt-test.js";
    document.head.appendChild(meta);
    const fetchAsset = vi.fn().mockResolvedValue(new Response('throw new Error("offline")'));
    vi.stubGlobal("fetch", fetchAsset);
    try {
      await loadClientBootstrap("pwa");
      expect(fetchAsset).toHaveBeenCalledWith(
        new URL("assets/pt-test.js", new URL(import.meta.env.BASE_URL, window.location.href))
      );
    } finally {
      meta.remove();
    }
  });

  it("swallows warm-up failures without failing public or PWA bootstrap", async () => {
    const unhandledRejections: unknown[] = [];
    const onUnhandledRejection = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    process.on("unhandledRejection", onUnhandledRejection);

    try {
      document.documentElement.lang = "es";
      setLocation("/");
      const publicLoaders = createMockLoaders();
      publicLoaders.loadRootRoute.mockRejectedValueOnce(new Error("root route failed"));
      publicLoaders.loadPublicLocale.mockRejectedValueOnce(new Error("public locale failed"));
      publicLoaders.loadPublicShell.mockImplementationOnce(() => {
        throw new Error("public shell failed");
      });
      publicLoaders.loadPublicHome.mockRejectedValueOnce(new Error("public home failed"));

      await expect(loadClientBootstrap("public", publicLoaders)).resolves.toEqual({
        default: PublicBootstrapStub,
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(publicLoaders.loadRootRoute).toHaveBeenCalledTimes(1);
      expect(publicLoaders.loadPublicLocale).toHaveBeenCalledWith("es");
      expect(publicLoaders.loadPublicShell).toHaveBeenCalledTimes(1);
      expect(publicLoaders.loadPublicHome).toHaveBeenCalledTimes(1);

      document.documentElement.lang = "pt";
      const pwaLoaders = createMockLoaders();
      pwaLoaders.loadRootRoute.mockRejectedValueOnce(new Error("root route failed"));
      pwaLoaders.loadPwaLocale.mockRejectedValueOnce(new Error("pwa locale failed"));

      await expect(loadClientBootstrap("pwa", pwaLoaders)).resolves.toEqual({
        default: PwaBootstrapStub,
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(pwaLoaders.loadRootRoute).toHaveBeenCalledTimes(1);
      expect(pwaLoaders.loadPwaLocale).toHaveBeenCalledWith("pt");
      expect(unhandledRejections).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandledRejection);
    }
  });
});
