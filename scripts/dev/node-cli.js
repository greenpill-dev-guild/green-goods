#!/usr/bin/env node

/**
 * Run JS dev CLIs under real system Node aligned with `.mise.toml`, even when
 * invoked from `bun run` or a plain terminal with a different Node/Bun ahead on
 * PATH.
 *
 * Bun injects a temporary `node` shim into child process PATH. That is useful
 * for many package scripts, but Vite HTTPS dev servers and several Node-only
 * tools fail when forced through Bun or an unsupported Node major (such as Node
 * 24). This wrapper re-execs itself under the repository's pinned Node (falling
 * back to the `package.json` engines range), puts the pinned Bun and Foundry
 * directories first on PATH when installed in mise, and fails with an explicit
 * version message when the required runtime is missing.
 */

import { accessSync, constants, existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  assertPinnedBun,
  isAcceptedNodeVersion,
  majorVersion,
  readEnginesNodeFloor,
  readPinnedBunVersion,
  readPinnedNodeVersion,
  reexecUnderCompatibleNodeIfNeeded,
  withPinnedToolchainEnv,
} from "../lib/dev-shared.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "../..");
const CALLER_BUN_ENV = "GREEN_GOODS_NODE_CLI_CALLER_BUN";

function usage(exitCode = 0) {
  const stream = exitCode === 0 ? process.stdout : process.stderr;
  stream.write("Usage: node scripts/dev/node-cli.js <cli-or-path> [...args]\n");
  process.exit(exitCode);
}

function executableExists(candidate) {
  try {
    accessSync(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function formatProbeDiagnostics(probeFailures = []) {
  if (probeFailures.length === 0) return "";
  const lines = probeFailures.map((failure) => `  - ${failure.candidate}: ${failure.detail}`);
  return `\nNode probe failures:\n${lines.join("\n")}`;
}

export function formatUnsupportedNodeMessage({
  bunRuntime = "",
  nodeVersion = "",
  pinnedNode,
  minimumNode,
  probeFailures = [],
}) {
  const pinnedMajor = majorVersion(pinnedNode);
  const rangeText = pinnedMajor !== null
    ? `>=${minimumNode} <${pinnedMajor + 1}`
    : `>=${minimumNode}`;
  const diagnostics = formatProbeDiagnostics(probeFailures);

  if (bunRuntime) {
    return (
      `node-cli.js is still running under Bun ${bunRuntime}. ` +
      `This repository pins Node ${pinnedNode} in .mise.toml (package.json engines: ${rangeText}). ` +
      `Run \`mise install\` or wrap the command with \`mise exec -- <command>\`.` +
      `${diagnostics}\n`
    );
  }

  return (
    `Node ${nodeVersion} is not supported. ` +
    `This repository pins Node ${pinnedNode} in .mise.toml (package.json engines: ${rangeText}). ` +
    `Run \`mise install\` or wrap the command with \`mise exec -- <command>\`.` +
    `${diagnostics}\n`
  );
}

function resolveLocalCli(command) {
  if (command.includes("/") || command.includes(path.sep)) {
    const candidate = path.isAbsolute(command) ? command : path.resolve(process.cwd(), command);
    return executableExists(candidate) ? realpathSync(candidate) : candidate;
  }

  const candidates = [
    path.resolve(projectRoot, "node_modules/.bin", command),
    path.resolve(process.cwd(), "node_modules/.bin", command),
  ];

  for (const candidate of candidates) {
    if (executableExists(candidate)) return realpathSync(candidate);
  }

  return command;
}

function runDirect() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === "--help" || command === "-h") usage(command ? 0 : 1);

  const pinnedNode = readPinnedNodeVersion(projectRoot);
  const minimumNode = readEnginesNodeFloor(projectRoot);
  const pinnedBun = readPinnedBunVersion(projectRoot);
  const isAccepted = (version) =>
    isAcceptedNodeVersion(version, { pinned: pinnedNode, minimum: minimumNode });

  const callerBun = process.versions.bun || process.env[CALLER_BUN_ENV] || "";
  const extraEnv = callerBun && callerBun !== pinnedBun ? { [CALLER_BUN_ENV]: callerBun } : {};
  const probeFailures = [];
  const recordFailure = (failure) => {
    if (!probeFailures.some((entry) => entry.candidate === failure.candidate && entry.detail === failure.detail)) {
      probeFailures.push(failure);
    }
  };

  // Prefer the exact `.mise.toml` Node pin first (one direct re-exec, never
  // bouncing through Node 24), then fall back to any Node in the accepted
  // `package.json` engines range.
  reexecUnderCompatibleNodeIfNeeded({
    scriptPath: __filename,
    sentinel: "GREEN_GOODS_NODE_CLI_REEXEC",
    cwd: process.cwd(),
    configRoot: projectRoot,
    isSupported: (version) => version === pinnedNode,
    onProbeFailure: recordFailure,
    extraEnv,
  });

  if (process.versions.bun || !isAccepted(process.versions.node || "")) {
    reexecUnderCompatibleNodeIfNeeded({
      scriptPath: __filename,
      sentinel: "GREEN_GOODS_NODE_CLI_COMPAT_REEXEC",
      cwd: process.cwd(),
      configRoot: projectRoot,
      isSupported: isAccepted,
      onProbeFailure: recordFailure,
      extraEnv,
    });
  }

  if (process.versions.bun || !isAccepted(process.versions.node || "")) {
    process.stderr.write(
      formatUnsupportedNodeMessage({
        bunRuntime: process.versions.bun || "",
        nodeVersion: process.versions.node || "",
        pinnedNode,
        minimumNode,
        probeFailures,
      }),
    );
    process.exit(1);
  }

  const childEnv = withPinnedToolchainEnv({
    cwd: projectRoot,
    env: process.env,
    node: process.execPath,
    stripBunNodeShims: true,
  });
  delete childEnv[CALLER_BUN_ENV];

  const invokedFromWrongBun = Boolean(callerBun && callerBun !== pinnedBun);
  if (command === "bun" || invokedFromWrongBun) {
    const bunCheck = assertPinnedBun({
      cwd: projectRoot,
      env: childEnv,
      required: command === "bun",
    });
    if (!bunCheck.ok) {
      process.stderr.write(`${bunCheck.message}\n`);
      process.exit(1);
    }
  }

  const cliPath = resolveLocalCli(command);
  const result = spawnSync(cliPath, args, {
    cwd: process.cwd(),
    env: childEnv,
    stdio: "inherit",
  });

  if (result.error) {
    process.stderr.write(`${result.error.message}\n`);
    process.exit(1);
  }

  process.exit(result.status ?? (result.signal ? 1 : 0));
}

const isDirectRun =
  Boolean(process.argv[1]) &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === realpathSync(__filename);

if (isDirectRun) {
  runDirect();
}
