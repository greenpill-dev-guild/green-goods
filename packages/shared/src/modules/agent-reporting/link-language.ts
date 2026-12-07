/**
 * The language a chat's link opens a reporting page in. The Agent names it on every link it
 * sends, from the language the chat uses, and adds when the person chose it there, if they did.
 * A language the chat took from the person's messaging app is a guess, not a choice: it carries
 * no time. The page weighs both against the reader's saved choice (`resolveLinkedLocale`): a
 * choice beats a guess, and the later choice wins.
 */
const LINK_LANGUAGES = ["en", "es", "pt"] as const;

export interface LinkLanguage {
  locale: (typeof LINK_LANGUAGES)[number];
  /** When the person chose it in the chat, in milliseconds; null when it is their app's. */
  chosenAt: number | null;
}

const LANGUAGE_PARAM = "lang";
/** The choice time, in whole seconds since the epoch, which keeps links short. */
const CHOSEN_PARAM = "chosen";
const SECONDS = /^\d{1,12}$/;

/** The link with its language named, and the time the person chose it when they did. */
export function withLinkLanguage(url: string, language: LinkLanguage): string {
  const link = new URL(url);
  link.searchParams.set(LANGUAGE_PARAM, language.locale);
  if (language.chosenAt === null) link.searchParams.delete(CHOSEN_PARAM);
  else link.searchParams.set(CHOSEN_PARAM, String(Math.floor(language.chosenAt / 1000)));
  return link.toString();
}

/** The language a page's query names, or null for none or one the pages have no copy for. */
export function readLinkLanguage(search: string): LinkLanguage | null {
  const params = new URLSearchParams(search);
  const named = params.get(LANGUAGE_PARAM);
  const locale = LINK_LANGUAGES.find((code) => code === named);
  if (!locale) return null;
  const chosen = params.get(CHOSEN_PARAM) ?? "";
  return { locale, chosenAt: SECONDS.test(chosen) ? Number(chosen) * 1000 : null };
}

/** How far ahead of this browser's clock a link's choice time may be and still count. */
const CHOICE_SKEW_MS = 5 * 60_000;

/**
 * Which language a reporting page opens in when its link names one, weighed against the reader's
 * stored choice and when it was made: a choice beats a guess, and the later choice wins. A guess
 * applies only where nothing is stored, and only for this visit. A choice newer than the stored
 * one replaces it (`keep`). A choice time more than five minutes ahead of this browser's clock
 * counts as a guess, so a hand-made link cannot outrank choices made after it; within those five
 * minutes it still counts as a choice, since the chat's clock may run ahead of this browser's.
 * Null leaves the stored language, else the
 * browser's, to apply. The App's provider, the error screens and the loading screen in the
 * client's index.html make this same choice.
 */
export function resolveLinkedLocale(
  linked: LinkLanguage | null | undefined,
  stored: { locale: string | null; at: number },
  now: number
): { locale: LinkLanguage["locale"]; keep: boolean } | null {
  if (!linked) return null;
  const chosen =
    linked.chosenAt !== null && linked.chosenAt <= now + CHOICE_SKEW_MS ? linked.chosenAt : null;
  if (chosen === null) return stored.locale ? null : { locale: linked.locale, keep: false };
  return !stored.locale || chosen > stored.at ? { locale: linked.locale, keep: true } : null;
}
