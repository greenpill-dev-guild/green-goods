/**
 * The words for the two recovery screens that must render when the app's providers have failed:
 * the website with no frame left, and the installed app that could not open. They cannot wait for
 * the locale catalogue, which loads through the provider that may be what failed.
 *
 * Every other recovery state is inside a working frame and takes its words from the catalogue.
 */
import { resolveLinkedLocale } from "@green-goods/shared/modules/agent-reporting/link-language";
import { reportingLinkLanguage } from "@/views/Public/AgentReporting/linkLanguage";

export type RecoveryLanguage = "en" | "es" | "pt";

export interface RecoveryCopy {
  siteTitle: string;
  siteBody: string;
  siteOfflineTitle: string;
  siteOfflineBody: string;
  /** The line under the logo. One line in every language, as the loading screen's is. */
  launchTitle: string;
  /** The quiet note under the action. */
  launchNote: string;
  launchOfflineTitle: string;
  launchOfflineNote: string;
  /** The line under the logo while the app reloads itself onto a new build. */
  launchUpdating: string;
  reload: string;
  homepage: string;
}

const COPY: Record<RecoveryLanguage, RecoveryCopy> = {
  en: {
    siteTitle: "This page could not be loaded",
    siteBody: "Reload to try again.",
    siteOfflineTitle: "You're offline",
    siteOfflineBody: "This page will load as soon as you are back online.",
    launchTitle: "Green Goods couldn't open.",
    launchNote: "Nothing was lost.",
    launchOfflineTitle: "You're offline.",
    launchOfflineNote: "Green Goods opens when you are back online.",
    launchUpdating: "Updating Green Goods…",
    reload: "Reload",
    homepage: "Go to Homepage",
  },
  es: {
    siteTitle: "No se pudo cargar esta página",
    siteBody: "Recarga para intentarlo de nuevo.",
    siteOfflineTitle: "Estás sin conexión",
    siteOfflineBody: "Esta página se cargará en cuanto vuelvas a tener conexión.",
    launchTitle: "Green Goods no pudo abrirse.",
    launchNote: "No se perdió nada.",
    launchOfflineTitle: "Estás sin conexión.",
    launchOfflineNote: "Green Goods se abrirá cuando vuelvas a tener conexión.",
    launchUpdating: "Actualizando Green Goods…",
    reload: "Recargar",
    homepage: "Ir al inicio",
  },
  pt: {
    siteTitle: "Não foi possível carregar esta página",
    siteBody: "Recarregue para tentar novamente.",
    siteOfflineTitle: "Você está offline",
    siteOfflineBody: "Esta página será carregada assim que você voltar a ficar online.",
    launchTitle: "O Green Goods não pôde abrir.",
    launchNote: "Nada foi perdido.",
    launchOfflineTitle: "Você está offline.",
    launchOfflineNote: "O Green Goods abrirá quando você voltar a ficar online.",
    launchUpdating: "Atualizando o Green Goods…",
    reload: "Recarregar",
    homepage: "Ir para a página inicial",
  },
};

function isRecoveryLanguage(tag: string): tag is RecoveryLanguage {
  return Object.hasOwn(COPY, tag);
}

/**
 * The language the app would have chosen: on a reporting page, the one its link names where it
 * outranks the stored choice (`resolveLinkedLocale`); otherwise the stored one, else the first
 * browser language with copy here, else English. The loading screen in index.html makes the same
 * choice.
 */
export function recoveryLanguage(): RecoveryLanguage {
  let stored: string | null = null;
  let storedAt = 0;
  try {
    // The choice made on any Green Goods site, shared as a cookie (PRD-1493), comes first.
    const shared = /(?:^|;\s*)gg-language=([^;]*)/.exec(document.cookie);
    if (shared?.[1]) {
      stored = decodeURIComponent(shared[1]);
      storedAt = Number(/(?:^|;\s*)gg-language-at=(\d+)/.exec(document.cookie)?.[1]) || 0;
    }
  } catch {
    // Cookies can be blocked. This site's own choice still applies.
  }
  if (!stored) {
    try {
      stored = window.localStorage.getItem("gg-language");
      storedAt = Number(window.localStorage.getItem("gg-language-at")) || 0;
    } catch {
      // Storage can be blocked. The browser language still applies.
    }
  }
  try {
    const linked = resolveLinkedLocale(
      reportingLinkLanguage(window.location),
      { locale: stored, at: storedAt },
      Date.now()
    );
    if (linked) return linked.locale;
  } catch {
    // A page whose address cannot be read keeps the stored or browser language.
  }
  const browser = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const candidate of stored ? [stored] : browser) {
    const tag = String(candidate ?? "")
      .toLowerCase()
      .slice(0, 2);
    if (isRecoveryLanguage(tag)) return tag;
  }
  return "en";
}

export function recoveryCopy(language: RecoveryLanguage = recoveryLanguage()): RecoveryCopy {
  return COPY[language];
}
