import { Database } from "bun:sqlite";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Update } from "telegraf/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_REPORTING_SETTINGS } from "../../services/reporting/runtime";
import { AgentProcess } from "./support/agent-process";
import { FakeTelegramApi } from "./support/telegram-api";

/**
 * The single writer as a real process: killed between two writes, or told to stop, with the next
 * process taking over the same files. The suites beside this one reopen the database inside one
 * process, which skips the signal, the cut connection and SQLite's own recovery.
 *
 * Everything is synthetic and on loopback. It says nothing about Fly's timing or its volumes.
 */
const STORY = "Today I planted twelve baobab seedlings by the fence";
const NOTICE = "Do you agree?";
const GARDEN_QUESTION = "Which garden is this report for?";
/** Longer than a send may stay reserved before the next process takes it for interrupted. */
const PAST_STALLED_SEND_MS = 5 * 60 * 1000 + 1_000;

let dir: string;
let api: FakeTelegramApi;
let agents: AgentProcess[];
let updateId: number;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "gg-agent-process-"));
  api = await new FakeTelegramApi().start();
  agents = [];
  updateId = 0;
});

afterEach(async () => {
  for (const agent of agents) agent.signal("SIGKILL");
  await Promise.all(agents.map((agent) => agent.exited));
  await api.stop();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

async function start(options: Partial<Parameters<typeof AgentProcess.start>[0]> = {}) {
  const agent = await AgentProcess.start({ dir, telegramUrl: api.url, ...options });
  agents.push(agent);
  return agent;
}

/** Stops the process as a deploy does and expects it to leave cleanly. */
async function stop(agent: AgentProcess): Promise<void> {
  agent.signal("SIGTERM");
  expect(await agent.exited).toEqual({ code: 0, signal: null });
}

const killed = { code: null, signal: "SIGKILL" };

/** Reads what a stopped process left, from a copy: the next process must recover the original. */
function left<T>(sql: string): T[] {
  const copy = mkdtempSync(join(tmpdir(), "gg-agent-process-copy-"));
  try {
    cpSync(dir, copy, { recursive: true });
    const db = new Database(join(copy, "reporting.db"));
    try {
      return db.query(sql).all() as T[];
    } finally {
      db.close();
    }
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

const count = (table: string) => left<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)[0]?.n;

function person(chat: number) {
  return { id: chat, is_bot: false, first_name: "Ada", language_code: "en" };
}

function says(chat: number, text: string): Update {
  updateId += 1;
  const message = {
    message_id: updateId,
    date: Math.floor(Date.now() / 1000),
    chat: { id: chat, type: "private", first_name: "Ada" },
    from: person(chat),
    text,
  };
  return { update_id: updateId, message } as unknown as Update;
}

type Keyboard = { inline_keyboard?: Array<Array<{ text: string; callback_data?: string }>> };

function presses(chat: number, label: string): Update {
  const data = api
    .messages()
    .flatMap((message) => (message.reply_markup as Keyboard | undefined)?.inline_keyboard ?? [])
    .flat()
    .filter((button) => button.text === label)
    .at(-1)?.callback_data;
  if (!data) throw new Error(`No button labelled ${label}`);
  updateId += 1;
  const message = { message_id: 1, date: 0, chat: { id: chat, type: "private" } };
  const query = { id: `press-${updateId}`, from: person(chat), chat_instance: "c", data, message };
  return { update_id: updateId, callback_query: query } as unknown as Update;
}

/** The messages this fake Telegram delivered to a chat that contain these words. */
const shown = (chat: number, words: string) =>
  api
    .messages()
    .filter((sent) => String(sent.chat_id) === String(chat) && String(sent.text).includes(words));

const untilShown = (chat: number, words: string, times = 1) =>
  vi.waitFor(() => expect(shown(chat, words)).toHaveLength(times), { timeout: 10_000 });

describe("the synthetic Agent's environment", { timeout: 40_000 }, () => {
  it("takes nothing from its parent or from an env file where it runs", async () => {
    // Made-up names and values, in the temporary directory; only names are ever read back.
    const files = [".env", ".env.test", ".env.test.local"];
    for (const [n, file] of files.entries())
      writeFileSync(join(dir, file), `GG_CANARY_${n}=synthetic\n`);
    vi.stubEnv("GG_CANARY_PARENT", "synthetic");
    const canaries = (names: string[]) =>
      names.filter((name) => name.startsWith("GG_CANARY_")).sort();

    // Left to itself, Bun adds all three files to the environment it is given.
    const printNames = "console.log(JSON.stringify(Object.keys(process.env)))";
    const unguarded = spawnSync(process.execPath, ["-e", printNames], {
      cwd: dir,
      env: { NODE_ENV: "test" },
      encoding: "utf8",
    });
    expect(canaries(JSON.parse(unguarded.stdout))).toEqual(files.map((_, n) => `GG_CANARY_${n}`));

    const agent = await start();
    const { body } = await agent.get("/environment");
    const { directory, names } = body as { directory: string; names: string[] };
    // It runs beside the files, so their absence is the spawn's doing.
    expect(directory).toBe(realpathSync(dir));
    expect(names).toContain("AGENT_PROCESS_SETTINGS");
    expect(canaries(names)).toEqual([]);
    await stop(agent);
  });
});

describe("the reporting Agent killed part way", { timeout: 40_000 }, () => {
  it("leaves nothing of an update it was still storing, and takes the redelivery once", async () => {
    const story = says(1, STORY);
    const first = await start({ crashAt: "storing_update" });
    // Telegram gets no acknowledgement, so it will deliver the update again.
    await expect(first.deliver(story)).rejects.toThrow();
    expect(await first.exited).toEqual(killed);
    expect([count("inbox_events"), count("channel_subjects"), count("conversations")]).toEqual([
      0, 0, 0,
    ]);

    const second = await start();
    expect(await second.deliver(story)).toBe(200);
    await untilShown(1, NOTICE);
    await stop(second);
    expect(count("inbox_events")).toBe(1);
  });

  it("keeps an acknowledged story until its sender consents, and reads it once", async () => {
    const story = says(1, STORY);
    // Its worker never gets a turn: all it does is acknowledge.
    const first = await start({ workerIntervalMs: 60_000 });
    expect(await first.deliver(story)).toBe(200);
    first.signal("SIGKILL");
    expect(await first.exited).toEqual(killed);
    expect(left("SELECT state FROM inbox_events")).toEqual([{ state: "quarantined" }]);

    const second = await start();
    expect(await second.deliver(story)).toBe(200);
    await untilShown(1, NOTICE);
    expect(shown(1, GARDEN_QUESTION)).toEqual([]);
    expect(await second.deliver(presses(1, "I agree"))).toBe(200);
    await untilShown(1, GARDEN_QUESTION);
    await stop(second);

    expect(left("SELECT state FROM inbox_events")).toEqual([
      { state: "consumed" },
      { state: "consumed" },
    ]);
    expect([count("work_drafts"), count("source_entries")]).toEqual([1, 1]);
    expect(shown(1, NOTICE)).toHaveLength(1);
  });

  it("drops a turn it was still committing, and the next process takes it over whole", async () => {
    const consenting = await start();
    await consenting.deliver(says(1, "START"));
    await untilShown(1, NOTICE);
    const agreed = presses(1, "I agree");
    const before = api.messages().length;
    await consenting.deliver(agreed);
    await vi.waitFor(() => expect(api.messages().length).toBeGreaterThan(before));
    await stop(consenting);

    const story = says(1, STORY);
    const first = await start({ crashAt: "committing_turn" });
    // The kill may beat the acknowledgement; the update is delivered again either way.
    await first.deliver(story).catch(() => undefined);
    expect(await first.exited).toEqual(killed);
    expect(left("SELECT state FROM inbox_events ORDER BY arrival_seq DESC LIMIT 1")).toEqual([
      { state: "pending" },
    ]);
    expect([count("work_drafts"), count("source_entries")]).toEqual([0, 0]);
    const lease = "SELECT holder, fence FROM conversation_leases";
    const [held] = left<{ holder: string | null; fence: number }>(lease);
    expect(held?.holder).toBe(first.workerId);

    const second = await start({
      clockAheadMs: DEFAULT_REPORTING_SETTINGS.conversationLeaseMs + 1_000,
    });
    expect(await second.deliver(story)).toBe(200);
    await untilShown(1, GARDEN_QUESTION);
    await stop(second);
    expect([count("work_drafts"), count("source_entries")]).toEqual([1, 1]);
    // One takeover, under a new fence: the dead process could no longer have written.
    expect(left(lease)).toEqual([{ holder: null, fence: (held?.fence ?? 0) + 1 }]);
  });

  /**
   * Telegram has no idempotency key to give, so the ledger's one reply can still be two messages
   * in the chat. The second row records that limit; it is not a goal.
   */
  it.each([
    { when: "before it left", crashAt: "sending_reply" as const, reached: 0, delivered: 1 },
    { when: "after Telegram took it", crashAt: undefined, reached: 1, delivered: 2 },
  ])("sends a reserved reply again when it died $when: $delivered in the chat, one in the ledger", async ({
    crashAt,
    reached,
    delivered,
  }) => {
    const first = await start({ crashAt });
    const taken = crashAt ? null : api.holdNext("sendMessage");
    await first.deliver(says(1, STORY)).catch(() => undefined);
    if (taken) {
      await taken;
      first.signal("SIGKILL");
    }
    expect(await first.exited).toEqual(killed);
    expect(shown(1, NOTICE)).toHaveLength(reached);
    expect(left("SELECT state, attempts FROM delivery_outbox")).toEqual([
      { state: "dispatching", attempts: 1 },
    ]);

    const second = await start({ clockAheadMs: PAST_STALLED_SEND_MS });
    await untilShown(1, NOTICE, delivered);
    await stop(second);
    const replies = left<{ id: string }>("SELECT id, state, attempts FROM delivery_outbox");
    expect(replies).toEqual([{ id: expect.any(String), state: "accepted", attempts: 2 }]);
    expect(left("SELECT state FROM delivery_attempts ORDER BY attempt_number")).toEqual([
      { state: "dispatching" },
      { state: "accepted" },
    ]);
    // Nothing Telegram receives names the ledger's row, so it cannot drop the repeat.
    expect(JSON.stringify(api.messages())).not.toContain(replies[0]?.id);
  });
});

describe("the reporting Agent told to stop", { timeout: 40_000 }, () => {
  it("finishes the send in hand, leaves the next one unclaimed and refuses new updates", async () => {
    // Two stories are stored before any worker runs, so one pass has both replies to send.
    const storing = await start({ workerIntervalMs: 60_000 });
    for (const chat of [1, 2]) expect(await storing.deliver(says(chat, STORY))).toBe(200);
    await stop(storing);

    const inHand = api.holdNext("sendMessage");
    const first = await start();
    const answer = await inHand;
    // Reporting is ready while the voice model is still loading.
    expect((await first.get("/ready")).status).toBe(503);
    expect((await first.get("/reporting/ops/health")).body).toMatchObject({ worker: "ready" });
    first.signal("SIGTERM");
    await vi.waitFor(async () => expect(await first.healthy()).toBe(false));
    const refused = says(3, STORY);
    await expect(first.deliver(refused)).rejects.toThrow();

    answer();
    expect(await first.exited).toEqual({ code: 0, signal: null });
    expect(count("inbox_events")).toBe(2);
    expect(left("SELECT state, attempts FROM delivery_outbox ORDER BY attempts")).toEqual([
      { state: "pending", attempts: 0 },
      { state: "accepted", attempts: 1 },
    ]);

    const second = await start();
    expect(await second.deliver(refused)).toBe(200);
    for (const chat of [1, 2, 3]) await untilShown(chat, NOTICE);
    await stop(second);
    expect(api.messages()).toHaveLength(3);
    expect(left("SELECT state, attempts FROM delivery_outbox")).toEqual(
      Array.from({ length: 3 }, () => ({ state: "accepted", attempts: 1 }))
    );
  });
});
