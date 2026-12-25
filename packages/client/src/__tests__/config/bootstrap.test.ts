/** @vitest-environment happy-dom */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { PublicBootstrapStub, PwaBootstrapStub, loaders } = vi.hoisted(() => ({
  PublicBootstrapStub: () => null,
  PwaBootstrapStub: () => null,
  loaders: {
    bootstrapPublic: vi.fn(),
    bootstrapPwa: vi.fn(),
    root: vi.fn(),
    publicShell: vi.fn(),
    publicHome: vi.fn(),
    publicLocale: vi.fn(),
    pwaLocaleEn: vi.fn(),
    pwaLocaleEs: vi.fn(),
    pwaLocalePt: vi.fn(),
  },
}));

vi.mock("../../bootstrapPublic", async () => loaders.bootstrapPublic());
vi.mock("../../bootstrapPwa", async () => loaders.bootstrapPwa());
vi.mock("../../routes/Root", async () => loaders.root());
vi.mock("../../routes/PublicShell", async () => loaders.publicShell());
vi.mock("../../views/Public/Home", async () => loaders.publicHome());
vi.mock("../../views/Public/publicLocaleCatalogue", () => ({
  importPublicLocaleCatalogue: loaders.publicLocale,
}));
vi.mock("@green-goods/shared/i18n/en.json", async () => loaders.pwaLocaleEn());
vi.mock("@green-goods/shared/i18n/es.json", async () => loaders.pwaLocaleEs());
vi.mock("@green-goods/shared/i18n/pt.json", async () => loaders.pwaLocalePt());

function setLocation(pathname: string, hash = "") {
  window.location.pathname = pathname;
  window.location.hash = hash;
  window.location.href = `http://localhost:3000${pathname}${hash}`;
}

function resetLoaderDefaults() {
  loaders.bootstrapPublic.mockReset().mockReturnValue({ default: PublicBootstrapStub });
  loaders.bootstrapPwa.mockReset().mockReturnValue({ default: PwaBootstrapStub });
  loaders.root.mockReset().mockReturnValue({ default: () => null });
  loaders.publicShell.mockReset().mockReturnValue({ default: () => null });
  loaders.publicHome.mockReset().mockReturnValue({ default: () => null });
  loaders.publicLocale
    .mockReset()
    .mockImplementation(async (locale: string) => ({ locale, messages: {} }));
  loaders.pwaLocaleEn.mockReset().mockReturnValue({ default: {} });
  loaders.pwaLocaleEs.mockReset().mockReturnValue({ default: {} });
  loaders.pwaLocalePt.mockReset().mockReturnValue({ default: {} });
}

describe("client bootstrap selection", () => {
  beforeEach(() => {
    vi.resetModules();
    resetLoaderDefaults();
    document.documentElement.lang = "en";
    setLocation("/");
  });

  afterEach(async () => {
    await vi.dynamicImportSettled();
    vi.unstubAllEnvs();
    document.documentElement.lang = "";
    setLocation("/");
  });

  it("selects the installed bootstrap only for the PWA detector value", async () => {
    const { getBootPresentation } = await import("../../config/bootstrap");
    const root = document.createElement("html");
    root.dataset.bootPresentation = "pwa";
    expect(getBootPresentation(root)).toBe("pwa");

    root.dataset.bootPresentation = "website";
    expect(getBootPresentation(root)).toBe("public");
  });

  it("loads only the selected presentation module", async () => {
    const { loadClientBootstrap } = await import("../../config/bootstrap");
    const publicBootstrap = await loadClientBootstrap("public");
    const pwaBootstrap = await loadClientBootstrap("pwa");

    expect(publicBootstrap.default).not.toBe(pwaBootstrap.default);
  });

  it("warms root route, visitor locale, and homepage routes on /", async () => {
    document.documentElement.lang = "es";
    setLocation("/");
    const { loadClientBootstrap } = await import("../../config/bootstrap");

    await expect(loadClientBootstrap("public")).resolves.toEqual({
      default: PublicBootstrapStub,
    });
    await vi.dynamicImportSettled();

    expect(loaders.root).toHaveBeenCalledTimes(1);
    expect(loaders.publicLocale).toHaveBeenCalledWith("es");
    expect(loaders.publicShell).toHaveBeenCalledTimes(1);
    expect(loaders.publicHome).toHaveBeenCalledTimes(1);
    expect(loaders.bootstrapPwa).not.toHaveBeenCalled();
    expect(loaders.pwaLocaleEn).not.toHaveBeenCalled();
    expect(loaders.pwaLocaleEs).not.toHaveBeenCalled();
    expect(loaders.pwaLocalePt).not.toHaveBeenCalled();
  });

  it("warms root route and visitor locale without homepage routes off /", async () => {
    document.documentElement.lang = "pt-BR";
    setLocation("/gardens");
    const { loadClientBootstrap } = await import("../../config/bootstrap");

    await expect(loadClientBootstrap("public")).resolves.toEqual({
      default: PublicBootstrapStub,
    });
    await vi.dynamicImportSettled();

    expect(loaders.root).toHaveBeenCalledTimes(1);
    expect(loaders.publicLocale).toHaveBeenCalledWith("pt");
    expect(loaders.publicShell).not.toHaveBeenCalled();
    expect(loaders.publicHome).not.toHaveBeenCalled();
  });

  it.each([
    ["fr", "unsupported"],
    ["", "unset"],
  ])("falls back to English when document lang is %s (%s)", async (lang) => {
    document.documentElement.lang = lang;
    setLocation("/fund");
    const { loadClientBootstrap } = await import("../../config/bootstrap");

    await loadClientBootstrap("public");
    await vi.dynamicImportSettled();

    expect(loaders.root).toHaveBeenCalledTimes(1);
    expect(loaders.publicLocale).toHaveBeenCalledWith("en");
  });

  it.each([
    ["en", "pwaLocaleEn"],
    ["es-MX", "pwaLocaleEs"],
    ["pt", "pwaLocalePt"],
  ] as const)("warms the root route and %s locale catalogue with the installed PWA bootstrap", async (lang, expectedLoader) => {
    document.documentElement.lang = lang;
    const { loadClientBootstrap } = await import("../../config/bootstrap");

    await expect(loadClientBootstrap("pwa")).resolves.toEqual({
      default: PwaBootstrapStub,
    });
    await vi.dynamicImportSettled();

    expect(loaders.root).toHaveBeenCalledTimes(1);
    expect(loaders[expectedLoader]).toHaveBeenCalledTimes(1);
    for (const key of ["pwaLocaleEn", "pwaLocaleEs", "pwaLocalePt"] as const) {
      if (key !== expectedLoader) expect(loaders[key]).not.toHaveBeenCalled();
    }
    expect(loaders.bootstrapPublic).not.toHaveBeenCalled();
    expect(loaders.publicLocale).not.toHaveBeenCalled();
    expect(loaders.publicShell).not.toHaveBeenCalled();
    expect(loaders.publicHome).not.toHaveBeenCalled();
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
      loaders.root.mockRejectedValueOnce(new Error("root route failed"));
      loaders.publicLocale.mockRejectedValueOnce(new Error("public locale failed"));
      loaders.publicShell.mockRejectedValueOnce(new Error("public shell failed"));
      loaders.publicHome.mockRejectedValueOnce(new Error("public home failed"));

      const { loadClientBootstrap: loadPublic } = await import("../../config/bootstrap");
      await expect(loadPublic("public")).resolves.toEqual({ default: PublicBootstrapStub });
      await vi.dynamicImportSettled();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(loaders.root).toHaveBeenCalledTimes(1);
      expect(loaders.publicLocale).toHaveBeenCalledWith("es");
      expect(loaders.publicShell).toHaveBeenCalledTimes(1);
      expect(loaders.publicHome).toHaveBeenCalledTimes(1);

      vi.resetModules();
      resetLoaderDefaults();
      document.documentElement.lang = "pt";
      loaders.root.mockRejectedValueOnce(new Error("root route failed"));
      loaders.pwaLocalePt.mockRejectedValueOnce(new Error("pwa locale failed"));

      const { loadClientBootstrap: loadPwa } = await import("../../config/bootstrap");
      await expect(loadPwa("pwa")).resolves.toEqual({ default: PwaBootstrapStub });
      await vi.dynamicImportSettled();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(loaders.root).toHaveBeenCalledTimes(1);
      expect(loaders.pwaLocalePt).toHaveBeenCalledTimes(1);
      expect(unhandledRejections).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandledRejection);
    }
  });
});
