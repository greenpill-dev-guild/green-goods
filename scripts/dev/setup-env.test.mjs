import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dependencyReadiness, readEnginesNodeFloor, readPinnedNodeVersion } from "../lib/dev-shared.js";
import { createBaselineEnv } from "../lib/setup-env.mjs";
import { applyGroupEnvironment } from "./stack.js";

const projectRoot = fileURLToPath(new URL("../..", import.meta.url));
const bun = spawnSync("command -v bun", { shell: true, encoding: "utf8" }).stdout.trim();
const setupArguments = ["--profile", "isolated", "--install", "skip", "--env-mode", "skip"];
const pinnedNode = readPinnedNodeVersion(projectRoot);
// The lowest Node the repository accepts. Using it rather than the pin proves
// the gate opens across the whole engines range, not just on one exact version.
const lowestAcceptedNode = readEnginesNodeFloor(projectRoot);
// A major no Node release will ever carry, so the mismatch cannot depend on
// which Node the host installed.
const foreignNode = "99.0.0";

/** A directory whose `node` reports `version`, to be put first on PATH. */
function nodeOnPath(t, version) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "gg-node-pin-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const executable = path.join(directory, "node");
  writeFileSync(executable, `#!/bin/sh\necho ${version}\n`);
  chmodSync(executable, 0o755);
  return directory;
}

// This test concerns tool detection, not the developer's environment. Execute the unchanged
// doctor in a fixture whose missing .env cannot expose or depend on real credentials.
function doctorWorkspace(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "gg-doctor-node-pin-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "scripts/dev"), { recursive: true });
  for (const file of [".mise.toml", "package.json", "scripts/dev/doctor.js"]) {
    copyFileSync(path.join(projectRoot, file), path.join(root, file));
  }
  for (const file of ["scripts/lib", "scripts/contracts", "scripts/dev/surface-leases.mjs"]) {
    symlinkSync(path.join(projectRoot, file), path.join(root, file));
  }
  return root;
}

/**
 * Run a dev script under Bun with `version` first on PATH.
 *
 * `bun run <script>` puts Bun's own node shim ahead of the real one, which is
 * how `bun run dev:health` reaches the doctor and why the reported version has
 * to come from PATH rather than from `process.versions.node`. Bun as the
 * interpreter reproduces that without depending on the host's Node.
 */
function runUnderBun(t, script, args, version) {
  assert.ok(bun, "bun is required to run repository scripts");
  const cwd = script === "doctor.js" ? doctorWorkspace(t) : projectRoot;
  return spawnSync(bun, [`scripts/dev/${script}`, ...args], {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${nodeOnPath(t, version)}${path.delimiter}${process.env.PATH}`,
    },
  });
}

test("fresh public baseline needs no secrets and reruns preserve an existing environment", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "gg-public-setup-"));
  try {
    assert.equal(dependencyReadiness(root).ready, false);
    assert.equal(createBaselineEnv(root, "isolated"), true);
    const baseline = readFileSync(path.join(root, ".env"), "utf8");
    assert.doesNotMatch(baseline, /PRIVATE_KEY|TOKEN|API_KEY|JWT|op:\/\//);
    assert.match(baseline, /GG_WORKSPACE_PROFILE=isolated/);
    assert.equal(createBaselineEnv(root, "host"), false);
    assert.equal(readFileSync(path.join(root, ".env"), "utf8"), baseline);
    writeFileSync(path.join(root, ".env"), "EXISTING_ENV=preserve-me\n");
    assert.equal(createBaselineEnv(root, "isolated"), false);
    assert.equal(readFileSync(path.join(root, ".env"), "utf8"), "EXISTING_ENV=preserve-me\n");
    assert.equal(applyGroupEnvironment({}, "prod").env.VITE_CHAIN_ID, "42161");
    assert.match(applyGroupEnvironment({}, "prod").env.VITE_API_BASE_URL, /^https:\/\//);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("setup stops when the Node major differs from the .mise.toml pin", (t) => {
  const mismatched = runUnderBun(t, "setup.js", setupArguments, foreignNode);
  assert.equal(mismatched.status, 1, mismatched.stdout);
  assert.match(mismatched.stdout, new RegExp(`Node\\.js v${foreignNode}`));
  assert.match(mismatched.stdout, new RegExp(`\\.mise\\.toml pins ${pinnedNode}`));
  assert.match(mismatched.stdout, /Missing required dependencies/);

  // The engines floor opens the gate: a version inside the accepted range but
  // below the exact pin is not a stop.
  const matched = runUnderBun(t, "setup.js", setupArguments, lowestAcceptedNode);
  assert.match(matched.stdout, new RegExp(`Node\\.js v${lowestAcceptedNode.replaceAll(".", "\\.")}`));
  assert.doesNotMatch(matched.stdout, /Missing required dependencies/);
});

test("the doctor reports the Node on PATH against the pin, not Bun's emulated version", (t) => {
  const nodeCheck = (result) => {
    assert.ifError(result.error);
    assert.ok(result.stdout.trim(), result.stderr || "doctor produced no JSON");
    const payload = JSON.parse(result.stdout);
    return payload.results.find((entry) => entry.check === "tool:node");
  };

  const mismatched = runUnderBun(t, "doctor.js", ["--profile", "web", "--json"], foreignNode);
  const failed = nodeCheck(mismatched);
  assert.equal(failed.level, "fail");
  assert.match(failed.detail, new RegExp(`v${foreignNode}`));
  assert.match(failed.detail, new RegExp(`\\.mise\\.toml pins ${pinnedNode}`));
  assert.ok(failed.fix, "a mismatch names the repair");
  // Without this the report passes off Bun's emulated Node version as the machine's.
  assert.match(
    JSON.parse(mismatched.stdout).results.find((entry) => entry.check === "runtime:bun").detail,
    /Bun .* emulates Node/
  );

  const matched = nodeCheck(runUnderBun(t, "doctor.js", ["--profile", "web", "--json"], lowestAcceptedNode));
  assert.equal(matched.level, "pass");
  assert.equal(matched.fix, "");
});

test("the doctor passes the prod indexer check only when the launcher would start", (t) => {
  const run = (script, args, cwd, url) => {
    const env = { ...process.env, VITE_DISABLE_LOCAL_INDEXER: "" };
    delete env.VITE_ENVIO_INDEXER_URL;
    if (url !== undefined) env.VITE_ENVIO_INDEXER_URL = url;
    return spawnSync(process.execPath, [`scripts/dev/${script}`, ...args], { cwd, encoding: "utf8", env });
  };
  const workspace = doctorWorkspace(t);
  const hosted = "https://indexer.example/v1/graphql?key=private";
  // The launcher ignores the root .env for this value, so the doctor must not count it either.
  writeFileSync(path.join(workspace, ".env"), `VITE_ENVIO_INDEXER_URL=${hosted}\n`);
  const indexerCheck = (url) => {
    const { stdout, stderr } = run("doctor.js", ["prod", "--json"], workspace, url);
    assert.ok(stdout.trim(), stderr || "doctor produced no JSON");
    assert.doesNotMatch(stdout, /key=private/);
    return JSON.parse(stdout).results.find((entry) => entry.check === "env:indexer-url");
  };

  for (const url of [undefined, "", "http://localhost:3006/v1/graphql", "http://127.0.0.1:3006/v1/graphql"]) {
    const launch = run("stack.js", ["prod"], projectRoot, url);
    assert.equal(launch.status, 1, launch.stdout);
    assert.doesNotMatch(launch.stdout, /Started Green Goods/);

    const check = indexerCheck(url);
    assert.equal(check.level, "fail");
    for (const text of [check.title, check.fix]) assert.ok(launch.stderr.includes(text), launch.stderr);
    // A newcomer gets a mode that needs no team access.
    assert.match(check.fix, /bun run dev -- web/);
    assert.match(check.fix, /bun run dev -- prod-mirror/);
  }

  assert.equal(indexerCheck(hosted).level, "pass");
});
