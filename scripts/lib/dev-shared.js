/**
 * Shared helpers for dev-environment scripts (setup.js, doctor.js, smoke-web.js,
 * test-e2e.js).
 *
 * Keep this module dependency-free and side-effect-free so it works under
 * both `node` (the canonical entry runtime) and any future bun caller.
 */

import http from "node:http";
import https from "node:https";
import path from "node:path";
import { homedir } from "node:os";
import { accessSync, constants, existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";

// Availability only: a readable skill file does not prove a session loaded it.
export function inspectPersonalSkills({
  home = homedir(),
  claudeConfigDir = process.env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"),
  access = accessSync,
} = {}) {
  const results = [];
  for (const [harness, directory] of [
    ["Codex", path.join(home, ".agents/skills")],
    ["Claude", path.join(claudeConfigDir, "skills")],
  ]) {
    for (const skill of ["pragmatic-programming", "domain-driven-design"]) {
      const file = path.join(directory, skill, "SKILL.md");
      const row = { check: `personal-skill:${harness.toLowerCase()}:${skill}`, path: file };
      try {
        access(file, constants.R_OK);
        const resolvedPath = realpathSync(file);
        if (!statSync(resolvedPath).isFile()) throw Object.assign(new Error("not a file"), { code: "NOT_FILE" });
        results.push({ ...row, level: "pass", title: `${harness}: ${skill} skill file available`,
          detail: `${file} → ${resolvedPath}. Availability does not prove session loading or use.`, fix: "", resolvedPath });
      } catch (error) {
        results.push({ ...row, level: "warn", title: `${harness}: ${skill} skill file unavailable`,
          detail: `${file} (${error.code ?? "unreadable"}).`,
          fix: "Use repository guidance as the fallback; inspect the personal skill path or symlink separately. No automatic repair." });
      }
    }
  }
  return results;
}

// Use the same Docker environment in the launcher and doctor. Only replace a
// missing local socket; custom contexts and remote/live endpoints are intentional.
export function dockerEnvironment({ env = process.env, home = homedir(), exists = existsSync } = {}) {
  const result = { ...env };
  const dockerDirs = [
    path.join(home, ".orbstack/bin"),
    "/Applications/OrbStack.app/Contents/MacOS/xbin",
    "/Applications/Docker.app/Contents/Resources/bin",
    "/usr/local/bin",
  ].filter((dir) => exists(path.join(dir, "docker")));
  result.PATH = [...new Set([...(env.PATH || "").split(path.delimiter), ...dockerDirs])].filter(Boolean).join(path.delimiter);
  const socket = path.join(home, ".orbstack/run/docker.sock");
  const staleDesktopContext = env.DOCKER_CONTEXT === "desktop-linux" &&
    env.DOCKER_HOST === `unix://${path.join(home, ".docker/run/docker.sock")}`;
  if (
    (!env.DOCKER_CONTEXT || staleDesktopContext) && env.DOCKER_HOST?.startsWith("unix://") &&
    !exists(env.DOCKER_HOST.slice(7)) && exists(socket)
  ) {
    result.DOCKER_HOST = `unix://${socket}`;
    if (staleDesktopContext) result.DOCKER_CONTEXT = "orbstack";
  }
  return result;
}

export function assertDockerReady(env = dockerEnvironment()) {
  const result = spawnSync("docker", ["info", "--format", "{{.ServerVersion}}"], {
    env, encoding: "utf8", timeout: 10_000,
  });
  if (result.status !== 0) {
    throw new Error(
      "Docker is unavailable. Open OrbStack or Docker Desktop, check your Docker context/DOCKER_HOST, then rerun bun run dev. No services were started."
    );
  }
  const compose = spawnSync("docker", ["compose", "version", "--short"], {
    env, encoding: "utf8", timeout: 10_000,
  });
  if (compose.status !== 0) throw new Error("Docker Compose is unavailable. Enable Compose before running bun run dev.");
}

/**
 * Find a system Node executable by skipping bun's node shim. Bun installs
 * `~/.bun/bin/node` (a Bun front-end pretending to be Node), so a script
 * launched via `node foo.js` may actually run under Bun. That matters for
 * scripts that depend on Node-specific TLS behavior (`rejectUnauthorized: false`
 * does not work for self-signed mkcert certs under Bun's https client).
 *
 * Returns the absolute path to the first non-bun node on PATH, or an empty
 * string if none is found.
 */
function executableExists(candidate) {
  try {
    accessSync(candidate, constants.X_OK);
    return statSync(candidate).isFile();
  } catch {
    return false;
  }
}

export const NODE_PROBE_TIMEOUTS_MS = Object.freeze([5_000, 10_000]);
export const TOOL_VERSION_PROBE_TIMEOUTS_MS = Object.freeze([5_000, 10_000]);

function isProbeTimeout(result) {
  return result?.error?.code === "ETIMEDOUT";
}

function formatProbeFailure(result) {
  if (result?.error) {
    return `${result.error.code || "error"}: ${result.error.message}`;
  }
  if (result?.signal) {
    return `terminated by ${result.signal}`;
  }
  const firstErrorLine = (result?.stderr || "").trim().split("\n")[0] || "";
  return `exited with status ${result?.status}${firstErrorLine ? ` (${firstErrorLine})` : ""}`;
}

function probeExecutableWithRetry(
  candidate,
  args,
  { spawn = spawnSync, timeoutsMs = NODE_PROBE_TIMEOUTS_MS, parse = (stdout) => stdout.trim() } = {},
) {
  const attempts = timeoutsMs.length > 0 ? timeoutsMs : NODE_PROBE_TIMEOUTS_MS;
  let lastFailure = null;

  for (let index = 0; index < attempts.length; index += 1) {
    const timeout = attempts[index];
    const result = spawn(candidate, args, {
      encoding: "utf8",
      timeout,
    });

    if (!result.error && result.status === 0) {
      const version = parse(result.stdout || "");
      if (version) {
        return { ok: true, version, attempts: index + 1, failure: null };
      }
      return {
        ok: false,
        version: "",
        attempts: index + 1,
        failure: {
          candidate,
          kind: "empty",
          detail: "exited 0 without printing a version",
        },
      };
    }

    if (isProbeTimeout(result)) {
      lastFailure = {
        candidate,
        kind: "timeout",
        detail: `timed out after ${timeout}ms`,
      };
      continue;
    }

    // Real failures (missing executable, permission error, non-zero exit,
    // non-timeout signal) stop immediately instead of retrying and masking them.
    return {
      ok: false,
      version: "",
      attempts: index + 1,
      failure: {
        candidate,
        kind: "error",
        detail: formatProbeFailure(result),
      },
    };
  }

  return {
    ok: false,
    version: "",
    attempts: attempts.length,
    failure: lastFailure ?? { candidate, kind: "timeout", detail: "timed out" },
  };
}

export function probeNodeVersionDetails(candidate, options = {}) {
  return probeExecutableWithRetry(
    candidate,
    ["-p", "process.versions.bun ? `bun:${process.versions.bun}` : process.versions.node"],
    options,
  );
}

export function probeNodeVersion(candidate, options) {
  return probeNodeVersionDetails(candidate, options).version;
}

export function probeBunVersionDetails(candidate, options = {}) {
  return probeExecutableWithRetry(candidate, ["--version"], {
    timeoutsMs: TOOL_VERSION_PROBE_TIMEOUTS_MS,
    ...options,
    parse: (stdout) => (stdout || "").trim().split("\n")[0]?.trim() || "",
  });
}

export function probeBunVersion(candidate, options) {
  return probeBunVersionDetails(candidate, options).version;
}

function isSupportedSystemNode(version) {
  const major = majorVersion(version);
  return major !== null && major >= 22;
}

function miseDataDirectory(env = process.env) {
  return env.MISE_DATA_DIR || path.join(homedir(), ".local/share/mise");
}

function nodeExecutableName() {
  return process.platform === "win32" ? "node.exe" : "node";
}

function bunExecutableName() {
  return process.platform === "win32" ? "bun.exe" : "bun";
}

/** True for the `node` Bun injects into the environment of a `bun run` child. */
function isBunNodeShimDirectory(entry) {
  return entry.includes("bun-node") || entry.includes(`${path.sep}.bun${path.sep}bin`);
}

function isDevMachineBinDirectory(entry) {
  const normalized = entry.replaceAll("\\", "/").replace(/\/+$/, "");
  return normalized.endsWith("/dev-machine/bin") || normalized.endsWith("/.local/share/dev-machine/bin");
}

function nodeCandidates({ cwd = process.cwd(), env = process.env } = {}) {
  const executable = nodeExecutableName();
  const miseData = miseDataDirectory(env);
  const candidates = [];

  // Prefer the direct pinned mise install when present on disk: it avoids slow
  // mise shim startup under load and takes precedence over newer majors on PATH.
  const pinnedNode = (pinnedMiseTools(cwd).node ?? "").replace(/^v/, "");
  if (pinnedNode) {
    const pinnedInstall = path.join(miseData, "installs/node", pinnedNode, "bin", executable);
    if (executableExists(pinnedInstall)) {
      candidates.push(pinnedInstall);
    }
  }

  candidates.push(path.join(miseData, "shims", executable));
  if (env.NODE) candidates.push(env.NODE);

  const pathEntries = (env.PATH || "").split(path.delimiter);
  for (const entry of pathEntries) {
    if (!entry || isBunNodeShimDirectory(entry)) {
      continue;
    }
    candidates.push(path.join(entry, executable));
  }

  const miseNodeRoot = path.join(miseData, "installs/node");
  try {
    for (const version of readdirSync(miseNodeRoot).sort().reverse()) {
      candidates.push(path.join(miseNodeRoot, version, "bin", executable));
    }
  } catch {
    // mise is optional; PATH candidates above are enough on most machines.
  }

  return candidates;
}

export function findCompatibleNode({
  isSupported = isSupportedSystemNode,
  candidates,
  cwd = process.cwd(),
  env = process.env,
  probe,
  exists = executableExists,
  onProbeFailure,
} = {}) {
  const candidateList = candidates ?? nodeCandidates({ cwd, env });
  const seen = new Set();

  for (const candidate of candidateList) {
    if (!exists(candidate)) continue;

    let key = candidate;
    try {
      key = realpathSync(candidate);
    } catch {
      // Fall back to the literal candidate path.
    }
    if (seen.has(key)) continue;
    seen.add(key);

    let version = "";
    try {
      if (probe) {
        version = probe(candidate);
      } else {
        const result = probeNodeVersionDetails(candidate);
        version = result.version;
        if (!result.ok && result.failure && onProbeFailure) {
          onProbeFailure(result.failure);
        }
      }
    } catch (error) {
      if (onProbeFailure) {
        onProbeFailure({
          candidate,
          kind: "error",
          detail: error instanceof Error ? error.message : String(error),
        });
      }
      continue;
    }
    if (!version || version.startsWith("bun:")) continue;
    if (isSupported(version)) return candidate;
  }

  return "";
}

export function findSystemNode({ cwd = process.cwd(), env = process.env, onProbeFailure } = {}) {
  const candidates = nodeCandidates({ cwd, env });
  const probeCache = new Map();
  const cachedProbe = (candidate) => {
    if (!probeCache.has(candidate)) {
      const result = probeNodeVersionDetails(candidate);
      probeCache.set(candidate, result);
      if (!result.ok && result.failure && onProbeFailure) {
        onProbeFailure(result.failure);
      }
    }
    return probeCache.get(candidate).version;
  };
  const pinned = (pinnedMiseTools(cwd).node ?? "").replace(/^v/, "");
  const isPinnedMajor = pinned
    ? (version) => majorVersion(version) === majorVersion(pinned)
    : isSupportedSystemNode;
  return (
    (pinned && findCompatibleNode({ isSupported: (version) => version === pinned, candidates, probe: cachedProbe })) ||
    findCompatibleNode({ isSupported: isPinnedMajor, candidates, probe: cachedProbe }) ||
    findCompatibleNode({ isSupported: isSupportedSystemNode, candidates, probe: cachedProbe }) ||
    findCompatibleNode({ isSupported: () => true, candidates, probe: cachedProbe })
  );
}

function findMiseConfig(startDirectory) {
  let directory = path.resolve(startDirectory || process.cwd());
  while (true) {
    try {
      return readFileSync(path.join(directory, ".mise.toml"), "utf8");
    } catch {
      const parent = path.dirname(directory);
      if (parent === directory) return "";
      directory = parent;
    }
  }
}

function pinnedMiseTools(cwd) {
  const tools = {};
  let inTools = false;
  for (const line of findMiseConfig(cwd).split("\n")) {
    const section = line.match(/^\s*\[([^\]]+)]/);
    if (section) {
      inTools = section[1] === "tools";
      continue;
    }
    if (!inTools) continue;
    const tool = line.match(/^\s*(node|bun|foundry)\s*=\s*["']([^"']+)["']/);
    if (tool) tools[tool[1]] = tool[2];
  }
  return tools;
}

export function readPinnedMiseTools(cwd = process.cwd()) {
  const tools = pinnedMiseTools(cwd);
  return {
    node: (tools.node ?? "").replace(/^v/, ""),
    bun: (tools.bun ?? "").replace(/^v/, ""),
    foundry: (tools.foundry ?? "").replace(/^v/, ""),
  };
}

const EXACT_VERSION_PATTERN = /^\d+\.\d+\.\d+$/;

/**
 * The exact Node version `.mise.toml` pins. CI installs this version, and the
 * validation policy blocks every check whose toolchain differs from it, so
 * setup and the doctor report against the pin instead of a floor of their own.
 */
export function readPinnedNodeVersion(cwd = process.cwd()) {
  const pinned = (pinnedMiseTools(cwd).node ?? "").replace(/^v/, "");
  if (!EXACT_VERSION_PATTERN.test(pinned)) {
    throw new Error(".mise.toml must pin Node to an exact x.y.z version");
  }
  return pinned;
}

/**
 * The exact Bun version `.mise.toml` pins. CI and packageManager enforce this
 * exact release so lockfiles and contract tooling stay aligned.
 */
export function readPinnedBunVersion(cwd = process.cwd()) {
  const pinned = (pinnedMiseTools(cwd).bun ?? "").replace(/^v/, "");
  if (!EXACT_VERSION_PATTERN.test(pinned)) {
    throw new Error(".mise.toml must pin Bun to an exact x.y.z version");
  }
  return pinned;
}

/**
 * The lowest Node `package.json` engines accepts. `.mise.toml` names one exact
 * version, but engines is what declares the supported range, so a contributor
 * inside it is not stopped and one below it is.
 */
export function readEnginesNodeFloor(cwd = process.cwd()) {
  const manifest = JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
  const floor = (manifest.engines?.node ?? "").match(/>=\s*v?(\d+\.\d+\.\d+)/)?.[1] ?? "";
  if (!floor) {
    throw new Error("package.json engines.node must declare a >=x.y.z floor");
  }
  return floor;
}

/** True when `version` is at or above `floor`, comparing major, minor, then patch. */
function isAtLeastVersion(version, floor) {
  if (!floor) return true;
  const parts = (value) => value.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const [major, minor, patch] = parts(version);
  const [floorMajor, floorMinor, floorPatch] = parts(floor);
  if (major !== floorMajor) return major > floorMajor;
  if (minor !== floorMinor) return minor > floorMinor;
  return patch >= floorPatch;
}

export function isAcceptedNodeVersion(version, { pinned, minimum } = {}) {
  if (!version || !pinned) return false;
  const major = majorVersion(version);
  const pinnedMajor = majorVersion(pinned);
  return major !== null && pinnedMajor !== null && major === pinnedMajor && isAtLeastVersion(version, minimum);
}

/**
 * The first `node` on PATH, skipping the shim Bun injects into a `bun run`
 * child. `process.versions.node` cannot answer this: under `bun run` the
 * interpreter is Bun, and the Node version it reports is an emulation rather
 * than the Node that `node scripts/dev/<script>.js` will run.
 */
function firstNodeOnPath({ env, probe, exists }) {
  const executable = nodeExecutableName();
  for (const entry of (env.PATH || "").split(path.delimiter)) {
    if (!entry || isBunNodeShimDirectory(entry)) continue;
    const candidate = path.join(entry, executable);
    if (!exists(candidate)) continue;
    let version = "";
    try {
      version = probe(candidate);
    } catch {
      version = "";
    }
    // A shim that answers as Bun is the one this walk exists to look past. A shim
    // that answers nothing is broken, and `node ...` resolves to it rather than
    // falling through to a later entry, so report it instead of searching on.
    if (version.startsWith("bun:")) continue;
    return { path: candidate, version };
  }
  return { path: "", version: "" };
}

function firstBunOnPath({ env, probe, exists }) {
  const executable = bunExecutableName();
  // On POSIX an explicit empty slot means the working directory. An unset PATH has no slots.
  for (const entry of env.PATH?.split(path.delimiter) ?? []) {
    if (!entry && process.platform === "win32") continue;
    const candidate = path.resolve(entry, executable);
    if (!exists(candidate)) continue;
    let version = "";
    try {
      version = probe(candidate);
    } catch {
      version = "";
    }
    return { path: candidate, version };
  }
  return { path: "", version: "" };
}

/**
 * Where mise keeps the Node this repository pins, most specific first. The
 * repair worth suggesting is the pinned toolchain, so this deliberately does
 * not go looking for some other Node of the same major on PATH.
 */
function pinnedNodeCandidates(pinned, env) {
  const executable = nodeExecutableName();
  const miseData = miseDataDirectory(env);
  return [
    path.join(miseData, "installs/node", pinned, "bin", executable),
    path.join(miseData, "shims", executable),
  ];
}

function pinnedBunCandidates(pinned, env) {
  const executable = bunExecutableName();
  const miseData = miseDataDirectory(env);
  return [
    path.join(miseData, "installs/bun", pinned, "bin", executable),
    path.join(miseData, "shims", executable),
  ];
}

/**
 * Compare the Node that runs this repository's scripts against the toolchain
 * this repository accepts, as `"matched"`, `"mismatched"`, or `"unknown"`.
 *
 * The accepted range is `package.json` engines, whose upper bound is the pinned
 * major: a contributor on the engines floor is not stopped, a different major
 * is, and so is a version below the floor even when its major matches. `fix`
 * prefers a PATH change when mise already holds the pinned version, because
 * that is the entire repair on a machine whose mise shims sit behind another
 * Node.
 */
export function inspectPinnedNode({
  pinned,
  minimum,
  env = process.env,
  bunRuntime = process.versions.bun ?? "",
  interpreterNode = process.versions.node ?? "",
  checkPath = false,
  probe = probeNodeVersion,
  exists = executableExists,
} = {}) {
  const pinnedMajor = majorVersion(pinned);
  // Outside Bun the interpreter running this script is the `node` the machine
  // resolved for it, so read it directly: no probe is cheaper or more accurate.
  // Under `bun run` (or when inspecting a candidate PATH explicitly) walk PATH
  // for the Node that `node scripts/...` will run.
  const detected = checkPath || bunRuntime
    ? firstNodeOnPath({ env, probe, exists })
    : { path: "", version: interpreterNode };
  const major = majorVersion(detected.version);
  const accepted = (version) => isAcceptedNodeVersion(version, { pinned, minimum });
  const state = major === null ? "unknown" : accepted(detected.version) ? "matched" : "mismatched";

  const installed = state === "matched"
    ? detected.path
    : findCompatibleNode({
        isSupported: accepted,
        candidates: pinnedNodeCandidates(pinned, env),
        probe,
        exists,
      });

  const where = detected.path ? ` at ${detected.path}` : "";
  return {
    state,
    pinned,
    version: detected.version,
    path: detected.path,
    detail: state === "matched"
      ? `v${detected.version}${where}; .mise.toml pins ${pinned}.`
      : state === "mismatched"
        ? major === pinnedMajor
          ? `v${detected.version}${where}; package.json engines requires >=${minimum}, and .mise.toml pins ${pinned}.`
          : `v${detected.version}${where}; .mise.toml pins ${pinned} and CI runs that major only.`
        : detected.path
          ? `Node at ${detected.path} answered no version; .mise.toml pins ${pinned}.`
          : `No Node on PATH outside Bun's shim; .mise.toml pins ${pinned}.`,
    fix: state === "matched"
      ? ""
      : installed
        ? `Put the pinned Node first on PATH: export PATH="${path.dirname(installed)}:$PATH"`
        : `Install Node ${pinnedMajor}: run mise install from the repository root, or install ${pinned} from nodejs.org.`,
    // `bun run` scripts execute under Bun's node shim, so name the interpreter
    // whose reported version this check deliberately ignored.
    runtimeNote: !checkPath && bunRuntime
      ? `Bun ${bunRuntime} ran this check and emulates Node ${interpreterNode}; the pinned-Node check reads PATH instead.`
      : "",
  };
}

/**
 * Compare the first `bun` on PATH against the exact version `.mise.toml` pins.
 */
export function inspectPinnedBun({
  pinned,
  env = process.env,
  probe = probeBunVersion,
  exists = executableExists,
} = {}) {
  const detected = firstBunOnPath({ env, probe, exists });
  const normalizedVersion = detected.version.replace(/^v/, "").trim();
  const hasVersion = EXACT_VERSION_PATTERN.test(normalizedVersion);
  const state = !hasVersion ? "unknown" : normalizedVersion === pinned ? "matched" : "mismatched";

  let installed = "";
  if (state !== "matched") {
    for (const candidate of pinnedBunCandidates(pinned, env)) {
      if (!exists(candidate)) continue;
      let version = "";
      try {
        version = probe(candidate).replace(/^v/, "").trim();
      } catch {
        continue;
      }
      if (version === pinned) {
        installed = candidate;
        break;
      }
    }
  } else {
    installed = detected.path;
  }

  const where = detected.path ? ` at ${detected.path}` : "";
  return {
    state,
    pinned,
    version: normalizedVersion,
    path: detected.path,
    detail: state === "matched"
      ? `${normalizedVersion}${where}; .mise.toml pins ${pinned}.`
      : state === "mismatched"
        ? `${normalizedVersion}${where}; .mise.toml pins ${pinned}.`
        : detected.path
          ? `Bun at ${detected.path} answered no version; .mise.toml pins ${pinned}.`
          : `No Bun on PATH; .mise.toml pins ${pinned}.`,
    fix: state === "matched"
      ? ""
      : installed
        ? `Put the pinned Bun first on PATH: export PATH="${path.dirname(installed)}:$PATH" (or run with mise exec -- <command>).`
        : `Install Bun ${pinned} from .mise.toml: run mise install from the repository root, or run with mise exec -- <command>.`,
  };
}

export function assertPinnedBun({
  cwd = process.cwd(),
  env = process.env,
  required = false,
  probe = probeBunVersion,
  exists = executableExists,
} = {}) {
  const pinned = readPinnedBunVersion(cwd);
  const inspection = inspectPinnedBun({ pinned, env, probe, exists });
  if (inspection.state === "matched") {
    return { ok: true, skipped: false, message: "", ...inspection };
  }
  if (inspection.state === "unknown" && !inspection.path && !required) {
    return { ok: true, skipped: true, message: "", ...inspection };
  }
  const message = inspection.state === "mismatched"
    ? `Bun ${inspection.version} does not match .mise.toml (pins Bun ${pinned}). ${inspection.fix}`
    : `${inspection.detail} ${inspection.fix}`;
  return { ok: false, skipped: false, message, ...inspection };
}

export function pinnedToolchainPathEntries({
  cwd = process.cwd(),
  env = process.env,
  node = "",
  exists = executableExists,
  includeShimsFallback = false,
} = {}) {
  const entries = [];
  const tools = readPinnedMiseTools(cwd);
  const miseData = miseDataDirectory(env);
  let missingPinnedInstall = false;

  if (tools.bun) {
    const bun = path.join(miseData, "installs/bun", tools.bun, "bin", bunExecutableName());
    if (exists(bun)) entries.push(path.dirname(bun));
    else missingPinnedInstall = true;
  }
  if (tools.foundry) {
    let foundFoundry = false;
    for (const forge of [
      path.join(miseData, "installs/foundry", tools.foundry, "forge"),
      path.join(miseData, "installs/foundry", tools.foundry, "bin", "forge"),
    ]) {
      if (!exists(forge)) continue;
      entries.push(path.dirname(forge));
      foundFoundry = true;
      break;
    }
    if (!foundFoundry) missingPinnedInstall = true;
  }
  if (node) {
    entries.push(path.dirname(node));
  } else if (tools.node) {
    const pinnedNode = path.join(miseData, "installs/node", tools.node, "bin", nodeExecutableName());
    if (exists(pinnedNode)) entries.push(path.dirname(pinnedNode));
    else missingPinnedInstall = true;
  }

  if (includeShimsFallback && missingPinnedInstall) {
    const shimsDir = path.join(miseData, "shims");
    if (exists(path.join(shimsDir, nodeExecutableName())) || exists(path.join(shimsDir, bunExecutableName()))) {
      entries.push(shimsDir);
    }
  }

  return [...new Set(entries)];
}

export function withPinnedToolchainEnv({
  cwd = process.cwd(),
  env = process.env,
  node = "",
  stripBunNodeShims = false,
  preserveDevMachineFirst = false,
  includeShimsFallback = false,
  exists = executableExists,
} = {}) {
  const pinnedEntries = pinnedToolchainPathEntries({
    cwd,
    env,
    node,
    exists,
    includeShimsFallback,
  });
  const currentEntries = (env.PATH || "")
    .split(path.delimiter)
    .filter(Boolean)
    .filter((entry) => !stripBunNodeShims || !entry.includes("bun-node"));

  const devMachineEntries = preserveDevMachineFirst
    ? currentEntries.filter((entry) => isDevMachineBinDirectory(entry))
    : [];
  const pathEntries = [
    ...devMachineEntries,
    ...pinnedEntries,
    ...currentEntries,
  ];
  return {
    ...env,
    ...(node ? { NODE: node, npm_node_execpath: node } : {}),
    PATH: [...new Set(pathEntries)].join(path.delimiter),
  };
}

function reexecEnvironment(node, cwd, sentinel, extraEnv = {}) {
  return {
    ...withPinnedToolchainEnv({ cwd, env: process.env, node }),
    ...extraEnv,
    [sentinel]: "1",
  };
}

export function reexecUnderCompatibleNodeIfNeeded({
  scriptPath,
  sentinel,
  cwd,
  configRoot = cwd,
  isSupported = isSupportedSystemNode,
  spawn = spawnSync,
  exit = (code) => process.exit(code),
  candidates,
  probe,
  exists,
  onProbeFailure,
  extraEnv,
}) {
  if (process.env[sentinel] === "1") return false;
  if (!process.versions.bun && isSupported(process.versions.node || "")) return false;

  const compatibleNode = findCompatibleNode({
    isSupported,
    candidates,
    cwd: configRoot,
    probe,
    exists,
    onProbeFailure,
  });
  if (!compatibleNode) return false;
  const result = spawn(compatibleNode, [scriptPath, ...process.argv.slice(2)], {
    cwd,
    env: reexecEnvironment(compatibleNode, configRoot, sentinel, extraEnv),
    stdio: "inherit",
  });
  if (result.error) return false;
  exit(result.status ?? (result.signal ? 1 : 0));
  return true;
}

/**
 * Re-exec the current script under system Node when the runtime is Bun.
 * The first invocation finds system Node, re-spawns the script with stdio
 * inherited, and exits with the child's status. The re-exec sets a sentinel
 * env var so subsequent invocations no-op.
 *
 * Pass `{ scriptPath, sentinel, cwd }`:
 *   - scriptPath: absolute path of the script (use `fileURLToPath(import.meta.url)`)
 *   - sentinel:  env-var name to set on re-exec (e.g. "GREEN_GOODS_E2E_NODE_REEXEC")
 *   - cwd:       working directory for the spawned child (usually the project root)
 */
export function reexecUnderSystemNodeIfNeeded({
  scriptPath,
  sentinel,
  cwd,
  configRoot = cwd,
  onProbeFailure,
  extraEnv,
}) {
  if (!process.versions.bun || process.env[sentinel] === "1") return;
  const systemNode = findSystemNode({ cwd: configRoot, onProbeFailure });
  if (!systemNode) return;
  const result = spawnSync(systemNode, [scriptPath, ...process.argv.slice(2)], {
    cwd,
    env: reexecEnvironment(systemNode, configRoot, sentinel, extraEnv),
    stdio: "inherit",
  });
  if (result.error) return;
  process.exit(result.status ?? (result.signal ? 1 : 0));
}

export function commandExists(cmd) {
  const probe = process.platform === "win32" ? `where ${cmd}` : `command -v ${cmd}`;
  return spawnSync(probe, { shell: true, stdio: "ignore" }).status === 0;
}

export function commandVersion(cmd) {
  // Node-running-under-bun reports the bun runtime version via `node --version`,
  // not the system node — read process.versions.node directly to stay honest.
  if (cmd === "node" && process.versions.node) {
    return `v${process.versions.node}`;
  }

  const result = spawnSync(cmd, ["--version"], { encoding: "utf8" });
  if (result.status !== 0) return "";
  return `${result.stdout || result.stderr}`.trim().split("\n")[0] || "";
}

export function majorVersion(version) {
  const match = version.match(/(\d+)/);
  return match ? Number.parseInt(match[1], 10) : null;
}

export const SUBMODULE_RECOVERY_COMMAND = "git submodule update --init --recursive";

const submoduleStateByPrefix = {
  " ": "ready",
  "-": "uninitialized",
  "+": "mismatched",
  U: "conflicted",
};

/**
 * Parse `git submodule status --recursive` without reading or changing the filesystem.
 */
export function parseSubmoduleStatus({ stdout = "", status = 0, error = null } = {}) {
  if (error || status !== 0) {
    return {
      state: "command-error",
      ready: false,
      entries: [],
      detail: error?.message || `git submodule status exited with ${status}`,
    };
  }

  const entries = [];
  for (const line of stdout.split(/\r?\n/).filter(Boolean)) {
    const match = line.match(/^(.)([0-9a-f]+)\s+(\S+)/i);
    const state = match ? submoduleStateByPrefix[match[1]] : null;
    if (!match || !state) {
      return {
        state: "command-error",
        ready: false,
        entries,
        detail: `Unrecognized git submodule status line: ${line}`,
      };
    }
    entries.push({ state, commit: match[2], path: match[3] });
  }

  const state = ["conflicted", "mismatched", "uninitialized"].find((candidate) =>
    entries.some((entry) => entry.state === candidate),
  ) ?? "ready";
  return { state, ready: state === "ready", entries, detail: "" };
}

export function inspectPinnedSubmodules({ cwd = process.cwd(), run = spawnSync } = {}) {
  const result = run("git", ["submodule", "status", "--recursive"], {
    cwd,
    encoding: "utf8",
  });
  const parsed = parseSubmoduleStatus(result);
  if (!parsed.ready) return parsed;

  const dirty = run(
    "git",
    [
      "status",
      "--porcelain=v1",
      "--ignore-submodules=none",
      "--",
      "packages/contracts/lib/kernel",
      "packages/contracts/lib/tokenbound",
    ],
    { cwd, encoding: "utf8" },
  );
  if (dirty.error || dirty.status !== 0) {
    return {
      ...parsed,
      state: "command-error",
      ready: false,
      detail: dirty.error?.message || `git status exited with ${dirty.status}`,
    };
  }
  if ((dirty.stdout || "").trim()) {
    return {
      ...parsed,
      state: "modified",
      ready: false,
      detail: String(dirty.stdout).trim(),
    };
  }
  return parsed;
}

export function resolveSubmoduleSetupAction({ state, installMode }) {
  if (state === "ready") return "none";
  if (state === "uninitialized" && installMode !== "skip") return "initialize";
  return "stop";
}

export function profileRequiresContractSubmodules(profile) {
  return profile === "contracts" || profile === "full";
}

/**
 * The variables that bind git to one repository, as listed by `git rev-parse --local-env-vars`.
 *
 * git exports GIT_DIR to every hook it runs in a linked worktree, and a git that inherits it
 * ignores `cwd` and `-C`. A test fixture under the push gate therefore works on the repository
 * being pushed: its `git init` marks that repository bare, its `git config user.name` lands in
 * the config every worktree shares, and its commits land on the pushed branch, all while the
 * test passes.
 */
export const REPOSITORY_LOCAL_GIT_VARIABLES = Object.freeze([
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_CONFIG",
  "GIT_CONFIG_PARAMETERS",
  "GIT_CONFIG_COUNT",
  "GIT_OBJECT_DIRECTORY",
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_IMPLICIT_WORK_TREE",
  "GIT_GRAFT_FILE",
  "GIT_INDEX_FILE",
  "GIT_NO_REPLACE_OBJECTS",
  "GIT_REPLACE_REF_BASE",
  "GIT_PREFIX",
  "GIT_INTERNAL_SUPER_PREFIX",
  "GIT_SHALLOW_FILE",
  "GIT_COMMON_DIR",
]);

/** Remove them from `environment` in place, so `cwd` decides which repository git works on. */
export function clearRepositoryLocalGitVariables(environment = process.env) {
  for (const variable of REPOSITORY_LOCAL_GIT_VARIABLES) delete environment[variable];
  return environment;
}

/**
 * Environment for git in a throwaway fixture repository. It inherits no GIT_* variable, reads no
 * developer or machine config (signing, hooks, templates), and carries its own identity, so a
 * fixture never has a reason to write one into a config file.
 */
export function fixtureGitEnvironment(environment = process.env) {
  const inherited = Object.entries(environment).filter(([variable]) => !variable.startsWith("GIT_"));
  return {
    ...Object.fromEntries(inherited),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_SYSTEM: "/dev/null",
    GIT_AUTHOR_NAME: "Fixture",
    GIT_AUTHOR_EMAIL: "fixture@example.invalid",
    GIT_COMMITTER_NAME: "Fixture",
    GIT_COMMITTER_EMAIL: "fixture@example.invalid",
  };
}

/** Inspect Git's effective pre-push chain per checkout without running or repairing hooks. */
export function inspectWorktreeHooks({ cwd = process.cwd(), env = process.env, run = spawnSync } = {}) {
  const git = (root, args) => run("git", args, {
    cwd: root, encoding: "utf8", timeout: 5000,
    env: clearRepositoryLocalGitVariables({ ...env }),
  });
  const inventory = git(cwd, ["worktree", "list", "--porcelain", "-z"]);
  if (inventory.error || inventory.status !== 0 || !String(inventory.stdout ?? "").trim()) {
    return [{ check: "worktree-hooks", state: "git-error", level: "warn",
      title: "Worktree hook inventory unavailable", detail: "Git could not list registered worktrees.",
      fix: "Inspect git worktree list from the owning checkout; no repair was attempted." }];
  }
  const worktrees = String(inventory.stdout).split("\0\0").filter(Boolean).map((block) => {
    const fields = block.split("\0");
    return { checkout: fields.find((field) => field.startsWith("worktree "))?.slice(9),
      bare: fields.includes("bare") };
  });
  return worktrees.map(({ checkout, bare }) => {
    const row = { check: "worktree-hooks", checkout, level: "warn", state: "inactive",
      title: `Pre-push hook: ${checkout}`, detail: "Checkout is absent or bare; no hook was inspected.",
      fix: "Ask the checkout owner to review its registration. Doctor never removes or retargets worktrees." };
    if (!checkout || bare || !existsSync(path.join(checkout, ".git"))) return row;
    const resolved = git(checkout, ["rev-parse", "--path-format=absolute", "--git-path", "hooks/pre-push"]);
    if (resolved.error || resolved.status !== 0) return { ...row, state: "git-error", detail: "Git could not resolve the effective pre-push path." };
    const hookPath = String(resolved.stdout).trim();
    row.hookPath = hookPath;
    row.fix = "Review this checkout's package.json prepare command and setup instructions with its owner. Run bun run prepare there only after selecting that repair; no install or Git config change was made.";
    const readable = (file) => {
      try { accessSync(file, constants.R_OK); return statSync(file).isFile(); } catch { return false; }
    };
    if (!readable(hookPath)) return { ...row, state: "missing-dispatcher", detail: `Missing or unreadable dispatcher: ${hookPath}` };
    try { accessSync(hookPath, constants.X_OK); } catch {
      return { ...row, state: "nonexecutable-dispatcher", detail: `Git cannot execute ${hookPath}` };
    }
    const dispatcher = readFileSync(hookPath, "utf8");
    let target = hookPath;
    if (path.basename(path.dirname(hookPath)) === "_" && dispatcher.includes('. "$(dirname "$0")/h"')) {
      const helper = path.join(path.dirname(hookPath), "h");
      if (!readable(helper)) return { ...row, state: "missing-helper", detail: `Missing Husky helper: ${helper}` };
      const helperBody = readFileSync(helper, "utf8");
      if (!helperBody.includes('s=$(dirname "$(dirname "$0")")/$n') || !helperBody.includes('sh -e "$s" "$@"')) {
        return { ...row, state: "unverified-hook", detail: `Custom Husky helper at ${helper}; its dispatch chain needs owner review.` };
      }
      target = path.join(path.dirname(path.dirname(hookPath)), "pre-push");
      if (!readable(target)) return { ...row, state: "missing-target", detail: `Husky silently skips this missing target: ${target}` };
    }
    const body = readFileSync(target, "utf8");
    if (!body.includes("node scripts/dev/node-cli.js scripts/dev/ci-local.js")) {
      return { ...row, state: "unverified-hook", detail: `Custom or older hook at ${target}; its dispatch chain needs owner review.` };
    }
    // Even an absolute dispatcher runs its target with the pushed checkout as cwd.
    const missing = ["scripts/dev/node-cli.js", "scripts/dev/ci-local.js"]
      .map((file) => path.join(checkout, file)).filter((file) => !readable(file));
    if (missing.length) return { ...row, state: "missing-tooling", detail: `This branch lacks gate tooling: ${missing.join(", ")}` };
    if (env.HUSKY === "0") return { ...row, state: "disabled", detail: "HUSKY=0 disables dispatch in this environment." };
    return { ...row, state: "available", level: "pass", targetPath: target, fix: "",
      detail: `Files available: ${hookPath} → ${target}. Static inspection does not prove execution, user init behavior, or agent harness loading.` };
  });
}

const SHARED_GIT_SETTINGS = "^(user\\.(name|email)|core\\.(bare|worktree)|commit\\.gpgsign)$";

/**
 * Read, from the config every worktree shares, the settings a leaking fixture overwrites.
 * Returns null where there is no repository to read.
 */
export function readSharedGitSettings({ cwd = process.cwd(), run = spawnSync } = {}) {
  const result = run("git", ["config", "--local", "--get-regexp", SHARED_GIT_SETTINGS], {
    cwd,
    encoding: "utf8",
    env: clearRepositoryLocalGitVariables({ ...process.env }),
  });
  // git exits 1 when nothing matches, which is the healthy state for the identity settings.
  if (result.error || ![0, 1].includes(result.status)) return null;

  const settings = {};
  for (const line of (result.stdout ?? "").split(/\r?\n/).filter(Boolean)) {
    const separator = line.indexOf(" ");
    if (separator === -1) settings[line] = "";
    else settings[line.slice(0, separator)] = line.slice(separator + 1);
  }
  return settings;
}

// RFC 2606 and RFC 6761 reserve these domains for documentation and tests. No contributor
// commits from one, so an identity there was written by a fixture.
const RESERVED_MAIL_DOMAIN = /(?:@|\.)(?:example\.(?:com|net|org)|test|example|invalid|localhost)$/i;

/** True for an address no contributor can own, which is what a leaked fixture identity looks like. */
export function isReservedTestEmail(email) {
  return RESERVED_MAIL_DOMAIN.test(email ?? "");
}

function shellQuote(value) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

/**
 * A fixture identity already sitting in `readSharedGitSettings` output, left by an earlier leak
 * from any worktree. `problems` and `repairs` are empty for a healthy config, and a
 * contributor's own per-repository identity is healthy.
 */
export function findInheritedFixtureIdentity(settings) {
  const email = settings?.["user.email"] ?? "";
  if (!isReservedTestEmail(email)) return { problems: [], repairs: [] };
  const problems = [`user.email is ${email}, an address reserved for tests`];
  const repairs = ["git config --local --unset-all user.name", "git config --local --unset-all user.email"];
  // The fixtures that write an identity also turn signing off and can mark the repository bare.
  // Beside their identity those are their writes too, so restore them in the same repair.
  if (settings["commit.gpgsign"]?.toLowerCase() === "false") {
    problems.push("commit.gpgsign is false, which the same fixtures write");
    repairs.push("git config --local --unset-all commit.gpgsign");
  }
  if (settings["core.bare"]?.toLowerCase() === "true") {
    problems.push("core.bare is true, which the same fixtures write");
    repairs.push("git config --local core.bare false");
  }
  return { problems, repairs };
}

/**
 * The shared settings that differ between two `readSharedGitSettings` results taken around a
 * validation run, each with the command that restores it. A leaking fixture passes its own
 * test, so this difference is the only place it shows.
 */
export function findSharedGitSettingChanges(before, after) {
  const problems = [];
  const repairs = [];
  if (!before || !after) return { problems, repairs };

  for (const setting of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (before[setting] === after[setting]) continue;
    const was = before[setting] === undefined ? "unset" : before[setting];
    const is = after[setting] === undefined ? "unset" : after[setting];
    problems.push(`${setting} changed from ${was} to ${is} while validation ran`);
    repairs.push(
      before[setting] === undefined
        ? `git config --local --unset-all ${setting}`
        : `git config --local ${setting} ${shellQuote(before[setting])}`,
    );
  }
  return { problems, repairs };
}

const VITEST_WORKER_MEMORY_BYTES = 2 * 1024 ** 3;

export function resolveVitestMaxWorkers({ cpus, totalMemoryBytes, ci, share = 1 }) {
  if (ci) return undefined;

  const cpuLimit = Math.max(2, Math.floor(cpus) - 1);
  const memoryLimit = Math.floor(totalMemoryBytes / VITEST_WORKER_MEMORY_BYTES);
  const packageShare = Math.max(1, Math.floor(share));
  const sharedLimit = Math.floor(Math.min(cpuLimit, memoryLimit) / packageShare);

  return Math.min(cpuLimit, Math.max(2, sharedLimit));
}

/**
 * GET a URL, resolving with `{ ok, statusCode? | error? }`. Self-signed certs
 * are accepted (vite-plugin-mkcert generates one per dev session).
 *
 * The URL is parsed into hostname/port/path before being passed to `client.get`
 * because Bun's `https.get(urlString, options)` form doesn't honor
 * `rejectUnauthorized: false` reliably — using the explicit options object
 * guarantees the TLS option is applied.
 */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

export function requestUrl(url, timeoutMs = 2500) {
  const parsed = new URL(url);
  if (parsed.protocol === "https:" && !LOOPBACK_HOSTS.has(parsed.hostname)) {
    throw new Error(
      `requestUrl is a dev-only probe and refuses non-loopback HTTPS targets: ${url}`,
    );
  }
  const isHttps = parsed.protocol === "https:";
  const client = isHttps ? https : http;

  return new Promise((resolve) => {
    let settled = false;
    let request;
    let timer;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
      request?.destroy();
    };
    timer = setTimeout(() => {
      finish({ ok: false, url, error: `Timed out after ${timeoutMs}ms` });
    }, timeoutMs);

    const requestOptions = {
      hostname: parsed.hostname,
      port: parsed.port,
      path: `${parsed.pathname || "/"}${parsed.search || ""}`,
    };
    if (isHttps) {
      // Loopback-only by the guard above. Dev servers (vite-plugin-mkcert)
      // ship a per-session self-signed cert, so the smoke probe must accept it.
      requestOptions.rejectUnauthorized = false;
    }

    request = client.get(requestOptions, (response) => {
      response.resume();
      finish({ ok: true, url, statusCode: response.statusCode });
    });
    request.setTimeout(timeoutMs, () => {
      finish({ ok: false, url, error: `Timed out after ${timeoutMs}ms` });
    });
    request.on("error", (error) => {
      finish({ ok: false, url, error: error.code || error.message });
    });
  });
}

/**
 * Poll one or more candidate URLs for a service until any responds, or
 * `deadlineMs` passes. Resolves with `{ ok, url?, statusCode?, attempts? }`.
 *
 * `urls` is intentionally an array so callers can fall through https→http when
 * mkcert isn't yet bootstrapped (smoke-web.js does this).
 */
export async function waitForService({ urls, deadlineMs, perAttemptMs = 2500, gapMs = 1000 }) {
  const attempts = [];
  while (Date.now() < deadlineMs) {
    for (const url of urls) {
      const attempt = await requestUrl(url, perAttemptMs);
      attempts.push(attempt);
      if (attempt.ok) return { ok: true, url: attempt.url, statusCode: attempt.statusCode };
    }
    await new Promise((r) => setTimeout(r, gapMs));
  }
  return { ok: false, attempts: attempts.slice(-urls.length) };
}

// Older installs use the postinstall shim. Check the local ESM target directly:
// Bun's CommonJS resolver can miss an import-only export, and a parent checkout
// can otherwise mask a missing package. Never execute dependency code in setup.
function hasMultiformatsBasics(root) {
  const pkg = path.resolve(root, "node_modules/multiformats");
  try {
    if (existsSync(path.join(pkg, "basics.js"))) return statSync(path.join(pkg, "basics.js")).isFile();
    const manifest = JSON.parse(readFileSync(path.join(pkg, "package.json"), "utf8"));
    const entry = manifest.exports?.["./basics"];
    const target = typeof entry === "string" ? entry : entry?.import ?? entry?.default;
    if (typeof target !== "string" || !target.startsWith("./")) return false;
    const file = realpathSync(path.join(pkg, target));
    return file.startsWith(realpathSync(pkg) + path.sep) && statSync(file).isFile();
  } catch {
    return false;
  }
}

/** Markers required by the existing setup workflow; never installs or repairs dependencies. */
export function dependencyReadiness(root = process.cwd()) {
  const requiredPaths = [
    "node_modules/.bun",
    "node_modules/.bin/turbo",
    "node_modules/.bin/oxlint",
  ];
  const missing = requiredPaths.filter((entry) => !existsSync(path.join(root, entry)));
  if (!hasMultiformatsBasics(root)) missing.push("multiformats/basics");
  return { ready: missing.length === 0, missing };
}
