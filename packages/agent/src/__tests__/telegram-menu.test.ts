import type { Telegraf, Telegram } from "telegraf";
import { describe, expect, it, vi } from "vitest";
import { registerSlashCommands } from "../platforms/telegram";
import { createChatMenus, reportingMenu } from "../platforms/telegram-commands";
import { registerTelegramProfile } from "../platforms/telegram-profile";

// The real module, for its TelegramError: every Bot API call here goes to a recorder.
vi.unmock("telegraf");
import { offersCommandMenu } from "../services/reporting/channels";
import { parseCommand } from "../services/reporting/coordinator/commands";

/** Bot API requests only: no production menu or webhook is modified by these tests. */
function botRecorder(token = "4242:test-token") {
  const setMyCommands = vi.fn().mockResolvedValue(true);
  return { bot: { telegram: { setMyCommands, token } } as unknown as Telegraf, setMyCommands };
}

describe("Telegram private command menus", () => {
  it("keeps the existing legacy menu when the reporting runtime is absent", async () => {
    const { bot, setMyCommands } = botRecorder("7171:legacy-token");
    await registerSlashCommands(bot);
    expect(
      setMyCommands.mock.calls[0]?.[0].map((item: { command: string }) => item.command)
    ).toEqual(["start", "join", "status", "pending", "approve", "reject", "help"]);
    // That menu lists none of reporting's commands, so reporting's replies do not point to it.
    expect(offersCommandMenu("telegram:7171")).toBe(false);
  });

  it("shows a chat without a menu of its own the short reporting menu, with no REVIEW", async () => {
    const { bot, setMyCommands } = botRecorder();
    await registerSlashCommands(bot, true);
    expect(setMyCommands.mock.calls[0]?.[0]).toEqual([
      { command: "new", description: "Start a new report" },
      { command: "status", description: "Check your progress" },
      { command: "account", description: "See which account this chat uses" },
      { command: "language", description: "Change the language" },
      { command: "help", description: "Get help and every command" },
      // A tap sends a command at once, so the one that discards work says so and comes last.
      { command: "cancel", description: "Cancel and discard the current report or review" },
    ]);
  });

  it("offers in every language the same commands, each one the reporting core reads, within the Bot API's limits", () => {
    for (const steward of [false, true]) checkMenus(steward);
  });

  function checkMenus(steward: boolean): void {
    const menus = (["en", "es", "pt"] as const).map((locale) => reportingMenu(locale, steward));
    const [english, ...translated] = menus;
    for (const menu of translated) {
      expect(menu.map((item) => item.command)).toEqual(english?.map((item) => item.command));
      // A description left in English would mean a translation is missing.
      expect(
        menu.filter((item, index) => item.description === english?.[index]?.description)
      ).toEqual([]);
    }
    // At most 100 commands; a name of 1-32 lowercase letters, digits or underscores; a description
    // of 1-256 characters.
    for (const menu of menus) {
      expect(menu.length).toBeLessThanOrEqual(100);
      for (const { command, description } of menu) {
        expect(command).toMatch(/^[a-z0-9_]{1,32}$/);
        expect(description.length).toBeGreaterThanOrEqual(1);
        expect(description.length).toBeLessThanOrEqual(256);
      }
    }
    // A command the core did not read would reach it as HELP.
    expect(english?.filter(({ command }) => parseCommand(command) === null)).toEqual([]);
  }

  it("registers private menus in English, Spanish and Portuguese and keeps groups empty", async () => {
    const { bot, setMyCommands } = botRecorder("6161:working-token");
    await registerSlashCommands(bot, true);
    // Registered, the menu is one reporting's replies may point to.
    expect(offersCommandMenu("telegram:6161")).toBe(true);
    expect(setMyCommands.mock.calls.map((call) => call[1])).toEqual([
      { scope: { type: "all_private_chats" } },
      { scope: { type: "all_private_chats" }, language_code: "es" },
      { scope: { type: "all_private_chats" }, language_code: "pt" },
      { scope: { type: "all_group_chats" } },
    ]);
    expect(setMyCommands.mock.calls[1]?.[0][0].description).toBe("Empezar un reporte nuevo");
    expect(setMyCommands.mock.calls[2]?.[0][0].description).toBe("Começar um relato novo");
    expect(setMyCommands.mock.calls[3]?.[0]).toEqual([]);
  });

  it("surfaces Bot API failure so startup can report that menu registration is pending", async () => {
    const { bot, setMyCommands } = botRecorder("5151:failing-token");
    setMyCommands.mockRejectedValueOnce(new Error("Bot API unavailable"));
    await expect(registerSlashCommands(bot, true)).rejects.toThrow("Bot API unavailable");
    expect(setMyCommands).toHaveBeenCalledTimes(1);
    // The bot may show no menu, or an older one without the newer commands, so replies name only
    // the words to type.
    expect(offersCommandMenu("telegram:5151")).toBe(false);
  });

  it("draws a chat's own menu again at its next reply when Telegram refused it, without failing the reply", async () => {
    const callApi = vi.fn().mockRejectedValueOnce(new Error("Bot API unavailable"));
    callApi.mockResolvedValue(true);
    const draw = createChatMenus({ callApi } as unknown as Telegram);
    await expect(draw("7001", { locale: "es", steward: true })).resolves.toBeUndefined();
    await draw("7001", { locale: "es", steward: true });
    await draw("7001", { locale: "es", steward: true });
    // Refused once, drawn at the next reply, and left alone after that.
    expect(callApi).toHaveBeenCalledTimes(2);
    expect(callApi.mock.calls[1]?.[1]).toEqual({
      commands: reportingMenu("es", true),
      scope: { type: "chat", chat_id: "7001" },
    });
  });
});

describe("Telegram bot profile", () => {
  /** A Bot API whose profile starts as `current`, recording what is read and written. */
  function profileApi(current: Record<string, string> = {}) {
    const callApi = vi.fn(async (method: string, payload: Record<string, string>) => {
      const field = PROFILE_FIELDS[method.replace(/^[gs]etMy/, "")];
      if (!field) throw new Error(`unexpected ${method}`);
      const key = `${field}:${payload.language_code}`;
      if (method.startsWith("set")) {
        current[key] = payload[field] ?? "";
        return true;
      }
      return { [field]: current[key] ?? "" };
    });
    const writes = () =>
      callApi.mock.calls
        .filter(([method]) => method.startsWith("set"))
        .map(([method, payload]) => `${method}:${payload.language_code}`);
    return { telegram: { callApi } as unknown as Telegram, callApi, writes, current };
  }
  const PROFILE_FIELDS: Record<string, string> = {
    Name: "name",
    Description: "description",
    ShortDescription: "short_description",
  };

  it("names the bot Green Goods and sets its intro text in English by default, then in Spanish and Portuguese", async () => {
    const { telegram, writes, current } = profileApi({ "name:": "Green Goods" });
    await registerTelegramProfile(telegram);
    // The default name already matches, so only what differs is written.
    expect(writes()).toEqual([
      "setMyDescription:",
      "setMyShortDescription:",
      "setMyName:es",
      "setMyDescription:es",
      "setMyShortDescription:es",
      "setMyName:pt",
      "setMyDescription:pt",
      "setMyShortDescription:pt",
    ]);
    expect(current["name:es"]).toBe("Green Goods");
    expect(current["short_description:es"]).toBe(
      "Reporta el trabajo de tu jardín en Green Goods desde este chat."
    );
    // Within Telegram's limits: a name of 64 characters, a description of 512, a short one of 120.
    for (const [key, value] of Object.entries(current)) {
      const limit = key.startsWith("name") ? 64 : key.startsWith("short") ? 120 : 512;
      expect(value.length, key).toBeLessThanOrEqual(limit);
    }
  });

  it("writes nothing once the profile is set, and carries on past a language Telegram refuses", async () => {
    const { telegram, writes } = profileApi();
    await registerTelegramProfile(telegram);
    const set = writes().length;
    await registerTelegramProfile(telegram);
    expect(writes()).toHaveLength(set);

    const failing = profileApi();
    failing.callApi.mockRejectedValueOnce(new Error("Bot API unavailable"));
    await expect(registerTelegramProfile(failing.telegram)).resolves.toBeUndefined();
    // English could not be read, so nothing was written for it; Spanish and Portuguese still were.
    expect(failing.writes().filter((write) => write.endsWith(":"))).toEqual([]);
    expect(failing.writes().filter((write) => write.endsWith(":pt"))).toHaveLength(3);
  });
});
