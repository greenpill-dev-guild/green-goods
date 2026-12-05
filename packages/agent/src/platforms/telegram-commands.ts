import { type Telegraf, type Telegram, TelegramError } from "telegraf";
import { type AgentLocale, normalizeAgentLocale } from "../i18n";
import { loggers } from "../services/logger";
import { recordCommandMenu } from "../services/reporting/channels";
import type { ChatMenu } from "../services/reporting/transport";
import { telegramRealm, timeoutSignal } from "./telegram-reporting";

const log = loggers.platform;

/**
 * The reporting chat's private command menu: the few commands a person reaches for, in the order
 * they meet them, kept short so it stays readable in Spanish and Portuguese. Every other command
 * still works when typed, and HELP lists them all. REVIEW shows only in a steward's chat. CANCEL
 * comes last: a tap sends a command at once, and it discards the open report or review, so its
 * description says so. Names stay English in every language, as the chat's typed command words do;
 * only the descriptions are translated. The menu stays up during a channel pause, when the legacy
 * bot answers private chats.
 */
const REPORTING_MENU = [
  "new",
  "status",
  "review",
  "account",
  "language",
  "help",
  "cancel",
] as const;

type MenuCommand = (typeof REPORTING_MENU)[number];

/** Commands only a steward's chat lists. */
const STEWARD_COMMANDS: ReadonlySet<MenuCommand> = new Set(["review"]);

// Telegram allows 1-256 characters for a description; these stay short enough to read at a glance.
const MENU_DESCRIPTIONS: Record<AgentLocale, Record<MenuCommand, string>> = {
  en: {
    new: "Start a new report",
    status: "Check your progress",
    review: "See work waiting for your review",
    account: "See which account this chat uses",
    language: "Change the language",
    help: "Get help and every command",
    cancel: "Cancel and discard the current report or review",
  },
  es: {
    new: "Empezar un reporte nuevo",
    status: "Consultar tu progreso",
    review: "Ver trabajos pendientes de tu revisión",
    account: "Ver qué cuenta usa este chat",
    language: "Cambiar el idioma",
    help: "Ver ayuda y todos los comandos",
    cancel: "Cancelar y descartar el reporte o la revisión actual",
  },
  pt: {
    new: "Começar um relato novo",
    status: "Consultar seu progresso",
    review: "Ver trabalhos aguardando sua revisão",
    account: "Ver qual conta este chat usa",
    language: "Mudar o idioma",
    help: "Ver ajuda e todos os comandos",
    cancel: "Cancelar e descartar o relato ou a revisão atual",
  },
};

export function reportingMenu(
  locale: AgentLocale,
  steward: boolean
): Array<{ command: string; description: string }> {
  return REPORTING_MENU.filter((command) => steward || !STEWARD_COMMANDS.has(command)).map(
    (command) => ({ command, description: MENU_DESCRIPTIONS[locale][command] })
  );
}

/**
 * Registers the menu a private chat shows until the chat gets its own: a person's first chat, in
 * their Telegram app's language. Once reporting replies, each chat is given its own menu
 * (`createChatMenus`).
 */
export async function registerTelegramCommands(
  bot: Telegraf,
  reportingAvailable: boolean,
  legacyCommands: (locale: AgentLocale) => Array<{ command: string; description: string }>
): Promise<void> {
  const scope = { type: "all_private_chats" } as const;
  for (const locale of ["en", "es", "pt"] as const) {
    const language = locale === "en" ? {} : { language_code: locale };
    await bot.telegram.setMyCommands(
      reportingAvailable ? reportingMenu(locale, false) : legacyCommands(locale),
      { scope, ...language }
    );
  }
  // Explicitly clear the group autocomplete menu so retired /bug + /idea
  // commands and any historical state are removed.
  await bot.telegram.setMyCommands([], { scope: { type: "all_group_chats" } });
  // Only now may reporting's replies point to the menu: a failure above leaves it unregistered.
  const realm = reportingAvailable ? telegramRealm(bot.telegram.token) : null;
  if (realm) recordCommandMenu(realm);
}

/** How long drawing a chat's menu may hold up the reply that carries it. */
const MENU_TIMEOUT_MS = 5_000;

/**
 * Gives each chat its own menu, so it follows the language chosen in the chat rather than the
 * Telegram app's, and lists REVIEW for a steward. A chat's menu is drawn again only when it
 * changes; this process remembers what it drew, so after a restart each chat's next reply draws it
 * once more. Best effort and never throws: a chat left with an older menu still takes every typed
 * command. A chat's own menu outlasts this process, so it stays the reporting menu even if a later
 * start finds reporting unavailable.
 */
export function createChatMenus(
  telegram: Telegram
): (chatId: string, menu: ChatMenu) => Promise<void> {
  const drawn = new Map<string, string>();
  return async (chatId, menu) => {
    const locale = normalizeAgentLocale(menu.locale);
    const key = `${locale}:${menu.steward}`;
    if (drawn.get(chatId) === key) return;
    try {
      await telegram.callApi(
        "setMyCommands",
        { commands: reportingMenu(locale, menu.steward), scope: { type: "chat", chat_id: chatId } },
        { signal: timeoutSignal(MENU_TIMEOUT_MS) }
      );
      drawn.set(chatId, key);
    } catch (error) {
      const code = error instanceof TelegramError ? error.code : "network";
      log.warn({ code }, "Could not set a Telegram chat's command menu");
    }
  };
}
