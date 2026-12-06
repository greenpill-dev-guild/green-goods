import { type Telegraf, type Telegram, TelegramError } from "telegraf";
import { describe, expect, it, vi } from "vitest";
import { registerSlashCommands } from "../platforms/telegram";
import {
  createChatMenuReset,
  createChatMenus,
  reportingMenu,
} from "../platforms/telegram-commands";
import { registerTelegramProfile } from "../platforms/telegram-profile";
import { offersCommandMenu } from "../services/reporting/channels";
import { parseCommand } from "../services/reporting/coordinator/commands";

// The real module, for its TelegramError: every Bot API call here goes to a recorder.
vi.unmock("telegraf");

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

  it("waits a minute before setting a chat's menu again after Telegram refused it", async () => {
    let clock = 1_000_000;
    const callApi = vi.fn().mockRejectedValueOnce(new Error("Bot API unavailable"));
    callApi.mockResolvedValue(true);
    const draw = createChatMenus({ callApi } as unknown as Telegram, () => clock);
    await expect(draw("7001", { locale: "es", steward: true })).resolves.toBeUndefined();
    // Replies in the next minute leave it alone, so a struggling Bot API is not asked again.
    clock += 30_000;
    await draw("7001", { locale: "es", steward: true });
    expect(callApi).toHaveBeenCalledTimes(1);
    // The first reply after the minute sets it, and later ones leave the menu it set.
    clock += 31_000;
    await draw("7001", { locale: "es", steward: true });
    await draw("7001", { locale: "es", steward: true });
    expect(callApi).toHaveBeenCalledTimes(2);
    expect(callApi.mock.calls[1]?.[1]).toEqual({
      commands: reportingMenu("es", true),
      scope: { type: "chat", chat_id: "7001" },
    });
  });

  it("holds every chat's menu for as long as a Telegram rate limit asks", async () => {
    let clock = 1_000_000;
    const limited = new TelegramError({
      ok: false,
      error_code: 429,
      description: "Too Many Requests: retry after 120",
      parameters: { retry_after: 120 },
    });
    const callApi = vi.fn().mockRejectedValueOnce(limited);
    callApi.mockResolvedValue(true);
    const draw = createChatMenus({ callApi } as unknown as Telegram, () => clock);
    await draw("7001", { locale: "en", steward: false });
    clock += 119_000;
    await draw("7002", { locale: "pt", steward: false });
    expect(callApi).toHaveBeenCalledTimes(1);
    clock += 2_000;
    await draw("7002", { locale: "pt", steward: false });
    expect(callApi.mock.calls.map((call) => call[1].scope.chat_id)).toEqual(["7001", "7002"]);
  });

  it("sets one chat's menus in the order its replies asked for them", async () => {
    const order: string[] = [];
    let release: () => void = () => {};
    const callApi = vi
      .fn()
      .mockImplementationOnce(async (_method, payload) => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        order.push(payload.commands[0].description);
        return true;
      })
      .mockImplementation(async (_method, payload) => {
        order.push(payload.commands[0].description);
        return true;
      });
    const draw = createChatMenus({ callApi } as unknown as Telegram);
    const english = draw("7001", { locale: "en", steward: false });
    const spanish = draw("7001", { locale: "es", steward: false });
    // The Spanish menu waits for the English one, still in flight.
    await vi.waitFor(() => expect(callApi).toHaveBeenCalledTimes(1));
    expect(callApi).toHaveBeenCalledTimes(1);
    release();
    await Promise.all([english, spanish]);
    // The slow first menu is not overwritten by itself landing after the second.
    expect(order).toEqual(["Start a new report", "Empezar un reporte nuevo"]);
  });

  it("takes a chat's reporting menu away once, for a bot started without reporting", async () => {
    const callApi = vi.fn().mockResolvedValue(true);
    const reset = createChatMenuReset({ callApi } as unknown as Telegram);
    reset(7001);
    reset(7001);
    reset("7002");
    await vi.waitFor(() => expect(callApi).toHaveBeenCalledTimes(2));
    expect(callApi.mock.calls.map((call) => [call[0], call[1]])).toEqual([
      ["deleteMyCommands", { scope: { type: "chat", chat_id: 7001 } }],
      ["deleteMyCommands", { scope: { type: "chat", chat_id: "7002" } }],
    ]);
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

  it("writes nothing once the profile is set, and carries on past a field Telegram refuses", async () => {
    const { telegram, writes } = profileApi();
    await registerTelegramProfile(telegram);
    const set = writes().length;
    await registerTelegramProfile(telegram);
    expect(writes()).toHaveLength(set);

    const failing = profileApi();
    failing.callApi.mockRejectedValueOnce(new Error("Bot API unavailable"));
    await expect(registerTelegramProfile(failing.telegram)).resolves.toBeUndefined();
    // The English name could not be read, so it was left; its intro text and every other
    // language's fields were still set.
    expect(failing.writes().filter((write) => write.endsWith(":"))).toEqual([
      "setMyDescription:",
      "setMyShortDescription:",
    ]);
    expect(failing.writes().filter((write) => write.endsWith(":pt"))).toHaveLength(3);
  });
});
