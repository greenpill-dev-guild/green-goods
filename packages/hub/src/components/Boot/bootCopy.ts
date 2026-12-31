/**
 * The boot surfaces render before any provider exists — no IntlProvider, no
 * query client, no wallet — so their copy is resolved against this small table
 * instead of the locale catalogs. Each surface declares the language of its
 * own copy, because the page's language is not theirs to set.
 */
export type BootLocale = "en" | "es" | "pt";

export const BOOT_COPY: Record<
  BootLocale,
  {
    loading: string;
    failedTitle: string;
    failedBody: string;
    reload: string;
    reset: string;
    details: string;
    connectTitle: string;
    connectDescription: string;
    connect: string;
    passkey: string;
    otherWays: string;
    connectDescriptionWithEmail: string;
  }
> = {
  en: {
    loading: "Opening your workspace…",
    failedTitle: "Green Goods Hub could not start",
    failedBody:
      "Something failed before the workspace could open. Reload to try again, or clear the cached data if a reload does not help.",
    reload: "Reload",
    reset: "Clear Cached Data and Reload",
    details: "Technical details",
    connectTitle: "Connect to continue",
    connectDescription:
      "Connect your wallet or sign in with a passkey to open the Green Goods Hub.",
    connect: "Sign in with a Wallet",
    passkey: "Continue with Passkey",
    otherWays: "Other Ways to Sign In",
    connectDescriptionWithEmail:
      "Sign in with a passkey, your email or a wallet to open the Green Goods Hub.",
  },
  es: {
    loading: "Abriendo tu espacio de trabajo…",
    failedTitle: "Green Goods Hub no pudo iniciarse",
    failedBody:
      "Algo falló antes de que el espacio de trabajo pudiera abrirse. Recarga para intentarlo de nuevo o borra los datos en caché si recargar no ayuda.",
    reload: "Recargar",
    reset: "Borrar datos en caché y recargar",
    details: "Detalles técnicos",
    connectTitle: "Conectar para continuar",
    connectDescription:
      "Conecta tu billetera o inicia sesión con una clave de acceso para abrir el Green Goods Hub.",
    connect: "Entrar con wallet",
    passkey: "Continuar con clave de acceso",
    otherWays: "Otras formas de entrar",
    connectDescriptionWithEmail:
      "Entra con una clave de acceso, tu correo o una wallet para abrir el Green Goods Hub.",
  },
  pt: {
    loading: "Abrindo seu espaço de trabalho…",
    failedTitle: "O Green Goods Hub não conseguiu iniciar",
    failedBody:
      "Algo falhou antes de o espaço de trabalho abrir. Recarregue para tentar de novo ou limpe os dados em cache se recarregar não ajudar.",
    reload: "Recarregar",
    reset: "Limpar dados em cache e recarregar",
    details: "Detalhes técnicos",
    connectTitle: "Conectar para continuar",
    connectDescription:
      "Conecte sua carteira ou entre com uma chave de acesso para abrir o Green Goods Hub.",
    connect: "Entrar com wallet",
    passkey: "Continuar com chave de acesso",
    otherWays: "Outras formas de entrar",
    connectDescriptionWithEmail:
      "Entre com uma chave de acesso, seu e-mail ou uma wallet para abrir o Green Goods Hub.",
  },
};

/**
 * The language chosen on any Green Goods site, when it can be read: the `gg-language` cookie on
 * the shared domain first, as Shared's `readStoredLanguage` reads it (PRD-1493), so a choice made
 * in the App opens the Hub's sign-in in it, else this site's own storage.
 */
function storedLanguage(): string | null {
  try {
    for (const part of document.cookie.split(";")) {
      const [name, ...value] = part.trim().split("=");
      if (name === "gg-language" && value.length > 0) {
        const shared = decodeURIComponent(value.join("="));
        if (shared) return shared;
      }
    }
  } catch {
    // Cookies can be blocked; this site's own choice still applies.
  }
  try {
    return window.localStorage.getItem("gg-language");
  } catch {
    return null;
  }
}

function browserLanguages(): readonly string[] {
  if (typeof navigator === "undefined") return [];
  return navigator.languages?.length ? navigator.languages : [navigator.language];
}

/**
 * The choice the app makes once it runs: the stored language, else the first
 * browser language with copy here, else English.
 */
export function resolveBootLocale(): BootLocale {
  const stored = storedLanguage();
  const locales = Object.keys(BOOT_COPY) as BootLocale[];
  for (const candidate of stored ? [stored] : browserLanguages()) {
    const tag = (candidate ?? "").toLowerCase().split("-")[0];
    const locale = locales.find((bootLocale) => bootLocale === tag);
    if (locale) return locale;
  }
  return "en";
}
