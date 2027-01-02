import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dependencyReadiness, fixtureGitEnvironment, readEnginesNodeFloor, readPinnedBunVersion, readPinnedNodeVersion } from "../lib/dev-shared.js";
import { createBaselineEnv } from "../lib/setup-env.mjs";
import { formatUnsupportedNodeMessage } from "./node-cli.js";
import { applyGroupEnvironment } from "./stack.js";

const projectRoot = fileURLToPath(new URL("../..", import.meta.url));
const bun = spawnSync("command -v bun", { shell: true, encoding: "utf8" }).stdout.trim();
const setupArguments = ["--profile", "isolated", "--install", "skip", "--env-mode", "skip"];
const pinnedNode = readPinnedNodeVersion(projectRoot);
const pinnedBun = readPinnedBunVersion(projectRoot);
// Inside package.json engines but not the pin, so setup and the doctor must refuse it.
const enginesFloorNode = readEnginesNodeFloor(projectRoot);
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

/** An executable shell script at `file`, with its folder. */
function writeStub(file, body) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
}

// This test concerns tool detection, not the developer's environment. Execute the unchanged
// doctor in a fixture whose missing .env cannot expose or depend on real credentials.
function doctorWorkspace(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "gg-doctor-node-pin-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, "scripts/dev"), { recursive: true });
  for (const file of [".mise.toml", "package.json", "scripts/dev/doctor.js", "scripts/dev/setup.js"]) {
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

test("setup stops on every Node other than the exact .mise.toml pin", (t) => {
  for (const version of [foreignNode, enginesFloorNode]) {
    const mismatched = runUnderBun(t, "setup.js", setupArguments, version);
    assert.equal(mismatched.status, 1, mismatched.stdout);
    assert.ok(mismatched.stdout.includes(`Node.js v${version}`), mismatched.stdout);
    assert.ok(mismatched.stdout.includes(`.mise.toml pins ${pinnedNode}`), mismatched.stdout);
    assert.match(mismatched.stdout, /Missing required dependencies/);
  }

  const matched = runUnderBun(t, "setup.js", setupArguments, pinnedNode);
  assert.ok(matched.stdout.includes(`Node.js v${pinnedNode}`), matched.stdout);
  assert.doesNotMatch(matched.stdout, /Missing required dependencies/);
});

test("setup and the doctor refuse a missing or inexact Node or Bun pin", (t) => {
  const workspace = doctorWorkspace(t);
  const cases = [
    ["Node", 'bun = "1.4.4"'],
    ["Node", 'node = "22"\nbun = "1.4.4"'],
    ["Bun", 'node = "22.23.4"'],
    ["Bun", 'node = "22.23.4"\nbun = "latest"'],
  ];
  for (const [tool, pins] of cases) {
    writeFileSync(path.join(workspace, ".mise.toml"), `[tools]\nfoundry = "1.7.1"\n${pins}\n`);
    for (const [script, args] of [["setup.js", setupArguments], ["doctor.js", ["--profile", "web", "--json"]]]) {
      const result = spawnSync(process.execPath, [`scripts/dev/${script}`, ...args], { cwd: workspace, encoding: "utf8" });
      assert.equal(result.status, 1, `${script}: ${pins}`);
      assert.ok(result.stderr.includes(`.mise.toml must pin ${tool} to an exact x.y.z version`), result.stderr);
    }
  }
});

test("the doctor reports the Node on PATH against the pin, not Bun's emulated version", (t) => {
  const nodeCheck = (result) => {
    assert.ifError(result.error);
    assert.ok(result.stdout.trim(), result.stderr || "doctor produced no JSON");
    const payload = JSON.parse(result.stdout);
    return payload.results.find((entry) => entry.check === "tool:node");
  };

  const mismatched = runUnderBun(t, "doctor.js", ["--profile", "web", "--json"], foreignNode);
  const nearPin = runUnderBun(t, "doctor.js", ["--profile", "web", "--json"], enginesFloorNode);
  for (const [version, result] of [[foreignNode, mismatched], [enginesFloorNode, nearPin]]) {
    const failed = nodeCheck(result);
    assert.equal(failed.level, "fail", version);
    assert.ok(failed.detail.includes(`v${version}`), failed.detail);
    assert.ok(failed.detail.includes(`.mise.toml pins ${pinnedNode}`), failed.detail);
    assert.ok(failed.fix, "a mismatch names the repair");
  }
  // Without this the report passes off Bun's emulated Node version as the machine's.
  assert.match(
    JSON.parse(mismatched.stdout).results.find((entry) => entry.check === "runtime:bun").detail,
    /Bun .* emulates Node/
  );

  const matched = nodeCheck(runUnderBun(t, "doctor.js", ["--profile", "web", "--json"], pinnedNode));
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

test("installing dependencies replaces a hook path only when it is husky's own or gone", (t) => {
  const { prepare } = JSON.parse(readFileSync(path.join(projectRoot, "package.json"), "utf8")).scripts;
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "gg-prepare-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const machineHooks = path.join(root, "machine hooks");
  mkdirSync(machineHooks);
  mkdirSync(path.join(root, ".husky/_"), { recursive: true });
  writeStub(path.join(root, "bin/husky"), "git config core.hooksPath .husky/_; echo installed");
  // A hooks folder in someone's own Git settings is not a choice about this repository.
  writeFileSync(path.join(root, "gitconfig"), `[core]\n\thooksPath = ${machineHooks}\n`);
  const env = {
    ...fixtureGitEnvironment(),
    GIT_CONFIG_GLOBAL: path.join(root, "gitconfig"),
    PATH: `${path.join(root, "bin")}:${process.env.PATH}`,
  };
  const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8", env }).stdout.trim();
  git("init", "-q");

  const afterInstall = (hookPath) => {
    if (hookPath) git("config", "core.hooksPath", hookPath);
    const { status, stdout, stderr } = spawnSync("sh", ["-c", prepare], { cwd: root, encoding: "utf8", env });
    assert.equal(status, 0, stderr);
    return [stdout.trim(), git("config", "--local", "core.hooksPath")];
  };
  const installed = ["installed", ".husky/_"];
  assert.deepEqual(afterInstall(), installed, "a fresh clone");
  for (const hookPath of [".husky/_", path.join(root, ".husky/_"), path.join(root, "deleted")]) {
    assert.deepEqual(afterInstall(hookPath), installed, hookPath);
  }
  assert.deepEqual(afterInstall(machineHooks), ["", machineHooks]);
});

test("Codex installs in the dev machine when there is one, after Git's own writes", (t) => {
  const environment = readFileSync(path.join(projectRoot, ".codex/environments/environment.toml"), "utf8");
  const setup = environment.match(/\[setup\]\nscript = '''\n([\s\S]*?)'''/)[1];
  const home = mkdtempSync(path.join(os.tmpdir(), "gg-codex-setup-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  writeStub(path.join(home, "git/git"), 'case "$*" in "submodule status"*) cat "$HOME/status" ;; *) echo "git $*" ;; esac');
  const run = (submoduleStatus) => {
    writeFileSync(path.join(home, "status"), submoduleStatus);
    const env = { HOME: home, PATH: `${path.join(home, "git")}:/usr/bin:/bin` };
    const { status, stdout, stderr } = spawnSync("bash", ["-c", setup], { cwd: home, encoding: "utf8", env });
    assert.equal(status, 0, stderr);
    return stdout.trim().split("\n");
  };
  const missing = "-abc packages/one\n-abc packages/two\n";
  const fetched = "git submodule update --init --recursive";

  writeStub(path.join(home, ".local/share/mise/shims/npm"), 'echo "host npm $*"');
  writeStub(path.join(home, ".bun/bin/bun"), "echo host bun");
  assert.deepEqual(run(missing), [fetched, "host npm run setup -- --profile isolated"]);

  writeStub(path.join(home, ".local/share/dev-machine/bin/npm"), 'echo "machine npm $*"');
  const setupOnly = ["machine npm run setup -- --profile isolated"];
  assert.deepEqual(run(missing), [fetched, ...setupOnly]);
  assert.deepEqual(run(" abc packages/one (v1)\n"), setupOnly);
  // Fetching would reset the second one, which someone checked out on purpose. Setup refuses that state.
  for (const state of ["+", "U"]) assert.deepEqual(run(`-abc packages/one\n${state}def packages/two (v2)\n`), setupOnly);
});

test("setup requests the pinned Bun and verifies the installed executable before continuing", (t) => {
  const home = mkdtempSync(path.join(os.tmpdir(), "gg-bootstrap-bun-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const bin = path.join(home, "bin");
  writeStub(path.join(bin, "git"), "exit 0");
  writeStub(path.join(bin, "curl"), "exit 0");
  writeStub(path.join(bin, "bash"), 'echo "$*" > "$HOME/installer-args"');

  for (const version of [foreignNode, pinnedBun]) {
    writeStub(path.join(home, ".bun/bin/bun"), `echo ${version}`);
    const result = spawnSync(process.execPath, ["scripts/dev/setup.js", ...setupArguments], {
      cwd: projectRoot,
      encoding: "utf8",
      env: { HOME: home, PATH: bin },
    });
    assert.equal(result.status, version === pinnedBun ? 0 : 1, result.stdout + result.stderr);
    assert.equal(readFileSync(path.join(home, "installer-args"), "utf8").trim(), `-s bun-v${pinnedBun}`);
    assert.equal(result.stdout.includes("Setup complete!"), version === pinnedBun);
  }
});

test("an unreadable Bun stops setup before dependency installation or bootstrap", (t) => {
  const bin = nodeOnPath(t, pinnedNode);
  writeStub(path.join(bin, "git"), "exit 0");
  writeStub(path.join(bin, "bun"), "exit 1");
  for (const profile of ["isolated", "cloud"]) {
    const result = spawnSync(process.execPath, ["scripts/dev/setup.js", ...setupArguments, "--profile", profile], {
      cwd: projectRoot,
      encoding: "utf8",
      env: { HOME: bin, PATH: bin },
    });
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stdout, /answered no version/);
    assert.ok(result.stdout.includes(pinnedBun));
    assert.doesNotMatch(result.stdout, /Bun missing|Attempting to install|Installing dependencies|Setup complete/);
  }
});

test("setup and doctor fail with the pinned Bun version when PATH resolves a mismatched Bun", (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "gg-bun-pin-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeStub(path.join(dir, "bun"), "echo 1.4.2");

  const env = {
    ...process.env,
    MISE_DATA_DIR: path.join(dir, "absent-mise"),
    PATH: `${dir}${path.delimiter}${process.env.PATH}`,
  };

  const setup = spawnSync(process.execPath, ["scripts/dev/setup.js", ...setupArguments], {
    cwd: projectRoot,
    encoding: "utf8",
    env,
  });
  assert.equal(setup.status, 1, setup.stdout);
  assert.match(setup.stdout, /Bun 1\.4\.2/);
  assert.match(setup.stdout, new RegExp(`\\.mise\\.toml pins ${pinnedBun.replaceAll(".", "\\.")}`));

  const workspace = doctorWorkspace(t);
  const doctor = spawnSync(process.execPath, ["scripts/dev/doctor.js", "--profile", "web", "--json"], {
    cwd: workspace,
    encoding: "utf8",
    env,
  });
  assert.ifError(doctor.error);
  const bunCheck = JSON.parse(doctor.stdout).results.find((entry) => entry.check === "tool:bun");
  assert.equal(bunCheck.level, "fail");
  assert.match(bunCheck.detail, /1\.4\.2/);
  assert.match(bunCheck.detail, new RegExp(`\\.mise\\.toml pins ${pinnedBun.replaceAll(".", "\\.")}`));
  assert.match(bunCheck.fix, /mise install|mise exec --/);
});

test("the indexer image includes the root toolchain pins read by node-cli during codegen", () => {
  const rules = readFileSync(path.join(projectRoot, ".dockerignore"), "utf8").split(/\r?\n/);
  assert.ok(rules.includes("!.mise.toml"));
});

test("node-cli prepends pinned mise Bun on PATH and refuses mismatched Bun when pinned install is absent", (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "gg-node-cli-toolchain-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const staleBin = path.join(dir, "stale-bin");
  writeStub(path.join(staleBin, "bun"), "echo 1.4.2");

  // With the pinned Bun installed in MISE_DATA_DIR, node-cli puts it ahead of stale Bun on PATH.
  const miseData = path.join(dir, "mise");
  const pinnedBunBin = path.join(miseData, "installs/bun", pinnedBun, "bin/bun");
  writeStub(pinnedBunBin, `echo ${pinnedBun}`);

  const resolved = spawnSync(
    process.execPath,
    ["scripts/dev/node-cli.js", "bun", "--version"],
    {
      cwd: projectRoot,
      encoding: "utf8",
      env: {
        ...process.env,
        MISE_DATA_DIR: miseData,
        PATH: `${staleBin}${path.delimiter}${path.dirname(process.execPath)}${path.delimiter}/usr/bin${path.delimiter}/bin`,
      },
    },
  );
  assert.equal(resolved.status, 0, resolved.stderr);
  assert.equal(resolved.stdout.trim(), pinnedBun);

  // Without the pinned Bun in MISE_DATA_DIR, invoking bun through node-cli fails naming .mise.toml.
  const refused = spawnSync(
    process.execPath,
    ["scripts/dev/node-cli.js", "bun", "--version"],
    {
      cwd: projectRoot,
      encoding: "utf8",
      env: {
        ...process.env,
        MISE_DATA_DIR: path.join(dir, "absent-mise"),
        PATH: `${staleBin}${path.delimiter}${path.dirname(process.execPath)}${path.delimiter}/usr/bin${path.delimiter}/bin`,
      },
    },
  );
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /Bun 1\.4\.2 does not match \.mise\.toml/);
  assert.match(refused.stderr, new RegExp(pinnedBun.replaceAll(".", "\\.")));
  assert.match(refused.stderr, /mise install|mise exec --/);

  // Unsupported Node message names .mise.toml, engines range, mise exec --, and real probe failures.
  const nodeFailure = formatUnsupportedNodeMessage({
    nodeVersion: "24.20.0",
    pinnedNode,
    minimumNode: enginesFloorNode,
    probeFailures: [{ candidate: "/mise/shims/node", kind: "error", detail: "exited with status 1 (untrusted)" }],
  });
  assert.match(nodeFailure, /Node 24\.20\.0 is not supported/);
  assert.match(nodeFailure, new RegExp(`\\.mise\\.toml.*>=${enginesFloorNode.replaceAll(".", "\\.")}`));
  assert.match(nodeFailure, /mise exec --/);
  assert.match(nodeFailure, /\/mise\/shims\/node: exited with status 1 \(untrusted\)/);
});
