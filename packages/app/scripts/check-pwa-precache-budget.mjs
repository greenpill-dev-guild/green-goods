#!/usr/bin/env node
import { gzipSync } from "node:zlib";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { reexecUnderSystemNodeIfNeeded } from "../../../scripts/lib/dev-shared.js";

// Bun's injected node shim compresses differently. Keep one Node zlib measurement
// for ordinary builds and qualified preview builds, against the same byte ceilings.
reexecUnderSystemNodeIfNeeded({
  scriptPath: fileURLToPath(import.meta.url),
  sentinel: "GREEN_GOODS_PWA_BUDGET_NODE_REEXEC",
  cwd: process.cwd(),
});
if (process.versions.bun) {
  console.error("PWA build budgets require system Node for stable gzip measurements.");
  process.exit(1);
}

const KiB = 1024;
const MiB = 1024 * KiB;
const LIMITS = {
  precacheRaw: Number(process.env.PWA_PRECACHE_MAX_BYTES ?? 5 * MiB),
  precacheEntries: Number(process.env.PWA_PRECACHE_MAX_ENTRIES ?? 40),
  publicStartupGzip: Number(process.env.PWA_PUBLIC_STARTUP_GZIP_MAX ?? 450 * KiB),
  pwaStartupGzip: Number(process.env.PWA_INSTALLED_STARTUP_GZIP_MAX ?? 1.25 * MiB),
  // The installed entry alone, before any route. It holds the app's recovery screens, which are
  // what is shown when a route's code will not load, so it must not lean on the routes' code.
  pwaEntryGzip: Number(process.env.PWA_INSTALLED_ENTRY_GZIP_MAX ?? 450 * KiB),
  modulePreloads: Number(process.env.PWA_MODULE_PRELOAD_MAX ?? 16),
  majorRouteGzip: Number(process.env.PWA_MAJOR_ROUTE_GZIP_MAX ?? 500 * KiB),
  mediaRouteGzip: Number(process.env.PWA_MEDIA_ROUTE_GZIP_MAX ?? 850 * KiB),
  // The offline shell installs in three tiers: critical, the offline-ready set
  // an installed app fetches straight away, and a send-time tail. Keep the
  // combined ceiling close to the full signed-in app so moving an asset between
  // tiers cannot hide growth. Raised from 11 MiB in October 2026, when the
  // garden-scoped Home (bell, Start step, take-up) and the voucher screens
  // brought the signed-in app to that line; the gzip ceilings are unchanged.
  shellRaw: Number(process.env.PWA_SHELL_RAW_MAX ?? 11.5 * MiB),
  shellGzip: Number(process.env.PWA_SHELL_GZIP_MAX ?? 3.25 * MiB),
  shellPriorityGzip: Number(process.env.PWA_SHELL_PRIORITY_GZIP_MAX ?? 1.1 * MiB),
};

const FORBIDDEN_PUBLIC_MODULES = [
  "/providers/WalletProvider",
  "/routes/WalletRuntimeProviders",
  "/modules/auth/",
  "/hooks/auth/",
  "/providers/JobQueue",
  "/modules/job-queue/",
  "/config/query-persistence",
  "/config/default-chain",
  "/hooks/blockchain/",
];
// The website's frame is a lazy route, so the entry's closure does not hold it, yet no public
// page can draw until it and everything it imports have loaded. It answers to the same list.
const PUBLIC_SHELL_SOURCE = "src/routes/PublicShell.tsx";
// The reporting pages a chat link opens need sign-in and the wallet kit, so they answer to a
// shorter list: the work queue and the app's work, garden and action cards, which catch-all
// imports once brought them and which none of them uses.
const REPORTING_PAGE_SOURCES = [
  "src/views/Public/AgentReporting/index.tsx",
  "src/views/Public/AgentReporting/PermissionsPage.tsx",
];
const FORBIDDEN_REPORTING_MODULES = [
  "/providers/JobQueue",
  "/modules/job-queue/",
  "/components/Cards/Work/",
  "/components/Cards/WorkCard/",
  "/components/Cards/GardenCard/",
  "/components/Cards/ActionPicker",
  "/components/Cards/MediaCard",
];

// The installed app's startup path. The app opens at Home, behind the session gate: the runtime and
// its wallet providers load first, then the gate, then Home when signed in, or Login once the gate
// has sent a signed-out visitor there.
const PWA_RUNTIME_SOURCES = [
  "src/routes/Root.tsx",
  "src/routes/PwaRuntime.tsx",
  "src/routes/WalletRuntimeProviders.tsx",
  "src/routes/SessionGate.tsx",
];
const PWA_SIGNED_IN_SOURCES = ["src/routes/AppShell.tsx", "src/views/Home/index.tsx"];
const PWA_SIGNED_OUT_SOURCES = ["src/views/Login/index.tsx"];

// The voucher screens (PRD-1297) load with the promise page and the wallet's Vouchers tab. Their
// reads once rode in the installed startup bundle through the pooling read repository every
// startup hook builds, so a startup module that reaches them again fails the build, signed in or
// signed out.
const FORBIDDEN_INSTALLED_STARTUP_MODULES = [
  "/modules/commitment-pooling/service-access",
  "/modules/commitment-pooling/service-issuer",
  "/modules/commitment-pooling/data-voucher-service",
  "/modules/commitment-pooling/data-earned-voucher",
  "/views/Home/Garden/Commitment/Service",
  "/views/Home/Garden/Commitment/Voucher",
  "/views/Home/WalletSheet/VouchersTab",
  "/views/Home/WalletSheet/voucherWallet",
];

// The app shell and bottom app bar (PRD-1764) load behind the session gate, so signed-out
// startup never loads the bar, its offline chrome, or the work-queue providers.
const FORBIDDEN_SIGNED_OUT_STARTUP_MODULES = [
  "/routes/AppShell",
  "/components/Layout/AppBar",
  "/components/Communication/Offline/OfflineIndicator",
  "/components/Communication/Offline/InstallNudge",
  "/components/Communication/PwaBadgeCoordinator",
  "/providers/JobQueue",
  "/modules/job-queue/",
  "/providers/Work",
  "/hooks/work/useYourWorkCount",
];

// The shape of every lazy chunk's file name, set by `chunkFileNames` in
// vite.config.ts. Privacy filters match a site's own files by name (Brave's
// Aggressive blocking, uBlock Origin): EasyPrivacy's `/analytics-events-` rule
// blocks the chunk every auth-importing route loads, and the browser reports the
// failure against the route's chunk. The `-<hash>` suffix is also what lets the
// worker reuse an unchanged file (`isContentAddressed` in src/sw/shellAssets.ts).
// The config pins an 8-character hash so no module name can hide after `chunk-`;
// rolldown appends a numeric suffix to some names (`chunk-0Z0fNygk2.js`).
const OPAQUE_CHUNK_FILE = /^assets\/chunk-([A-Za-z0-9_-]{8}\d*)\.js$/;
// Nor may the hash spell the chunk's own name, which Vite's manifest records.
// Names under five characters are skipped: a random hash spells those by chance
// (`chunk-CfAB5leN2.js` holds the `en` chunk).
const MIN_CHECKED_NAME_LENGTH = 5;

function isOpaqueChunk({ file, name }) {
  const hash = OPAQUE_CHUNK_FILE.exec(file)?.[1];
  if (!hash) return false;
  if (typeof name !== "string" || name.length < MIN_CHECKED_NAME_LENGTH) return true;
  return !hash.toLowerCase().includes(name.toLowerCase());
}

const ROUTE_SOURCE_SUFFIXES = [
  "src/views/Public/Home.tsx",
  "src/views/Public/Gardens.tsx",
  "src/views/Public/GardenDetail.tsx",
  "src/views/Public/Cookies.tsx",
  "src/views/Public/Fund.tsx",
  "src/views/Public/Vaults.tsx",
  "src/views/Public/Impact.tsx",
  "src/views/Public/Actions.tsx",
  "src/views/Public/Glossary.tsx",
  "src/views/Login/index.tsx",
  "src/views/Garden/index.tsx",
  "src/views/Profile/index.tsx",
  "src/views/Home/index.tsx",
  "src/views/Home/Garden/index.tsx",
  "src/views/Home/Garden/Work.tsx",
  "src/views/Home/Garden/Compose.tsx",
  "src/views/Home/Garden/Commitment.tsx",
  "src/views/Home/Garden/Proof.tsx",
  "src/views/Home/Garden/Assessment.tsx",
];

const scriptDir = dirname(fileURLToPath(import.meta.url));
const distDir = process.env.PWA_DIST_DIR
  ? resolve(process.env.PWA_DIST_DIR)
  : resolve(scriptDir, "../dist");
const swPath = resolve(distDir, "sw.js");
const viteManifestPath = resolve(distDir, ".vite/manifest.json");
const buildGraphPath = resolve(distDir, ".vite/pwa-build-graph.json");
const shellManifestPath = resolve(distDir, "pwa-shell-assets.json");
const indexPath = resolve(distDir, "index.html");

function formatBytes(bytes) {
  return `${(bytes / MiB).toFixed(2)} MiB`;
}

function requireFile(path) {
  if (!existsSync(path)) throw new Error(`Required build artifact does not exist: ${path}`);
  return readFileSync(path, "utf8");
}

function readJson(path) {
  return JSON.parse(requireFile(path));
}

function fileSize(file, gzip = false) {
  const path = resolve(distDir, file.replace(/^\/+/, ""));
  if (!existsSync(path)) throw new Error(`Build asset ${file} does not exist in dist.`);
  return gzip ? gzipSync(readFileSync(path)).byteLength : statSync(path).size;
}

function collectManifestClosure(manifest, roots) {
  const visited = new Set();
  const files = new Set();
  const visit = (key) => {
    if (!key || visited.has(key)) return;
    visited.add(key);
    const entry = manifest[key];
    if (!entry) return;
    if (entry.file) files.add(entry.file);
    entry.css?.forEach((file) => files.add(file));
    entry.assets?.forEach((file) => files.add(file));
    entry.imports?.forEach(visit);
  };
  roots.forEach(visit);
  return { keys: visited, files };
}

function findManifestKey(manifest, sourceSuffix) {
  return Object.keys(manifest).find((key) =>
    String(manifest[key].src ?? key).endsWith(sourceSuffix)
  );
}

function collectChunkClosure(graph, rootFiles) {
  const visited = new Set();
  const visit = (file) => {
    if (!file || visited.has(file)) return;
    visited.add(file);
    graph.chunks[file]?.imports?.forEach(visit);
  };
  rootFiles.forEach(visit);
  return visited;
}

const failures = [];
try {
  const swSource = requireFile(swPath);
  // The worker bundle inlines the precache manifest as objects carrying both a
  // revision and a url; other url literals in the worker's own code are not entries.
  const manifestEntry =
    /\{\s*(?:"?revision"?:\s*(?:"[^"]*"|null)\s*,\s*"?url"?:\s*"([^"]+)"|"?url"?:\s*"([^"]+)"\s*,\s*"?revision"?:\s*(?:"[^"]*"|null))\s*\}/g;
  const precacheUrls = [
    ...new Set(
      [...swSource.matchAll(manifestEntry)].map((match) =>
        (match[1] ?? match[2]).split("?")[0].replace(/^\/+/, "")
      )
    ),
  ].filter((url) => url && !/^https?:\/\//.test(url));
  const precacheRaw = precacheUrls.reduce((sum, url) => sum + fileSize(url), 0);
  if (precacheUrls.length > LIMITS.precacheEntries) {
    failures.push(`precache entry count ${precacheUrls.length} exceeds ${LIMITS.precacheEntries}`);
  }
  if (precacheRaw > LIMITS.precacheRaw) {
    failures.push(`precache raw ${formatBytes(precacheRaw)} exceeds ${formatBytes(LIMITS.precacheRaw)}`);
  }

  const manifest = readJson(viteManifestPath);
  const graph = readJson(buildGraphPath);
  const lazyChunks = Object.values(manifest).filter(
    (entry) => !entry.isEntry && String(entry.file ?? "").endsWith(".js")
  );
  const lazyChunkFiles = [...new Set(lazyChunks.map((entry) => entry.file))];
  const namedChunks = [
    ...new Set(lazyChunks.filter((entry) => !isOpaqueChunk(entry)).map((entry) => entry.file)),
  ].sort();
  if (namedChunks.length) {
    const shown = namedChunks.slice(0, 20);
    const more = namedChunks.length - shown.length;
    failures.push(
      `lazy chunk file names must be opaque (assets/chunk-<hash>.js):\n  ${shown.join("\n  ")}${
        more > 0 ? `\n  …and ${more} more` : ""
      }`
    );
  }
  const mainKey =
    findManifestKey(manifest, "src/main.tsx") ??
    Object.keys(manifest).find((key) => manifest[key].isEntry);
  const publicKey = findManifestKey(manifest, "src/bootstrapPublic.tsx");
  const pwaKey = findManifestKey(manifest, "src/bootstrapPwa.tsx");
  if (!mainKey || !publicKey || !pwaKey) throw new Error("Bootstrap entries are missing from Vite manifest");
  // A frame that has moved must not leave its check passing on nothing.
  const publicShellKey = findManifestKey(manifest, PUBLIC_SHELL_SOURCE);
  if (!publicShellKey) {
    throw new Error(`The website frame (${PUBLIC_SHELL_SOURCE}) is missing from Vite manifest`);
  }
  // Nor must a reporting page that has moved.
  const reportingPageKeys = REPORTING_PAGE_SOURCES.map((source) => {
    const key = findManifestKey(manifest, source);
    if (!key) throw new Error(`The reporting page (${source}) is missing from Vite manifest`);
    return { source, key };
  });

  const publicClosure = collectManifestClosure(manifest, [mainKey, publicKey]);
  const publicGzip = [...publicClosure.files].reduce((sum, file) => sum + fileSize(file, true), 0);
  if (publicGzip > LIMITS.publicStartupGzip) {
    failures.push(
      `public startup gzip ${formatBytes(publicGzip)} exceeds ${formatBytes(LIMITS.publicStartupGzip)}`
    );
  }

  const pwaEntry = collectManifestClosure(manifest, [mainKey, pwaKey]);
  const pwaEntryGzip = [...pwaEntry.files].reduce((sum, file) => sum + fileSize(file, true), 0);
  if (pwaEntryGzip > LIMITS.pwaEntryGzip) {
    failures.push(
      `installed entry gzip ${formatBytes(pwaEntryGzip)} exceeds ${formatBytes(LIMITS.pwaEntryGzip)}`
    );
  }

  // A startup module that has moved must fail the check, not drop out of the measurement: the
  // session gate's chunk went unmeasured for weeks under the name of a file that no longer existed.
  const startupKey = (source) => {
    const key = findManifestKey(manifest, source);
    if (!key) throw new Error(`The installed app's startup module (${source}) is missing from Vite manifest`);
    return key;
  };
  const runtimeRoots = [mainKey, pwaKey, ...PWA_RUNTIME_SOURCES.map(startupKey)];
  const signedInRoots = [...runtimeRoots, ...PWA_SIGNED_IN_SOURCES.map(startupKey)];
  const signedOutRoots = [...runtimeRoots, ...PWA_SIGNED_OUT_SOURCES.map(startupKey)];
  const signedIn = collectManifestClosure(manifest, signedInRoots);
  const signedOut = collectManifestClosure(manifest, signedOutRoots);
  const signedInGzip = [...signedIn.files].reduce((sum, file) => sum + fileSize(file, true), 0);
  const signedOutGzip = [...signedOut.files].reduce((sum, file) => sum + fileSize(file, true), 0);
  const pwaStartupGzip = Math.max(signedInGzip, signedOutGzip);
  if (pwaStartupGzip > LIMITS.pwaStartupGzip) {
    failures.push(
      `installed startup gzip ${formatBytes(pwaStartupGzip)} exceeds ${formatBytes(LIMITS.pwaStartupGzip)}`
    );
  }

  const modulePreloads = (requireFile(indexPath).match(/rel=["']modulepreload["']/g) ?? []).length;
  if (modulePreloads > LIMITS.modulePreloads) {
    failures.push(`HTML module preloads ${modulePreloads} exceeds ${LIMITS.modulePreloads}`);
  }

  const routeFailures = [];
  for (const [key, entry] of Object.entries(manifest)) {
    const source = String(entry.src ?? key);
    if (
      !entry.isDynamicEntry ||
      !ROUTE_SOURCE_SUFFIXES.some((sourceSuffix) => source.endsWith(sourceSuffix))
    ) {
      continue;
    }
    const baseFiles = source.includes("src/views/Public/") ? publicClosure.files : signedIn.files;
    const route = collectManifestClosure(manifest, [key]);
    const incrementalFiles = [...route.files].filter((file) => !baseFiles.has(file));
    const gzip = incrementalFiles.reduce((sum, file) => sum + fileSize(file, true), 0);
    const mediaException =
      /\/(Proof|Media)(\/|\.)/.test(source) || source.endsWith("src/views/Garden/index.tsx");
    const limit = mediaException ? LIMITS.mediaRouteGzip : LIMITS.majorRouteGzip;
    if (gzip > limit) routeFailures.push(`${source}: ${formatBytes(gzip)} > ${formatBytes(limit)}`);
  }
  if (routeFailures.length) failures.push(`route budgets exceeded\n  ${routeFailures.join("\n  ")}`);

  const shell = readJson(shellManifestPath);
  const TIERS = ["criticalAssets", "priorityAssets", "tailAssets"];
  if (shell.version !== 3 || !Array.isArray(shell.assets) || TIERS.some((t) => !Array.isArray(shell[t]))) {
    throw new Error("Offline shell manifest must use the version 3 critical/priority/tail shape.");
  }
  const shellAssets = new Set(shell.assets);
  const tierSets = TIERS.map((tier) => new Set(shell[tier]));
  if (
    shellAssets.size !== shell.assets.length ||
    TIERS.some((tier, index) => tierSets[index].size !== shell[tier].length)
  ) {
    throw new Error("Offline shell manifest contains duplicate assets.");
  }
  const tieredTotal = tierSets.reduce((sum, tier) => sum + tier.size, 0);
  if (
    shellAssets.size !== tieredTotal ||
    [...shellAssets].some((asset) => !tierSets.some((tier) => tier.has(asset)))
  ) {
    throw new Error(
      "Offline shell critical, priority and tail assets must be a disjoint complete partition."
    );
  }
  const tierBytes = (tier, gzip = false) =>
    shell[tier].reduce((sum, file) => sum + fileSize(file, gzip), 0);
  const shellRaw = shell.assets.reduce((sum, file) => sum + fileSize(file), 0);
  const shellGzip = shell.assets.reduce((sum, file) => sum + fileSize(file, true), 0);
  const criticalRaw = tierBytes("criticalAssets");
  const criticalGzip = tierBytes("criticalAssets", true);
  const priorityRaw = tierBytes("priorityAssets");
  const priorityGzip = tierBytes("priorityAssets", true);
  const tailRaw = tierBytes("tailAssets");
  const tailGzip = tierBytes("tailAssets", true);
  // The offline-ready tier is what an installed app fetches straight away, so
  // it is budgeted on its own: growth here is felt right after install.
  if (priorityGzip > LIMITS.shellPriorityGzip) {
    failures.push(
      `offline-ready tier gzip ${formatBytes(priorityGzip)} exceeds ${formatBytes(LIMITS.shellPriorityGzip)}`
    );
  }
  if (shellRaw > LIMITS.shellRaw) {
    failures.push(`offline shell raw ${formatBytes(shellRaw)} exceeds ${formatBytes(LIMITS.shellRaw)}`);
  }
  if (shellGzip > LIMITS.shellGzip) {
    failures.push(`offline shell gzip ${formatBytes(shellGzip)} exceeds ${formatBytes(LIMITS.shellGzip)}`);
  }

  const forbiddenUnder = (files, patterns = FORBIDDEN_PUBLIC_MODULES) => {
    const found = new Set();
    for (const file of collectChunkClosure(graph, files)) {
      for (const moduleId of graph.chunks[file]?.modules ?? []) {
        if (patterns.some((pattern) => moduleId.includes(pattern))) {
          found.add(moduleId);
        }
      }
    }
    return [...found].sort();
  };
  const forbidden = forbiddenUnder(publicClosure.files);
  if (forbidden.length) {
    failures.push(`forbidden public dependencies:\n  ${forbidden.join("\n  ")}`);
  }
  // Attestation encoding uses SchemaEncoder, not the SDK's contract clients or factories.
  // Guard the import graph as well as its size: local builds without source-map instrumentation
  // can fit the byte ceiling while retaining the entire unused contract SDK.
  const unusedEasModules = new Set();
  const offlineChunks = collectChunkClosure(
    graph,
    shell.assets.map((asset) => asset.replace(/^\/+/, ""))
  );
  for (const file of offlineChunks) {
    for (const moduleId of graph.chunks[file]?.modules ?? []) {
      if (
        moduleId.includes("@ethereum-attestation-service/eas-contracts/") ||
        (moduleId.includes("@ethereum-attestation-service/eas-sdk/") &&
          !/\/dist\/lib\.(?:esm|commonjs)\/(?:index|schema-encoder|utils)\.js$/.test(moduleId))
      ) {
        unusedEasModules.add(moduleId);
      }
    }
  }
  if (unusedEasModules.size) {
    failures.push(
      `unused EAS SDK code in the offline shell:\n  ${[...unusedEasModules].sort().join("\n  ")}`
    );
  }
  // One catch-all import under the frame once brought sign-in, the work queue and the wallet
  // kit to every public page, and the entry's check above could not see it.
  const publicShell = collectManifestClosure(manifest, [publicShellKey]);
  const forbiddenUnderShell = forbiddenUnder(publicShell.files);
  if (forbiddenUnderShell.length) {
    failures.push(
      `forbidden public dependencies under the website frame (${PUBLIC_SHELL_SOURCE}):\n  ${forbiddenUnderShell.join("\n  ")}`
    );
  }
  const voucherCodeAtStartup = forbiddenUnder(
    [...signedIn.files, ...signedOut.files],
    FORBIDDEN_INSTALLED_STARTUP_MODULES
  );
  if (voucherCodeAtStartup.length) {
    failures.push(
      `voucher code in the installed startup bundle:\n  ${voucherCodeAtStartup.join("\n  ")}`
    );
  }
  const appBarInSignedOutStartup = forbiddenUnder(
    signedOut.files,
    FORBIDDEN_SIGNED_OUT_STARTUP_MODULES
  );
  if (appBarInSignedOutStartup.length) {
    failures.push(
      `app bar code in the signed-out startup bundle:\n  ${appBarInSignedOutStartup.join("\n  ")}`
    );
  }
  for (const { source, key } of reportingPageKeys) {
    const page = collectManifestClosure(manifest, [key]);
    const forbiddenUnderPage = forbiddenUnder(page.files, FORBIDDEN_REPORTING_MODULES);
    if (forbiddenUnderPage.length) {
      failures.push(
        `forbidden dependencies under the reporting page (${source}):\n  ${forbiddenUnderPage.join("\n  ")}`
      );
    }
  }

  if (failures.length) {
    console.error(`PWA build budget check failed:\n- ${failures.join("\n- ")}`);
    process.exit(1);
  }

  console.log(
    [
      `PWA budgets OK: ${precacheUrls.length} precache entries (${formatBytes(precacheRaw)} raw)`,
      `public startup ${formatBytes(publicGzip)} gzip`,
      `installed entry ${formatBytes(pwaEntryGzip)} gzip`,
      `installed startup ${formatBytes(pwaStartupGzip)} gzip`,
      `Home ${signedInGzip} bytes gzip, Login ${signedOutGzip} bytes gzip`,
      `${modulePreloads} module preloads`,
      `${lazyChunkFiles.length} opaque lazy chunks`,
      `offline shell ${formatBytes(shellRaw)} raw / ${formatBytes(shellGzip)} gzip`,
      `critical ${shell.criticalAssets.length} assets (${formatBytes(criticalRaw)} raw / ${formatBytes(criticalGzip)} gzip)`,
      `offline-ready ${shell.priorityAssets.length} assets (${formatBytes(priorityRaw)} raw / ${formatBytes(priorityGzip)} gzip)`,
      `tail ${shell.tailAssets.length} assets (${formatBytes(tailRaw)} raw / ${formatBytes(tailGzip)} gzip)`,
    ].join("; ")
  );
} catch (error) {
  console.error(`PWA build budget check failed: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
