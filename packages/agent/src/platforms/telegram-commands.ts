import {
  type Context,
  type Middleware,
  type Telegraf,
  type Telegram,
  TelegramError,
} from "telegraf";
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
    review: "Ver trabajos que esperan tu revisión",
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

/** How long one attempt to set a chat's menu may take. */
const MENU_TIMEOUT_MS = 5_000;
/** How long a chat whose menu Telegram refused waits before its next reply tries again. */
const MENU_RETRY_MS = 60_000;

/**
 * Gives each chat its own menu, so it follows the language chosen in the chat rather than the
 * Telegram app's, and lists REVIEW for a steward. It runs after the reply that carries the menu,
 * beside the replies that follow, so it never holds one up. A chat's menu is set again only when
 * it changes; this process remembers what it set, so after a restart each chat's next reply sets it
 * once more. One chat's menus are set in the order its replies asked for them. A refused attempt
 * waits a minute for that chat, and a rate limit pauses every chat for as long as Telegram asks.
 * Best effort and never throws: a chat left with an older menu still takes every typed command.
 */
export function createChatMenus(
  telegram: Telegram,
  now: () => number = Date.now
): (chatId: string, menu: ChatMenu) => Promise<void> {
  const drawn = new Map<string, string>();
  const retryAt = new Map<string, number>();
  const queue = new Map<string, Promise<void>>();
  let pausedUntil = 0;

  async function draw(chatId: string, menu: ChatMenu): Promise<void> {
    const locale = normalizeAgentLocale(menu.locale);
    const key = `${locale}:${menu.steward}`;
    if (drawn.get(chatId) === key) return;
    const at = now();
    if (at < pausedUntil || at < (retryAt.get(chatId) ?? 0)) return;
    try {
      await telegram.callApi(
        "setMyCommands",
        { commands: reportingMenu(locale, menu.steward), scope: { type: "chat", chat_id: chatId } },
        { signal: timeoutSignal(MENU_TIMEOUT_MS) }
      );
      drawn.set(chatId, key);
      retryAt.delete(chatId);
    } catch (error) {
      const code = error instanceof TelegramError ? error.code : "network";
      const retryAfter = error instanceof TelegramError ? error.parameters?.retry_after : undefined;
      if (code === 429 && retryAfter) pausedUntil = now() + retryAfter * 1000;
      else retryAt.set(chatId, now() + MENU_RETRY_MS);
      log.warn({ code }, "Could not set a Telegram chat's command menu");
    }
  }

  return (chatId, menu) => {
    const next = (queue.get(chatId) ?? Promise.resolve()).then(() => draw(chatId, menu));
    queue.set(chatId, next);
    // The queue holds only work still to do, so it never grows with the chats served.
    void next.then(() => {
      if (queue.get(chatId) === next) queue.delete(chatId);
    });
    return next;
  };
}

/**
 * Takes a chat's own reporting menu away, for a bot started without reporting, so the chat falls
 * back to the bot's own menu. Once per chat in this process; best effort and never throws.
 */
export function createChatMenuReset(telegram: Telegram): (chatId: number | string) => void {
  const reset = new Set<string>();
  return (chatId) => {
    const key = String(chatId);
    if (reset.has(key)) return;
    reset.add(key);
    void telegram
      .callApi(
        "deleteMyCommands",
        { scope: { type: "chat", chat_id: chatId } },
        { signal: timeoutSignal(MENU_TIMEOUT_MS) }
      )
      .catch((error: unknown) => {
        const code = error instanceof TelegramError ? error.code : "network";
        log.warn({ code }, "Could not take a Telegram chat's reporting menu away");
      });
  };
}

/**
 * Runs first in a bot started without reporting. Reporting gives a private chat its own menu,
 * which outlasts the process, so the bot takes it away the first time it answers that chat and
 * the chat falls back to the bot's own commands.
 */
export function chatMenuReset(telegram: Telegram): Middleware<Context> {
  const resetMenu = createChatMenuReset(telegram);
  return (ctx, next) => {
    if (ctx.chat?.type === "private") resetMenu(ctx.chat.id);
    return next();
  };
}
