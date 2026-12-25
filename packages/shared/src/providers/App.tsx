import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { IntlProvider } from "react-intl";

import { toastService } from "../components/toast";
import { useAppLifecycle } from "../hooks/app/useAppLifecycle";
import { logger } from "../modules/app/logger";
import {
  type InstallToastStage,
  installToastFallbacks,
  installToastIds,
  type Locale,
  loadLocaleCatalogue,
  type LocaleCatalogue,
  readStoredLanguage,
  readStoredLanguageAt,
  resolveRequestedLocale,
  storeLanguage,
  supportedLanguages,
} from "../modules/app/locale-messages";
import { type LinkLanguage, resolveLinkedLocale } from "../modules/agent-reporting/link-language";
import { track } from "../modules/app/posthog";
import { useInstalledAppEvidence } from "../hooks/app/useInstalledAppEvidence";
import type { InstalledAppEvidence } from "../hooks/app/useInstallGuidance";
import {
  type ClientPresentationMode,
  getClientPresentationMode,
  getMobileOperatingSystem,
  isAppInstalled,
  isMobilePlatform,
  isStandaloneMode,
  type InstallPromptEvent,
  type Platform,
} from "../utils/app/pwa";

export type InstallState =
  | "idle"
  | "not-installed"
  | "installing"
  | "finalizing"
  | "installed"
  | "unsupported";
const INSTALL_READY_SETTLE_MS = 1000;
const INSTALL_FINALIZING_FALLBACK_MS = 30_000;
export { supportedLanguages };
export type { Locale, Platform };

export interface AppDataProps {
  isMobile: boolean;
  isInstalled: boolean;
  isInstalling: boolean;
  isPwaPresentation: boolean;
  isStandalone: boolean;
  installState: InstallState;
  installedAppEvidence: InstalledAppEvidence;
  presentationMode: ClientPresentationMode;
  wasInstalled: boolean;
  platform: Platform;
  /**
   * The language the reader asked for: their stored choice, or else the browser's. It picks the
   * catalogue to load and fills the language picker. The page can trail it while that catalogue
   * loads, and stays English when it cannot load, so anything shown beside the copy (stored
   * translations, amounts, dates) reads the language on screen from `useIntl().locale` instead.
   */
  locale: Locale;
  /** The first catalogue read is still pending. */
  isLocaleCatalogueLoading: boolean;
  availableLocales: readonly Locale[];
  deferredPrompt: InstallPromptEvent | null;
  promptInstall: () => void;
  handleInstallCheck: (e: InstallPromptEvent | null) => void;
  switchLanguage: (lang: Locale) => void;
}

/**
 * The language this visit opens in, and the linked choice to keep, if any: a language the page's
 * link names is weighed against the stored choice (`resolveLinkedLocale`), and otherwise the stored
 * language, else the browser's, applies.
 */
function readRequestedLocale(linked?: LinkLanguage | null): {
  locale: Locale;
  keep: { locale: Locale; at: number } | null;
} {
  const stored = readStoredLanguage();
  const named = resolveLinkedLocale(
    linked,
    { locale: stored, at: readStoredLanguageAt() },
    Date.now()
  );
  if (named) {
    const at = linked?.chosenAt ?? 0;
    return { locale: named.locale, keep: named.keep ? { locale: named.locale, at } : null };
  }
  const browserLanguages = navigator.languages?.length ? navigator.languages : [navigator.language];
  return { locale: resolveRequestedLocale(stored, browserLanguages), keep: null };
}

/** What the page shows until a catalogue lands, or when none can: each component's English copy. */
const ENGLISH_FALLBACK: LocaleCatalogue = { locale: "en", messages: {} };

export const AppContext = React.createContext<AppDataProps>({
  isMobile: false,
  isInstalled: false,
  isInstalling: false,
  isPwaPresentation: false,
  isStandalone: false,
  installState: "idle",
  installedAppEvidence: { status: "unknown", source: "unsupported" },
  presentationMode: "website",
  wasInstalled: false,
  locale: "en",
  isLocaleCatalogueLoading: false,
  availableLocales: supportedLanguages,
  deferredPrompt: null,
  platform: "unknown",
  promptInstall: () => {},
  handleInstallCheck: () => {},
  switchLanguage: () => {},
});

export const useApp = () => useContext(AppContext);

interface AppProviderProps {
  children: React.ReactNode;
  posthogKey?: string;
  allowPosthogKeyFallback?: boolean;
  /** A surface can wait for useful content before scheduling optional analytics. */
  scheduleTelemetry?: (start: () => void) => () => void;
  /** Public websites can load a smaller catalogue with the same fallback rules. */
  importCatalogue?: (locale: Locale) => Promise<LocaleCatalogue>;
  /** A language the page's link names; read once, when the provider mounts. */
  linkedLanguage?: LinkLanguage | null;
}

export const AppProvider = ({
  children,
  posthogKey,
  allowPosthogKeyFallback = true,
  scheduleTelemetry,
  importCatalogue,
  linkedLanguage,
}: AppProviderProps) => {
  const apiKey = posthogKey || (allowPosthogKeyFallback ? import.meta.env.VITE_POSTHOG_KEY : "");
  const [requested] = useState(() => readRequestedLocale(linkedLanguage));
  const [locale, setLocale] = useState<Locale>(requested.locale);
  // A language the reader chose in a chat, later than any stored choice, becomes their language
  // here too, with the time they chose it. A guess the link names holds for this visit only.
  // A choice stored since this page opened (another tab, another site) is later, so it stays.
  useEffect(() => {
    const keep = requested.keep;
    if (keep && keep.at > readStoredLanguageAt()) storeLanguage(keep.locale, keep.at);
  }, [requested]);
  // Null until the first catalogue lands; components show their English fallback copy meanwhile.
  const [catalogue, setCatalogue] = useState<LocaleCatalogue | null>(null);
  const isLocaleCatalogueLoading = catalogue === null;
  const { locale: shownLocale, messages: localeMessages } = catalogue ?? ENGLISH_FALLBACK;
  const [deferredPrompt, setDeferredPrompt] = useState<InstallPromptEvent | null>(null);
  // Chromium fires `beforeinstallprompt` only while the app is not installed, so
  // observing it is a verified negative that outlives the prompt itself: consuming
  // or dismissing the prompt clears `deferredPrompt` but must not read as installed.
  // `appinstalled` is the only event that retires it.
  const [installPromptObserved, setInstallPromptObserved] = useState(false);
  const installSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const installAttemptHadExistingInstallRef = useRef<boolean | null>(null);
  const installReadinessSettledRef = useRef(false);
  const installReadyConfirmationScheduledRef = useRef(false);
  const appInstalledEventCountRef = useRef(0);
  // Wall-clock of the first `appinstalled` for this attempt. Powers the
  // finalize-duration telemetry that tells us, on real devices, whether Chrome
  // fires one `appinstalled` (we settle via the blind fallback) or two (we
  // settle ~1s after the real WebAPK-ready event). This is the load-bearing
  // fact the two-phase gate assumes — measure it rather than trust it.
  const installFinalizeStartedAtRef = useRef<number | null>(null);

  // Track if app was ever installed on this browser (persistent)
  const [wasInstalled, setWasInstalled] = useState<boolean>(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("gg-pwa-installed") === "true";
    }
    return false;
  });

  // Initialize state synchronously to prevent PWA landing page flash
  const [installState, setInstalledState] = useState<InstallState>(() => {
    if (typeof window !== "undefined" && isAppInstalled()) {
      return "installed";
    }
    // Use "idle" to indicate we haven't checked yet (will trigger useEffect check)
    return "idle";
  });

  const platform = getMobileOperatingSystem();

  useEffect(() => {
    if (!apiKey) return;
    let cancelled = false;
    let idleHandle: number | null = null;

    const initialize = () => {
      void import("../modules/app/posthog-browser").then(({ initializePostHog }) => {
        if (!cancelled) initializePostHog(apiKey);
      });
    };
    const schedule = () => {
      if (window.requestIdleCallback) idleHandle = window.requestIdleCallback(initialize);
      else idleHandle = window.setTimeout(initialize, 1_000);
    };

    const afterLoad = () => {
      if (document.readyState === "complete") schedule();
      else window.addEventListener("load", schedule, { once: true });
    };
    const cancelContentWait = scheduleTelemetry?.(afterLoad);
    if (!scheduleTelemetry) afterLoad();

    return () => {
      cancelled = true;
      cancelContentWait?.();
      window.removeEventListener("load", schedule);
      if (idleHandle !== null) {
        if (window.cancelIdleCallback) window.cancelIdleCallback(idleHandle);
        else window.clearTimeout(idleHandle);
      }
    };
  }, [apiKey, scheduleTelemetry]);

  useEffect(() => {
    let cancelled = false;
    void loadLocaleCatalogue(locale, importCatalogue).then(
      (nextCatalogue) => {
        if (!cancelled) setCatalogue(nextCatalogue);
      },
      (error: unknown) => {
        logger.error("[App] Locale messages could not be loaded", { locale, error });
        // With no catalogue at all, the English fallback copy on screen is what stays. A switch
        // that fails keeps the catalogue already showing.
        if (!cancelled) setCatalogue((current) => current ?? ENGLISH_FALLBACK);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [locale, importCatalogue]);

  // The page declares the language of the copy on screen, so assistive technology reads it in
  // that language, and a switch changes it once the new copy is showing. Until the first
  // catalogue lands, it declares the reader's language instead, as index.html did before the app
  // loaded: the browser judges a page's language while it loads, and a page that says English
  // gets a Portuguese or Spanish reader offered, or auto-run, a translation that rewrites text
  // React still owns. A reader whose catalogue cannot load is corrected to English.
  const pageLanguage = catalogue?.locale ?? locale;
  useEffect(() => {
    document.documentElement.lang = pageLanguage;
  }, [pageLanguage]);

  const isStandalone = React.useMemo(() => isStandaloneMode(), []);

  const clearInstallSettleTimer = useCallback(() => {
    if (installSettleTimerRef.current === null) return;
    clearTimeout(installSettleTimerRef.current);
    installSettleTimerRef.current = null;
  }, []);

  const resetInstallAttempt = useCallback(() => {
    clearInstallSettleTimer();
    installAttemptHadExistingInstallRef.current = null;
    installReadinessSettledRef.current = false;
    installReadyConfirmationScheduledRef.current = false;
    appInstalledEventCountRef.current = 0;
    installFinalizeStartedAtRef.current = null;
  }, [clearInstallSettleTimer]);

  const startInstallAttempt = useCallback(() => {
    clearInstallSettleTimer();
    installAttemptHadExistingInstallRef.current =
      localStorage.getItem("gg-pwa-installed") === "true";
    installReadinessSettledRef.current = false;
    installReadyConfirmationScheduledRef.current = false;
    appInstalledEventCountRef.current = 0;
    installFinalizeStartedAtRef.current = null;
    setInstalledState("installing");
  }, [clearInstallSettleTimer]);

  const scheduleInstalledState = useCallback(
    (delayMs: number, onSettled?: () => void) => {
      clearInstallSettleTimer();
      installSettleTimerRef.current = setTimeout(() => {
        installSettleTimerRef.current = null;
        if (installReadinessSettledRef.current) return;
        installReadinessSettledRef.current = true;
        setInstalledState("installed");
        onSettled?.();
      }, delayMs);
    },
    [clearInstallSettleTimer]
  );

  const handleInstallCheck = useCallback(
    (e: InstallPromptEvent | null) => {
      e?.preventDefault(); // Prevent the automatic prompt
      setDeferredPrompt(e);
      if (e) setInstallPromptObserved(true);

      if (isAppInstalled()) {
        installReadinessSettledRef.current = true;
        setInstalledState("installed");
      } else {
        resetInstallAttempt();
        setInstalledState("not-installed");
      }
    },
    [resetInstallAttempt]
  );

  const handleBeforeInstall = useCallback((e: Event) => {
    e.preventDefault();
    setDeferredPrompt(e as InstallPromptEvent);
    setInstallPromptObserved(true);
  }, []);

  const handleAppInstalled = useCallback(() => {
    setInstallPromptObserved(false);
    if (installReadinessSettledRef.current) return;

    const wasPreviouslyInstalled =
      installAttemptHadExistingInstallRef.current ??
      localStorage.getItem("gg-pwa-installed") === "true";

    installAttemptHadExistingInstallRef.current = wasPreviouslyInstalled;
    appInstalledEventCountRef.current += 1;
    if (appInstalledEventCountRef.current === 1) {
      installFinalizeStartedAtRef.current = Date.now();
    }
    setInstalledState("finalizing");
    setWasInstalled(true);
    localStorage.setItem("gg-pwa-installed", "true");

    const showInstallToast = (stage: InstallToastStage) => {
      const ids = installToastIds[stage];
      const fallback = installToastFallbacks[locale][stage];
      toastService.success({
        id: "app-install-success",
        title: localeMessages[ids.title] || fallback.title,
        message: localeMessages[ids.message] || fallback.message,
        context: "pwa install",
        suppressLogging: true,
      });
    };

    const settleInstall = () => {
      showInstallToast("preparing");
      // Ask for the offline-ready tier now rather than at the next launch, and
      // let this toast settle on the outcome. A tier that is still retrying
      // says nothing: the app already works, and re-announcing a background
      // download on every reconnect would be noise.
      let announced = false;
      // Imported here, not at the top: this module reaches the job queue, and
      // the public site must never carry it. Installing is always online.
      void import("../modules/app/service-worker-registration")
        .then(({ schedulePwaShellPreparation }) => {
          // Not unsubscribed: an install happens once per page load, and a
          // settled tier replays synchronously, so the handle would not exist
          // yet at the moment it would be used. `announced` is the guard.
          schedulePwaShellPreparation("priority", (status) => {
            if (announced) return;
            announced = true;
            // Every outcome settles the toast. Anything other than ready means
            // the app is installed and usable but not yet offline-capable,
            // which is what the plain install message already says.
            showInstallToast(status === "ready" ? "offlineReady" : "installed");
            track("pwa_install_offline_readiness", { status });
          });
        })
        .catch((error: unknown) => {
          logger.warn("[App] Offline-ready shell tier could not be requested", { error });
          showInstallToast("installed");
          track("pwa_install_offline_readiness", { status: "failed" });
        });
      track("App Installed", {
        platform,
        locale,
        installState: "installed",
        appinstalled_event_count: appInstalledEventCountRef.current,
        settled_via_fallback: appInstalledEventCountRef.current === 1,
        finalize_duration_ms:
          installFinalizeStartedAtRef.current === null
            ? undefined
            : Date.now() - installFinalizeStartedAtRef.current,
      });
    };

    if (appInstalledEventCountRef.current === 1) {
      scheduleInstalledState(INSTALL_FINALIZING_FALLBACK_MS, settleInstall);
      return;
    }

    if (installReadyConfirmationScheduledRef.current) return;
    installReadyConfirmationScheduledRef.current = true;
    scheduleInstalledState(INSTALL_READY_SETTLE_MS, settleInstall);
  }, [locale, localeMessages, platform, scheduleInstalledState]);

  const switchLanguage = useCallback((lang: Locale) => {
    setLocale(lang);
    storeLanguage(lang);
  }, []);

  const promptInstall = useCallback(() => {
    if (deferredPrompt) {
      startInstallAttempt();
      void deferredPrompt
        .prompt()
        .then(() => deferredPrompt.userChoice)
        .then((choiceResult) => {
          if (choiceResult.outcome === "accepted") return;

          resetInstallAttempt();
          setInstalledState(isAppInstalled() ? "installed" : "not-installed");
        })
        .catch(() => {
          resetInstallAttempt();
          setInstalledState(isAppInstalled() ? "installed" : "not-installed");
        })
        .finally(() => {
          setDeferredPrompt(null); // Clear the saved prompt
        });
    }
  }, [deferredPrompt, resetInstallAttempt, startInstallAttempt]);

  const checkInstall = useCallback(() => handleInstallCheck(null), [handleInstallCheck]);
  useAppLifecycle({
    posthogEnabled: Boolean(apiKey),
    shouldCheckInstall: installState === "idle",
    checkInstall,
    handleBeforeInstall,
    handleAppInstalled,
    resetInstallAttempt,
  });

  const isMobile = isMobilePlatform();
  const installedAppEvidence = useInstalledAppEvidence({
    platform,
    isStandalone,
    wasInstalled,
    installConfirmed: installState === "installed",
    installPromptObserved,
  });
  const isInstalled = installedAppEvidence.status === "installed";
  const isInstalling = installState === "installing" || installState === "finalizing";
  const presentationMode = getClientPresentationMode();
  const isPwaPresentation = presentationMode === "pwa";

  const contextValue = useMemo(
    () => ({
      isMobile,
      isInstalled,
      isInstalling,
      isPwaPresentation,
      isStandalone,
      installState,
      installedAppEvidence,
      presentationMode,
      wasInstalled,
      platform,
      locale,
      isLocaleCatalogueLoading,
      availableLocales: supportedLanguages,
      deferredPrompt,
      promptInstall,
      handleInstallCheck,
      switchLanguage,
    }),
    [
      isMobile,
      isInstalled,
      isInstalling,
      isPwaPresentation,
      isStandalone,
      installState,
      installedAppEvidence,
      presentationMode,
      wasInstalled,
      platform,
      locale,
      isLocaleCatalogueLoading,
      deferredPrompt,
      promptInstall,
      handleInstallCheck,
      switchLanguage,
    ]
  );

  return (
    <AppContext.Provider value={contextValue}>
      {/* The locale here is the language of the catalogue on screen, not the one requested:
          react-intl formats the copy with it, and display code reads it as the language to show. */}
      <IntlProvider locale={shownLocale} messages={localeMessages}>
        {children}
      </IntlProvider>
    </AppContext.Provider>
  );
};
