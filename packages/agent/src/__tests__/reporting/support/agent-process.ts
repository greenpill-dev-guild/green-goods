import { type ChildProcess, spawn } from "node:child_process";
import { createServer as createTcpServer, type AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Telegram, type Telegraf } from "telegraf";
import type { Update } from "telegraf/types";
import {
  registerTelegramWebhookRoute,
  TELEGRAM_WEBHOOK_PATH,
} from "../../../api/routes/telegram-webhook";
import { createServer, startServer } from "../../../api/server";
import { createTelegramBot } from "../../../platforms/telegram";
import { createChatMenus } from "../../../platforms/telegram-commands";
import {
  createTelegramMediaFetcher,
  createTelegramReporting,
  createTelegramTransport,
} from "../../../platforms/telegram-reporting";
import { createReportingRuntime } from "../../../runtime/reporting";
import { createShutdownHandler } from "../../../runtime/shutdown";
import { logger } from "../../../services/logger";
import { INITIAL_CONTROLS } from "../../../services/reporting/controls";
import { textResponse } from "../../../types";
import { FixtureUploader } from "./browser";
import { FakeChain } from "./fake-chain";
import { FixtureCatalog, fixedGardens, TEST_KEYS } from "./fixtures";
import { TEST_BOT_REALM, TEST_BOT_TOKEN } from "./telegram-api";

/**
 * One synthetic Agent in a process of its own, for what reopening a database inside the test's
 * process cannot show: a real signal, a kill between two writes, and the next process recovering
 * the same files.
 *
 * It joins the production parts as `src/index.ts` does (webhook route, Telegraf bot, reporting
 * runtime, server and shutdown handler). The entry file itself cannot run here, because it always
 * talks to api.telegram.org. This one reaches only loopback, its keys, chain and catalog are
 * fixtures, and its files live in the directory the test gives it.
 */

/** Where the process kills itself, each inside or just before one durable write. */
const CRASH_CONTEXTS = {
  /** Inside the intake transaction, after the sender and chat rows and before the update's own. */
  storing_update: "inbox_events.payload:",
  /** Inside the turn's transaction, once what the turn decided is written and its reply is next. */
  committing_turn: "delivery_outbox.payload:",
  /** After the send is reserved and before anything leaves for Telegram. */
  sending_reply: null,
} as const;

interface AgentProcessOptions {
  /** Holds the SQLite file and media; it outlives the process. */
  dir: string;
  telegramUrl: string;
  crashAt?: keyof typeof CRASH_CONTEXTS;
  /** Runs its clock ahead, as if it had started that much later. */
  clockAheadMs?: number;
  workerIntervalMs?: number;
}

type Settings = AgentProcessOptions & { port: number };

const WEBHOOK_SECRET = "registered";
const OPS_TOKEN = "process-local-token";
const START_TIMEOUT_MS = 20_000;
const BOT_INFO = { id: 4242, is_bot: true, first_name: "Green Goods", username: "GreenGoodsBot" };

export class AgentProcess {
  readonly exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  private output = "";

  private constructor(
    private readonly child: ChildProcess,
    private readonly url: string
  ) {
    this.exited = new Promise((resolve) =>
      child.once("exit", (code, signal) => resolve({ code, signal }))
    );
    for (const stream of [child.stdout, child.stderr])
      stream?.on("data", (chunk: Buffer) => {
        this.output = (this.output + chunk.toString("utf8")).slice(-4_000);
      });
  }

  static async start(options: AgentProcessOptions): Promise<AgentProcess> {
    const port = await freePort();
    const settings: Settings = { ...options, port };
    const child = spawn(process.execPath, ["--no-env-file", fileURLToPath(import.meta.url)], {
      // Bun adds the env files of its working directory to `env` unless told not to. It is told
      // not to, and it runs where the only such files are ones a test wrote.
      cwd: options.dir,
      // Only what the process needs: nothing from the developer's own environment reaches it.
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NODE_ENV: "test",
        APP_ENV: "test",
        LOG_LEVEL: "info",
        AGENT_PROCESS_SETTINGS: JSON.stringify(settings),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const agent = new AgentProcess(child, `http://127.0.0.1:${port}`);
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (!(await agent.healthy())) {
      if (child.exitCode !== null || Date.now() > deadline) {
        agent.signal("SIGKILL");
        throw new Error(`The synthetic Agent did not start:\n${agent.output}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return agent;
  }

  get workerId(): string {
    return `agent-${this.child.pid}`;
  }

  signal(name: NodeJS.Signals): void {
    this.child.kill(name);
  }

  /** Delivers an update as Telegram does. Rejects when the connection ends without an answer. */
  async deliver(update: Update): Promise<number> {
    const response = await fetch(`${this.url}${TELEGRAM_WEBHOOK_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-telegram-bot-api-secret-token": WEBHOOK_SECRET,
      },
      body: JSON.stringify(update),
    });
    return response.status;
  }

  async get(path: string): Promise<{ status: number; body: unknown }> {
    const response = await fetch(`${this.url}${path}`, {
      headers: { authorization: `Bearer ${OPS_TOKEN}` },
    });
    return { status: response.status, body: await response.json() };
  }

  healthy(): Promise<boolean> {
    return this.get("/health").then(
      ({ status }) => status === 200,
      () => false
    );
  }
}

/** A loopback port nothing listens on; `startServer` cannot report one it picked itself. */
async function freePort(): Promise<number> {
  const probe = createTcpServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

async function runAgent(settings: Settings): Promise<void> {
  const { crashAt, dir, telegramUrl } = settings;
  const telegram = new Telegram(TEST_BOT_TOKEN, { apiRoot: telegramUrl });
  const transport = createTelegramTransport(telegram, createChatMenus(telegram));
  const chain = new FakeChain();
  const reporting = createReportingRuntime({
    config: {
      dbPath: join(dir, "reporting.db"),
      mediaDir: join(dir, "media"),
      keys: TEST_KEYS,
      browserOrigin: "https://greengoods.test",
      interpretation: { provider: "none" },
      openai: null,
      pinata: null,
      workerIntervalMs: settings.workerIntervalMs ?? 50,
    },
    chainId: 42161,
    chain,
    gardens: fixedGardens(undefined, chain),
    catalog: new FixtureCatalog(),
    interpreter: null,
    uploader: new FixtureUploader(),
    verifier: async () => false,
    transport: {
      ...transport,
      send(request) {
        if (crashAt === "sending_reply") process.kill(process.pid, "SIGKILL");
        return transport.send(request);
      },
    },
    mediaFetcher: createTelegramMediaFetcher(telegram, TEST_BOT_REALM),
    initialControls: { ...INITIAL_CONTROLS, model_processing: false },
  });
  const { core } = reporting;
  const { keyring } = core;
  const crashContext = crashAt ? CRASH_CONTEXTS[crashAt] : null;
  core.clock = { now: () => Date.now() + (settings.clockAheadMs ?? 0) };
  core.keyring = {
    ...keyring,
    seal(plaintext, context) {
      if (crashContext && context.startsWith(crashContext)) process.kill(process.pid, "SIGKILL");
      return keyring.seal(plaintext, context);
    },
  };
  reporting.start();

  const noReply = async () => textResponse("");
  const bot = createTelegramBot(
    { token: TEST_BOT_TOKEN, apiRoot: telegramUrl },
    noReply,
    noReply,
    createTelegramReporting(core, TEST_BOT_REALM)
  );
  bot.botInfo = BOT_INFO as Telegraf["botInfo"];
  const server = createServer({
    // The voice model never finishes loading, so nothing here may wait for it.
    isAIReady: () => false,
    botApiToken: OPS_TOKEN,
    telegramBot: bot,
    messaging: reporting.messaging,
  });
  registerTelegramWebhookRoute(server, {
    secret: WEBHOOK_SECRET,
    isProduction: true,
    handleUpdate: (update) => bot.handleUpdate(update as Update),
  });
  // Names only, so a failing test can never print a value from someone's environment.
  server.get("/environment", (context) =>
    context.json({ directory: process.cwd(), names: Object.keys(process.env) })
  );
  await startServer(server, { port: settings.port, host: "127.0.0.1" });

  const shutdown = createShutdownHandler({
    bot,
    botMode: "webhook",
    quiesce: [() => reporting.quiesce()],
    cleanupTasks: [() => reporting.stop()],
    exit: (code) => process.exit(code),
    logger,
    server,
  });
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
}

if (import.meta.main) {
  await runAgent(JSON.parse(process.env.AGENT_PROCESS_SETTINGS ?? "") as Settings);
}
