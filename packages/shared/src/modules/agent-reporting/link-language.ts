/**
 * The language a chat's link opens a reporting page in. The Agent names it on every link it
 * sends, from the language the chat uses, and marks it when the person chose it in the chat. The
 * page opens in it for that visit, and keeps it as the reader's language on the Green Goods sites
 * only when it is marked: a language the chat took from the person's messaging app is not a
 * choice they made.
 */
const LINK_LANGUAGES = ["en", "es", "pt"] as const;

export interface LinkLanguage {
  locale: (typeof LINK_LANGUAGES)[number];
  chosen: boolean;
}

const LANGUAGE_PARAM = "lang";
const CHOSEN_PARAM = "chosen";

/** The link with its language named, and marked when the person chose it. */
export function withLinkLanguage(url: string, language: LinkLanguage): string {
  const link = new URL(url);
  link.searchParams.set(LANGUAGE_PARAM, language.locale);
  if (language.chosen) link.searchParams.set(CHOSEN_PARAM, "1");
  else link.searchParams.delete(CHOSEN_PARAM);
  return link.toString();
}

/** The language a page's query names, or null for none or one the pages have no copy for. */
export function readLinkLanguage(search: string): LinkLanguage | null {
  const params = new URLSearchParams(search);
  const named = params.get(LANGUAGE_PARAM);
  const locale = LINK_LANGUAGES.find((code) => code === named);
  return locale ? { locale, chosen: params.get(CHOSEN_PARAM) === "1" } : null;
}
