#!/usr/bin/env node

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createConnection } from "node:net";
import { availableParallelism, cpus, loadavg } from "node:os";
import { delimiter, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  SUBMODULE_RECOVERY_COMMAND,
  clearRepositoryLocalGitVariables,
  findInheritedFixtureIdentity,
  findSharedGitSettingChanges,
  inspectPinnedSubmodules,
  readPinnedMiseTools,
  readPinnedNodeVersion,
  readSharedGitSettings,
  reexecUnderCompatibleNodeIfNeeded,
  reexecUnderSystemNodeIfNeeded,
  withPinnedToolchainEnv,
} from "../lib/dev-shared.js";
import {
  acquireTestLease,
  LOCAL_GATE_VARIABLE,
  resolveLeaseRoot,
  runsInContinuousIntegration,
  TEST_LEASE_TIMEOUT_EXIT_CODE,
  TestLeaseTimeoutError,
} from "./test-lease.mjs";
import {
  buildReceiptInputs,
  inspectPlaywrightChromium,
  fingerprintReceiptInputs,
  isAdvisoryManualCheck,
  resolveGitInputs,
  loadPolicy,
  selectValidation,
  summarizeBudget,
} from "../quality/select-validation.mjs";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(scriptDirectory, "../..");
const defaultReceiptPath = resolve(projectRoot, ".cache/validation/passing-receipts.json");

const ABI_EXPORT_SOURCES = {
  "ActionRegistry.json": "Action.sol/ActionRegistry.json",
  "GardenAccount.json": "Garden.sol/GardenAccount.json",
  "GardenToken.json": "Garden.sol/GardenToken.json",
  "GreenGoodsENS.json": "ENS.sol/GreenGoodsENS.json",
  "IHats.json": "IHats.sol/IHats.json",
  "MockEAS.json": "EAS.sol/MockEAS.json",
};

const colors = {
  reset: "\x1b[0m",
  red: "\x1b[0;31m",
  green: "\x1b[0;32m",
  yellow: "\x1b[1;33m",
  blue: "\x1b[0;34m",
};

const ciEnv = {
  CI: "true",
  ENCRYPTION_SECRET: "test-secret-for-ci-encryption-32chars",
  TELEGRAM_BOT_TOKEN: "test-bot-token",
  VITE_RPC_URL_11155111: "http://localhost:3009",
  VITE_USE_HASH_ROUTER: "false",
  VITE_CHAIN_ID: "11155111",
  VITE_WALLETCONNECT_PROJECT_ID: "test",
  VITE_PIMLICO_API_KEY: "test",
  VITE_ENVIO_INDEXER_URL: "http://localhost:3006/v1/graphql",
};

export function parseArguments(argv) {
  const options = {
    intent: "ship",
    checkpointScope: "workspace",
    changedPaths: [],
    testPaths: {},
    checkIds: [],
    onlyChecks: [],
    capabilities: {},
    attestations: {},
    skipContracts: false,
    skipIndexer: false,
    skipBuild: false,
    skipDocs: false,
    skipLighthouse: false,
    onlyLint: false,
    generateIndexer: false,
    lighthouse: false,
    failFast: true,
    planJson: false,
    cancelled: false,
    reusePassingReceipts: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => {
      const value = argv[++index];
      if (!value || value.startsWith("--")) throw new Error(`${arg} requires a value`);
      return value;
    };

    switch (arg) {
      case "--skip-contracts":
        options.skipContracts = true;
        break;
      case "--skip-indexer":
        options.skipIndexer = true;
        break;
      case "--skip-build":
        options.skipBuild = true;
        break;
      case "--skip-docs":
        options.skipDocs = true;
        break;
      case "--skip-lighthouse":
        options.skipLighthouse = true;
        break;
      case "--only-lint":
        options.onlyLint = true;
        options.intent = "diagnose";
        options.checkIds.push("format", "lint");
        break;
      case "--quick":
        options.intent = "checkpoint";
        break;
      case "--generate-indexer":
        options.generateIndexer = true;
        break;
      case "--lighthouse":
        options.lighthouse = true;
        options.checkIds.push("lighthouse-app", "lighthouse-hub");
        break;
      case "--no-fail-fast":
        options.failFast = false;
        break;
      case "--plan":
        options.planOnly = true;
        break;
      case "--list":
        options.list = true;
        break;
      case "--json":
        options.json = true;
        break;
      case "--only": {
        const id = next();
        options.onlyChecks.push(id);
        options.checkIds.push(id);
        break;
      }
      case "--":
        break;
      case "--plan-json":
        options.planJson = true;
        break;
      case "--cancelled":
        options.cancelled = true;
        break;
      case "--reuse-passing-receipts":
        options.reusePassingReceipts = true;
        break;
      case "--intent":
        options.intent = next();
        break;
      case "--checkpoint-scope":
        options.checkpointScope = next();
        break;
      case "--base":
        options.base = next();
        break;
      case "--head":
        options.head = next();
        break;
      case "--changed":
        options.changedPaths.push(...next().split(",").filter(Boolean));
        break;
      case "--risk":
        options.risk = next();
        break;
      case "--test-path": {
        const value = next();
        const separator = value.indexOf(":");
        if (separator < 1) throw new Error("--test-path must use surface:path");
        const surface = value.slice(0, separator);
        (options.testPaths[surface] ??= []).push(value.slice(separator + 1));
        break;
      }
      case "--check":
        options.checkIds.push(next());
        break;
      case "--capability": {
        const [name, value] = next().split("=", 2);
        if (!name || !["true", "false"].includes(value)) {
          throw new Error("--capability must use name=true or name=false");
        }
        options.capabilities[name] = value === "true";
        break;
      }
      case "--attest": {
        const value = next();
        const separator = value.indexOf("=");
        if (separator < 1 || separator === value.length - 1) {
          throw new Error("--attest must use check-id=evidence");
        }
        options.attestations[value.slice(0, separator)] = value.slice(separator + 1);
        break;
      }
      case "--help":
      case "-h":
        options.help = true;
        break;
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (options.onlyChecks.length && !argv.includes("--intent")) options.intent = "diagnose";
  if (options.json && !options.planOnly && !options.planJson && !options.list) {
    throw new Error("--json requires --plan or --list");
  }
  if (options.list && (options.checkIds.length || options.planOnly || options.planJson)) {
    throw new Error("--list cannot be combined with check selection or --plan");
  }
  if (
    options.intent === "checkpoint" &&
    options.checkpointScope === "lane" &&
    options.changedPaths.length === 0 &&
    !options.cancelled
  ) {
    throw new Error("Lane checkpoint requires --changed");
  }
  return options;
}

function showHelp() {
  console.log(`Usage: bun run check -- [options]

Selector options:
  --intent <intent>       diagnose|qa|review|checkpoint|readiness|push|ship|merge|release
  --checkpoint-scope <s>  lane|workspace; lane requires explicit --changed paths
  --base <revision>       Base revision (default: origin/develop)
  --head <revision>       Head revision (default: HEAD)
  --changed <paths>       Comma-separated changed paths; repeatable
  --risk <risk>           routine|sensitive|critical
  --test-path <pkg:path>  Direct behavior proof for push, e.g. shared:src/utils/date.test.ts
  --check <check-id>      Add an explicit acceptance check; repeatable
  --only <check-id>       Select checks plus mandatory checks; repeatable
  --plan                 Show the plan without executing checks
  --list                 List stable checks without probing services
  --json                 JSON output for --plan or --list
  --capability k=true     Declare an environment capability; repeatable
  --attest <id>=<text>    Record manual proof for an advisory check; only release requires it,
                          e.g. --attest browser-proof="authenticated Brave, steward session, 2026-09-22: sheet renders"
  --plan-json             Print the exact plan as JSON without running it
  --cancelled             Emit a terminal cancelled plan
  --reuse-passing-receipts Reuse exact-fingerprint passes from .cache/validation

Execution options:
  --quick                 Change-aware cross-package checkpoint
  --only-lint             Run only explicitly requested format and lint evidence
  --no-fail-fast          Continue independent checks after a failure
  --lighthouse            Add advisory Lighthouse checks

Compatibility filters (mandatory critical checks ignore these flags):
  --skip-contracts        Skip non-mandatory contract checks
  --skip-indexer          Skip non-mandatory indexer checks
  --skip-build            Skip non-mandatory build checks
  --skip-docs             Skip non-mandatory docs checks
  --skip-lighthouse       Skip Lighthouse checks
  --generate-indexer      Retained compatibility flag; package commands own codegen
  --help, -h              Show this help`);
}

async function commandExists(command) {
  return new Promise((resolvePromise) => {
    const check = process.platform === "win32" ? `where ${command}` : `command -v ${command}`;
    const child = spawn(check, { shell: true, stdio: "ignore" });
    child.once("close", (code) => resolvePromise(code === 0));
    child.once("error", () => resolvePromise(false));
  });
}

async function commandOutput(command) {
  return new Promise((resolvePromise) => {
    const child = spawn(`${command} --version`, { shell: true, stdio: ["ignore", "pipe", "ignore"] });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    child.once("close", (code) => resolvePromise(code === 0 ? output.trim() : null));
    child.once("error", () => resolvePromise(null));
  });
}

function portAvailable({ host, port, timeoutMs = 250 }) {
  return new Promise((resolvePromise) => {
    let settled = false;
    const finish = (available) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolvePromise(available);
    };
    const socket = createConnection({ host, port });
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

export async function arbitrumForkAvailable({
  rpcUrl = process.env.ARBITRUM_RPC_URL,
  probe = portAvailable,
} = {}) {
  if (typeof rpcUrl === "string" && rpcUrl.trim() !== "") return true;
  return probe({ host: "127.0.0.1", port: 3009 });
}

// An attestation is a person's claim, so nothing here can prove it true. What it can do is
// insist the claim says which engine and session produced the proof, when, and what was seen,
// so a release cannot be cleared with a placeholder like "none".
const ATTESTATION_MIN_OBSERVATION = 12;

export function validateAttestation(check, evidence) {
  const problems = [];
  const text = typeof evidence === "string" ? evidence.trim() : "";
  if (!text) return { ok: false, problems: ["no evidence was supplied"] };

  const engines = check.attestation?.engines ?? [];
  const matched = engines.find((engine) => text.toLowerCase().includes(engine.toLowerCase()));
  if (engines.length > 0 && !matched) {
    problems.push(`must name the rendered engine and session (${engines.join(", ")})`);
  }

  const date = text.match(/\b20\d{2}-\d{2}-\d{2}\b/);
  if (!date) problems.push("must carry the observation date as YYYY-MM-DD");

  const observation = text
    .replace(matched ?? "", "")
    .replace(date?.[0] ?? "", "")
    .replace(/[\s,;:.\-]+/g, " ")
    .trim();
  if (observation.length < ATTESTATION_MIN_OBSERVATION) {
    problems.push("must say what was observed, not only the engine and date");
  }

  return { ok: problems.length === 0, problems };
}

export function capabilityRecoveryHint(capability, contractSubmoduleState) {
  if (capability === "manual-attestation-required") {
    return 'Record the rendered proof, then rerun with --attest <check-id>="<engine, session, date, what was observed>".';
  }
  if (capability === "manual-attestation-invalid") {
    return 'The supplied --attest text is not usable evidence; state the engine and session, the date as YYYY-MM-DD, and what you observed.';
  }
  if (capability === "toolchain.node" || capability === "toolchain.bun" || capability === "toolchain.foundry") {
    const tool = capability.slice("toolchain.".length);
    const label = tool === "node" ? "Node" : tool === "bun" ? "Bun" : "Foundry";
    const pinned = readPinnedMiseTools(projectRoot)[tool];
    const versionNote = pinned ? `${label} ${pinned}` : label;
    return `Install ${versionNote} from .mise.toml with \`mise install\`, or wrap the command with \`mise exec -- <command>\`.`;
  }
  if (capability === "arbitrumFork") {
    return "Start the local fork with `bun run --cwd packages/contracts dev:arbitrum-fork`.";
  }
  if (capability === "playwrightChromium") return "Install the pinned Chromium runtime with bun x playwright install chromium; then retry the selected browser check.";
  if (capability === "contractSubmodules") {
    if (contractSubmoduleState === "modified") {
      return "Inspect and preserve, commit, stash, or discard the local changes in the contract submodules; validation will not reset them.";
    }
    if (contractSubmoduleState === "mismatched") {
      return "Inspect the mismatched contract submodule commits and restore the pinned gitlinks manually; validation will not reset them.";
    }
    if (contractSubmoduleState === "conflicted") {
      return "Resolve the conflicted contract submodule gitlinks before retrying validation.";
    }
    if (contractSubmoduleState === "command-error") {
      return "Run `git submodule status --recursive` and resolve the reported Git error before retrying validation.";
    }
    return `Initialize the pinned commits with \`${SUBMODULE_RECOVERY_COMMAND}\`.`;
  }
  return null;
}

async function detectEnvironment(options) {
  const dependencies = [
    "node_modules/.bun",
    "node_modules/@biomejs/biome/package.json",
    "node_modules/typescript/package.json",
    "node_modules/vitest/package.json",
  ].every((path) => existsSync(resolve(projectRoot, path)));
  const playwright = inspectPlaywrightChromium();
  const bunVersion = await commandOutput("bun");
  const foundryOutput = await commandOutput("forge");
  const foundryVersion = foundryOutput?.match(/\d+\.\d+\.\d+/)?.[0] ?? null;
  const contractSubmodules = inspectPinnedSubmodules({ cwd: projectRoot });
  return {
    profile: "local-ci",
    contractSubmoduleState: contractSubmodules.state,
    toolchain: {
      node: process.version.replace(/^v/, ""),
      ...(playwright.fingerprint ? { playwright: playwright.fingerprint } : {}),
      ...(bunVersion ? { bun: bunVersion } : {}),
      ...(foundryVersion ? { foundry: foundryVersion } : {}),
    },
    capabilities: {
      dependencies,
      foundry: await commandExists("forge"),
      contractSubmodules: contractSubmodules.ready,
      docker: await commandExists("docker"),
      indexerCodegen: dependencies,
      arbitrumFork: await arbitrumForkAvailable(),
      authenticatedBrave: false,
      browser: false,
      playwrightChromium: playwright.available,
      ...options.capabilities,
    },
  };
}

export function applyCompatibilityFilters(plan, options) {
  const skipped = [];
  const keep = (check) => {
    let requestedSkip = false;
    if (options.onlyChecks?.length && !options.onlyChecks.includes(check.id)) requestedSkip = true;
    if (options.onlyLint && !["format", "lint"].includes(check.id)) requestedSkip = true;
    if (
      options.skipContracts &&
      (check.id.startsWith("contracts-") || check.id === "abi-artifacts")
    ) {
      requestedSkip = true;
    }
    if (options.skipIndexer && check.id.startsWith("indexer-")) requestedSkip = true;
    if (
      options.skipBuild &&
      (check.id.endsWith("-build") || check.id.startsWith("lighthouse-"))
    ) {
      requestedSkip = true;
    }
    if (options.skipDocs && check.id.startsWith("docs-")) requestedSkip = true;
    if (options.skipLighthouse && check.id.startsWith("lighthouse-")) requestedSkip = true;
    if (!requestedSkip || check.mandatory) return true;
    skipped.push({ id: check.id, reason: "compatibility-filter" });
    return false;
  };
  const checks = plan.checks.filter(keep);
  // The toolchain comparison upstream runs over the unfiltered plan, so a tool
  // that only a dropped check needed — Foundry for contracts-test, say — would
  // otherwise keep every surviving check blocked. `bun run check --only
  // design-tokens` on a runner without Foundry is the case that bit CI. Work
  // out which tools the remaining checks actually require, by the same rule the
  // comparison uses, and drop the blockers that no longer apply.
  // Same rule as the selector: only checks that run a command need a toolchain, so a filter
  // that leaves nothing but the advisory proof must also drop the toolchain blockers.
  const executableChecks = checks.filter((check) => !isAdvisoryManualCheck(check));
  const requiredTools = new Set(executableChecks.length > 0 ? ["node"] : []);
  if (executableChecks.some((check) => check.command?.includes("bun"))) requiredTools.add("bun");
  if (executableChecks.some((check) => check.capabilities?.includes("foundry"))) {
    requiredTools.add("foundry");
  }
  const priorBlockers = plan.environmentBlockers ?? [];
  // A blocker is a { capability } record from the toolchain comparison, or a
  // bare capability string from a caller that built the plan by hand.
  const capabilityOf = (blocker) =>
    typeof blocker === "string" ? blocker : String(blocker?.capability ?? "");
  const environmentBlockers = priorBlockers.filter((blocker) =>
    requiredTools.has(capabilityOf(blocker).replace(/^toolchain\./, "")),
  );
  const lifted = new Set(
    priorBlockers
      .filter((blocker) => !environmentBlockers.includes(blocker))
      .map(capabilityOf),
  );
  // A lifted toolchain blocker was stamped onto every check, including the ones
  // that survived; clear it there too, leaving capability blocks untouched.
  const rescoped =
    lifted.size === 0
      ? checks
      : checks.map((check) => {
          const blockedBy = (check.blockedBy ?? []).filter(
            (capability) => !lifted.has(capability),
          );
          return {
            ...check,
            blockedBy,
            state: isAdvisoryManualCheck(check)
              ? "advisory"
              : blockedBy.length > 0
                ? "blocked"
                : "pending",
          };
        });
  // Recompute rather than inheriting plan.status: when the only blocked checks
  // are the ones a compatibility filter just dropped, the remaining plan is
  // runnable and must not keep reporting blocked.
  const stillBlocked =
    rescoped.some((check) => check.state === "blocked" && !isAdvisoryManualCheck(check)) ||
    environmentBlockers.length > 0;
  const status = stillBlocked ? "blocked" : plan.status === "blocked" ? "ready" : plan.status;
  const budget = summarizeBudget(plan.effectiveIntent, rescoped, plan.risk);
  return { ...plan, checks: rescoped, status, budget, skipped, environmentBlockers };
}

export function isSupportedCiNodeVersion(version) {
  const major = Number.parseInt(version.split(".")[0], 10);
  return Number.isInteger(major) && major >= 22;
}

// The selector compares the toolchain exactly, so a Node version that can run the checks but
// differs from the pin makes every check read `blocked:toolchain.node`, which drove people to
// --no-verify. Re-exec whenever the running version is not the pin itself; when the pinned Node
// is installed nowhere, this finds nothing, the run proceeds, and the plan reports the mismatch.
export function pinnedCiNodeVersion(root = projectRoot) {
  try {
    return readPinnedNodeVersion(root);
  } catch {
    return null;
  }
}

export function isPinnedCiNodeVersion(version, pinnedVersion) {
  if (!pinnedVersion) return isSupportedCiNodeVersion(version);
  return version === pinnedVersion;
}

export function buildLocalValidationPlan(options, gitInputs, environment) {
  const plan = selectValidation({
    intent: options.intent,
    checkpointScope: options.checkpointScope,
    base: gitInputs.base,
    head: gitInputs.head,
    workingCopyFingerprint: gitInputs.workingCopyFingerprint,
    changedPaths: gitInputs.changedPaths,
    // A path deleted or moved since the base is still a changed path; without
    // this the scoped format and lint commands hand Biome a file that no
    // longer exists and the whole plan fails at its first check.
    deletedPaths: gitInputs.deletedPaths ?? [],
    mutationPaths: gitInputs.mutationPaths ?? [],
    risk: options.risk,
    cancelled: options.cancelled,
    testPaths: options.testPaths,
    checkIds: options.checkIds,
    environment,
  });
  return applyCompatibilityFilters(plan, options);
}

// A receipt covers every variable a check inherits except these, which differ between a manual
// run and the same run from the pre-push hook without changing what a check does. Git prepends its
// exec path and the hook prepends tool directories to PATH, and NODE names the interpreter; the
// node, bun and forge versions those resolve to are fingerprinted as the toolchain. Husky's shim
// sources ~/.config/husky/init.sh, which commonly exports NVM_DIR, and the hook loads nvm when a
// .nvmrc exists: nvm's own variables configure only nvm, and `nvm use` also moves MANPATH, which
// only `man` reads. Shells count and track themselves, and each re-exec wrapper marks that it ran.
// A host shim that hands `node` or `bun` on to the real tool can leave a loop guard behind:
// dev-machine's DEV_MACHINE_SHIM_TRIED starts with the process ID, so it differs on every run and
// tells a check nothing. That shim's other variables say where a command runs, and stay covered.
// A push hands the hook its focus in GREEN_GOODS_PUSH_TEST_PATHS and GG_PUSH_GATE_ARGS; the hook
// turns them into --test-path and --check flags, which the plan records, and no check reads them.
const RECEIPT_IGNORED_VARIABLES = new Set([
  "PATH",
  "GIT_EXEC_PATH",
  "NODE",
  "npm_node_execpath",
  "MANPATH",
  "SHLVL",
  "_",
  "OLDPWD",
  "PWD",
  "DEV_MACHINE_SHIM_TRIED",
  "GREEN_GOODS_PUSH_TEST_PATHS",
  "GG_PUSH_GATE_ARGS",
]);
const RECEIPT_IGNORED_PATTERN = /^(?:NVM_\w+|GREEN_GOODS_\w+_REEXEC)$/;

/**
 * The exact environment a check's process receives. Check commands call package binaries by name
 * (`design.md`, `vitest`), as package scripts do, so the check's own node_modules/.bin and the
 * repository's lead PATH: `bun run` and Husky's shim do the same, and a manual run of the gate must
 * resolve them like the hook does.
 */
export function checkEnvironment(check, baseEnvironment = process.env, planBase = null) {
  const packageBinaries = [
    ...new Set([
      resolve(projectRoot, check.cwd ?? ".", "node_modules/.bin"),
      resolve(projectRoot, "node_modules/.bin"),
    ]),
  ];
  const path = [...packageBinaries, baseEnvironment.PATH].filter(Boolean).join(delimiter);
  return { ...baseEnvironment, ...envForCheck(check, baseEnvironment, planBase), PATH: path };
}

/** A digest of the variables that can change a check's result; values never leave the hash. */
export function environmentFingerprint(environment) {
  const hash = createHash("sha256");
  hash.update("validation-environment-v1\0");
  for (const name of Object.keys(environment).sort()) {
    if (RECEIPT_IGNORED_VARIABLES.has(name) || RECEIPT_IGNORED_PATTERN.test(name)) continue;
    hash.update(`${name}\0${environment[name]}\0`);
  }
  return `sha256:${hash.digest("hex")}`;
}

// Builds and tests read the root .env family (Vite's loadEnv, `bun --env-file`). Git ignores those
// files, so the working-copy fingerprint cannot see a change to them.
export function ignoredConfigurationFingerprint(root = projectRoot) {
  const hash = createHash("sha256");
  hash.update("validation-ignored-configuration-v1\0");
  const names = readdirSync(root)
    .filter((name) => name.startsWith(".env"))
    .sort();
  for (const name of names) {
    const path = resolve(root, name);
    if (!statSync(path).isFile()) continue;
    hash.update(`${name}\0`);
    hash.update(readFileSync(path));
    hash.update("\0");
  }
  return `sha256:${hash.digest("hex")}`;
}

function envForCheck(check, baseEnvironment = {}, planBase = null) {
  // CI=true reproduces CI's test environment; the marker keeps local package suites on the
  // machine test lease, which real CI skips.
  const common = { CI: ciEnv.CI, [LOCAL_GATE_VARIABLE]: "1" };
  if (check.id === "immutable-plan-reports") {
    // CI hands the check the push's previous head or the pull request's base. Give it the base
    // this plan compared against instead of its origin/develop fallback, so it judges the same
    // commits and working tree; a base set by the caller still wins.
    const explicit = baseEnvironment.PLAN_REPORTS_BASE_REF || baseEnvironment.GUIDANCE_BASE_REF;
    return explicit || !planBase ? common : { ...common, PLAN_REPORTS_BASE_REF: planBase };
  }
  if (check.id.startsWith("agent-")) {
    return {
      ...common,
      ENCRYPTION_SECRET: ciEnv.ENCRYPTION_SECRET,
      TELEGRAM_BOT_TOKEN: ciEnv.TELEGRAM_BOT_TOKEN,
      VITE_RPC_URL_11155111: ciEnv.VITE_RPC_URL_11155111,
    };
  }
  if (["app-build", "hub-build"].includes(check.id)) return { ...common, ...ciEnv };
  return common;
}

function elapsedSeconds(start) {
  return Number(((Date.now() - start) / 1000).toFixed(3));
}

async function runAbiArtifactCheck() {
  const contractsTs = resolve(projectRoot, "packages/shared/src/utils/blockchain/contracts.ts");
  if (!existsSync(contractsTs)) return { ok: true, exitCode: 0, details: [] };

  const content = readFileSync(contractsTs, "utf8");
  const importPattern = /from\s+["']@green-goods\/contracts\/abis\/(.+?\.json)["']/g;
  const problems = [];
  let match;
  while ((match = importPattern.exec(content)) !== null) {
    const abiFileName = match[1];
    const artifactPath = resolve(projectRoot, `packages/contracts/abis/${abiFileName}`);
    if (!existsSync(artifactPath)) {
      problems.push(`${abiFileName}: committed ABI is missing`);
      continue;
    }
    const source = ABI_EXPORT_SOURCES[abiFileName];
    if (!source) continue;
    const compiledPath = resolve(
      projectRoot,
      `packages/contracts/.generated/foundry/out/default/${source}`,
    );
    if (!existsSync(compiledPath)) continue;
    try {
      const compiled = JSON.parse(readFileSync(compiledPath, "utf8"));
      const expected = `${JSON.stringify(compiled.abi ?? [], null, 2)}\n`;
      if (readFileSync(artifactPath, "utf8") !== expected) {
        problems.push(`${abiFileName}: committed ABI is stale`);
      }
    } catch (error) {
      problems.push(`${abiFileName}: ${error.message}`);
    }
  }
  return { ok: problems.length === 0, exitCode: problems.length === 0 ? 0 : 1, details: problems };
}

export async function runCommandCheck(
  check,
  { signal, captureOutput = false, environment = checkEnvironment(check) } = {},
) {
  const start = Date.now();
  if (check.builtin === "abiArtifacts") {
    const result = await runAbiArtifactCheck();
    return { ...result, durationSeconds: elapsedSeconds(start) };
  }
  if (!check.command) {
    return {
      ok: false,
      blocked: true,
      exitCode: 2,
      durationSeconds: elapsedSeconds(start),
      details: ["manual proof required"],
    };
  }

  return new Promise((resolvePromise) => {
    if (signal?.aborted) {
      resolvePromise({ ok: false, cancelled: true, exitCode: 130, durationSeconds: 0 });
      return;
    }
    const child = spawn(check.command, {
      cwd: resolve(projectRoot, check.cwd ?? "."),
      shell: true,
      // A check running on its own streams live. Checks running concurrently
      // capture instead, so their logs replay in plan order rather than
      // interleaving into noise.
      stdio: captureOutput ? ["ignore", "pipe", "pipe"] : "inherit",
      env: environment,
      detached: process.platform !== "win32",
    });
    let output = "";
    if (captureOutput) {
      const collect = (chunk) => {
        output += chunk.toString();
      };
      child.stdout?.on("data", collect);
      child.stderr?.on("data", collect);
    }
    let cancelled = false;
    let forceKillTimer = null;
    const abort = () => {
      cancelled = true;
      if (process.platform === "win32") {
        child.kill("SIGTERM");
      } else if (child.pid) {
        try {
          process.kill(-child.pid, "SIGTERM");
        } catch {
          return;
        }
        forceKillTimer = setTimeout(() => {
          try {
            process.kill(-child.pid, "SIGKILL");
          } catch {
            // The process group already exited after SIGTERM.
          }
        }, 2_000);
      }
    };
    signal?.addEventListener("abort", abort, { once: true });
    child.once("close", (code) => {
      signal?.removeEventListener("abort", abort);
      if (forceKillTimer) clearTimeout(forceKillTimer);
      resolvePromise({
        ok: !cancelled && code === 0,
        cancelled,
        exitCode: cancelled ? 130 : (code ?? 1),
        durationSeconds: elapsedSeconds(start),
        ...(captureOutput ? { output } : {}),
      });
    });
    child.once("error", (error) => {
      signal?.removeEventListener("abort", abort);
      if (forceKillTimer) clearTimeout(forceKillTimer);
      resolvePromise({
        ok: false,
        cancelled,
        exitCode: cancelled ? 130 : 1,
        durationSeconds: elapsedSeconds(start),
        details: [error.message],
      });
    });
  });
}

/**
 * A push gate's hard limit assumes a host with room to run it. When the 1-minute load average
 * runs past one and a half times the CPU count, every check slows and the limit only produces
 * repeated budget-exceeded runs (five sessions' gates at once reached loads of 100 to 240 on ten
 * cores). The plan then runs in full with no deadline, and says so, instead of timing out.
 *
 * The load average is the host's run queue, so it is compared with the host's CPU count.
 * `availableParallelism()` can be this process's affinity mask or container quota, which would
 * read unrelated host work as saturation for a pinned process. Where the platform reports no
 * CPUs the two signals cannot be compared and the deadline stays in force.
 */
export function liveHost() {
  return { loadAverage: loadavg()[0], cpuCount: cpus().length };
}

export function deadlineSuspendedBy(host) {
  if (!Number.isFinite(host?.loadAverage) || !Number.isInteger(host?.cpuCount) || host.cpuCount <= 0) return false;
  return host.loadAverage > 1.5 * host.cpuCount;
}

/**
 * One local gate at a time per machine. Gates started together on one host slow each other until
 * they die with no real failure (a 4-CPU dev machine reached a load of 12), so a plan with enough
 * fresh work to load the machine first waits for the gate slot in the machine's lease folder,
 * naming the holder every 30 seconds. Waiters take the slot in no fixed order. A GitHub runner holds one job, and a gate a check of another gate starts
 * must not wait for its parent (GREEN_GOODS_LOCAL_GATE), so both skip it, as does a plan too short
 * to be worth a queue. An unwritable folder warns and runs without the slot.
 */
export const GATE_LEASE_DIRECTORY = "green-goods-gate-lease";
export const GATE_LEASE_TIMEOUT_VARIABLE = "GREEN_GOODS_GATE_LEASE_TIMEOUT_SECONDS";
export const GATE_LEASE_MIN_WALL_SECONDS = 30;
const DEFAULT_GATE_LEASE_TIMEOUT_SECONDS = 3_600;

// `freshSeconds` is the budget of the checks that would run fresh (freshWorkSeconds).
export function gateLeaseSkipReason(plan, environment = process.env, freshSeconds = plan.budget?.estimatedWallSeconds ?? 0) {
  if (runsInContinuousIntegration(environment)) return "a CI runner holds one job";
  if (environment[LOCAL_GATE_VARIABLE]) return "a check of another gate runs inside that gate's slot";
  if (["needs-focus", "cancelled"].includes(plan.status)) return "the plan starts no checks";
  if (freshSeconds < GATE_LEASE_MIN_WALL_SECONDS) return "too little of the plan runs fresh to queue";
  return null;
}

function describeGateHolder(holder, now = Date.now()) {
  if (!holder || holder.unreadable) return "an unreadable holder record";
  const seconds = Math.max(0, Math.round((now - holder.startedAt) / 1000));
  return `pid ${holder.pid} (a ${holder.package} in ${holder.cwd}, started ${seconds}s ago)`;
}

/**
 * Resolves `{ status: "skipped", reason }`, the lease's own acquired, unavailable or cancelled outcome, or
 * `{ status: "timeout", reason }` once the timeout passes without a free slot.
 */
export async function takeGateLease(
  plan,
  { environment = process.env, freshSeconds, directory, acquire = acquireTestLease, report, signal } = {},
) {
  const skipped = gateLeaseSkipReason(plan, environment, freshSeconds);
  if (skipped) return { status: "skipped", reason: skipped };
  const raw = environment[GATE_LEASE_TIMEOUT_VARIABLE];
  if (raw !== undefined && raw !== "" && !/^[1-9]\d*$/.test(raw)) {
    throw new Error(`${GATE_LEASE_TIMEOUT_VARIABLE} must be a positive integer, got ${raw}`);
  }
  const timeoutSeconds = raw ? Number(raw) : DEFAULT_GATE_LEASE_TIMEOUT_SECONDS;
  try {
    return await acquire({
      directory: directory ?? resolve(resolveLeaseRoot(), GATE_LEASE_DIRECTORY),
      slots: 1,
      timeoutMs: timeoutSeconds * 1000,
      holder: { pid: process.pid, cwd: projectRoot, package: `${plan.effectiveIntent} gate` },
      label: "gate lease",
      slotName: "machine gate slot",
      describeHolder: describeGateHolder,
      timeoutAdvice: `rerun with ${GATE_LEASE_TIMEOUT_VARIABLE}=<seconds>`,
      report,
      signal,
    });
  } catch (error) {
    if (error instanceof TestLeaseTimeoutError) return { status: "timeout", reason: error.message };
    throw error;
  }
}

/**
 * The environment a check runs with and, when reuse is on and the plan allows it, whether an exact
 * passing receipt stands in for it. The receipt fingerprints that same environment. Fresh execution
 * needs no cache identity, so `ignoredConfiguration` is a getter read only when reuse is possible.
 */
function receiptFor(plan, check, { reusePassingReceipts, receiptStore, baseEnvironment, ignoredConfiguration }) {
  const environment = checkEnvironment(check, baseEnvironment, plan.base);
  if (!reusePassingReceipts || plan.receiptPolicy?.reuseAllowed !== true) return { environment, reusable: false };
  const receiptInputs = buildReceiptInputs(plan, check, {
    environment: environmentFingerprint(environment),
    ignoredConfiguration: ignoredConfiguration(),
  });
  const cached = receiptStore.get(receiptInputs.fingerprint);
  const reusable = cached?.status === "passed" && cached.receiptInputs?.fingerprint === receiptInputs.fingerprint;
  return { environment, receiptInputs, reusable };
}

/**
 * Budgeted seconds of the checks a plan would run fresh: blocked, manual and advisory checks run
 * nothing, and an exact passing receipt stands in for its check. A push right after a passing
 * manual gate reuses every check, so it has nothing worth queueing for.
 */
export function freshWorkSeconds(
  plan,
  { reusePassingReceipts = false, receiptStore = new Map(), environment = process.env, ignoredConfiguration } = {},
) {
  let ignored = ignoredConfiguration;
  const options = {
    reusePassingReceipts,
    receiptStore,
    baseEnvironment: environment,
    ignoredConfiguration: () => (ignored ??= ignoredConfigurationFingerprint()),
  };
  return (plan.checks ?? [])
    .filter((check) => !check.manual && check.state !== "blocked" && !isAdvisoryManualCheck(check))
    .filter((check) => !receiptFor(plan, check, options).reusable)
    .reduce((total, check) => total + (check.budgetSeconds ?? 0), 0);
}

export async function executePlan(plan, options = {}) {
  const failFast = options.failFast !== false;
  const runCheck = options.runCheck ?? runCommandCheck;
  const externalSignal = options.signal;
  const results = [];
  const blocked = [];
  const pendingManual = [];
  const ignoredAttestations = [];
  const attestations = options.attestations ?? {};
  const receiptStore = options.receiptStore ?? new Map();
  const reusePassingReceipts = options.reusePassingReceipts === true;
  const baseEnvironment = options.environment ?? process.env;
  let ignoredConfiguration;

  if (plan.status === "cancelled" || externalSignal?.aborted) {
    return { status: "cancelled", exitCode: 130, results, blocked };
  }
  if (plan.status === "needs-focus") {
    return { status: "needs-focus", exitCode: 2, results, blocked };
  }

  // The start sample is the one the printed plan used, so the reported and the enforced rule
  // agree. The deadline samples the host again when it fires: the 1-minute load lags a burst of
  // gates that start together on a quiet machine, so saturation that begins during the run still
  // suspends the deadline. Tests pass a fixed host and, when they need one, their own sampler.
  const hostAtStart = options.host ?? liveHost();
  const sampleHost = options.sampleHost ?? (options.host ? () => options.host : liveHost);
  let deadlineSuspension =
    Boolean(plan.budget?.enforced) && deadlineSuspendedBy(hostAtStart) ? { at: "start", host: hostAtStart } : null;
  const deadlineController = plan.budget?.enforced && !deadlineSuspension ? new AbortController() : null;
  const signal = deadlineController
    ? externalSignal
      ? AbortSignal.any([externalSignal, deadlineController.signal])
      : deadlineController.signal
    : externalSignal;
  let budgetExpired = false;
  const deadlineTimer = deadlineController
    ? setTimeout(() => {
        const hostAtDeadline = sampleHost();
        if (deadlineSuspendedBy(hostAtDeadline)) {
          deadlineSuspension = { at: "deadline", host: hostAtDeadline };
          return;
        }
        budgetExpired = true;
        deadlineController.abort();
      }, plan.budget.hardLimitSeconds * 1000)
    : null;
  const finish = (result) => {
    if (deadlineTimer) clearTimeout(deadlineTimer);
    return { pendingManual, ignoredAttestations, deadlineSuspension, ...result };
  };

  // The selector owns receipt policy; a plan that does not allow reuse runs every check fresh.
  const receiptsAllowed = plan.receiptPolicy?.reuseAllowed === true;
  // A pass also keeps how long the check took against its budget, and how loaded the host was, so
  // budget drift can be read from the store. None of it enters the fingerprint.
  const recordPass = (receiptInputs, check, result) => {
    if (!reusePassingReceipts || !receiptsAllowed) return;
    receiptStore.set(receiptInputs.fingerprint, {
      status: "passed",
      passedAt: new Date().toISOString(),
      durationSeconds: result.durationSeconds ?? null,
      budgetSeconds: check.budgetSeconds ?? null,
      host: sampleHost(),
      receiptInputs,
    });
  };
  const reusableReceipt = (check) =>
    receiptFor(plan, check, {
      reusePassingReceipts,
      receiptStore,
      baseEnvironment,
      ignoredConfiguration: () =>
        (ignoredConfiguration ??= options.ignoredConfiguration ?? ignoredConfigurationFingerprint()),
    });
  let index = 0;
  while (index < plan.checks.length) {
    if (signal?.aborted) {
      return finish(
        budgetExpired
          ? { status: "budget-exceeded", exitCode: 124, results, blocked }
          : { status: "cancelled", exitCode: 130, results, blocked },
      );
    }
    const check = plan.checks[index];

    if (isAdvisoryManualCheck(check)) {
      // Only the release gate consumes an attestation. Everywhere else the proof stays
      // pending however the runner was invoked, so a manual receipt can never stand in
      // for the advisory obligation on a push, review, ship, or merge plan.
      if (plan.effectiveIntent !== "release") {
        // Say so rather than dropping it silently: someone who passed --attest here should not
        // walk away believing the obligation was cleared.
        if (attestations[check.id] !== undefined) {
          ignoredAttestations.push({ id: check.id, intent: plan.effectiveIntent });
        }
        pendingManual.push({ id: check.id, blockedBy: [...(check.blockedBy ?? [])] });
        index += 1;
        continue;
      }
      const attestation = validateAttestation(check, attestations[check.id]);
      if (attestation.ok) {
        const record = {
          id: check.id,
          ok: true,
          attested: true,
          exitCode: 0,
          durationSeconds: 0,
          details: [`attested: ${attestations[check.id].trim()}`],
        };
        results.push(record);
        options.onCheckComplete?.(check, record);
      } else if (attestations[check.id] === undefined) {
        blocked.push({ id: check.id, blockedBy: ["manual-attestation-required"] });
      } else {
        blocked.push({
          id: check.id,
          blockedBy: ["manual-attestation-invalid"],
          problems: attestation.problems,
        });
      }
      index += 1;
      continue;
    }

    if (check.state === "blocked") {
      blocked.push({ id: check.id, blockedBy: [...check.blockedBy] });
      index += 1;
      continue;
    }
    if (check.manual && !check.command) {
      blocked.push({ id: check.id, blockedBy: ["manual-proof-required"] });
      index += 1;
      continue;
    }

    const { environment, receiptInputs, reusable } = reusableReceipt(check);
    if (reusable) {
      const evidence = {
        id: check.id,
        ok: true,
        reused: true,
        exitCode: 0,
        durationSeconds: 0,
        receiptInputs,
      };
      results.push(evidence);
      options.onCheckReuse?.(check, evidence);
      index += 1;
      continue;
    }

    // Checks run one at a time in plan order. Package suites get the whole machine: the
    // machine-wide test lease in package-commands.mjs sizes their workers.
    options.onCheckStart?.(check);
    const result = await runCheck(check, { signal, environment });
    // These package wrappers reserve EX_TEMPFAIL for a lease wait that expires before tests run.
    const leaseTimedOut = !result.ok && !result.cancelled && result.exitCode === TEST_LEASE_TIMEOUT_EXIT_CODE &&
      ["shared-test", "app-test", "hub-test", "agent-test", "indexer-test"].includes(check.id);
    const evidence = { id: check.id, ...result, ...(leaseTimedOut ? { blocked: true } : {}), receiptInputs };
    results.push(evidence);
    options.onCheckComplete?.(check, evidence);

    if (result.cancelled || signal?.aborted) {
      return finish(
        budgetExpired
          ? { status: "budget-exceeded", exitCode: 124, results, blocked }
          : { status: "cancelled", exitCode: 130, results, blocked },
      );
    }
    if (leaseTimedOut) {
      blocked.push({ id: check.id, blockedBy: ["test-lease"] });
      if (failFast) return finish({ status: "blocked", exitCode: 2, results, blocked });
      index += 1;
      continue;
    }
    if (!result.ok && failFast) {
      return finish({ status: "failed", exitCode: result.exitCode || 1, results, blocked });
    }
    if (result.ok) recordPass(receiptInputs, check, result);
    index += 1;
  }

  if (results.some((result) => !result.ok && !result.blocked)) {
    return finish({ status: "failed", exitCode: 1, results, blocked });
  }
  if (blocked.length > 0 || plan.status === "blocked") {
    return finish({ status: "blocked", exitCode: 2, results, blocked, ignoredAttestations });
  }
  return finish({ status: "passed", exitCode: 0, results, blocked, pendingManual, ignoredAttestations });
}

/** What the gate prints when a plan needs focused proof. The selector's advice is one sentence or none. */
export function needsFocusReport(plan, colors = { yellow: "", reset: "" }) {
  const advice = [plan.remediation ?? []].flat().filter(Boolean).map((instruction) => `  - ${instruction}`);
  return [`\n${colors.yellow}Validation needs focused proof; no checks were started.${colors.reset}`, ...advice].join("\n");
}

/** Summarize observed evidence only; never copy subprocess logs, environment or attestation text. */

export function summarizeExecution(plan, execution, { loadAverage = loadavg(), cpuCount = availableParallelism() } = {}) {
  const results = execution.results ?? [];
  const blocked = (execution.blocked ?? []).map(({ id, blockedBy }) => ({ id, blockedBy: [...blockedBy] }));
  const leaseTimedOut = blocked.some((entry) => entry.blockedBy.includes("test-lease"));
  const firstFailure = results.find((result) => !result.ok && !result.cancelled && !result.blocked);
  const pendingManual = plan.checks.filter((check) => check.manual &&
    !results.some((result) => result.id === check.id && result.ok)).map((check) => check.id);
  const accounted = new Set([...results, ...blocked].map((entry) => entry.id).concat(pendingManual));
  const quote = (value) => `'${String(value).replaceAll("'", "'\\''")}'`;
  const replan = ["node scripts/dev/ci-local.js --plan --intent", quote(plan.effectiveIntent)];
  if (plan.base) replan.push("--base", quote(plan.base));
  if (plan.head) replan.push("--head", quote(plan.head));
  if (plan.risk) replan.push("--risk", quote(plan.risk));
  if (plan.changedPaths?.length) replan.push("--changed", quote(plan.changedPaths.join(",")));
  for (const [surface, paths] of Object.entries(plan.testPaths ?? {})) {
    for (const path of paths) replan.push("--test-path", quote(`${surface}:${path}`));
  }
  for (const check of plan.checks) replan.push("--only", quote(check.id));
  const category = execution.status === "failed" ? "check-failed"
    : execution.status === "blocked" ? (leaseTimedOut ? "lease-timeout" : "capability-blocked")
      : execution.status;
  const load = loadAverage.slice(0, 3).map((value) => Number.isFinite(value) && value >= 0 ? value : null);
  const processors = Number.isInteger(cpuCount) && cpuCount > 0 ? cpuCount : null;
  return {
    category,
    scope: { intent: plan.effectiveIntent, head: plan.head, workingCopyFingerprint: plan.workingCopyFingerprint,
      profile: plan.environment?.profile, changedPaths: [...(plan.changedPaths ?? [])],
      testPaths: structuredClone(plan.testPaths ?? {}), selectedChecks: plan.checks.map((check) => check.id) },
    passed: results.filter((result) => result.ok && !result.reused && !result.attested).map((result) => result.id),
    reused: results.filter((result) => result.reused).map((result) => result.id),
    attested: results.filter((result) => result.attested).map((result) => result.id),
    firstFailure: firstFailure ? { id: firstFailure.id, exitCode: firstFailure.exitCode } : null,
    interrupted: results.filter((result) => result.cancelled).map((result) => result.id),
    blocked, pendingManual,
    notRun: plan.checks.filter((check) => !accounted.has(check.id)).map((check) => check.id),
    skipped: (plan.skipped ?? []).map((check) => check.id),
    context: { loadAverage: load, cpuCount: processors,
      contentionSuspected: processors !== null && load[0] !== null && load[0] > processors,
      testLease: leaseTimedOut ? "timed-out" : "not-reported" },
    nextCommand: ["passed", "cancelled"].includes(execution.status) ? null : replan.join(" "),
  };
}

export function loadPassingReceiptStore(path = defaultReceiptPath) {
  if (!existsSync(path)) return new Map();
  const parsed = JSON.parse(readFileSync(path, "utf8"));
  if (parsed.version !== 1 || !parsed.receipts || typeof parsed.receipts !== "object") {
    throw new Error(`Invalid passing receipt store: ${path}`);
  }
  const store = new Map();
  for (const [fingerprint, record] of Object.entries(parsed.receipts)) {
    if (
      record?.status === "passed" &&
      record.receiptInputs?.fingerprint === fingerprint &&
      fingerprintReceiptInputs(record.receiptInputs) === fingerprint &&
      record.receiptInputs?.cacheReuse?.failuresCacheable === false
    ) {
      store.set(fingerprint, record);
    }
  }
  return store;
}

export function savePassingReceiptStore(store, path = defaultReceiptPath) {
  const directory = dirname(path);
  mkdirSync(directory, { recursive: true });
  const temporaryPath = `${path}.${process.pid}.tmp`;
  const receipts = Object.fromEntries([...store.entries()].sort(([left], [right]) => left.localeCompare(right)));
  writeFileSync(temporaryPath, `${JSON.stringify({ version: 1, receipts }, null, 2)}\n`, {
    mode: 0o600,
  });
  renameSync(temporaryPath, path);
}

function printPlan(plan, host = liveHost()) {
  console.log(
    `${colors.blue}Validation plan${colors.reset}: ${plan.effectiveIntent} · ${plan.risk} · ${plan.changedPaths.length} changed path(s)`,
  );
  console.log(
    `${colors.blue}Budget${colors.reset}: ${plan.budget.estimatedWallSeconds}s estimated wall` +
      ` (${plan.budget.automatedSeconds}s summed)` +
      (plan.budget.hardLimitSeconds === null
        ? " / uncapped"
        : deadlineSuspendedBy(host)
          ? ` / ${plan.budget.hardLimitSeconds}s hard limit suspended: 1-minute load ${host.loadAverage.toFixed(1)} on ${host.cpuCount} CPUs`
          : ` / ${plan.budget.hardLimitSeconds}s hard limit`),
  );
  for (const check of plan.checks) {
    const flags = [
      check.mandatory ? "mandatory" : null,
      isAdvisoryManualCheck(check)
        ? plan.effectiveIntent === "release"
          ? `manual attestation required: --attest ${check.id}="<evidence>"`
          : "advisory manual proof; record it in the PR body"
        : check.state === "blocked"
          ? `blocked:${check.blockedBy.join(",")}`
          : null,
    ]
      .filter(Boolean)
      .join(", ");
    console.log(`  - ${check.id}${flags ? ` (${flags})` : ""}`);
  }
  for (const skipped of plan.skipped ?? []) {
    console.log(`  - ${skipped.id} (skipped by compatibility filter)`);
  }
  // A push leaves builds, the Storybook build, the browser presets and whole suites to PR CI.
  for (const owned of plan.ciOwned ?? []) {
    console.log(
      `  - ${owned.id} (${owned.workflow ? `left to the ${owned.workflow} workflow` : "not run: the Shared build is a no-op"})`,
    );
  }
}

function reportGitFixtureLeak({ problems, repairs }, consequence) {
  if (problems.length === 0) return false;
  console.error(
    `\n${colors.red}The git config shared by every worktree shows a test-fixture leak:${colors.reset}`,
  );
  for (const problem of problems) console.error(`  - ${problem}`);
  console.error(`${consequence} Restore the config with:`);
  for (const repair of repairs) console.error(`  ${repair}`);
  return true;
}

async function main() {
  // The push hook exports GIT_DIR inside a linked worktree, and every check inherits this
  // environment. Clear it so `cwd` chooses the repository for each of them.
  clearRepositoryLocalGitVariables();
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    showHelp();
    return;
  }
  const policy = loadPolicy();
  if (!policy.intentOrder.includes(options.intent)) throw new Error(`Unknown validation intent: ${options.intent}`);
  for (const id of options.checkIds) {
    if (!policy.checks.some((check) => check.id === id)) throw new Error(`Unknown validation check: ${id}`);
  }
  if (options.list) {
    const checks = policy.checks.map(({ id, command, capabilities, risk, expectedSignal }) => ({ id, command, capabilities: capabilities ?? [], risk, expectedSignal }));
    console.log(options.json ? JSON.stringify(checks, null, 2) : checks.map((check) => `${check.id}: ${check.expectedSignal}`).join("\n"));
    return;
  }

  const gitInputs = options.cancelled
    ? {
        base: options.base ?? null,
        head: options.head ?? null,
        changedPaths: options.changedPaths,
        deletedPaths: [],
        workingCopyFingerprint: null,
      }
    : resolveGitInputs(options);
  const environment = options.cancelled
    ? { profile: "cancelled", toolchain: {}, capabilities: {} }
    : await detectEnvironment(options);
  let plan = buildLocalValidationPlan(options, gitInputs, environment);

  if (options.planJson || options.planOnly && options.json) {
    console.log(JSON.stringify(plan, null, 2));
    return;
  }

  const host = liveHost();
  printPlan(plan, host);
  if (options.planOnly) return;
  if (options.generateIndexer) {
    console.log(
      `${colors.yellow}Note:${colors.reset} --generate-indexer is retained for compatibility; selected Indexer package commands own code generation.`,
    );
  }

  // A fixture identity left in the shared config authors every commit made since. Refuse to
  // publish them, because repairing a pushed author needs a force-push; lighter intents only warn.
  const sharedGitSettings = readSharedGitSettings({ cwd: projectRoot });
  const publishing =
    policy.intentOrder.indexOf(options.intent) >= policy.intentOrder.indexOf("push");
  const inheritedIdentity = reportGitFixtureLeak(
    findInheritedFixtureIdentity(sharedGitSettings),
    publishing
      ? "Commits made since carry that author, so nothing is published from here."
      : "Commits made since carry that author, and a push will be refused.",
  );
  if (inheritedIdentity && publishing) {
    process.exitCode = 1;
    return;
  }

  const abortController = new AbortController();
  const cancel = () => abortController.abort("user-cancelled");
  // SIGTERM and SIGHUP cancel too: a gate that just died would leave its check running in its own
  // process group while the next gate reclaimed the slot.
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  const stopListening = () => {
    for (const name of signals) process.removeListener(name, cancel);
  };
  for (const name of signals) process.once(name, cancel);
  if (options.reusePassingReceipts && plan.receiptPolicy?.reuseAllowed !== true) {
    console.log(
      `${colors.yellow}--reuse-passing-receipts is ignored:${colors.reset} ${plan.receiptPolicy?.note ?? "this plan runs every check fresh."}`,
    );
  }
  const receiptStore = options.reusePassingReceipts ? loadPassingReceiptStore() : new Map();
  const queuedAt = Date.now();
  const gateLease = await takeGateLease(plan, {
    freshSeconds: freshWorkSeconds(plan, { reusePassingReceipts: options.reusePassingReceipts, receiptStore }),
    signal: abortController.signal,
    report: (line) => console.log(`${colors.yellow}${line}${colors.reset}`),
  });
  if (gateLease.status === "cancelled" || gateLease.status === "timeout") {
    stopListening();
    console.log(
      gateLease.status === "timeout"
        ? `\n${colors.red}${gateLease.reason}${colors.reset}\nNo check ran.`
        : `\n${colors.yellow}Validation cancelled while waiting for the machine gate slot; no check ran.${colors.reset}`,
    );
    process.exitCode = gateLease.status === "timeout" ? TEST_LEASE_TIMEOUT_EXIT_CODE : 130;
    return;
  }
  if (gateLease.status === "unavailable") {
    console.log(`${colors.yellow}gate lease: ${gateLease.reason}; running without the machine gate slot.${colors.reset}`);
  }
  // After a wait, plan and print again: the tree can change meanwhile, and the checks, the
  // fingerprint a reused receipt must match and the printed hard-limit rule should all describe
  // the source and host the checks now run on.
  let executionHost = host;
  if (gateLease.status === "acquired" && Date.now() - queuedAt > 1_000) {
    const current = buildLocalValidationPlan(options, resolveGitInputs(options), environment);
    executionHost = liveHost();
    console.log(
      `${colors.yellow}${
        current.workingCopyFingerprint === plan.workingCopyFingerprint
          ? "Planned again after waiting for the gate slot:"
          : "The working tree changed while this gate waited, so it planned again:"
      }${colors.reset}`,
    );
    printPlan(current, executionHost);
    plan = current;
  }
  const releaseGate = gateLease.release ?? (() => {});
  process.once("exit", releaseGate);
  let execution;
  try {
    execution = await executePlan(plan, {
      host: executionHost,
      sampleHost: liveHost,
      failFast: options.failFast,
      signal: abortController.signal,
      reusePassingReceipts: options.reusePassingReceipts,
      receiptStore,
      attestations: options.attestations,
      onCheckStart(check) {
        console.log(`\n${colors.blue}Running ${check.id}:${colors.reset} ${check.command ?? check.builtin}`);
      },
      onCheckComplete(check, result) {
        const color = result.ok ? colors.green : colors.red;
        if (result.output) {
          console.log(`\n${colors.blue}── ${check.id} output ──${colors.reset}`);
          process.stdout.write(result.output.endsWith("\n") ? result.output : `${result.output}\n`);
        }
        console.log(
          `${color}${result.ok ? "✓" : "✗"} ${check.id} (${result.durationSeconds ?? 0}s)${colors.reset}`,
        );
        for (const detail of result.details ?? []) console.log(`  ${detail}`);
      },
      onCheckReuse(check) {
        console.log(`\n${colors.green}↻ ${check.id} reused exact passing receipt${colors.reset}`);
      },
    });
  } finally {
    releaseGate();
    process.removeListener("exit", releaseGate);
  }
  stopListening();
  if (options.reusePassingReceipts) savePassingReceiptStore(receiptStore);

  for (const ignored of execution.ignoredAttestations ?? []) {
    console.log(
      `\n${colors.yellow}--attest ${ignored.id} was ignored:${colors.reset} only the release gate` +
        ` consumes a manual attestation, so this ${ignored.intent} plan leaves the proof pending.`,
    );
  }
  if (execution.deadlineSuspension?.at === "deadline") {
    const { host: saturated } = execution.deadlineSuspension;
    console.log(
      `\n${colors.yellow}The ${plan.budget.hardLimitSeconds}s hard limit was suspended when it fired: 1-minute load ${saturated.loadAverage.toFixed(1)} on ${saturated.cpuCount} CPUs; it stopped no check.${colors.reset}`,
    );
  }
  if (execution.status === "blocked") {
    console.log(`\n${colors.yellow}Validation blocked:${colors.reset}`);
    for (const entry of execution.blocked) {
      console.log(`  - ${entry.id}: ${entry.blockedBy.join(", ")}`);
      for (const problem of entry.problems ?? []) console.log(`    ${problem}`);
      for (const capability of entry.blockedBy) {
        const hint = capabilityRecoveryHint(capability, environment.contractSubmoduleState);
        if (hint) console.log(`    ${hint}`);
      }
    }
  } else if (execution.status === "cancelled") {
    console.log(`\n${colors.yellow}Validation cancelled; no additional checks will run.${colors.reset}`);
  } else if (execution.status === "needs-focus") {
    console.log(needsFocusReport(plan, colors));
  } else if (execution.status === "budget-exceeded") {
    console.log(
      `\n${colors.red}Validation exceeded its ${plan.budget.hardLimitSeconds}s local budget; remaining noncritical checks were stopped.${colors.reset}`,
    );
  } else if (execution.status === "passed") {
    console.log(
      execution.pendingManual?.length
        ? `\n${colors.green}Automated checks passed.${colors.reset} Manual rendered proof is still pending for ${execution.pendingManual
            .map((entry) => entry.id)
            .join(", ")}; record it, labeled, in the PR body (AGENTS.md § Browser Evidence).`
        : `\n${colors.green}Selected validation plan passed.${colors.reset}`,
    );
  } else {
    console.log(`\n${colors.red}Validation failed; dependent checks stopped.${colors.reset}`);
  }
  const summary = summarizeExecution(plan, execution);
  console.log(`Outcome: ${summary.category}; ${summary.passed.length} fresh passes, ${summary.reused.length} reused, ${summary.notRun.length} unrun of ${summary.scope.selectedChecks.length} selected checks (${summary.scope.intent}).`);
  if (summary.firstFailure) console.log(`First failure: ${summary.firstFailure.id} (exit ${summary.firstFailure.exitCode}); its original output is above.`);
  for (const key of ["interrupted", "notRun", "skipped", "pendingManual"]) {
    if (summary[key].length) console.log(`  ${key}: ${summary[key].join(", ")}`);
  }
  if (summary.context.testLease === "timed-out") console.log("Test lease expired before the suite ran. Wait for the active suite to finish; no retry was started.");
  if (summary.context.contentionSuspected) console.log(`Host load ${summary.context.loadAverage.join("/")} on ${summary.context.cpuCount} CPUs suggests contention; it does not explain or waive a failure.`);
  if (summary.nextCommand) console.log(`Review the original failure or blocker, then inspect the same selected scope: ${summary.nextCommand}`);
  // A leaking fixture passes its own test, so only the config it wrote to can report it.
  const leaked = reportGitFixtureLeak(
    findSharedGitSettingChanges(sharedGitSettings, readSharedGitSettings({ cwd: projectRoot })),
    "One of these checks wrote to it, or a worktree without this guard did meanwhile.",
  );
  process.exitCode = leaked && execution.exitCode === 0 ? 1 : execution.exitCode;
}

const isDirectRun =
  process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (isDirectRun) {
  reexecUnderSystemNodeIfNeeded({
    scriptPath: fileURLToPath(import.meta.url),
    sentinel: "GREEN_GOODS_CI_LOCAL_NODE_REEXEC",
    cwd: projectRoot,
  });
  const pinnedNode = pinnedCiNodeVersion();
  reexecUnderCompatibleNodeIfNeeded({
    scriptPath: fileURLToPath(import.meta.url),
    sentinel: "GREEN_GOODS_CI_LOCAL_COMPAT_REEXEC",
    cwd: projectRoot,
    isSupported: (version) => isPinnedCiNodeVersion(version, pinnedNode),
  });
  Object.assign(
    process.env,
    withPinnedToolchainEnv({ cwd: projectRoot, env: process.env, node: process.execPath }),
  );
  main().catch((error) => {
    console.error(`${colors.red}${error.message}${colors.reset}`);
    process.exitCode = 1;
  });
}
