#!/usr/bin/env node

/**
 * Claude Code SessionStart hook that exposes the repository's pinned Node, Bun,
 * and Foundry installs from `.mise.toml` to every Bash shell in the session via
 * `CLAUDE_ENV_FILE`.
 */

import { appendFileSync, existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  inspectPinnedBun,
  inspectPinnedNode,
  readEnginesNodeFloor,
  readPinnedBunVersion,
  readPinnedNodeVersion,
  withPinnedToolchainEnv,
} from "../lib/dev-shared.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "../..");

function shellSingleQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`;
}

export function configureSessionToolchain({
  cwd = projectRoot,
  env = process.env,
  exists,
  probeNode,
  probeBun,
} = {}) {
  const pinnedNode = readPinnedNodeVersion(cwd);
  const minimumNode = readEnginesNodeFloor(cwd);
  const pinnedBun = readPinnedBunVersion(cwd);

  const nextEnv = withPinnedToolchainEnv({
    cwd,
    env,
    preserveDevMachineFirst: true,
    includeShimsFallback: true,
    ...(exists ? { exists } : {}),
  });

  const nodeStatus = inspectPinnedNode({
    pinned: pinnedNode,
    minimum: minimumNode,
    env: nextEnv,
    checkPath: true,
    ...(probeNode ? { probe: probeNode } : {}),
    ...(exists ? { exists } : {}),
  });
  const bunStatus = inspectPinnedBun({
    pinned: pinnedBun,
    env: nextEnv,
    ...(probeBun ? { probe: probeBun } : {}),
    ...(exists ? { exists } : {}),
  });

  const warnings = [];
  if (nodeStatus.state !== "matched") {
    warnings.push(`Node toolchain mismatch: ${nodeStatus.detail} ${nodeStatus.fix}`);
  }
  if (bunStatus.state !== "matched") {
    warnings.push(`Bun toolchain mismatch: ${bunStatus.detail} ${bunStatus.fix}`);
  }

  return {
    path: nextEnv.PATH,
    changed: nextEnv.PATH !== (env.PATH || ""),
    envExportLine: `export PATH=${shellSingleQuote(nextEnv.PATH)}\n`,
    nodeStatus,
    bunStatus,
    warnings,
  };
}

function runDirect() {
  const cwd = process.env.CLAUDE_PROJECT_DIR || projectRoot;
  let result;
  try {
    result = configureSessionToolchain({ cwd, env: process.env });
  } catch (error) {
    process.stderr.write(
      `session-toolchain: could not read .mise.toml (${error instanceof Error ? error.message : String(error)})\n`,
    );
    return;
  }

  const envFile = process.env.CLAUDE_ENV_FILE;
  if (envFile && result.changed) {
    try {
      appendFileSync(envFile, result.envExportLine, "utf8");
    } catch (error) {
      process.stderr.write(
        `session-toolchain: could not update CLAUDE_ENV_FILE (${error instanceof Error ? error.message : String(error)})\n`,
      );
    }
  }

  for (const warning of result.warnings) {
    process.stdout.write(`${warning}\n`);
  }
}

const isDirectRun =
  Boolean(process.argv[1]) &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === realpathSync(__filename);

if (isDirectRun) {
  runDirect();
}
