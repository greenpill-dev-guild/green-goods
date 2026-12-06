import { type Telegram, TelegramError } from "telegraf";
import type { AgentLocale } from "../i18n";
import { loggers } from "../services/logger";
import { timeoutSignal } from "./telegram-reporting";

const log = loggers.platform;

interface BotProfile {
  name: string;
  /** Shown in an empty chat, before the person presses Start; 0-512 characters. */
  description: string;
  /** Shown on the bot's profile and where it is shared; 0-120 characters. */
  shortDescription: string;
}

/**
 * The reporting bot's name and intro text in each language it speaks. The name stays Green Goods
 * in every language: a brand name is not translated, and people find the bot by it.
 */
const BOT_PROFILE: Record<AgentLocale, BotProfile> = {
  en: {
    name: "Green Goods",
    description:
      "I help you report your garden work on Green Goods. Tell me what you did in your own words, and send photos if you have them. I put the report together with you, and you publish it to your garden with your own account.",
    shortDescription: "Report your garden work to Green Goods from this chat.",
  },
  es: {
    name: "Green Goods",
    description:
      "Te ayudo a reportar el trabajo de tu jardín en Green Goods. Cuéntame en tus palabras qué hiciste y envía fotos si tienes. Armo el reporte contigo, y tú lo publicas en tu jardín con tu propia cuenta.",
    shortDescription: "Reporta el trabajo de tu jardín en Green Goods desde este chat.",
  },
  pt: {
    name: "Green Goods",
    description:
      "Eu ajudo você a relatar o trabalho do seu jardim no Green Goods. Conte com suas palavras o que você fez e envie fotos se tiver. Eu monto o relato com você, e você o publica no seu jardim com a sua própria conta.",
    shortDescription: "Relate o trabalho do seu jardim no Green Goods direto deste chat.",
  },
};

const PROFILE_TIMEOUT_MS = 5_000;

/**
 * Sets the bot's name and intro text in English, Spanish and Portuguese, English standing for
 * every other language. Each is read first and written only when it differs, because Telegram
 * limits how often a bot's profile may change. Each one is tried on its own, so a refused name
 * leaves that language's intro text to be set. Never throws, and startup does not wait for it: a
 * profile that could not be set leaves the chat and its menu working, and the next start tries
 * again.
 */
export async function registerTelegramProfile(telegram: Telegram): Promise<void> {
  const signal = () => ({ signal: timeoutSignal(PROFILE_TIMEOUT_MS) });
  for (const locale of ["en", "es", "pt"] as const) {
    // An empty language code sets what every language without its own is shown.
    const language_code = locale === "en" ? "" : locale;
    const wanted = BOT_PROFILE[locale];
    const fields = [
      {
        field: "name",
        read: async () => (await telegram.callApi("getMyName", { language_code }, signal())).name,
        write: () => telegram.callApi("setMyName", { name: wanted.name, language_code }, signal()),
        wanted: wanted.name,
      },
      {
        field: "description",
        read: async () =>
          (await telegram.callApi("getMyDescription", { language_code }, signal())).description,
        write: () =>
          telegram.callApi(
            "setMyDescription",
            { description: wanted.description, language_code },
            signal()
          ),
        wanted: wanted.description,
      },
      {
        field: "shortDescription",
        read: async () =>
          (await telegram.callApi("getMyShortDescription", { language_code }, signal()))
            .short_description,
        write: () =>
          telegram.callApi(
            "setMyShortDescription",
            { short_description: wanted.shortDescription, language_code },
            signal()
          ),
        wanted: wanted.shortDescription,
      },
    ];
    for (const { field, read, write, wanted: value } of fields) {
      try {
        if ((await read()) !== value) await write();
      } catch (error) {
        const code = error instanceof TelegramError ? error.code : "network";
        log.warn({ code, locale, field }, "Could not set the Telegram bot's name or intro text");
      }
    }
  }
}
