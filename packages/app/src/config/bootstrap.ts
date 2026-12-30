import type { Locale } from "@green-goods/shared/providers/App";
import type { ComponentType } from "react";
import { importPublicLocaleCatalogue } from "../views/Public/publicLocaleCatalogue";

export type ClientBootstrapPresentation = "public" | "pwa";

export interface ClientBootstrapLoaders {
  loadPublicBootstrap: () => Promise<{ default: ComponentType }>;
  loadPwaBootstrap: () => Promise<{ default: ComponentType }>;
  loadRootRoute: () => Promise<unknown>;
  loadPublicShell: () => Promise<unknown>;
  loadPublicHome: () => Promise<unknown>;
  loadPublicLocale: (locale: Locale) => Promise<unknown>;
  loadPwaLocale: (locale: Locale) => Promise<unknown>;
}

export function getBootPresentation(root: HTMLElement = document.documentElement) {
  return root.dataset.bootPresentation === "pwa" ? "pwa" : "public";
}

function getBootLocale(): Locale {
  if (typeof document === "undefined") return "en";
  // The boot-language script in index.html resolves the visitor's locale onto
  // <html lang> before main.tsx runs.
  const tag = (document.documentElement?.lang ?? "").trim().toLowerCase().split("-")[0];
  return tag === "es" || tag === "pt" ? tag : "en";
}

async function warmPwaLocale(locale: Locale) {
  if (locale === "en") return import("@green-goods/shared/i18n/en.json");
  // These two catalogues may be absent offline. A failed module evaluation
  // would stick for the entire page, even if connectivity returns before use.
  const asset = document.querySelector<HTMLMetaElement>(
    `meta[name="pwa-locale-${locale}"]`
  )?.content;
  if (!asset || !/^assets\/[\w.-]+\.js$/.test(asset)) return;
  const base = new URL(import.meta.env.BASE_URL, window.location.href);
  await fetch(new URL(asset, base));
}

const defaultBootstrapLoaders: ClientBootstrapLoaders = {
  loadPublicBootstrap: () => import("../bootstrapPublic"),
  loadPwaBootstrap: () => import("../bootstrapPwa"),
  loadRootRoute: () => import("../routes/Root"),
  loadPublicShell: () => import("../routes/PublicShell"),
  loadPublicHome: () => import("../views/Public/Home"),
  loadPublicLocale: importPublicLocaleCatalogue,
  loadPwaLocale: warmPwaLocale,
};

function warmModules(loaders: Array<() => Promise<unknown>>) {
  void Promise.allSettled(
    loaders.map((load) => {
      try {
        return load();
      } catch (error) {
        return Promise.reject(error);
      }
    })
  );
}

export function loadClientBootstrap(
  presentation: ClientBootstrapPresentation,
  loaders: ClientBootstrapLoaders = defaultBootstrapLoaders
): Promise<{ default: ComponentType }> {
  if (presentation === "pwa") {
    const bootstrap = loaders.loadPwaBootstrap();
    if (typeof window !== "undefined") {
      const locale = getBootLocale();
      // Start the root route and the visitor's locale catalogue alongside the
      // bootstrap. The router and AppProvider still own rendering and recovery.
      const warmups = [() => loaders.loadRootRoute()];
      if (locale === "en" || navigator.onLine !== false)
        warmups.push(() => loaders.loadPwaLocale(locale));
      warmModules(warmups);
    }
    return bootstrap;
  }

  const bootstrap = loaders.loadPublicBootstrap();
  if (typeof window !== "undefined") {
    const locale = getBootLocale();
    const warmups: Array<() => Promise<unknown>> = [
      () => loaders.loadRootRoute(),
      () => loaders.loadPublicLocale(locale),
    ];
    const hashRouter = import.meta.env.VITE_USE_HASH_ROUTER === "true";
    const path = hashRouter
      ? window.location.hash.slice(1).split("?")[0] || "/"
      : window.location.pathname;
    const base = hashRouter
      ? ""
      : new URL(import.meta.env.BASE_URL, window.location.href).pathname.replace(/\/$/, "");
    if (path === `${base}/` || path === `${base}/index.html`) {
      // Start the homepage's route closure alongside its bootstrap. The router
      // still owns rendering and import-failure recovery; no auth runtime is warmed.
      warmups.push(
        () => loaders.loadPublicShell(),
        () => loaders.loadPublicHome()
      );
    }
    warmModules(warmups);
  }
  return bootstrap;
}
