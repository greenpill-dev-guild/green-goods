import { Hono } from "hono";
import sharp from "sharp";
import { Telegram, type Telegraf } from "telegraf";
import type { Update } from "telegraf/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  registerTelegramWebhookRoute,
  TELEGRAM_WEBHOOK_PATH,
} from "../../api/routes/telegram-webhook";
import { createTelegramBot, registerSlashCommands } from "../../platforms/telegram";
import { createChatMenus } from "../../platforms/telegram-commands";
import {
  createTelegramMediaFetcher,
  createTelegramReporting,
  createTelegramTransport,
} from "../../platforms/telegram-reporting";
import { channelControl } from "../../services/reporting/channels";
import { setControl } from "../../services/reporting/controls";
import { ALBUM_QUIET_MS } from "../../services/reporting/coordinator/context";
import { loadDraft } from "../../services/reporting/drafts";
import { processMedia } from "../../services/reporting/media/process";
import type { ReportingCore } from "../../services/reporting/runtime";
import { drain } from "../../services/reporting/worker";
import { textResponse } from "../../types";
import { TestBrowser } from "./support/browser";
import { planting, snapshot, TAS } from "./support/fixtures";
import { adaAccount } from "./support/flows";
import { Harness } from "./support/harness";
import { evidenceFiles, shadedPhoto } from "./support/media";
import { FakeTelegramApi, TEST_BOT_REALM, TEST_BOT_TOKEN } from "./support/telegram-api";

/**
 * Telegram on the Agent's own bot: real Telegraf update handling in front of the real reporting
 * core and SQLite, with the Bot API served by a loopback fake. The bot's own handlers are doubles.
 */
let harness: Harness;
let api: FakeTelegramApi;
/** One process's chat menus, which remember what they drew across drains as the Agent does. */
let chatMenus: ReturnType<typeof createChatMenus>;
/** Menus still being set: the outbox does not wait for them, so a drain here does. */
const settingMenus: Array<Promise<void>> = [];
let updateId = 0;
const legacy = {
  direct: vi.fn(async () => textResponse("Handled by the bot")),
  group: vi.fn(async () => textResponse("")),
};

const PERSON = { id: 7001, is_bot: false, first_name: "Ada", language_code: "en" };
const DM = { id: 7001, type: "private", first_name: "Ada" };
const BOT_INFO = { id: 4242, is_bot: true, first_name: "Green Goods", username: "GreenGoodsBot" };

beforeEach(async () => {
  harness = new Harness();
  api = await new FakeTelegramApi().start();
  const drawer = createChatMenus(new Telegram(TEST_BOT_TOKEN, { apiRoot: api.url }));
  chatMenus = (chatId, menu) => {
    const setting = drawer(chatId, menu);
    settingMenus.push(setting);
    return setting;
  };
  updateId = 0;
  legacy.direct.mockClear();
  legacy.group.mockClear();
});

afterEach(async () => {
  harness.close();
  await api.stop();
});

function bot(core: ReportingCore = harness.core): Telegraf {
  const reporting = createTelegramReporting(core, TEST_BOT_REALM, () => harness.clock.now());
  const telegraf = createTelegramBot(
    { token: TEST_BOT_TOKEN, apiRoot: api.url },
    legacy.direct,
    legacy.group,
    reporting
  );
  telegraf.botInfo = BOT_INFO as Telegraf["botInfo"];
  return telegraf;
}

function direct(fields: Record<string, unknown>): Update {
  updateId += 1;
  const message = { message_id: updateId, date: 1_790_000_000, chat: DM, from: PERSON, ...fields };
  return { update_id: updateId, message } as unknown as Update;
}

function press(label: string): Update {
  const rows = [...api.messages()]
    .reverse()
    .map((message) => message.reply_markup as { inline_keyboard?: InlineRows } | undefined)
    .flatMap((markup) => markup?.inline_keyboard ?? []);
  const data = rows.flat().find((button) => button.text === label)?.callback_data;
  if (!data) throw new Error(`No button labelled ${label}`);
  updateId += 1;
  const message = { message_id: 1, date: 0, chat: DM };
  const query = { id: `press-${updateId}`, from: PERSON, chat_instance: "chat", data, message };
  return { update_id: updateId, callback_query: query } as unknown as Update;
}

type InlineRows = Array<Array<{ text: string; callback_data?: string; url?: string }>>;

const buttonsOf = (message: Record<string, unknown> | undefined) =>
  (
    (message?.reply_markup as { inline_keyboard?: InlineRows } | undefined)?.inline_keyboard ?? []
  ).flat();

/** Runs every queue, sending through Telegram and downloading files through the bot. */
async function drainThroughTelegram(): Promise<void> {
  const telegram = new Telegram(TEST_BOT_TOKEN, { apiRoot: api.url });
  const fetcher = createTelegramMediaFetcher(telegram, TEST_BOT_REALM);
  const deps = harness.deps({
    process_media: (job) =>
      processMedia(
        {
          core: harness.core,
          media: harness.media(),
          fetcher,
          tools: harness.documents,
          audio: harness.audio,
          catalog: harness.catalog,
          openai: harness.openai,
        },
        job
      ),
  });
  await drain({ ...deps, transport: createTelegramTransport(telegram, chatMenus) });
  await Promise.all(settingMenus.splice(0));
}

function openTelegramChannel(): void {
  setControl(harness.core, channelControl("telegram"), true, { actor: "operator", reason: "test" });
}

const sentTexts = () => api.messages().map((message) => String(message.text));

type MenuCall = {
  commands: Array<{ command: string; description: string }>;
  scope?: { type: string; chat_id?: string | number };
};

/** The menus given to single chats, in order: which chat, its commands, and whether in English. */
const menuCalls = () =>
  api.calls
    .filter((call) => call.method === "setMyCommands")
    .map((call) => call.payload as unknown as MenuCall)
    .filter((menu) => menu.scope?.type === "chat");

const chatMenusDrawn = () =>
  menuCalls().map((menu) => ({
    chat: Number(menu.scope?.chat_id),
    commands: menu.commands.map((item) => item.command),
    en: menu.commands[0]?.description === "Start a new report",
  }));

/** The description of the first command in a chat menu drawn so far, counted as `Array.at` does. */
const firstDescription = (index: number) => menuCalls().at(index)?.commands[0]?.description;

/** A Telegram report answered up to its last question, the photo; returns how the chat goes on. */
async function untilPhotoQuestion() {
  openTelegramChannel();
  harness.catalog.actions.set(TAS.key, [
    snapshot(planting({ media: { required: true, minImageCount: 1, maxImageCount: 3 } })),
  ]);
  const telegraf = bot();
  const tell = async (update: () => Update) => {
    await telegraf.handleUpdate(update());
    await drainThroughTelegram();
  };
  await tell(() => direct({ text: "Today I planted twelve baobab seedlings by the fence" }));
  await tell(() => press("I agree"));
  await tell(() => direct({ text: "1" }));
  await tell(() => press("Tree planting"));
  await tell(() => direct({ text: "12" }));
  await tell(() => direct({ text: "2" }));
  await tell(() => direct({ text: "3 hours" }));
  expect(sentTexts().at(-1)).toContain("Please send 1 photo(s) of the work.");
  return tell;
}

describe("Telegram reporting on the existing bot", () => {
  it("applies a channel pause and resume to the same running bot without capturing legacy replies", async () => {
    openTelegramChannel();
    const telegraf = bot();
    await telegraf.handleUpdate(direct({ text: "/start" }));
    await drainThroughTelegram();
    expect(legacy.direct).not.toHaveBeenCalled();

    setControl(harness.core, channelControl("telegram"), false, {
      actor: "operator",
      reason: "pause",
    });
    await telegraf.handleUpdate(direct({ text: "/status" }));
    expect(legacy.direct).toHaveBeenCalledTimes(1);
    expect(sentTexts().at(-1)).toBe("Handled by the bot");
    expect(harness.core.db.query("SELECT count(*) AS n FROM inbox_events").get()).toEqual({ n: 1 });

    openTelegramChannel();
    await telegraf.handleUpdate(direct({ text: "/status" }));
    expect(legacy.direct).toHaveBeenCalledTimes(1);
    expect(harness.core.db.query("SELECT count(*) AS n FROM inbox_events").get()).toEqual({ n: 2 });
  });
  it("takes private chats only while the channel is on and always leaves groups to the bot", async () => {
    const telegraf = bot();
    await telegraf.handleUpdate(direct({ text: "Hello" }));
    expect(legacy.direct).toHaveBeenCalledTimes(1);
    expect(sentTexts()).toEqual(["Handled by the bot"]);

    openTelegramChannel();
    const start = direct({ text: "/start" });
    await telegraf.handleUpdate(start);
    await telegraf.handleUpdate(start);
    await telegraf.handleUpdate({
      update_id: 99,
      message: {
        message_id: 99,
        date: 0,
        chat: { id: -1001, type: "supergroup", title: "Garden" },
        from: PERSON,
        text: "Seedlings are in",
      },
    } as unknown as Update);

    expect(legacy.direct).toHaveBeenCalledTimes(1);
    expect(legacy.group).toHaveBeenCalledTimes(1);
    // The redelivered /start is one event.
    expect(harness.core.db.query("SELECT count(*) AS n FROM inbox_events").get()).toEqual({ n: 1 });
    await drainThroughTelegram();
    const notice = api.messages().at(-1);
    expect(notice?.chat_id).toBe("7001");
    expect(JSON.stringify(notice?.reply_markup)).toContain("I agree");
  });

  it("runs a report through Telegram buttons and downloads its photo through the bot", async () => {
    openTelegramChannel();
    const telegraf = bot();
    await telegraf.handleUpdate(
      direct({ text: "Today I planted twelve baobab seedlings by the fence" })
    );
    await drainThroughTelegram();
    await telegraf.handleUpdate(press("I agree"));
    await drainThroughTelegram();
    await telegraf.handleUpdate(direct({ text: "1" }));
    await drainThroughTelegram();
    await telegraf.handleUpdate(press("Tree planting"));
    await drainThroughTelegram();

    const photo = await sharp({
      create: { width: 64, height: 48, channels: 3, background: "#2d6a4f" },
    })
      .jpeg()
      .toBuffer();
    api.files.set("files/photo-large", { body: new Uint8Array(photo) });
    const sizes = [
      { file_id: "photo-small", file_unique_id: "s", width: 32, height: 24 },
      { file_id: "photo-large", file_unique_id: "l", width: 64, height: 48 },
    ];
    await telegraf.handleUpdate(direct({ photo: sizes }));
    await drainThroughTelegram();

    expect(legacy.direct).not.toHaveBeenCalled();
    expect(api.calls.filter((call) => call.method === "answerCallbackQuery")).toHaveLength(2);
    // A tap takes its own message's keyboard off (this file's presses come from message 1). Each
    // question sent takes the buttons off the question before it, the one answered by typing too.
    expect(api.keyboardsRemoved()).toEqual([
      1,
      api.messageIdOf("Hi! I'm the Green Goods reporting assistant."),
      api.messageIdOf("Which garden is this report for?"),
      1,
      api.messageIdOf("Which activity in TAS"),
    ]);
    expect(api.calls.find((call) => call.method === "getFile")?.payload).toEqual({
      file_id: "photo-large",
    });
    expect(sentTexts()).toContain("Photo added to your report.");
    const { id } = harness.core.db.query("SELECT id FROM work_drafts").get() as { id: string };
    expect(loadDraft(harness.core, id)?.content.evidence).toHaveLength(1);
  });

  it.each([
    [
      "a photo",
      {
        photo: [
          { file_id: "work-small", file_unique_id: "s", width: 32, height: 24 },
          { file_id: "work", file_unique_id: "l", width: 64, height: 48 },
        ],
      },
    ],
    [
      // Telegram Desktop with "Compress images" off, and any app's "send as file".
      "a file",
      {
        document: {
          file_id: "work",
          file_unique_id: "d",
          file_name: "IMG_0042.JPG",
          mime_type: "image/jpeg",
          file_size: 4096,
        },
      },
    ],
    ["a file with no type", { document: { file_id: "work", file_unique_id: "d" } }],
  ])("moves on to the summary when the photo it asked for arrives as %s", async (_form, sent) => {
    const tell = await untilPhotoQuestion();
    api.files.set("files/work", { body: await shadedPhoto(1) });
    const before = api.messages().length;
    await tell(() => direct(sent));
    const replies = sentTexts().slice(before);
    expect(replies).toHaveLength(2);
    expect(replies[0]).toBe("Photo added to your report.");
    expect(replies[1]).toContain("• Photos: 1");
    expect(legacy.direct).not.toHaveBeenCalled();
  });

  it("reminds a Telegram chat once that the photo can come from a phone or Telegram Desktop", async () => {
    const tell = await untilPhotoQuestion();
    const before = api.messages().length;
    harness.clock.advance(10 * 60 * 1000);
    await drainThroughTelegram();
    harness.clock.advance(60 * 60 * 1000);
    await drainThroughTelegram();
    expect(sentTexts().slice(before)).toEqual([
      "I'm still waiting for 1 photo(s) of the work. You can send photos in this chat from your phone or from Telegram Desktop. I'll keep your report for 7 days after your last answer.",
    ]);

    api.files.set("files/work", { body: await shadedPhoto(1) });
    await tell(() => direct({ document: { file_id: "work", file_unique_id: "d" } }));
    expect(sentTexts().at(-1)).toContain("• Photos: 1");
  });

  it("asks for no photo while Telegram takes no reports, then reminds once it does", async () => {
    await untilPhotoQuestion();
    const before = api.messages().length;
    const telegram = channelControl("telegram");
    setControl(harness.core, telegram, false, { actor: "operator", reason: "closed" });
    harness.clock.advance(10 * 60 * 1000);
    await drainThroughTelegram();
    expect(sentTexts().slice(before)).toEqual([]);

    setControl(harness.core, telegram, true, { actor: "operator", reason: "open" });
    harness.clock.advance(10 * 60 * 1000);
    await drainThroughTelegram();
    expect(sentTexts().slice(before)).toEqual([expect.stringContaining("I'm still waiting for")]);
  });

  it("answers a ten-photo album once, in the order sent, however its updates arrive", async () => {
    openTelegramChannel();
    // Ten photos fit this activity, so each of them reaches the report.
    harness.catalog.actions.set(TAS.key, [
      snapshot(planting({ media: { required: false, minImageCount: 0, maxImageCount: 10 } })),
    ]);
    const telegraf = bot();
    const tell = async (update: () => Update) => {
      await telegraf.handleUpdate(update());
      await drainThroughTelegram();
    };
    await tell(() => direct({ text: "Today I planted twelve baobab seedlings by the fence" }));
    await tell(() => press("I agree"));
    await tell(() => direct({ text: "1" }));
    await tell(() => press("Tree planting"));
    // The album's one caption is read by the model, once; its photos are not.
    setControl(harness.core, "model_processing", true, { actor: "test", reason: "album" });
    harness.interpreter.responses = [
      {
        intent: "report_content",
        gardenKey: null,
        actionUID: null,
        facts: [{ field: "details.seedlings", value: 12, kind: "reported", original: "twelve" }],
        models: ["fixture-model"],
      },
    ];

    const sent = [101, 102, 103, 104, 105, 106, 107, 108, 109, 110];
    const updates = new Map<number, Update>();
    for (const message of sent) {
      api.files.set(`files/album-${message}`, { body: await shadedPhoto(message) });
      updateId += 1;
      const photo = [
        { file_id: `album-${message}`, file_unique_id: `u${message}`, width: 32, height: 24 },
      ];
      const caption = message === 105 ? { caption: "Twelve seedlings along the fence" } : {};
      const update = { message_id: message, date: 1_790_000_000, chat: DM, from: PERSON };
      updates.set(message, {
        update_id: updateId,
        message: { ...update, media_group_id: "13960531", photo, ...caption },
      } as unknown as Update);
    }
    // One photo's first download fails, so it is processed after the others.
    api.files.set("files/album-102", { status: 502 });
    const before = api.messages().length;
    // Telegram delivers an album's updates in any order, and may deliver one twice.
    for (const message of [103, 101, 110, 102, 104, 105, 106, 103, 107, 109, 108]) {
      await telegraf.handleUpdate(updates.get(message) as Update);
    }
    await drainThroughTelegram();
    harness.clock.advance(ALBUM_QUIET_MS);
    await drainThroughTelegram();
    expect(api.messages()).toHaveLength(before);
    api.files.set("files/album-102", { body: await shadedPhoto(102) });
    harness.clock.advance(20_000);
    await drainThroughTelegram();

    expect(sentTexts().slice(before)).toEqual([
      "10 photos added to your report.",
      expect.stringContaining("Main species"),
    ]);
    expect(harness.interpreter.requests.map((request) => request.message.text)).toEqual([
      "Twelve seedlings along the fence",
    ]);
    expect(api.calls.filter((call) => call.method === "getFile")).toHaveLength(11);
    const { id } = harness.core.db.query("SELECT id FROM work_drafts").get() as { id: string };
    const draft = loadDraft(harness.core, id);
    expect(draft?.content.details.seedlings).toBe(12);
    expect(evidenceFiles(harness.core, draft)).toEqual(sent.map((message) => `album-${message}`));
  });

  it("keeps changing the garden a tap away after taking an account's only garden", async () => {
    openTelegramChannel();
    harness.chain.grantRole(TAS.address, adaAccount.address, { gardener: true });
    const telegraf = bot();
    // Startup registers the menu, which the account card then points to.
    await registerSlashCommands(telegraf, true);
    const tell = async (update: Update) => {
      await telegraf.handleUpdate(update);
      await drainThroughTelegram();
    };
    await tell(direct({ text: "/start" }));
    await tell(press("I agree"));
    await tell(direct({ text: "/connect" }));
    const link =
      api
        .messages()
        .flatMap(buttonsOf)
        .find((button) => button.url)?.url ?? "";
    const browser = new TestBrowser(harness.app);
    await browser.open(link);
    const proof = await browser.prove(adaAccount);
    await tell(direct({ text: String(proof.body.pairingCode) }));
    // The account card points to the Menu, as the replies for a chat with no account do.
    await tell(direct({ text: "/account" }));
    expect(sentTexts().at(-1)).toBe(
      `This chat is connected to ${adaAccount.address.toLowerCase()}.\nYour gardens: TAS.\nTo use a different account, send SWITCH. To check this chat's account later, tap /account in the Menu.`
    );
    await tell(direct({ text: "Today I planted twelve baobab seedlings by the fence" }));

    // With buttons to tap, the announcement names no command words.
    const taken = api.messages().find((message) => String(message.text).startsWith("TAS is"));
    expect(taken?.text).toBe("TAS is your only garden, so I'll use it for this report.");
    expect(buttonsOf(taken).map((button) => button.text)).toEqual([
      "Change garden",
      "Join another garden",
    ]);
    expect(sentTexts().at(-1)).toContain("Which activity in TAS");
    // The activity question is the open one by now, and the button still changes the garden.
    await tell(press("Change garden"));
    expect(sentTexts().at(-1)).toBe(
      "Which of your gardens is this report for?\n1. TAS\n2. Join another garden"
    );
    // Its buttons send command words, so no later question takes them off.
    expect(api.keyboardsRemoved()).not.toContain(api.messageIdOf("TAS is your only garden"));
  });

  it("takes the buttons off a cancelled report's summary, whose copy is purged, at the next question", async () => {
    openTelegramChannel();
    const telegraf = bot();
    const tell = async (update: Update) => {
      await telegraf.handleUpdate(update);
      await drainThroughTelegram();
    };
    await tell(direct({ text: "Today I planted twelve baobab seedlings by the fence" }));
    await tell(press("I agree"));
    await tell(direct({ text: "1" }));
    await tell(press("Tree planting"));
    for (const text of ["12", "2", "3 hours"]) await tell(direct({ text }));
    const summary = api.messageIdOf("Please check your report for TAS");
    expect(summary).toBeDefined();
    // CANCEL purges the report's private copy, the summary's sent text among it.
    await tell(direct({ text: "/cancel" }));
    expect(sentTexts().at(-1)).toBe("Report canceled. Unpublished content will be removed.");
    expect(api.keyboardsRemoved()).not.toContain(summary);
    await tell(direct({ text: "Weeded the beds this morning" }));
    expect(sentTexts().at(-1)).toContain("Which garden is this report for?");
    expect(api.keyboardsRemoved().at(-1)).toBe(summary);
  });

  it("takes only the choices off a pressed message, as Telegram shows it, and keeps its link", async () => {
    openTelegramChannel();
    const link = { text: "Join the Community Garden", url: "https://www.greengoods.app/join" };
    const choice = { text: "I've joined", callback_data: "p:prompt-1:joined" };
    const message = {
      message_id: 50,
      date: 0,
      chat: DM,
      reply_markup: { inline_keyboard: [[choice], [link]] },
    };
    const query = {
      id: "press-link",
      from: PERSON,
      chat_instance: "chat",
      data: choice.callback_data,
      message,
    };
    await bot().handleUpdate({ update_id: 901, callback_query: query } as unknown as Update);
    expect(
      api.calls
        .filter((call) => call.method === "editMessageReplyMarkup")
        .map((call) => call.payload)
    ).toEqual([{ chat_id: 7001, message_id: 50, reply_markup: { inline_keyboard: [[link]] } }]);
  });

  it("leads /language to a choice of languages, then shows and names the Menu in the language chosen", async () => {
    openTelegramChannel();
    const telegraf = bot();
    await registerSlashCommands(telegraf, true);
    const tell = async (update: Update) => {
      await telegraf.handleUpdate(update);
      await drainThroughTelegram();
    };
    await tell(direct({ text: "/start" }));
    await tell(press("I agree"));
    // The chat gets its own menu with its first reply, in the Telegram app's language.
    expect(chatMenusDrawn()).toEqual([
      {
        chat: DM.id,
        commands: ["new", "status", "account", "language", "help", "cancel"],
        en: true,
      },
    ]);
    // The reply goes out first, so setting the menu never holds one up.
    const firstChatMenu = api.calls.findIndex(
      (call) =>
        call.method === "setMyCommands" &&
        (call.payload as unknown as MenuCall).scope?.type === "chat"
    );
    expect(api.calls.findIndex((call) => call.method === "sendMessage")).toBeLessThan(
      firstChatMenu
    );
    await tell(direct({ text: "/language" }));
    const choice = api.messages().at(-1);
    expect(choice?.text).toBe("Which language would you like me to use?");
    expect(buttonsOf(choice).map((button) => button.text)).toEqual([
      "English",
      "Español",
      "Português",
    ]);

    await tell(press("Español"));
    expect(sentTexts().at(-1)).toMatch(/^Reportes de Green Goods:/);
    expect(sentTexts().at(-1)).toContain(
      "\n• Toca Menú, junto a donde escribes, para ver los comandos principales.\nSoporte:"
    );
    await tell(direct({ text: "/account" }));
    expect(sentTexts().at(-1)).toBe(
      "Este chat no está conectado a ninguna cuenta. Envía CONNECT para vincular una. Para ver más tarde la cuenta de este chat, toca /account en el Menú."
    );
    // The menu follows the language chosen in the chat, though the Telegram app stays in English,
    // and is drawn again only when it changes.
    expect(chatMenusDrawn().slice(1)).toEqual([
      {
        chat: DM.id,
        commands: ["new", "status", "account", "language", "help", "cancel"],
        en: false,
      },
    ]);
    expect(firstDescription(-1)).toBe("Empezar un reporte nuevo");
  });

  it("adds REVIEW to a steward's own menu once the account is linked, and takes it off on DISCONNECT", async () => {
    openTelegramChannel();
    harness.chain.grantRole(TAS.address, adaAccount.address, { operator: true });
    const telegraf = bot();
    await registerSlashCommands(telegraf, true);
    const tell = async (update: Update) => {
      await telegraf.handleUpdate(update);
      await drainThroughTelegram();
    };
    await tell(direct({ text: "/start" }));
    await tell(press("I agree"));
    await tell(direct({ text: "/connect" }));
    const link =
      api
        .messages()
        .flatMap(buttonsOf)
        .find((button) => button.url)?.url ?? "";
    const browser = new TestBrowser(harness.app);
    await browser.open(link);
    const proof = await browser.prove(adaAccount);
    await tell(direct({ text: String(proof.body.pairingCode) }));
    expect(sentTexts().at(-1)).toContain("To see work waiting for your review, send REVIEW.");
    await tell(direct({ text: "/disconnect" }));

    const withoutReview = ["new", "status", "account", "language", "help", "cancel"];
    expect(chatMenusDrawn().map((menu) => menu.commands)).toEqual([
      withoutReview,
      ["new", "status", "review", "account", "language", "help", "cancel"],
      withoutReview,
    ]);
  });

  it.each([
    ["/stop", "You've stopped the assistant."],
    ["/delete", "Your unpublished drafts and files are being deleted."],
  ])("keeps CANCEL and %s with reporting while the channel is paused", async (control, done) => {
    openTelegramChannel();
    const telegraf = bot();
    const tell = async (update: Update) => {
      await telegraf.handleUpdate(update);
      await drainThroughTelegram();
    };
    const count = (sql: string) => harness.core.db.query(sql).get();
    await tell(direct({ text: "Today I planted twelve baobab seedlings by the fence" }));
    await tell(press("I agree"));
    setControl(harness.core, channelControl("telegram"), false, {
      actor: "operator",
      reason: "pause",
    });
    // An ordinary message goes to the bot's own handlers, and so does a stranger's STOP.
    await tell(direct({ text: "Hello" }));
    const stranger = { id: 7002, is_bot: false, first_name: "Bo", language_code: "en" };
    await tell({
      update_id: 990,
      message: {
        message_id: 990,
        date: 0,
        chat: { id: 7002, type: "private", first_name: "Bo" },
        from: stranger,
        text: "/stop",
      },
    } as unknown as Update);
    expect(legacy.direct).toHaveBeenCalledTimes(2);

    // CANCEL, STOP and DELETE stay with reporting, which carries them out: none needs a model.
    await tell(direct({ text: "/cancel" }));
    expect(sentTexts().at(-1)).toBe("Report canceled. Unpublished content will be removed.");
    await tell(direct({ text: control }));
    expect(sentTexts().at(-1)?.startsWith(done)).toBe(true);
    expect(legacy.direct).toHaveBeenCalledTimes(2);
    expect(
      count(
        "SELECT count(*) AS n FROM consent_records WHERE purpose = 'processing' AND withdrawn_at IS NULL"
      )
    ).toEqual({ n: 0 });
    // DELETE also removes what was sent; STOP leaves that to the discarded report's own purge.
    if (control === "/delete")
      expect(
        count("SELECT count(*) AS n FROM source_entries WHERE content_ciphertext IS NOT NULL")
      ).toEqual({ n: 0 });
  });

  it("takes a chat's reporting menu away, once, when the bot starts without reporting", async () => {
    const telegraf = createTelegramBot(
      { token: TEST_BOT_TOKEN, apiRoot: api.url },
      legacy.direct,
      legacy.group
    );
    telegraf.botInfo = BOT_INFO as Telegraf["botInfo"];
    await telegraf.handleUpdate(direct({ text: "Hello" }));
    await telegraf.handleUpdate(direct({ text: "Hello again" }));

    // The bot's own handlers answer, and the chat falls back to the bot's own menu.
    expect(legacy.direct).toHaveBeenCalledTimes(2);
    await vi.waitFor(() =>
      expect(api.calls.filter((call) => call.method === "deleteMyCommands")).toHaveLength(1)
    );
    expect(api.calls.find((call) => call.method === "deleteMyCommands")?.payload).toEqual({
      scope: { type: "chat", chat_id: DM.id },
    });
  });

  it("acknowledges updates over a person's limit, and leaves a shed press its buttons", async () => {
    openTelegramChannel();
    const telegraf = bot();
    await telegraf.handleUpdate(direct({ text: "Today I planted twelve baobab seedlings" }));
    await drainThroughTelegram();
    // The notice's message is held for consent, so ten more can wait. None of these may reject:
    // Telegram would deliver a refused update again.
    for (let sent = 0; sent < 11; sent += 1)
      await telegraf.handleUpdate(direct({ text: `Weeded bed ${sent}` }));
    const before = api.calls.length;
    const callback = press("I agree");
    await telegraf.handleUpdate(callback);
    await telegraf.handleUpdate(callback);
    expect(api.calls.slice(before).map((call) => call.method)).toEqual([
      "answerCallbackQuery",
      "answerCallbackQuery",
    ]);
    expect(
      harness.core.db.query("SELECT count(*) AS n FROM inbox_events WHERE state = 'dead'").get()
    ).toEqual({ n: 2 });
    await drainThroughTelegram();
    expect(
      sentTexts().filter((text) => text.startsWith("I couldn't process everything you sent."))
    ).toHaveLength(1);
    expect(legacy.direct).not.toHaveBeenCalled();

    // Pressed again once the waiting messages were read, it is taken.
    await telegraf.handleUpdate(press("I agree"));
    expect(api.calls.at(-1)?.method).toBe("editMessageReplyMarkup");
  });

  it("does not acknowledge an update it could not store", async () => {
    openTelegramChannel();
    const failing = {
      ...harness.core,
      db: {
        query: () => {
          throw new Error("disk I/O error");
        },
      },
    } as unknown as ReportingCore;

    await expect(bot(failing).handleUpdate(direct({ text: "Hello" }))).rejects.toThrow(
      "Reporting could not store a Telegram update"
    );
    expect(legacy.direct).not.toHaveBeenCalled();
    expect(api.messages()).toEqual([]);
  });

  it("acknowledges no webhook update that is too large or unreadable, and still takes STOP", async () => {
    openTelegramChannel();
    const telegraf = bot();
    const app = new Hono();
    app.onError((_error, c) => c.json({ error: "Internal server error" }, 500));
    registerTelegramWebhookRoute(app, {
      secret: "registered",
      isProduction: true,
      handleUpdate: (update) => telegraf.handleUpdate(update as Update),
    });
    const post = async (body: string) => {
      const headers = { "x-telegram-bot-api-secret-token": "registered" };
      return (await app.request(TELEGRAM_WEBHOOK_PATH, { method: "POST", headers, body })).status;
    };
    const stored = () => harness.core.db.query("SELECT count(*) AS n FROM inbox_events").get();

    expect(await post(JSON.stringify(direct({ text: "a".repeat(1024 * 1024) })))).toBe(413);
    expect(await post('{"update_id": 1, "message": {')).toBe(500);
    expect(stored()).toEqual({ n: 0 });

    expect(await post(JSON.stringify(direct({ text: "STOP" })))).toBe(200);
    expect(stored()).toEqual({ n: 1 });
  });
});
