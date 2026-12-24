// Helpers for QA runs on a QA machine: the private settings both routes read, and the helpers for
// runs that attach to a dedicated, already-running QA browser profile over the Chrome DevTools
// Protocol (CDP), such as the installed-app smoke. The read-only production checks launch their own
// browser instead (qa-browser.ts). Profiles, identities and settings live outside the repository;
// this module only reads them.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { Kind, type OperationDefinitionNode, parse } from "graphql";

/** Private, per-machine QA profile settings. Garden ids and signer addresses never enter Git. */
export interface QaProfile {
  machine: string;
  /** How the QA browser was declared on this machine, for example "chrome" or "brave-beta". */
  browserChannel: string;
  /** Empty when the run launches its own browser (`needsCdp: false`). */
  cdpEndpoint: string;
  appOrigin: string;
  hubOrigin: string;
  gardenName?: string;
  gardenAddress?: string;
  /** The ADM-037 handoff for the chain configured in this private profile. */
  startingAssessment?: { uid: string; title: string };
  /** The chain the run's cases expect, such as 42161 for Arbitrum One. */
  chainId?: number;
  /** The signer address the run's cases expect, lower case. */
  signer?: string;
  /** Public addresses of the QA identities by role (steward, gardener, evaluator), lower case. */
  signers?: Record<string, string>;
  evidenceDir: string;
}

const DEFAULT_EVIDENCE_DIR = fileURLToPath(
  new URL("../../tmp/qa-session/local-profile", import.meta.url)
);

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

/** The debugging connection stays on the QA machine: refuse any endpoint that is not loopback. */
export function assertLoopbackEndpoint(endpoint: string): URL {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error(`CDP endpoint is not a URL: ${endpoint}`);
  }
  if (!["http:", "ws:"].includes(url.protocol) || !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error(
      `CDP endpoint must be http or ws on loopback, got ${url.protocol}//${url.host}`
    );
  }
  if (!url.port) throw new Error("CDP endpoint must name the QA profile's port");
  return url;
}

function expandHome(path: string): string {
  return path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}

/**
 * Reads the private profile file named by GREEN_GOODS_QA_CONFIG (when set) and applies the
 * environment overrides: GREEN_GOODS_PWA_CDP_ENDPOINT, GREEN_GOODS_QA_CHAIN_ID and
 * GREEN_GOODS_QA_SIGNER win over the file's endpoint, chainId and signer. A run that launches its
 * own browser passes `needsCdp: false` and needs no endpoint.
 */
export function loadQaProfile(
  env: NodeJS.ProcessEnv = process.env,
  { needsCdp = true }: { needsCdp?: boolean } = {}
): QaProfile {
  const file = env.GREEN_GOODS_QA_CONFIG;
  const fromFile = file
    ? (JSON.parse(readFileSync(expandHome(file), "utf8")) as Partial<QaProfile>)
    : {};
  const chainId = optionalChainId(env.GREEN_GOODS_QA_CHAIN_ID ?? fromFile.chainId);
  const startingAssessment =
    fromFile.startingAssessment &&
    chainId !== undefined &&
    chainId === optionalChainId(fromFile.chainId)
      ? fromFile.startingAssessment
      : undefined;
  const profile: QaProfile = {
    machine: fromFile.machine ?? hostname().replace(/\.local$/, ""),
    browserChannel: fromFile.browserChannel ?? "unknown",
    cdpEndpoint: env.GREEN_GOODS_PWA_CDP_ENDPOINT ?? fromFile.cdpEndpoint ?? "",
    // A settings file may spell an origin with a trailing slash or a path; compare origins only.
    appOrigin: new URL(fromFile.appOrigin ?? "https://greengoods.app").origin,
    hubOrigin: new URL(fromFile.hubOrigin ?? "https://hub.greengoods.app").origin,
    gardenName: fromFile.gardenName,
    gardenAddress: fromFile.gardenAddress?.toLowerCase(),
    startingAssessment,
    chainId,
    signer: (env.GREEN_GOODS_QA_SIGNER ?? fromFile.signer)?.toLowerCase(),
    signers: fromFile.signers
      ? Object.fromEntries(
          Object.entries(fromFile.signers).map(([role, address]) => [role, address.toLowerCase()])
        )
      : undefined,
    // Private evidence stays outside Git: the profile's folder, or the gitignored tmp/ by default.
    evidenceDir: resolve(
      expandHome(env.GREEN_GOODS_QA_EVIDENCE_DIR ?? fromFile.evidenceDir ?? DEFAULT_EVIDENCE_DIR)
    ),
  };
  if (needsCdp && !profile.cdpEndpoint) {
    throw new Error("Set GREEN_GOODS_PWA_CDP_ENDPOINT (or cdpEndpoint in GREEN_GOODS_QA_CONFIG)");
  }
  if (profile.cdpEndpoint) assertLoopbackEndpoint(profile.cdpEndpoint);
  for (const origin of [profile.appOrigin, profile.hubOrigin]) {
    if (new URL(origin).protocol !== "https:")
      throw new Error(`QA origins must be https: ${origin}`);
  }
  return profile;
}

function optionalChainId(value: string | number | undefined): number | undefined {
  if (value === undefined || value === "") return undefined;
  const chainId = Number(value);
  if (!Number.isSafeInteger(chainId) || chainId <= 0) {
    throw new Error(`The QA chain id must be a positive integer, got ${value}`);
  }
  return chainId;
}

export interface PageFacts {
  url: string;
  /** display-mode standalone or window-controls-overlay, read inside the page. */
  standalone: boolean;
}

export interface AppWindowChoice<T> {
  app: T;
  tabs: T[];
}

/**
 * Picks the installed app window among the profile's pages: the one page of the app's origin
 * whose display mode is standalone. Ordinary tabs of the same origin are returned separately, so
 * a run can prove it told them apart. Zero or several app windows is an error, never a guess.
 */
export function pickAppWindow<T>(
  pages: { page: T; facts: PageFacts }[],
  appOrigin: string
): AppWindowChoice<T> {
  const ours = pages.filter(({ facts }) => {
    try {
      return new URL(facts.url).origin === appOrigin;
    } catch {
      return false;
    }
  });
  const apps = ours.filter(({ facts }) => facts.standalone);
  if (apps.length === 0) {
    throw new Error(`No installed Green Goods window of ${appOrigin} is open in the QA profile`);
  }
  if (apps.length > 1) {
    throw new Error(`${apps.length} installed Green Goods windows are open; leave exactly one`);
  }
  return {
    app: apps[0].page,
    tabs: ours.filter(({ facts }) => !facts.standalone).map((p) => p.page),
  };
}

/**
 * Analytics and error reports are answered inside the browser, as Scout's lanes do. That includes
 * the wallet SDKs' usage reports, which the App and the Hub send while their wallet connectors
 * load: Coinbase's (cca-lite.coinbase.com) and WalletConnect's (pulse.walletconnect.org).
 *
 * Green Goods no longer reports to Sentry (PRD-1738), but a page under test still can: a deployed
 * build from before that change, or a wallet SDK with its own error reporting, as Openfort's has.
 * Such a report is an envelope the request guard cannot read as one JSON document, so it would
 * count as a write and fail the case. It is answered here instead.
 *
 * Cloudflare, which serves greengoods.app and its subdomains, adds its own page-speed beacon to the
 * pages it returns. The beacon posts to the page's own host at /cdn-cgi/rum, so only that exact path
 * on our hosts is answered here; every other request to those hosts still meets the guard.
 */
export const KEPT_LOCAL =
  /^https:\/\/(([a-z0-9-]+\.)*(posthog\.com|sentry\.io|cca-lite\.coinbase\.com|pulse\.walletconnect\.org)\/|([a-z0-9-]+\.)*greengoods\.app\/cdn-cgi\/rum(\?|$))/i;

/**
 * JSON-RPC methods that sign or send, lower case. The QA wallet refuses each of them; the request
 * guard counts them, and every other method outside READ_RPC_METHODS, as writes.
 */
export const SEND_METHODS = new Set([
  "eth_sendrawtransaction",
  "eth_sendtransaction",
  "eth_senduseroperation",
  "wallet_sendcalls",
  "eth_sign",
  "eth_signtransaction",
  "personal_sign",
  "eth_signtypeddata",
  "eth_signtypeddata_v3",
  "eth_signtypeddata_v4",
]);

/**
 * JSON-RPC methods a read-only run may send, lower case: chain reads, bundler status reads and the
 * passkey directory's lookups. Every other method counts as a write, so a signing or sending
 * method this list does not name fails closed instead of passing as a read.
 */
const READ_RPC_METHODS = new Set([
  "eth_accounts",
  "eth_blocknumber",
  "eth_call",
  "eth_chainid",
  "eth_createaccesslist",
  "eth_estimategas",
  "eth_feehistory",
  "eth_gasprice",
  "eth_getbalance",
  "eth_getblockbyhash",
  "eth_getblockbynumber",
  "eth_getblockreceipts",
  "eth_getcode",
  "eth_getfilterchanges",
  "eth_getfilterlogs",
  "eth_getlogs",
  "eth_getproof",
  "eth_getstorageat",
  "eth_gettransactionbyhash",
  "eth_gettransactioncount",
  "eth_gettransactionreceipt",
  "eth_maxpriorityfeepergas",
  "eth_syncing",
  "net_version",
  "web3_clientversion",
  "eth_supportedentrypoints",
  "eth_getuseroperationbyhash",
  "eth_getuseroperationreceipt",
  "pimlico_getuseroperationgasprice",
  "pimlico_getuseroperationstatus",
  "pks_getcredentials",
  "pks_getdisplaynames",
  "pks_startauthentication",
]);

/**
 * Why a GraphQL request would write, or null for a query. The selected operation decides: the one
 * `operationName` names, or the document's only operation. A document that does not parse, or
 * selects no single operation, counts as a write.
 */
function graphQLWriteReason(
  call: { query: string; operationName?: unknown },
  host: string
): string | null {
  let operations: OperationDefinitionNode[];
  try {
    operations = parse(call.query).definitions.filter(
      (definition): definition is OperationDefinitionNode =>
        definition.kind === Kind.OPERATION_DEFINITION
    );
  } catch {
    return `GraphQL document that does not parse, to ${host}`;
  }
  const selected =
    typeof call.operationName === "string" && call.operationName
      ? operations.find((operation) => operation.name?.value === call.operationName)
      : operations.length === 1
        ? operations[0]
        : undefined;
  if (!selected) return `GraphQL request without one selected operation, to ${host}`;
  return selected.operation === "query" ? null : `GraphQL ${selected.operation} to ${host}`;
}

export interface RequestFacts {
  method: string;
  url: string;
  postData?: string | null;
}

/**
 * Says why a request would write, or null when it only reads. Reads are GET, HEAD and OPTIONS,
 * JSON-RPC calls whose methods are all in READ_RPC_METHODS, and GraphQL requests whose selected
 * operation is a query. Everything else counts as a write, so an unknown POST fails a read-only
 * run instead of passing quietly.
 */
export function writeReason(request: RequestFacts): string | null {
  const method = request.method.toUpperCase();
  if (["GET", "HEAD", "OPTIONS"].includes(method)) return null;
  const host = new URL(request.url).host;
  if (method !== "POST") return `${method} ${host}`;
  let body: unknown;
  try {
    body = request.postData ? JSON.parse(request.postData) : undefined;
  } catch {
    return `POST ${host} (not JSON)`;
  }
  const calls = Array.isArray(body) ? body : [body];
  if (calls.length > 0 && calls.every((call) => typeof call === "object" && call !== null)) {
    const rpc = calls as {
      jsonrpc?: string;
      method?: string;
      query?: string;
      operationName?: unknown;
    }[];
    if (rpc.every((call) => typeof call.method === "string" && call.jsonrpc)) {
      const write = rpc.find((call) => !READ_RPC_METHODS.has(String(call.method).toLowerCase()));
      return write ? `JSON-RPC ${write.method} to ${host}` : null;
    }
    if (rpc.every((call) => typeof call.query === "string")) {
      for (const call of rpc) {
        const reason = graphQLWriteReason(call as { query: string; operationName?: unknown }, host);
        if (reason) return reason;
      }
      return null;
    }
  }
  return `POST ${host}`;
}

/**
 * The Hub's read of the emails a garden's stewards may see: a POST that returns real people's
 * addresses, and lets the service drop lapsed links as it answers. A run needs neither, so the
 * harness answers it with no emails and the request never leaves the browser.
 */
export function isMemberEmailRead(request: RequestFacts): boolean {
  return (
    request.method.toUpperCase() === "POST" &&
    request.url === "https://agent.greengoods.app/public/member-emails/read"
  );
}

/** "Aqua" for a logged-in desktop session, "Background" over SSH or launchd, else unknown. */
export function observeSessionType(): string {
  if (process.platform !== "darwin") return process.platform;
  try {
    return execFileSync("launchctl", ["managername"], { encoding: "utf8" }).trim() || "unknown";
  } catch {
    return "unknown";
  }
}

/** The browser application listening on the CDP port, read from the process table. */
export function observeBrowserApp(endpoint: string): string {
  const { port } = assertLoopbackEndpoint(endpoint);
  try {
    const pid = execFileSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], {
      encoding: "utf8",
    })
      .split("\n")
      .find(Boolean);
    if (!pid) return "unknown";
    const command = execFileSync("ps", ["-o", "comm=", "-p", pid], { encoding: "utf8" }).trim();
    const app = command.match(/\/([^/]+)\.app\//);
    return app ? app[1] : command.split("/").pop() || "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * The macOS app shim that the Dock, Launchpad or Finder starts for an installed web app. A
 * running shim with a recent start time is the observable trace of a Dock launch.
 */
export function observeAppShim(appName: string): { running: boolean; startedAt?: string } {
  if (process.platform !== "darwin") return { running: false };
  try {
    const rows = execFileSync("ps", ["-axo", "lstart=,command="], { encoding: "utf8" }).split("\n");
    const shim = rows.find((row) => row.includes(`/${appName}.app/Contents/MacOS/`));
    if (!shim) return { running: false };
    return { running: true, startedAt: new Date(shim.slice(0, 24)).toISOString() };
  } catch {
    return { running: false };
  }
}

const RELEASE = /green-goods-(client|admin)@([0-9a-f]{7,40})/;

/**
 * The release the page itself is running, read from its own entry script through the page. When a
 * service worker still serves a cached build, that build is what this reads, not the newest one.
 */
export async function readRunningRelease(page: Page): Promise<string> {
  try {
    const found = await page.evaluate(async (pattern) => {
      const src = document.querySelector('script[type="module"][src]')?.getAttribute("src");
      if (!src) return null;
      const text = await (await fetch(src)).text();
      return text.match(new RegExp(pattern))?.[0] ?? null;
    }, RELEASE.source);
    return found ?? "unknown";
  } catch {
    return "unknown";
  }
}

/** The release a deployment serves, read from its entry script (no browser, no analytics). */
export async function readDeployedRelease(origin: string): Promise<string> {
  try {
    const html = await (await fetch(origin, { redirect: "follow" })).text();
    const entry = html.match(/<script[^>]+type="module"[^>]+src="([^"]+\.js)"/)?.[1];
    if (!entry) return "unknown";
    const script = await (await fetch(new URL(entry, origin))).text();
    return script.match(RELEASE)?.[0] ?? "unknown";
  } catch {
    return "unknown";
  }
}

/** Writes one JSON receipt into the private evidence folder and returns its path. */
export function writeReceipt(dir: string, name: string, receipt: Record<string, unknown>): string {
  const path = join(dir, `${name}.json`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(receipt, null, 2)}\n`);
  return path;
}
