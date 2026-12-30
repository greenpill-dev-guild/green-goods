#!/usr/bin/env node
import { createBaselineEnv } from "../lib/setup-env.mjs";

/**
 * Green Goods Setup Script
 *
 * Checks dependencies, installs packages, and configures environment
 */

import fs from "fs";
import os from "os";
import path from "path";
import { execSync } from "child_process";
import { fileURLToPath } from "url";
import {
  foundryVersionMatches,
  readPinnedFoundryVersion,
} from "../contracts/check-foundry-version.mjs";
import {
  SUBMODULE_RECOVERY_COMMAND,
  commandExists,
  dependencyReadiness,
  commandVersion,
  inspectPinnedBun,
  inspectPinnedNode,
  inspectPinnedSubmodules,
  readEnginesNodeFloor,
  readPinnedBunVersion,
  readPinnedNodeVersion,
  resolveSubmoduleSetupAction,
} from "../lib/dev-shared.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const requiredFoundryVersion = readPinnedFoundryVersion(projectRoot);
const requiredNodeVersion = readPinnedNodeVersion(projectRoot);
const requiredBunVersion = readPinnedBunVersion(projectRoot);
const minimumNodeVersion = readEnginesNodeFloor(projectRoot);

const validProfiles = new Set(["host", "isolated", "cloud"]);
const validInstallModes = new Set(["auto", "always", "skip"]);
const validEnvModes = new Set(["auto", "baseline", "skip"]);

function usage() {
  console.log(`Usage: node scripts/dev/setup.js [--profile host|isolated|cloud] [options]

Profiles:
  host      First-clone local machine setup. May install missing host tools.
  isolated  Container/worktree setup. May bootstrap Bun; no secrets/services.
  cloud     Remote/cloud setup. Secrets are expected to be injected externally.

Options:
  --cloud                 Alias for --profile cloud.
  --isolated              Alias for --profile isolated.
  --install auto|always|skip
                          Dependency install mode. Defaults to GG_SETUP_INSTALL or auto.
  --skip-install          Alias for --install skip.
  --env-mode auto|baseline|skip
                          .env handling. isolated+auto creates a non-secret baseline.
  --help                  Show this help.

Environment overrides:
  GG_WORKSPACE_PROFILE=host|isolated|cloud
  GG_SETUP_INSTALL=auto|always|skip
  GG_SETUP_ENV_MODE=auto|baseline|skip
`);
}

function parseArgs(argv) {
  const options = {
    profile: process.env.GG_WORKSPACE_PROFILE || "host",
    installMode: process.env.GG_SETUP_INSTALL || "auto",
    envMode: process.env.GG_SETUP_ENV_MODE || "auto",
  };

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--") continue;

    if (arg === "--help" || arg === "-h") {
      usage();
      process.exit(0);
    }

    if (arg === "--cloud") {
      options.profile = "cloud";
      continue;
    }

    if (arg === "--isolated") {
      options.profile = "isolated";
      continue;
    }

    if (arg === "--profile") {
      options.profile = argv[++index] || "";
      continue;
    }

    if (arg.startsWith("--profile=")) {
      options.profile = arg.slice("--profile=".length);
      continue;
    }

    if (arg === "--install") {
      options.installMode = argv[++index] || "";
      continue;
    }

    if (arg.startsWith("--install=")) {
      options.installMode = arg.slice("--install=".length);
      continue;
    }

    if (arg === "--skip-install") {
      options.installMode = "skip";
      continue;
    }

    if (arg === "--env-mode") {
      options.envMode = argv[++index] || "";
      continue;
    }

    if (arg.startsWith("--env-mode=")) {
      options.envMode = arg.slice("--env-mode=".length);
      continue;
    }

    console.error(`Unknown option: ${arg}`);
    usage();
    process.exit(1);
  }

  if (!validProfiles.has(options.profile)) {
    console.error(`Invalid setup profile: ${options.profile || "(missing)"}`);
    usage();
    process.exit(1);
  }

  if (!validInstallModes.has(options.installMode)) {
    console.error(`Invalid install mode: ${options.installMode || "(missing)"}`);
    usage();
    process.exit(1);
  }

  if (!validEnvModes.has(options.envMode)) {
    console.error(`Invalid env mode: ${options.envMode || "(missing)"}`);
    usage();
    process.exit(1);
  }

  return options;
}

const options = parseArgs(process.argv.slice(2));
const isHost = options.profile === "host";
const isIsolated = options.profile === "isolated";
const isCloud = options.profile === "cloud";

const c = {
  reset: "\x1b[0m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  red: "\x1b[31m",
  cyan: "\x1b[36m",
  dim: "\x1b[2m",
};

const log = {
  info: (msg) => console.log(`${c.cyan}ℹ${c.reset}  ${msg}`),
  success: (msg) => console.log(`${c.green}✓${c.reset}  ${msg}`),
  warning: (msg) => console.log(`${c.yellow}⚠${c.reset}  ${msg}`),
  error: (msg) => console.log(`${c.red}✗${c.reset}  ${msg}`),
};

function checkCommand(cmd, name) {
  if (commandExists(cmd)) return true;
  log.error(`${name} not found`);
  return false;
}

function installBun() {
  log.info(`Installing Bun ${requiredBunVersion}...`);
  try {
    if (process.platform === "win32") {
      execSync(`powershell -c "& ([scriptblock]::Create((irm https://bun.com/install.ps1))) -Version ${requiredBunVersion}"`, {
        stdio: "inherit",
      });
    } else {
      execSync(`curl -fsSL https://bun.com/install | bash -s bun-v${requiredBunVersion}`, { stdio: "inherit" });
    }

    const bunBin = path.join(process.env.BUN_INSTALL || path.join(os.homedir(), ".bun"), "bin");
    process.env.PATH = `${bunBin}${path.delimiter}${process.env.PATH}`;
    return checkBunVersion() === "matched";
  } catch {
    log.error("Failed to install bun automatically");
    console.log(`${c.dim}Install manually: https://bun.sh${c.reset}\n`);
    return false;
  }
}

function installFoundry() {
  log.info(`Installing Foundry ${requiredFoundryVersion}...\n`);

  if (process.platform === "win32") {
    log.error("Automatic Foundry install is not supported on Windows");
    console.log(
      `${c.dim}Install via WSL: foundryup --install v${requiredFoundryVersion} && foundryup --use v${requiredFoundryVersion}${c.reset}\n`
    );
    return false;
  }

  const arch = os.arch();
  const platform = process.platform === "darwin" ? "darwin" : "linux";
  const archMap = { x64: "amd64", arm64: "arm64" };
  const assetArch = archMap[arch];
  if (!assetArch) {
    log.error(`Unsupported architecture: ${arch}`);
    return false;
  }

  const releaseTag = `v${requiredFoundryVersion}`;
  const asset = `foundry_${releaseTag}_${platform}_${assetArch}.tar.gz`;
  const url = `https://github.com/foundry-rs/foundry/releases/download/${releaseTag}/${asset}`;
  const home = os.homedir();
  const binDir = path.join(home, ".foundry", "bin");
  const tmpFile = path.join(os.tmpdir(), `foundry-${Date.now()}.tar.gz`);

  try {
    fs.mkdirSync(binDir, { recursive: true });
    execSync(`curl -fsSL --retry 3 --retry-delay 2 -o "${tmpFile}" "${url}"`, { stdio: "inherit" });
    execSync(`tar -xzf "${tmpFile}" -C "${binDir}"`, { stdio: "inherit" });
    fs.rmSync(tmpFile, { force: true });

    process.env.PATH = `${binDir}:${process.env.PATH}`;

    // Persist for future shells. Prefer symlinking into a writable system bin
    // dir on PATH — this works for every shell (including non-interactive
    // husky hooks, where ~/.bashrc skips its body via `[ -z "$PS1" ] && return`).
    // Fall back to a PATH export in ~/.bashrc/~/.zshrc if no system dir is writable.
    const binaries = ["forge", "cast", "anvil", "chisel"];
    // Only consider system dirs that already exist — `mkdirSync(..., { recursive: true })`
    // would otherwise materialise a stray /opt/homebrew/bin on Intel/Linux. Apple
    // Silicon Homebrew lives at /opt/homebrew; Intel/macOS legacy and most Linuxes
    // expose /usr/local/bin. ~/.local/bin is a per-user fallback we always create.
    const isAppleSilicon = process.platform === "darwin" && os.arch() === "arm64";
    const userLocalBin = path.join(home, ".local", "bin");
    const candidateDirs = [
      ...(isAppleSilicon && fs.existsSync("/opt/homebrew/bin") ? ["/opt/homebrew/bin"] : []),
      ...(fs.existsSync("/usr/local/bin") ? ["/usr/local/bin"] : []),
      userLocalBin,
    ];
    let symlinked = false;
    for (const dir of candidateDirs) {
      try {
        fs.mkdirSync(dir, { recursive: true });
        for (const name of binaries) {
          const target = path.join(binDir, name);
          const link = path.join(dir, name);
          try { fs.unlinkSync(link); } catch {}
          fs.symlinkSync(target, link);
        }
        symlinked = true;
        break;
      } catch {
        // try next candidate
      }
    }

    if (!symlinked) {
      const pathLine = `export PATH="${binDir}:$PATH"`;
      // Default macOS shell is zsh; .zprofile is sourced for login shells
      // (including the first Terminal tab), .zshrc only for interactive shells.
      // Append to both so subsequent shells pick up Foundry without a manual
      // sourcing step.
      const rcFiles = [path.join(home, ".bashrc")];
      if (platform === "darwin") {
        rcFiles.push(path.join(home, ".zshrc"));
        rcFiles.push(path.join(home, ".zprofile"));
      }
      for (const rc of rcFiles) {
        try {
          const existing = fs.existsSync(rc) ? fs.readFileSync(rc, "utf8") : "";
          if (!existing.includes(pathLine)) {
            fs.appendFileSync(rc, `\n${pathLine}\n`);
          }
        } catch {
          // best-effort — user can add the line manually
        }
      }
    }

    const installedVersion = commandVersion("forge");
    if (!foundryVersionMatches(installedVersion, requiredFoundryVersion)) {
      log.error(`Foundry ${requiredFoundryVersion} install verification failed; detected ${installedVersion || "unknown"}`);
      return false;
    }

    log.success(`Foundry ${requiredFoundryVersion} installed successfully\n`);
    return true;
  } catch {
    log.error("Failed to install Foundry automatically");
    console.log(
      `${c.dim}Install manually: foundryup --install v${requiredFoundryVersion} && foundryup --use v${requiredFoundryVersion}${c.reset}\n`
    );
    fs.rmSync(tmpFile, { force: true });
    return false;
  }
}

function checkFoundryVersion() {
  if (!commandExists("forge")) {
    log.error("Foundry not found");
    return false;
  }

  const version = commandVersion("forge");
  if (!foundryVersionMatches(version, requiredFoundryVersion)) {
    log.error(`Foundry ${requiredFoundryVersion} required; detected ${version || "unknown"}`);
    return false;
  }

  log.success(version);
  return true;
}

/**
 * Setup is the first command a new contributor runs, so a Node whose major
 * differs from the pin stops it here rather than surfacing later as a CI
 * failure or as every validation check reporting `blocked:toolchain.node`.
 * An undetectable version only warns: it is not evidence of a wrong Node.
 */
function checkNodeVersion() {
  const node = inspectPinnedNode({ pinned: requiredNodeVersion, minimum: minimumNodeVersion });
  if (node.runtimeNote) log.info(node.runtimeNote);
  if (node.state === "matched") {
    log.success(`Node.js ${node.detail}`);
    return true;
  }
  const report = node.state === "mismatched" ? log.error : log.warning;
  report(`Node.js ${node.detail}`);
  console.log(`${c.dim}Fix: ${node.fix}${c.reset}`);
  return node.state !== "mismatched";
}

function checkBunVersion() {
  const bun = inspectPinnedBun({ pinned: requiredBunVersion });
  if (bun.state === "matched") {
    log.success(`Bun ${bun.detail}`);
    return "matched";
  }
  if (bun.state === "mismatched") {
    log.error(`Bun ${bun.detail}`);
    console.log(`${c.dim}Fix: ${bun.fix}${c.reset}`);
    return "mismatched";
  }
  if (bun.path) {
    log.warning(`Bun ${bun.detail}`);
    console.log(`${c.dim}Fix: ${bun.fix}${c.reset}`);
    return "unknown";
  }
  log.error("Bun not found");
  return "missing";
}

function checkDocker() {
  try {
    execSync("docker ps", { stdio: "ignore" });
    const version = commandVersion("docker");
    log.success(version || "Docker available");
    return true;
  } catch {
    log.error("Docker not running or not installed");
    return false;
  }
}

function shouldRunInstall() {
  if (options.installMode === "skip") return false;
  if (options.installMode === "always") return true;
  if (isHost) return true;

  const readiness = dependencyReadiness();
  if (readiness.ready) return false;

  if (fs.existsSync("node_modules")) {
    log.warning(`node_modules exists but install markers are missing (${readiness.missing.join(", ")}); reinstalling.`);
  }

  return true;
}

function installCommand() {
  return isHost ? "bun install" : "bun install --frozen-lockfile";
}

function installEnvironment() {
  return {
    ...process.env,
    // Global libvips can force Sharp into a host C++ source build. Prefer the
    // package-managed prebuilt path for reproducible worktree/container setup.
    SHARP_IGNORE_GLOBAL_LIBVIPS: process.env.SHARP_IGNORE_GLOBAL_LIBVIPS || "1",
  };
}

function ensurePinnedSubmodules() {
  const status = inspectPinnedSubmodules({ cwd: projectRoot });
  const action = resolveSubmoduleSetupAction({
    state: status.state,
    installMode: options.installMode,
  });

  if (action === "none") {
    log.success("Pinned contract submodules are ready");
    return;
  }
  if (action === "initialize") {
    log.info(`Initializing pinned contract submodules (${SUBMODULE_RECOVERY_COMMAND})...`);
    try {
      execSync(SUBMODULE_RECOVERY_COMMAND, { cwd: projectRoot, stdio: "inherit" });
    } catch {
      log.error("Failed to initialize pinned contract submodules");
      log.info(`Retry: ${SUBMODULE_RECOVERY_COMMAND}\n`);
      process.exit(1);
    }
    const initialized = inspectPinnedSubmodules({ cwd: projectRoot });
    if (!initialized.ready) {
      log.error(`Contract submodules remain ${initialized.state} after initialization`);
      process.exit(1);
    }
    log.success("Pinned contract submodules initialized");
    return;
  }

  if (status.state === "uninitialized") {
    log.error("Pinned contract submodules are not initialized and install mode is skip");
    log.info(`Recovery: ${SUBMODULE_RECOVERY_COMMAND}\n`);
  } else {
    log.error(`Pinned contract submodules require human inspection (${status.state})`);
    if (status.detail) log.warning(status.detail);
    log.warning("Setup will not reset mismatched, conflicted, or locally modified submodules.\n");
  }
  process.exit(1);
}

function writeBaselineEnv() {
  const envPath = ".env";
  if (fs.existsSync(envPath)) {
    log.success("Environment already configured\n");
    return;
  }

  if (options.envMode === "skip") {
    log.info("Skipping .env creation by request\n");
    return;
  }

  const shouldCreate = options.envMode === "baseline" || (isIsolated && options.envMode === "auto");
  if (!shouldCreate) return;

  createBaselineEnv(process.cwd(), options.profile);
  log.success("Created non-secret baseline .env for isolated workspace\n");
}

function reportEnvState() {
  if (isCloud) {
    log.info("Skipping .env generation in cloud mode (secrets are injected by the platform)\n");
    return;
  }

  writeBaselineEnv();
  if (fs.existsSync(".env")) return;

  if (fs.existsSync("env.schema")) {
    log.info("No .env yet — run `bun run env:sync` to materialize it from env.schema via `op inject`");
    console.log(`  Or for a portable baseline: ${c.cyan}npm run setup -- --profile isolated${c.reset}\n`);
  } else {
    log.warning("No env.schema found\n");
  }
}

console.log(`\n${c.green}🌱 Green Goods Setup${c.reset}${c.dim} (${options.profile})${c.reset}\n`);

log.info("Checking dependencies...\n");
const hasNode = checkNodeVersion();
const bunStatus = checkBunVersion();
let hasBun = bunStatus !== "missing";
const hasGit = checkCommand("git", "Git");
const hasDocker = isHost ? checkDocker() : false;
const hasForge = checkFoundryVersion();

console.log("");

if (!hasNode || bunStatus === "mismatched" || !hasGit) {
  log.error("Missing required dependencies. Install them and try again.\n");
  console.log(`${c.dim}Required:${c.reset}
  • Node.js ${minimumNodeVersion} or later in the same major (.mise.toml pins ${requiredNodeVersion}): mise install, or https://nodejs.org
  • Bun ${requiredBunVersion} (.mise.toml pin): mise install, or mise exec -- <command>
  • Git: https://git-scm.com\n`);
  process.exit(1);
}

ensurePinnedSubmodules();

if (!hasBun) {
  if (isCloud) {
    log.error("Bun missing in cloud environment — expected to be provided by the runtime image.\n");
    process.exit(1);
  }
  log.warning("Bun not found. Attempting to install...\n");
  hasBun = installBun();
  if (!hasBun) {
    log.error(`Bun ${requiredBunVersion} is required. Run mise install and retry.\n`);
    console.log(`${c.dim}Install: https://bun.sh${c.reset}\n`);
    process.exit(1);
  }
}

if (isHost && !hasDocker) {
  log.warning("Docker not running. Required for indexer development.");
}

let foundryInstalled = hasForge;
if (!hasForge) {
  if (isHost) {
    log.warning(`Foundry ${requiredFoundryVersion} is missing or mismatched. Attempting to install...\n`);
    foundryInstalled = installFoundry();
    if (!foundryInstalled) {
      log.warning("Continuing without Foundry — contract scripts and critical contract push validation will fail until installed.\n");
    }
  } else {
    log.warning(`Foundry ${requiredFoundryVersion} is required for contracts work in this profile.\n`);
  }
}

if (shouldRunInstall()) {
  const command = installCommand();
  log.info(`Installing dependencies (${command})...\n`);
  try {
    execSync(command, { stdio: "inherit", env: installEnvironment() });
    log.success("Dependencies installed\n");
  } catch {
    log.error("Failed to install dependencies\n");
    process.exit(1);
  }
} else {
  log.info("Skipping dependency install\n");
}

reportEnvState();

console.log(`${c.green}✓ Setup complete!${c.reset}\n`);
if (isIsolated) {
  console.log(`${c.cyan}Next steps:${c.reset}
  1. Check frontend readiness: bun run dev:health -- web
  2. Run focused package tests or builds for the task at hand
  3. Start the app, hub, docs, and Storybook: bun run dev -- web
     • With indexed data, using Docker and your own Envio API token: bun run dev -- prod-mirror
  4. Clean local artifacts when done: bun run dev:clean

${c.dim}Isolated setup avoids host installs, secret resolution, Docker starts, browser launches, and service stops.${c.reset}
`);
} else if (!isCloud) {
  console.log(`${c.cyan}Next steps:${c.reset}
  1. If .env is absent, materialize it from 1Password: bun run env:sync
     Keep an existing .env; inspect health before explicitly replacing credentials.
  2. Check environment readiness: bun run dev:health
     • PM2-only fallback check: bun run dev:health -- --profile web
  3. Confirmed transactions affect live Arbitrum. Start local services: bun run dev
     • PM2-only fallback frontend services: bun run dev -- web
  4. Check the connected local services: bun run dev:smoke
  5. Select focused checks: bun run check --plan -- --intent qa

${c.dim}Individual packages:${c.reset}
  • bun run dev -- app    - React PWA (port 3001)
  • bun run dev -- indexer   - Blockchain indexer GraphQL (port 3006)
  • bun run --cwd packages/contracts dev - Local blockchain (Anvil)
`);
}
