/**
 * The app's locale catalogues and the copy for the install toast.
 *
 * English rides in the critical shell; Spanish and Portuguese arrive with the
 * offline-ready tier an installed app fetches straight away. Both facts live
 * here rather than in the provider so the provider stays about lifecycle.
 *
 * @module modules/app/locale-messages
 */

import { logger } from "./logger";

export const supportedLanguages = ["en", "pt", "es"] as const;
export type Locale = (typeof supportedLanguages)[number];
/** A catalogue together with the language its copy is written in. */
export interface LocaleCatalogue {
  locale: Locale;
  messages: Record<string, string>;
}

/**
 * The language a reader asks for: the one they stored, else the first of their browser's
 * languages with a catalogue, else English. A stored language without a catalogue reads English
 * rather than the browser's. The loading screen in the client's index.html makes the same choice
 * before the app loads, and the app must not contradict it.
 */
export function resolveRequestedLocale(
  stored: string | null,
  browserLanguages: readonly string[]
): Locale {
  for (const candidate of stored ? [stored] : browserLanguages) {
    const tag = String(candidate ?? "")
      .toLowerCase()
      .split("-")[0];
    const locale = supportedLanguages.find((supported) => supported === tag);
    if (locale) return locale;
  }
  return "en";
}

const LANGUAGE_KEY = "gg-language";
/** When that choice was made, in milliseconds, so a later choice made in a chat can outrank it. */
const LANGUAGE_AT_KEY = "gg-language-at";
/** The App, the Hub and the website share this parent domain, and so one language choice. */
const SHARED_LANGUAGE_DOMAIN = "greengoods.app";
const LANGUAGE_COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60;

function sharedCookieDomain(hostname: string): string | null {
  return hostname === SHARED_LANGUAGE_DOMAIN || hostname.endsWith(`.${SHARED_LANGUAGE_DOMAIN}`)
    ? SHARED_LANGUAGE_DOMAIN
    : null;
}

function readCookie(key: string): string | null {
  for (const part of document.cookie.split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === key) return decodeURIComponent(value.join("=")) || null;
  }
  return null;
}

function readLanguageCookie(): string | null {
  return readCookie(LANGUAGE_KEY);
}

/**
 * The language the reader chose on any Green Goods site of this browser (PRD-1493). Each site
 * keeps its choice in its own storage, which no other site can read, so a choice also goes into a
 * cookie on the shared parent domain: one made in the App opens the Hub in it, and the reverse.
 * The cookie wins, as the latest choice on any site, and is copied into this site's storage,
 * which the loading screens read before the app runs. Storage the browser blocks reads as none.
 */
export function readStoredLanguage(): string | null {
  let shared: string | null = null;
  let sharedAt: string | null = null;
  let own: string | null = null;
  let ownAt: string | null = null;
  try {
    shared = readLanguageCookie();
    sharedAt = readCookie(LANGUAGE_AT_KEY);
  } catch {
    // Cookies can be blocked; this site's own choice still applies.
  }
  try {
    own = window.localStorage.getItem(LANGUAGE_KEY);
    ownAt = window.localStorage.getItem(LANGUAGE_AT_KEY);
    // The time goes with the choice, so a reader of this site's storage weighs them together.
    if (shared && (shared !== own || sharedAt !== ownAt)) {
      window.localStorage.setItem(LANGUAGE_KEY, shared);
      if (sharedAt) window.localStorage.setItem(LANGUAGE_AT_KEY, sharedAt);
      else window.localStorage.removeItem(LANGUAGE_AT_KEY);
    }
  } catch {
    // Storage can be blocked; the shared choice still applies.
  }
  // A choice kept only in this site's storage (made before the cookie existed, or whose cookie
  // lapsed) is shared again, with the time it was made.
  const ownLocale = supportedLanguages.find((locale) => locale === own);
  if (!shared && ownLocale) {
    writeLanguageCookie(ownLocale);
    if (ownAt) writeCookie(LANGUAGE_AT_KEY, ownAt);
  }
  return shared ?? own;
}

/**
 * When the stored language was chosen, read from where the language itself came from: the shared
 * cookie, else this site's storage. A choice made before times were kept reads as 0, older than
 * any choice that carries one.
 */
export function readStoredLanguageAt(): number {
  let at: string | null = null;
  let fromCookie = false;
  try {
    fromCookie = readLanguageCookie() !== null;
    if (fromCookie) at = readCookie(LANGUAGE_AT_KEY);
  } catch {
    // Cookies can be blocked; this site's own choice still applies.
  }
  if (!fromCookie) {
    try {
      at = window.localStorage.getItem(LANGUAGE_AT_KEY);
    } catch {
      // Storage can be blocked; the choice then has no time.
    }
  }
  const value = Number(at);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Keep the reader's choice, and when they made it, for this site and, on a Green Goods domain,
 * for the others. A choice made here is always later than the stored one, even when this
 * browser's clock runs behind the clock that timed a choice made in a chat.
 */
export function storeLanguage(locale: Locale, at?: number): void {
  const time = at ?? Math.max(Date.now(), readStoredLanguageAt() + 1);
  try {
    window.localStorage.setItem(LANGUAGE_KEY, locale);
    window.localStorage.setItem(LANGUAGE_AT_KEY, String(time));
  } catch {
    // Storage can be blocked; the choice holds for this visit.
  }
  writeLanguageCookie(locale);
  writeCookie(LANGUAGE_AT_KEY, String(time));
}

function writeLanguageCookie(locale: Locale): void {
  writeCookie(LANGUAGE_KEY, locale);
}

function writeCookie(key: string, value: string): void {
  try {
    const domain = sharedCookieDomain(window.location.hostname);
    const attributes = [
      `${key}=${encodeURIComponent(value)}`,
      "Path=/",
      `Max-Age=${LANGUAGE_COOKIE_MAX_AGE_SECONDS}`,
      "SameSite=Lax",
      ...(domain ? [`Domain=${domain}`] : []),
      ...(window.location.protocol === "https:" ? ["Secure"] : []),
    ];
    document.cookie = attributes.join("; ");
  } catch {
    // Cookies can be blocked; this site still keeps the choice.
  }
}

async function importLocaleCatalogue(locale: Locale): Promise<LocaleCatalogue> {
  switch (locale) {
    case "es":
      return { locale, messages: (await import("../../i18n/es.json")).default };
    case "pt":
      return { locale, messages: (await import("../../i18n/pt.json")).default };
    default:
      return { locale: "en", messages: (await import("../../i18n/en.json")).default };
  }
}

/**
 * A reader whose locale has not landed yet reads English rather than an empty
 * catalogue, and the next load tries their locale again. The catalogue says
 * which language it came back in, so the page can declare the one on screen.
 */
export async function loadLocaleCatalogue(
  locale: Locale,
  importCatalogue = importLocaleCatalogue
): Promise<LocaleCatalogue> {
  try {
    return await importCatalogue(locale);
  } catch (error) {
    if (locale === "en") throw error;
    logger.warn("[App] Locale messages unavailable; falling back to English", { locale, error });
    return importCatalogue("en");
  }
}

/**
 * Installing is the moment the app stops being a page, so it is also when the
 * offline-ready shell tier is worth fetching. The download itself stays
 * invisible — someone browsing the public site should never see it — and one
 * toast, shown only to the person who just installed, is where it surfaces.
 */
export type InstallToastStage = "installed" | "preparing" | "offlineReady";

export const installToastIds: Record<InstallToastStage, { title: string; message: string }> = {
  installed: {
    title: "app.toast.install.success.title",
    message: "app.toast.install.success.message",
  },
  preparing: {
    title: "app.toast.install.preparing.title",
    message: "app.toast.install.preparing.message",
  },
  offlineReady: {
    title: "app.toast.install.offlineReady.title",
    message: "app.toast.install.offlineReady.message",
  },
};

/** Read when the catalogue itself is what has not arrived yet. */
export const installToastFallbacks: Record<
  Locale,
  Record<InstallToastStage, { title: string; message: string }>
> = {
  en: {
    installed: { title: "App installed", message: "Green Goods is ready from your home screen." },
    preparing: { title: "App installed", message: "Getting it ready to work offline." },
    offlineReady: {
      title: "Ready to work offline",
      message: "You can add work without a signal.",
    },
  },
  es: {
    installed: {
      title: "App instalada",
      message: "Green Goods está lista desde tu pantalla de inicio.",
    },
    preparing: { title: "App instalada", message: "Preparándola para funcionar sin conexión." },
    offlineReady: {
      title: "Lista para usar sin conexión",
      message: "Puedes registrar trabajo sin señal.",
    },
  },
  pt: {
    installed: { title: "App instalada", message: "O Green Goods está pronto na tela inicial." },
    preparing: { title: "App instalada", message: "Preparando para funcionar sem conexão." },
    offlineReady: {
      title: "Pronto para usar sem conexão",
      message: "Você pode registrar trabalho sem sinal.",
    },
  },
};

export type WalletChooserMessageId =
  | "app.account.signOut"
  | "app.common.cancel"
  | "app.common.close"
  | "app.common.tryAgain"
  | "app.login.error.walletConnectFailed"
  | "app.wallet.connect.title"
  | "app.wallet.pairing.open"
  | "app.wallet.pairing.scan"
  | "app.wallet.pairing.title";

const walletChooserFallbacks: Record<Locale, Record<WalletChooserMessageId, string>> = {
  en: {
    "app.account.signOut": "Sign Out",
    "app.common.cancel": "Cancel",
    "app.common.close": "Close",
    "app.common.tryAgain": "Try Again",
    "app.login.error.walletConnectFailed":
      "We couldn't connect your wallet. Try again, or sign in with a passkey.",
    "app.wallet.connect.title": "Connect Wallet",
    "app.wallet.pairing.open": "Open {wallet}",
    "app.wallet.pairing.scan": "Scan the code with {wallet} on your phone.",
    "app.wallet.pairing.title": "Connect to {wallet}",
  },
  es: {
    "app.account.signOut": "Cerrar Sesión",
    "app.common.cancel": "Cancelar",
    "app.common.close": "Cerrar",
    "app.common.tryAgain": "Intentar de nuevo",
    "app.login.error.walletConnectFailed":
      "No pudimos conectar tu billetera. Inténtalo de nuevo o inicia sesión con una passkey.",
    "app.wallet.connect.title": "Conectar billetera",
    "app.wallet.pairing.open": "Abrir {wallet}",
    "app.wallet.pairing.scan": "Escanea el código con {wallet} en tu teléfono.",
    "app.wallet.pairing.title": "Conectar con {wallet}",
  },
  pt: {
    "app.account.signOut": "Sair",
    "app.common.cancel": "Cancelar",
    "app.common.close": "Fechar",
    "app.common.tryAgain": "Tentar novamente",
    "app.login.error.walletConnectFailed":
      "Não conseguimos conectar sua carteira. Tente novamente ou entre com uma passkey.",
    "app.wallet.connect.title": "Conectar carteira",
    "app.wallet.pairing.open": "Abrir {wallet}",
    "app.wallet.pairing.scan": "Escaneie o código com {wallet} no seu celular.",
    "app.wallet.pairing.title": "Conectar à {wallet}",
  },
};

/**
 * Fallback formatter used when WalletChooser renders outside IntlProvider (such as on the Hub,
 * where WalletProvider mounts above AdminWorkspace's AppProvider).
 */
export function createWalletChooserFallbackFormatter() {
  const browserLanguages =
    typeof navigator !== "undefined"
      ? navigator.languages?.length
        ? navigator.languages
        : [navigator.language]
      : [];
  const locale = resolveRequestedLocale(readStoredLanguage(), browserLanguages);
  const messages = walletChooserFallbacks[locale];
  return (id: WalletChooserMessageId, values?: Record<string, string>) => {
    const template = messages[id];
    if (!values) return template;
    return Object.entries(values).reduce(
      (text, [key, value]) => text.replaceAll(`{${key}}`, value),
      template
    );
  };
}
