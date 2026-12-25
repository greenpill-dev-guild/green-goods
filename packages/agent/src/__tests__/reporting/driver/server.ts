/**
 * Loopback development driver for agent reporting.
 *
 * It composes the production reporting runtime (real SQLite, keyring, coordinator, worker, browser
 * ceremony routes and operator routes) with fixture ports: an in-memory chain that decodes real
 * EAS calldata, a fixture Action catalog, a recorded outbound transport and fixture wallets. It is
 * explicit test composition: it binds to 127.0.0.1 only, refuses production, and its synthetic
 * ingress and signing helpers exist nowhere in `createServer`. Nothing it shows is live proof of a
 * provider, wallet or chain.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildReportingProofMessage } from "@green-goods/shared/modules/agent-reporting";
import { Hono } from "hono";
import sharp from "sharp";
import { verifyMessage } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import * as z from "zod";
import { registerMessagingRoutes } from "../../../api/routes/messaging";
import { registerReportingOpsRoutes } from "../../../api/routes/reporting-ops";
import { createReportingRuntime, type ReportingRuntime } from "../../../runtime/reporting";
import { challengeById, proofFields } from "../../../services/reporting/browser-access";
import type { ReportingConfig } from "../../../services/reporting/config";
import { requestById } from "../../../services/reporting/continuations";
import type { ReportingClock } from "../../../services/reporting/runtime";
import { FixtureUploader } from "../support/browser";
import { FakeDelegatedSender } from "../support/delegated";
import { FakeChain } from "../support/fake-chain";
import {
  AIYELOJA,
  FixtureCatalog,
  fixedGardens,
  RecordingTransport,
  TAS,
} from "../support/fixtures";
import { FixtureMediaFetcher } from "../support/media";
import { mountSyntheticIngress } from "../support/synthetic";

/** Well-known development keys; they hold nothing and exist only for this driver and the tests. */
export const WALLETS = {
  ada: privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"),
  steward: privateKeyToAccount(
    "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6"
  ),
} as const;

export const DRIVER_API_TOKEN = "driver-local-token";

export interface Driver {
  url: string;
  /** Where its SQLite database and media live until it stops. */
  dataDir: string;
  runtime: ReportingRuntime;
  chain: FakeChain;
  uploader: FixtureUploader;
  transport: RecordingTransport;
  delegation: { sender: FakeDelegatedSender; permissionId: `0x${string}` } | null;
  restart(): Promise<void>;
  stop(): Promise<void>;
}

function key(): string {
  return randomBytes(32).toString("base64");
}

/**
 * `origin` is the browser origin the ceremony runs on. By default the driver serves its own API
 * under `/api/messaging`, as the Vercel proxy does; a local client dev server can instead proxy
 * `/api/messaging` here and pass its own origin.
 */
export async function startDriver(
  options: {
    port?: number;
    dataDir?: string;
    origin?: string;
    clock?: ReportingClock;
    delegation?: boolean;
  } = {}
): Promise<Driver> {
  if (process.env.NODE_ENV === "production" || process.env.APP_ENV === "production") {
    throw new Error("The reporting driver never runs in production");
  }
  let app: Hono | null = null;
  // Loopback only; port 0 picks a free port for tests.
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: options.port ?? 8787,
    fetch: (request) => (app ? app.fetch(request) : new Response("starting", { status: 503 })),
  });
  const origin = options.origin ?? `http://127.0.0.1:${server.port}`;
  // A directory the driver makes is the driver's to remove when it stops. A caller's is left alone.
  const ownsDataDir = options.dataDir === undefined;
  const dataDir = options.dataDir ?? mkdtempSync(join(tmpdir(), "gg-reporting-driver-"));
  const chain = new FakeChain();
  const transport = new RecordingTransport();
  const uploader = new FixtureUploader();
  const media = new Map<string, Uint8Array>();
  const delegation = options.delegation
    ? { sender: new FakeDelegatedSender(chain), permissionId: "0x7e57ab1e" as const }
    : null;
  if (delegation) chain.kernels.add(WALLETS.ada.address.toLowerCase());
  chain.grantRole(TAS.address, WALLETS.ada.address, { gardener: true });
  chain.grantRole(TAS.address, WALLETS.steward.address, { operator: true });

  const config: ReportingConfig = {
    dbPath: join(dataDir, "reporting.db"),
    mediaDir: join(dataDir, "media"),
    keys: `d1:${key()}`,
    browserOrigin: origin,
    interpretation: { provider: "none" },
    openai: null,
    pinata: null,
    workerIntervalMs: 250,
  };
  const openRuntime = () => {
    const runtime = createReportingRuntime({
      config,
      chainId: 42161,
      chain,
      gardens: fixedGardens([TAS, AIYELOJA], chain),
      catalog: new FixtureCatalog(),
      interpreter: null,
      uploader,
      verifier: async ({ address, message, signature }) =>
        verifyMessage({ address, message, signature }),
      transport,
      mediaFetcher: new FixtureMediaFetcher(media),
      ...(delegation && {
        delegationModules: [
          {
            moduleRef: "kernel-0.3.1-permission-v0.0.4",
            chainId: 42161,
            validatorAddress: "0x0000000000000000000000000000000000007a11",
            validatorCodeHash: `0x${"ab".repeat(32)}`,
          },
        ],
        delegation: {
          sender: delegation.sender,
          gasCap: 2_000_000,
          gasPerSubmission: 200_000,
          permissionIdFor: async () => delegation.permissionId,
        },
      }),
      initialControls: {
        intake: true,
        model_processing: false,
        dialogue_planner: false,
        documents: false,
        voice: false,
        publication: true,
        outbound_messages: true,
        channel_whatsapp: false,
        channel_telegram: false,
      },
      secureCookies: false,
      workerId: "driver",
    });
    // A controlled clock advances between explicit driver ticks.
    if (options.clock) runtime.core.clock = options.clock;
    return runtime;
  };
  let runtime = openRuntime();
  // Ada's passkey account has published before, so her next report offers the permission rather
  // than signing by itself as a first report does.
  if (delegation)
    runtime.core.db
      .query(
        `INSERT INTO work_records (chain_id, work_uid, garden_address, action_uid, attester, observed_at)
         VALUES ($chain, $uid, $garden, $action, $attester, $now)`
      )
      .run({
        chain: runtime.core.settings.chainId,
        uid: `0x${"ee".repeat(32)}`,
        garden: "0x00000000000000000000000000000000000000ee",
        action: `0x${"00".repeat(32)}`,
        attester: WALLETS.ada.address.toLowerCase(),
        now: runtime.core.clock.now(),
      });

  const messagingFor = (current: ReportingRuntime) => {
    const api = new Hono().basePath("/api");
    registerMessagingRoutes(api, current.messaging);
    return api;
  };
  let messaging = messagingFor(runtime);

  app = new Hono();
  mountSyntheticIngress(app, () => runtime.core);
  app.all("/api/messaging/*", (c) => messaging.fetch(c.req.raw));
  registerReportingOpsRoutes(app, { botApiToken: DRIVER_API_TOKEN }, () => runtime.core);

  app.get("/__driver/outbox", (c) => {
    const since = Number(c.req.query("since") ?? 0);
    return c.json(
      transport.sent.slice(since).map((sent, index) => ({
        index: since + index,
        chat: sent.externalChatId,
        text: sent.message.text,
        choices: sent.message.choices ?? [],
        link: sent.message.link ?? null,
        records: sent.message.records ?? [],
      }))
    );
  });

  app.put("/__driver/media/:id", async (c) => {
    media.set(c.req.param("id"), new Uint8Array(await c.req.arrayBuffer()));
    return c.json({ ok: true });
  });

  app.post("/__driver/media/:id/sample-photo", async (c) => {
    const photo = await sharp({
      create: { width: 320, height: 240, channels: 3, background: { r: 64, g: 145, b: 108 } },
    })
      .withExif({ IFD0: { Artist: "sample", Copyright: "fixture" } })
      .jpeg()
      .toBuffer();
    media.set(c.req.param("id"), new Uint8Array(photo));
    return c.json({ ok: true, bytes: photo.byteLength });
  });

  // Signs the exact proof message the Agent will rebuild for this challenge, as a wallet would.
  app.post("/__driver/wallets/:name/prove", async (c) => {
    const wallet = WALLETS[c.req.param("name") as keyof typeof WALLETS];
    const body = z
      .object({ challengeId: z.string() })
      .safeParse(await c.req.json().catch(() => null));
    if (!wallet || !body.success) return c.json({ error: "unknown wallet or challenge" }, 400);
    const core = runtime.core;
    const challenge = challengeById(core, body.data.challengeId);
    const request = challenge ? requestById(core, challenge.requestId) : null;
    if (!challenge || !request) return c.json({ error: "unknown challenge" }, 404);
    const fields = proofFields(core, request, challenge);
    const signature = await wallet.signMessage({
      message: buildReportingProofMessage(fields, wallet.address),
    });
    return c.json({ account: wallet.address, signature });
  });

  // Includes a wallet's EAS call in the fixture chain, as if the wallet had sent it.
  app.post("/__driver/chain/submit", async (c) => {
    const body = z
      .object({
        wallet: z.enum(["ada", "steward"]),
        to: z.string(),
        data: z.string().startsWith("0x"),
      })
      .safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "invalid submission" }, 400);
    const hash = chain.submit({
      attester: WALLETS[body.data.wallet].address,
      to: body.data.to,
      data: body.data.data as `0x${string}`,
    });
    return c.json({ transactionHash: hash });
  });

  app.post("/__driver/tick", async (c) => c.json(await runtime.tickOnce()));

  if (!options.clock) runtime.start();
  return {
    url: `http://127.0.0.1:${server.port}`,
    dataDir,
    get runtime() {
      return runtime;
    },
    chain,
    uploader,
    transport,
    delegation,
    async restart() {
      await runtime.stop();
      runtime = openRuntime();
      messaging = messagingFor(runtime);
      if (!options.clock) runtime.start();
    },
    async stop() {
      server.stop(true);
      await runtime.stop();
      if (ownsDataDir) rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

if (import.meta.main) {
  const port = Number(process.env.REPORTING_DRIVER_PORT ?? 8787);
  const driver = await startDriver({
    port,
    ...(process.env.REPORTING_DRIVER_ORIGIN ? { origin: process.env.REPORTING_DRIVER_ORIGIN } : {}),
  });
  console.log(`Reporting driver listening on ${driver.url} (fixture chain, recorded transport)`);
  console.log(`Operator token for /reporting/ops/*: Bearer ${DRIVER_API_TOKEN}`);
  // A terminal ends the driver with SIGINT; Playwright and process managers send SIGTERM. Either
  // way it stops once, so the directory it made does not outlive it.
  let stopping = false;
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      if (stopping) return;
      stopping = true;
      void driver.stop().then(
        () => process.exit(0),
        () => process.exit(1)
      );
    });
  }
}
