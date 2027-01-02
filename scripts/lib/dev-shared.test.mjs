import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import * as devShared from "./dev-shared.js";

import {
  NODE_PROBE_TIMEOUTS_MS,
  REPOSITORY_LOCAL_GIT_VARIABLES,
  assertPinnedBun,
  clearRepositoryLocalGitVariables,
  findCompatibleNode,
  findInheritedFixtureIdentity,
  findSharedGitSettingChanges,
  fixtureGitEnvironment,
  dockerEnvironment,
  assertDockerReady,
  inspectPinnedBun,
  inspectPinnedNode,
  parseSubmoduleStatus,
  probeNodeVersionDetails,
  profileRequiresContractSubmodules,
  readEnginesNodeFloor,
  readPinnedBunVersion,
  readPinnedNodeVersion,
  readSharedGitSettings,
  reexecUnderCompatibleNodeIfNeeded,
  resolveSubmoduleSetupAction,
  resolveVitestMaxWorkers,
  withPinnedToolchainEnv,
} from "./dev-shared.js";

const GIBIBYTE = 1024 ** 3;

test("dependency readiness checks the local multiformats export without requiring a legacy shim", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "gg-dependency-check-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const modules = path.join(root, "node_modules");
  const pkg = path.join(modules, "multiformats");
  mkdirSync(path.join(modules, ".bun"), { recursive: true });
  mkdirSync(path.join(modules, ".bin"));
  for (const tool of ["turbo", "oxlint"]) writeFileSync(path.join(modules, ".bin", tool), "");
  assert.equal(devShared.dependencyReadiness(root).ready, false);
  mkdirSync(path.join(pkg, "dist"), { recursive: true });
  writeFileSync(path.join(pkg, "package.json"), JSON.stringify({
    name: "multiformats", exports: { "./basics": { import: "./dist/basics.js" } },
  }));
  assert.equal(devShared.dependencyReadiness(root).ready, false);
  writeFileSync(path.join(pkg, "dist/basics.js"), "throw new Error('must not execute');");
  assert.deepEqual(devShared.dependencyReadiness(root), { ready: true, missing: [] });
  const child = path.join(root, "nested");
  mkdirSync(child);
  mkdirSync(path.join(child, "node_modules"));
  for (const item of [".bin", ".bun"]) symlinkSync(path.join(modules, item), path.join(child, "node_modules", item));
  assert.equal(devShared.dependencyReadiness(child).ready, false);
  rmSync(path.join(pkg, "dist/basics.js"));
  assert.equal(devShared.dependencyReadiness(root).ready, false);
  writeFileSync(path.join(pkg, "basics.js"), "export {};");
  assert.equal(devShared.dependencyReadiness(root).ready, true);
});

test("personal skill readiness reports files and discovery symlinks without claiming loading", (t) => {
  const home = mkdtempSync(path.join(tmpdir(), "personal-skills-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const claudeConfigDir = path.join(home, "custom-claude");
  mkdirSync(path.join(claudeConfigDir, "skills"), { recursive: true });
  for (const skill of ["pragmatic-programming", "domain-driven-design"]) {
    const directory = path.join(home, ".agents/skills", skill);
    mkdirSync(directory, { recursive: true });
    writeFileSync(path.join(directory, "SKILL.md"), `# ${skill}\n`);
    symlinkSync(directory, path.join(claudeConfigDir, "skills", skill));
  }
  const results = devShared.inspectPersonalSkills({ home, claudeConfigDir });
  assert.equal(results.length, 4);
  for (const row of results) {
    assert.equal(row.level, "pass");
    assert.match(row.title, /skill file available/);
    assert.equal(row.resolvedPath, realpathSync(row.path));
    assert.doesNotMatch(row.title, /loaded|compliant|followed/i);
  }
});

test("missing, broken, unreadable, and non-file personal skills only warn", (t) => {
  const home = mkdtempSync(path.join(tmpdir(), "missing-skills-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const claudeConfigDir = path.join(home, ".claude");
  mkdirSync(path.join(claudeConfigDir, "skills"), { recursive: true });
  symlinkSync(path.join(home, "absent"), path.join(claudeConfigDir, "skills/pragmatic-programming"));
  const notFile = path.join(home, ".agents/skills/domain-driven-design/SKILL.md");
  mkdirSync(notFile, { recursive: true });
  const results = devShared.inspectPersonalSkills({ home, claudeConfigDir });
  assert.equal(results.length, 4);
  for (const row of results) {
    assert.equal(row.level, "warn");
    assert.match(row.fix, /repository guidance/i);
  }
  const denied = devShared.inspectPersonalSkills({
    home, claudeConfigDir,
    access: () => { throw Object.assign(new Error("fixture permission denied"), { code: "EACCES" }); },
  });
  assert.ok(denied.every((row) => row.level === "warn" && row.detail.includes("EACCES")));
});

test("Docker repairs a missing local socket without overriding an intentional endpoint", () => {
  const home = "/home/dev";
  const socket = `${home}/.orbstack/run/docker.sock`;
  const existing = new Set([socket, "/usr/local/bin/docker", "/live.sock"]);
  const resolve = (env) => dockerEnvironment({ env, home, exists: (file) => existing.has(file) });
  const stale = { PATH: "/bin", DOCKER_HOST: "unix:///missing.sock" };
  assert.equal(resolve(stale).DOCKER_HOST, `unix://${socket}`);
  assert.equal(stale.DOCKER_HOST, "unix:///missing.sock");
  assert.ok(resolve(stale).PATH.includes("/usr/local/bin"));
  const desktop = resolve({ DOCKER_CONTEXT: "desktop-linux", DOCKER_HOST: `unix://${home}/.docker/run/docker.sock` });
  assert.equal(desktop.DOCKER_CONTEXT, "orbstack");
  assert.equal(desktop.DOCKER_HOST, `unix://${socket}`);
  for (const env of [
    { DOCKER_HOST: "unix:///live.sock" },
    { DOCKER_HOST: "ssh://docker-host" },
    { DOCKER_HOST: "unix:///missing.sock", DOCKER_CONTEXT: "remote" },
    {},
  ]) assert.equal(resolve(env).DOCKER_HOST, env.DOCKER_HOST);
  existing.delete(socket);
  assert.equal(resolve(stale).DOCKER_HOST, stale.DOCKER_HOST);
});

test("Docker preflight fails clearly when no CLI can be reached", () => {
  assert.throws(() => assertDockerReady({ PATH: "/nonexistent" }), /Docker is unavailable.*No services were started/);
});

test("the pinned Node version comes from .mise.toml and must be exact", (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), "pinned-node-version-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const write = (tools) => writeFileSync(path.join(directory, ".mise.toml"), tools);

  write('[tools]\nnode = "22.22.1"\nbun = "1.4.2"\nfoundry = "1.7.1"\n');
  assert.equal(readPinnedNodeVersion(directory), "22.22.1");
  write('[tools]\nnode = "v22.22.1"\n');
  assert.equal(readPinnedNodeVersion(directory), "22.22.1");

  // A floating pin cannot be compared against a running major, and CI installs
  // one exact version, so setup and the doctor refuse to guess from it.
  for (const floating of ['[tools]\nnode = "22"\n', '[tools]\nnode = "lts"\n', '[tools]\nbun = "1.4.2"\n']) {
    write(floating);
    assert.throws(() => readPinnedNodeVersion(directory), /exact x\.y\.z/);
  }

  // engines declares the range node-cli may launch in; it never decides the pin verdict.
  const manifest = path.join(directory, "package.json");
  writeFileSync(manifest, JSON.stringify({ engines: { node: ">=22.19.0 <23" } }));
  assert.equal(readEnginesNodeFloor(directory), "22.19.0");
  writeFileSync(manifest, JSON.stringify({ engines: { node: "*" } }));
  assert.throws(() => readEnginesNodeFloor(directory), />=x\.y\.z floor/);
});

test("the Node check reads the interpreter, and PATH only when Bun is the interpreter", () => {
  const versions = {
    "/mise/installs/node/22.22.1/bin/node": "22.22.1",
    "/pinned/bin/node": "22.22.1",
    "/newer/bin/node": "24.20.0",
    "/home/dev/.bun/bin/node": "26.3.0",
    "/shim/node": "bun:1.4.2",
    "/broken/node": "",
  };
  const inspect = (overrides) =>
    inspectPinnedNode({
      pinned: "22.22.1",
      exists: (candidate) => candidate in versions,
      probe: (candidate) => versions[candidate] ?? "",
      env: { MISE_DATA_DIR: "/mise", PATH: "" },
      bunRuntime: "",
      interpreterNode: "",
      ...overrides,
    });

  // Outside Bun the interpreter is the Node the machine resolved, so no probe
  // can be more accurate.
  const matched = inspect({ interpreterNode: "22.22.1" });
  assert.equal(matched.state, "matched");
  assert.equal(matched.fix, "");
  assert.equal(matched.runtimeNote, "");
  assert.match(matched.detail, /v22\.22\.1; \.mise\.toml pins 22\.22\.1\./);

  // The pinned major is not enough: ci-local blocks every check on any other
  // patch, so a version package.json engines would accept is a stop here too.
  for (const sameMajor of ["22.0.0", "22.19.0", "22.22.0", "22.22.2"]) {
    const stopped = inspect({ interpreterNode: sameMajor });
    assert.equal(stopped.state, "mismatched", sameMajor);
    assert.ok(stopped.detail.includes(`v${sameMajor}; .mise.toml pins 22.22.1`), stopped.detail);
    assert.match(stopped.fix, /\/mise\/installs\/node\/22\.22\.1\/bin/);
  }

  // The Node 24 fresh-clone report: setup and the doctor used to print this as a pass.
  const mismatched = inspect({ interpreterNode: "24.20.0" });
  assert.equal(mismatched.state, "mismatched");
  assert.match(mismatched.detail, /v24\.20\.0; \.mise\.toml pins 22\.22\.1, the exact version CI runs\./);
  assert.equal(
    mismatched.fix,
    'Put the pinned Node first on PATH: export PATH="/mise/installs/node/22.22.1/bin:$PATH"'
  );

  // The repair is the pinned toolchain, so another Node of the same major that
  // mise does not own is not offered as one.
  const unpinned = inspect({ interpreterNode: "24.20.0", env: { MISE_DATA_DIR: "/absent-mise", PATH: "/pinned/bin" } });
  assert.equal(unpinned.state, "mismatched");
  assert.match(unpinned.fix, /Install Node 22\.22\.1: run mise install from the repository root/);

  // A shim that answers another patch of the pinned major is not the pinned toolchain.
  const nearShim = inspect({
    interpreterNode: "24.20.0",
    env: { MISE_DATA_DIR: "/near-mise", PATH: "" },
    exists: (candidate) => candidate === "/near-mise/shims/node",
    probe: () => "22.22.2",
  });
  assert.match(nearShim.fix, /^Install Node 22\.22\.1/);

  // Under `bun run` the interpreter is Bun and its Node version is an emulation,
  // so the verdict comes from PATH — past Bun's own shim and any shim that
  // answers as Bun from a directory the name filter does not catch.
  const underBun = inspect({
    bunRuntime: "1.4.2",
    interpreterNode: "26.3.0",
    env: { MISE_DATA_DIR: "/mise", PATH: "/home/dev/.bun/bin:/shim:/pinned/bin" },
  });
  assert.equal(underBun.state, "matched");
  assert.equal(underBun.path, "/pinned/bin/node");
  assert.match(underBun.detail, /v22\.22\.1 at \/pinned\/bin\/node/);
  assert.match(underBun.runtimeNote, /Bun 1\.4\.2 ran this check and emulates Node 26\.3\.0/);

  // A broken first entry is the Node `node ...` resolves to, so it is reported
  // rather than searched past to a healthy later one.
  const broken = inspect({
    bunRuntime: "1.4.2",
    interpreterNode: "26.3.0",
    env: { MISE_DATA_DIR: "/mise", PATH: "/broken:/pinned/bin" },
  });
  assert.equal(broken.state, "unknown");
  assert.match(broken.detail, /Node at \/broken\/node answered no version/);

  // No Node at all is not evidence of a wrong Node either; callers warn, and
  // the repair still points at the pinned toolchain.
  const unknown = inspect({ bunRuntime: "1.4.2", interpreterNode: "26.3.0" });
  assert.equal(unknown.state, "unknown");
  assert.match(unknown.detail, /No Node on PATH outside Bun's shim; \.mise\.toml pins 22\.22\.1\./);
  assert.match(unknown.fix, /\/mise\/installs\/node\/22\.22\.1\/bin/);
});

test("submodule status parser distinguishes every actionable git state", () => {
  const fixtures = [
    [" e2041f packages/contracts/lib/kernel\n", "ready"],
    ["-e2041f packages/contracts/lib/kernel\n", "uninitialized"],
    ["+e2041f packages/contracts/lib/kernel\n", "mismatched"],
    ["Ue2041f packages/contracts/lib/kernel\n", "conflicted"],
  ];

  for (const [stdout, expected] of fixtures) {
    assert.equal(parseSubmoduleStatus({ stdout, status: 0 }).state, expected);
  }
  assert.equal(parseSubmoduleStatus({ stdout: "", status: 0 }).state, "ready");
  assert.equal(parseSubmoduleStatus({ stdout: "", status: 128 }).state, "command-error");
  assert.equal(parseSubmoduleStatus({ stdout: "?unexpected" }).state, "command-error");
});

test("setup initializes only missing pinned submodules", () => {
  assert.equal(resolveSubmoduleSetupAction({ state: "ready", installMode: "always" }), "none");
  assert.equal(
    resolveSubmoduleSetupAction({ state: "uninitialized", installMode: "auto" }),
    "initialize",
  );
  assert.equal(
    resolveSubmoduleSetupAction({ state: "uninitialized", installMode: "always" }),
    "initialize",
  );
  for (const state of ["uninitialized", "mismatched", "conflicted", "modified", "command-error"]) {
    assert.equal(resolveSubmoduleSetupAction({ state, installMode: "skip" }), "stop");
  }
  for (const state of ["mismatched", "conflicted", "modified", "command-error"]) {
    assert.equal(resolveSubmoduleSetupAction({ state, installMode: "auto" }), "stop");
  }
});

test("contract and full doctor profiles require pinned submodules", () => {
  assert.equal(profileRequiresContractSubmodules("contracts"), true);
  assert.equal(profileRequiresContractSubmodules("full"), true);
  for (const profile of ["web", "upload", "prod", "prod-mirror"]) {
    assert.equal(profileRequiresContractSubmodules(profile), false);
  }
});

test("local Vitest workers respect CPU, memory, and concurrent package share", () => {
  const cases = [
    {
      name: "16 GB and 10 cores",
      input: { cpus: 10, totalMemoryBytes: 16 * GIBIBYTE, ci: false },
      expected: 8,
    },
    {
      name: "8 GB is memory bound",
      input: { cpus: 10, totalMemoryBytes: 8 * GIBIBYTE, ci: false },
      expected: 4,
    },
    {
      name: "CI keeps its existing worker policy",
      input: { cpus: 10, totalMemoryBytes: 16 * GIBIBYTE, ci: true },
      expected: undefined,
    },
    {
      name: "three concurrent packages share the local cap",
      input: { cpus: 10, totalMemoryBytes: 16 * GIBIBYTE, ci: false, share: 3 },
      expected: 2,
    },
  ];

  for (const { name, input, expected } of cases) {
    assert.equal(resolveVitestMaxWorkers(input), expected, name);
  }
});

test("compatible Node selection honors candidate order and skips Bun shims", () => {
  const versions = new Map([
    ["/mise-shim/node", "bun:1.4.2"],
    ["/env/node", "20.18.0"],
    ["/path/node", "22.22.1"],
    ["/mise-install/node", "22.21.0"],
  ]);
  const probed = [];
  const selected = findCompatibleNode({
    isSupported: (version) => version === "22.22.1",
    candidates: [...versions.keys()],
    exists: () => true,
    probe(candidate) {
      probed.push(candidate);
      return versions.get(candidate);
    },
  });

  assert.equal(selected, "/path/node");
  assert.deepEqual(probed, ["/mise-shim/node", "/env/node", "/path/node"]);
});

test("default candidates put mise, NODE, and non-Bun PATH entries in policy order", () => {
  const original = {
    miseData: process.env.MISE_DATA_DIR,
    node: process.env.NODE,
    path: process.env.PATH,
  };
  const executable = process.platform === "win32" ? "node.exe" : "node";
  const miseData = path.join(tmpdir(), "mise-candidate-order");
  const pathA = path.join(tmpdir(), "node-path-a");
  const pathB = path.join(tmpdir(), "node-path-b");
  process.env.MISE_DATA_DIR = miseData;
  process.env.NODE = path.join(tmpdir(), "node-from-env");
  process.env.PATH = [
    pathA,
    path.join(tmpdir(), ".bun", "bin"),
    path.join(tmpdir(), "bun-node-shim"),
    pathB,
  ].join(path.delimiter);

  try {
    const probed = [];
    findCompatibleNode({
      isSupported: () => false,
      exists: () => true,
      probe(candidate) {
        probed.push(candidate);
        return "21.0.0";
      },
    });

    assert.deepEqual(probed, [
      path.join(miseData, "shims", executable),
      process.env.NODE,
      path.join(pathA, executable),
      path.join(pathB, executable),
    ]);
  } finally {
    for (const [name, value] of Object.entries(original)) {
      const key = name === "miseData" ? "MISE_DATA_DIR" : name.toUpperCase();
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("missing compatible Node leaves the current process in place", () => {
  let spawned = false;
  let exited = false;
  const reexecuted = reexecUnderCompatibleNodeIfNeeded({
    scriptPath: "/workspace/ci-local.js",
    sentinel: "GREEN_GOODS_TEST_MISSING_REEXEC",
    cwd: "/workspace",
    isSupported: () => false,
    candidates: ["/missing/node"],
    exists: () => false,
    spawn() {
      spawned = true;
    },
    exit() {
      exited = true;
    },
  });

  assert.equal(reexecuted, false);
  assert.equal(spawned, false);
  assert.equal(exited, false);
});

test("successful re-entry carries the pinned Node, Bun, and Foundry toolchain", (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), "compatible-node-reexec-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const miseData = path.join(directory, "mise");
  const node = path.join(miseData, "installs/node/22.22.1/bin/node");
  const bun = path.join(miseData, "installs/bun/1.4.2/bin/bun");
  const forge = path.join(miseData, "installs/foundry/1.7.1/forge");
  for (const executable of [node, bun, forge]) {
    mkdirSync(path.dirname(executable), { recursive: true });
    writeFileSync(executable, "");
    chmodSync(executable, 0o755);
  }
  writeFileSync(
    path.join(directory, ".mise.toml"),
    '[tools]\nnode = "22.22.1"\nbun = "1.4.2"\nfoundry = "1.7.1"\n',
  );

  const originalMiseData = process.env.MISE_DATA_DIR;
  process.env.MISE_DATA_DIR = miseData;
  let child;
  let exitCode;
  try {
    const reexecuted = reexecUnderCompatibleNodeIfNeeded({
      scriptPath: path.join(directory, "ci-local.js"),
      sentinel: "GREEN_GOODS_TEST_SUCCESS_REEXEC",
      cwd: directory,
      isSupported: (version) => version === "fixture-node-22",
      candidates: [node],
      exists: () => true,
      probe: () => "fixture-node-22",
      spawn(command, args, options) {
        child = { command, args, options };
        return { status: 7 };
      },
      exit(code) {
        exitCode = code;
      },
    });
    assert.equal(reexecuted, true);
  } finally {
    if (originalMiseData === undefined) delete process.env.MISE_DATA_DIR;
    else process.env.MISE_DATA_DIR = originalMiseData;
  }

  assert.equal(child.command, node);
  assert.equal(child.args[0], path.join(directory, "ci-local.js"));
  assert.equal(child.options.cwd, directory);
  assert.equal(child.options.env.GREEN_GOODS_TEST_SUCCESS_REEXEC, "1");
  assert.equal(child.options.env.NODE, node);
  assert.equal(child.options.env.npm_node_execpath, node);
  assert.deepEqual(child.options.env.PATH.split(path.delimiter).slice(0, 3), [
    path.dirname(bun),
    path.dirname(forge),
    path.dirname(node),
  ]);
  assert.equal(exitCode, 7);
});

test("the re-entry sentinel prevents an infinite spawn loop", () => {
  const sentinel = "GREEN_GOODS_TEST_SENTINEL_REEXEC";
  const original = process.env[sentinel];
  process.env[sentinel] = "1";
  try {
    const reexecuted = reexecUnderCompatibleNodeIfNeeded({
      scriptPath: "/workspace/ci-local.js",
      sentinel,
      cwd: "/workspace",
      isSupported: () => false,
      candidates: ["/compatible/node"],
      exists: () => true,
      probe: () => "22.22.1",
      spawn() {
        assert.fail("sentinel re-entry must not spawn");
      },
      exit() {
        assert.fail("sentinel re-entry must not exit");
      },
    });
    assert.equal(reexecuted, false);
  } finally {
    if (original === undefined) delete process.env[sentinel];
    else process.env[sentinel] = original;
  }
});

test("a fixture's git stays in its own directory while a hook binds git to the pushed repository", (t) => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "git-fixture-isolation-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const pushed = path.join(root, "pushed");
  const fixture = path.join(root, "fixture");
  mkdirSync(pushed);
  mkdirSync(fixture);
  const git = (cwd, env, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();

  const unbound = fixtureGitEnvironment();
  git(pushed, unbound, "init", "--quiet");
  git(pushed, unbound, "commit", "--quiet", "--allow-empty", "-m", "pushed work");
  const pushedHead = git(pushed, unbound, "rev-parse", "HEAD");
  const pushedSettings = readSharedGitSettings({ cwd: pushed });

  // What git hands every child of a hook in a linked worktree: `cwd` no longer chooses.
  const hook = {
    ...process.env,
    GIT_DIR: path.join(pushed, ".git"),
    GIT_INDEX_FILE: path.join(pushed, ".git/index"),
  };
  assert.equal(git(fixture, hook, "rev-parse", "--absolute-git-dir"), path.join(pushed, ".git"));

  const isolated = fixtureGitEnvironment(hook);
  git(fixture, isolated, "init", "--quiet");
  writeFileSync(path.join(fixture, "seed.txt"), "seed\n");
  git(fixture, isolated, "add", ".");
  git(fixture, isolated, "commit", "--quiet", "-m", "fixture work");

  assert.equal(git(fixture, isolated, "rev-parse", "--absolute-git-dir"), path.join(fixture, ".git"));
  assert.equal(git(fixture, isolated, "log", "-1", "--format=%an <%ae>"), "Fixture <fixture@example.invalid>");
  assert.equal(existsSync(path.join(fixture, ".git/config")), true);
  assert.equal(git(pushed, unbound, "rev-parse", "HEAD"), pushedHead);
  assert.equal(git(pushed, unbound, "status", "--porcelain"), "");
  assert.deepEqual(readSharedGitSettings({ cwd: pushed }), pushedSettings);
});

test("clearing git's repository-local variables releases a hook's binding and keeps the rest", () => {
  const environment = {
    PATH: "/bin",
    GIT_DIR: "/pushed/.git/worktrees/lane",
    GIT_INDEX_FILE: "/pushed/.git/worktrees/lane/index",
    GIT_WORK_TREE: "/pushed",
    GIT_EDITOR: "true",
    GIT_SSH_COMMAND: "ssh -i key",
  };
  assert.equal(clearRepositoryLocalGitVariables(environment), environment);
  assert.deepEqual(environment, { PATH: "/bin", GIT_EDITOR: "true", GIT_SSH_COMMAND: "ssh -i key" });

  // The list of record is git's own: a git that binds through a new variable must extend ours.
  const listedByGit = execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" })
    .split("\n")
    .filter(Boolean);
  assert.deepEqual(
    listedByGit.filter((variable) => !REPOSITORY_LOCAL_GIT_VARIABLES.includes(variable)),
    [],
  );
});

test("shared git settings come from the repository's own config, and are absent without one", () => {
  const calls = [];
  const answering = (stdout, status) => (command, args, options) => {
    calls.push({ command, args, cwd: options.cwd, bound: "GIT_DIR" in options.env });
    return { stdout, status };
  };

  assert.deepEqual(
    readSharedGitSettings({
      cwd: "/repo",
      run: answering("core.bare false\nuser.name Release Operator Test\n", 0),
    }),
    { "core.bare": "false", "user.name": "Release Operator Test" },
  );
  // --local keeps a developer's global identity out of the comparison.
  assert.equal(calls[0].command, "git");
  assert.deepEqual(calls[0].args.slice(0, 2), ["config", "--local"]);
  assert.deepEqual([calls[0].cwd, calls[0].bound], ["/repo", false]);

  assert.deepEqual(readSharedGitSettings({ cwd: "/repo", run: answering("", 1) }), {});
  assert.equal(readSharedGitSettings({ cwd: "/tarball", run: answering("", 128) }), null);
});

test("an inherited fixture identity is reported, and a contributor's own identity is not", () => {
  const healthy = { problems: [], repairs: [] };
  assert.deepEqual(findInheritedFixtureIdentity({ "core.bare": "false" }), healthy);
  assert.deepEqual(findInheritedFixtureIdentity(null), healthy);
  // A per-repository identity is legitimate, whatever its domain resembles.
  for (const email of ["ada@contest.com", "ada@myexample.com", "ada@users.noreply.github.com"]) {
    assert.deepEqual(findInheritedFixtureIdentity({ "user.name": "Ada", "user.email": email }), healthy, email);
  }

  assert.deepEqual(
    findInheritedFixtureIdentity({
      "user.name": "Release Operator Test",
      "user.email": "release-operator@example.invalid",
    }),
    {
      problems: ["user.email is release-operator@example.invalid, an address reserved for tests"],
      repairs: ["git config --local --unset-all user.name", "git config --local --unset-all user.email"],
    },
  );
  for (const email of ["validation@example.com", "t@docs.example.org", "ci@runner.test"]) {
    assert.equal(findInheritedFixtureIdentity({ "user.email": email }).problems.length, 1, email);
  }

  // What the fixtures actually left behind: the identity, signing off, and a bare repository.
  // Repairing only the identity would leave every later commit unsigned.
  assert.deepEqual(
    findInheritedFixtureIdentity({
      "core.bare": "true",
      "commit.gpgsign": "false",
      "user.name": "Release Operator Test",
      "user.email": "release-operator@example.invalid",
    }).repairs,
    [
      "git config --local --unset-all user.name",
      "git config --local --unset-all user.email",
      "git config --local --unset-all commit.gpgsign",
      "git config --local core.bare false",
    ],
  );
  // Without a fixture identity, a contributor's own signing choice is theirs to keep.
  assert.deepEqual(findInheritedFixtureIdentity({ "commit.gpgsign": "false", "core.bare": "false" }), healthy);
});

test("settings a run changed in the shared git config are reported with the commands that restore them", () => {
  const before = { "core.bare": "false", "user.name": "Ada O'Neil" };
  assert.deepEqual(findSharedGitSettingChanges(before, { ...before }), { problems: [], repairs: [] });
  assert.deepEqual(findSharedGitSettingChanges(null, before), { problems: [], repairs: [] });

  assert.deepEqual(
    findSharedGitSettingChanges(before, {
      "core.bare": "true",
      "user.name": "Validation Test",
      "user.email": "validation@example.com",
      "commit.gpgsign": "false",
    }),
    {
      problems: [
        "core.bare changed from false to true while validation ran",
        "user.name changed from Ada O'Neil to Validation Test while validation ran",
        "user.email changed from unset to validation@example.com while validation ran",
        "commit.gpgsign changed from unset to false while validation ran",
      ],
      repairs: [
        "git config --local core.bare 'false'",
        "git config --local user.name 'Ada O'\\''Neil'",
        "git config --local --unset-all user.email",
        "git config --local --unset-all commit.gpgsign",
      ],
    },
  );
});

function hookFixture(t) {
  const directory = realpathSync(mkdtempSync(path.join(tmpdir(), "worktree-hooks-")));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const cwd = path.join(directory, "main");
  mkdirSync(cwd);
  const env = { ...fixtureGitEnvironment(), XDG_CONFIG_HOME: path.join(directory, "config"), HUSKY: "1" };
  const git = (root, ...args) => execFileSync("git", args, { cwd: root, env, encoding: "utf8" }).trim();
  git(cwd, "init", "--quiet");
  git(cwd, "commit", "--quiet", "--allow-empty", "-m", "fixture");
  const write = (root, file, text, mode = 0o644) => {
    const target = path.join(root, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, text, { mode });
    return target;
  };
  const install = (root) => {
    write(root, ".husky/_/pre-push", '#!/usr/bin/env sh\n. "$(dirname "$0")/h"\n', 0o755);
    write(root, ".husky/_/h", readFileSync(new URL("../../node_modules/husky/husky", import.meta.url), "utf8"));
    write(root, ".husky/pre-push", '#!/usr/bin/env sh\nnode scripts/dev/node-cli.js scripts/dev/ci-local.js\n');
    write(root, "scripts/dev/node-cli.js", 'process.exit(require("node:child_process").spawnSync(process.execPath, process.argv.slice(2), {stdio:"inherit"}).status ?? 1);\n');
    write(root, "scripts/dev/ci-local.js", 'require("node:fs").writeFileSync(process.env.SF_HOOK_MARKER, process.cwd());\n');
  };
  const inspect = () => devShared.inspectWorktreeHooks({ cwd, env });
  return { directory, cwd, env, git, write, install, inspect };
}

test("hook inspection resolves relative and absolute Husky paths without changing config", (t) => {
  const f = hookFixture(t);
  f.install(f.cwd);
  for (const hooksPath of [".husky/_", path.join(f.cwd, ".husky/_")]) {
    f.git(f.cwd, "config", "core.hooksPath", hooksPath);
    const before = f.git(f.cwd, "config", "--local", "--list");
    const [row] = f.inspect();
    assert.equal(row.state, "available");
    assert.equal(row.hookPath, path.join(f.cwd, ".husky/_/pre-push"));
    assert.match(row.detail, /not.*execution/i);
    assert.equal(f.git(f.cwd, "config", "--local", "--list"), before);
  }
});

test("hook inspection distinguishes missing dispatcher, helper, target, and branch tooling", (t) => {
  const f = hookFixture(t);
  f.git(f.cwd, "config", "core.hooksPath", ".husky/_");
  assert.equal(f.inspect()[0].state, "missing-dispatcher");
  f.install(f.cwd);
  for (const [file, state] of [[".husky/_/h", "missing-helper"], [".husky/pre-push", "missing-target"], ["scripts/dev/ci-local.js", "missing-tooling"]]) {
    rmSync(path.join(f.cwd, file));
    assert.equal(f.inspect()[0].state, state);
    f.install(f.cwd);
  }
});

test("hook inspection refuses nonexecutable dispatch and does not certify custom scripts", (t) => {
  const f = hookFixture(t);
  f.install(f.cwd);
  f.git(f.cwd, "config", "core.hooksPath", ".husky/_");
  chmodSync(path.join(f.cwd, ".husky/_/pre-push"), 0o644);
  assert.equal(f.inspect()[0].state, "nonexecutable-dispatcher");
  chmodSync(path.join(f.cwd, ".husky/_/pre-push"), 0o755);
  f.write(f.cwd, ".husky/_/h", "exit 0\n");
  assert.equal(f.inspect()[0].state, "unverified-hook");
  f.write(f.cwd, "custom-hooks/pre-push", "#!/bin/sh\nexit 0\n", 0o755);
  f.git(f.cwd, "config", "core.hooksPath", "custom-hooks");
  assert.equal(f.inspect()[0].state, "unverified-hook");
});

test("absolute dispatch still checks tooling in the linked checkout and reports inactive worktrees", (t) => {
  const f = hookFixture(t);
  f.install(f.cwd);
  f.git(f.cwd, "config", "core.hooksPath", path.join(f.cwd, ".husky/_"));
  const linked = path.join(f.directory, "older branch");
  f.git(f.cwd, "worktree", "add", "--quiet", "--detach", linked, "HEAD");
  let row = f.inspect().find((entry) => entry.checkout === linked);
  assert.equal(row.state, "missing-tooling");
  assert.match(row.detail, /node-cli/);
  rmSync(linked, { recursive: true });
  row = f.inspect().find((entry) => entry.checkout === linked);
  assert.equal(row.state, "inactive");
  assert.match(row.fix, /owner/i);
});

test("a disposable linked checkout dispatches through real Git and Husky to its own gate", (t) => {
  const f = hookFixture(t);
  f.install(f.cwd);
  const linked = path.join(f.directory, "linked");
  f.git(f.cwd, "worktree", "add", "--quiet", "--detach", linked, "HEAD");
  f.install(linked);
  f.git(f.cwd, "config", "core.hooksPath", ".husky/_");
  assert.ok(f.inspect().every((row) => row.state === "available"));
  const marker = path.join(f.directory, "dispatched");
  execFileSync("git", ["hook", "run", "pre-push"], { cwd: linked, env: { ...f.env, SF_HOOK_MARKER: marker } });
  assert.equal(readFileSync(marker, "utf8"), linked);
  f.write(linked, "scripts/dev/ci-local.js", "process.exit(17);\n");
  assert.throws(() => execFileSync("git", ["hook", "run", "pre-push"], { cwd: linked, env: f.env, stdio: "pipe" }), { status: 17 });
  assert.equal(f.git(linked, "status", "--porcelain", "--untracked-files=no"), "");
});

test("a Git lookup failure is diagnostic rather than an empty healthy inventory", () => {
  for (const result of [{ status: 128, stderr: "fixture lookup failed" }, { status: 0, stdout: "" }]) {
    const rows = devShared.inspectWorktreeHooks({ run: () => result });
    assert.equal(rows[0].state, "git-error");
    assert.equal(rows[0].level, "warn");
  }
});

test("Node probe retries on ETIMEDOUT under load and stops immediately on real failures", () => {
  const seenTimeouts = [];
  let attempt = 0;
  const recovered = probeNodeVersionDetails("/mise/node", {
    spawn(_candidate, _args, options) {
      seenTimeouts.push(options.timeout);
      attempt += 1;
      if (attempt === 1) {
        return { error: Object.assign(new Error("spawnSync ETIMEDOUT"), { code: "ETIMEDOUT" }), status: null, stdout: "", stderr: "" };
      }
      return { error: null, status: 0, stdout: "22.23.4\n", stderr: "" };
    },
  });
  assert.equal(recovered.ok, true);
  assert.equal(recovered.version, "22.23.4");
  assert.equal(recovered.attempts, 2);
  assert.deepEqual(seenTimeouts, [...NODE_PROBE_TIMEOUTS_MS]);
  assert.ok(NODE_PROBE_TIMEOUTS_MS[0] > 2_000, "initial probe timeout must exceed the legacy 2s limit");

  // Repeated timeouts stop after bounded attempts and report the timeout.
  let timeoutCalls = 0;
  const exhausted = probeNodeVersionDetails("/hung/node", {
    timeoutsMs: [3_000, 6_000],
    spawn() {
      timeoutCalls += 1;
      return { error: Object.assign(new Error("timed out"), { code: "ETIMEDOUT" }), status: null, stdout: "", stderr: "" };
    },
  });
  assert.equal(exhausted.ok, false);
  assert.equal(exhausted.attempts, 2);
  assert.equal(timeoutCalls, 2);
  assert.equal(exhausted.failure.kind, "timeout");
  assert.match(exhausted.failure.detail, /6000ms/);

  // Real failures (non-zero exit, ENOENT, empty stdout) must not retry or be masked.
  for (const [label, result, expectedDetail] of [
    ["non-zero exit", { error: null, status: 1, stdout: "", stderr: "mise ERROR untrusted config\nmore" }, /status 1 \(mise ERROR untrusted config\)/],
    ["missing binary", { error: Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" }), status: null, stdout: "", stderr: "" }, /ENOENT/],
    ["empty stdout", { error: null, status: 0, stdout: "   \n", stderr: "" }, /without printing a version/],
  ]) {
    let calls = 0;
    const failed = probeNodeVersionDetails("/broken/node", {
      spawn() {
        calls += 1;
        return result;
      },
    });
    assert.equal(failed.ok, false, label);
    assert.equal(failed.attempts, 1, `${label} must not retry`);
    assert.equal(calls, 1, `${label} must stop on first failure`);
    assert.match(failed.failure.detail, expectedDetail, label);
  }
});

test("pinned mise Node install is tried before mise shims and PATH when present on disk", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "pinned-node-first-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const miseData = path.join(root, "mise");
  const pinnedInstall = path.join(miseData, "installs/node/22.23.4/bin/node");
  const shim = path.join(miseData, "shims/node");
  const pathNode = path.join(root, "homebrew/node");
  for (const file of [pinnedInstall, shim, pathNode]) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, "#!/bin/sh\necho 22.23.4\n");
    chmodSync(file, 0o755);
  }
  writeFileSync(path.join(root, ".mise.toml"), '[tools]\nnode = "22.23.4"\nbun = "1.4.4"\n');

  const probed = [];
  const selected = findCompatibleNode({
    cwd: root,
    env: { MISE_DATA_DIR: miseData, PATH: path.dirname(pathNode) },
    isSupported: (version) => version === "22.23.4",
    probe(candidate) {
      probed.push(candidate);
      return candidate === pinnedInstall ? "22.23.4" : "24.20.0";
    },
  });
  assert.equal(selected, pinnedInstall);
  assert.deepEqual(probed, [pinnedInstall]);
});

test("Bun lookup skips searchable directories and honors explicit empty POSIX PATH entries", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "bun-path-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = path.join(root, "bin");
  mkdirSync(path.join(root, "bun"));
  mkdirSync(bin);
  const executable = path.join(bin, "bun");
  writeFileSync(executable, "#!/bin/sh\necho 1.4.4\n", { mode: 0o755 });
  const found = inspectPinnedBun({ pinned: "1.4.4", env: { PATH: [root, bin].join(path.delimiter) } });
  assert.equal(found.path, executable);
  assert.equal(found.state, "matched");

  if (process.platform === "win32") return;
  const local = path.resolve("bun");
  const inspect = (env) =>
    inspectPinnedBun({ pinned: "1.4.4", env, exists: (file) => file === local, probe: () => "1.4.4" });
  assert.equal(inspect({ PATH: ":/missing" }).path, local);
  assert.equal(inspect({}).path, "");
});

test("pinned Bun reading, inspection, assertion, and toolchain PATH preserve .mise.toml pins", (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), "pinned-bun-version-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const write = (tools) => writeFileSync(path.join(directory, ".mise.toml"), tools);

  write('[tools]\nnode = "22.23.4"\nbun = "1.4.4"\nfoundry = "1.7.1"\n');
  assert.equal(readPinnedBunVersion(directory), "1.4.4");
  write('[tools]\nbun = "v1.4.4"\n');
  assert.equal(readPinnedBunVersion(directory), "1.4.4");
  for (const floating of ['[tools]\nbun = "1"\n', '[tools]\nbun = "latest"\n', '[tools]\nnode = "22.23.4"\n']) {
    write(floating);
    assert.throws(() => readPinnedBunVersion(directory), /exact x\.y\.z/);
  }

  write('[tools]\nnode = "22.23.4"\nbun = "1.4.4"\nfoundry = "1.7.1"\n');
  const versions = {
    "/mise/installs/bun/1.4.4/bin/bun": "1.4.4",
    "/home/.bun/bin/bun": "1.4.2",
    "/broken/bun": "",
  };
  const exists = (candidate) => candidate in versions;
  const probe = (candidate) => versions[candidate] ?? "";

  const mismatched = inspectPinnedBun({
    pinned: "1.4.4",
    env: { MISE_DATA_DIR: "/mise", PATH: "/home/.bun/bin" },
    exists,
    probe,
  });
  assert.equal(mismatched.state, "mismatched");
  assert.match(mismatched.detail, /1\.4\.2 at \/home\/\.bun\/bin\/bun; \.mise\.toml pins 1\.4\.4\./);
  assert.match(mismatched.fix, /\/mise\/installs\/bun\/1\.4\.4\/bin/);

  const absentMise = assertPinnedBun({
    cwd: directory,
    env: { MISE_DATA_DIR: "/missing-mise", PATH: "/home/.bun/bin" },
    required: true,
    exists,
    probe,
  });
  assert.equal(absentMise.ok, false);
  assert.match(absentMise.message, /Bun 1\.4\.2 does not match \.mise\.toml \(pins Bun 1\.4\.4\)/);
  assert.match(absentMise.message, /mise install|mise exec --/);

  // Optional Bun check skips cleanly in Node-only environments without Bun on PATH.
  assert.equal(
    assertPinnedBun({ cwd: directory, env: { MISE_DATA_DIR: "/missing-mise", PATH: "" }, required: false, exists, probe }).ok,
    true,
  );
  assert.equal(
    assertPinnedBun({ cwd: directory, env: { MISE_DATA_DIR: "/missing-mise", PATH: "" }, required: true, exists, probe }).ok,
    false,
  );

  // withPinnedToolchainEnv puts pinned mise installs ahead of stale PATH entries,
  // and keeps dev-machine/bin ahead when preserveDevMachineFirst is set.
  const miseFiles = new Set([
    "/mise/installs/bun/1.4.4/bin/bun",
    "/mise/installs/node/22.23.4/bin/node",
    "/mise/installs/foundry/1.7.1/forge",
  ]);
  const plainEnv = withPinnedToolchainEnv({
    cwd: directory,
    env: { MISE_DATA_DIR: "/mise", PATH: "/home/.bun/bin:/tmp/bun-node-123:/opt/homebrew/bin" },
    stripBunNodeShims: true,
    exists: (file) => miseFiles.has(file),
  });
  assert.deepEqual(plainEnv.PATH.split(path.delimiter), [
    "/mise/installs/bun/1.4.4/bin",
    "/mise/installs/foundry/1.7.1",
    "/mise/installs/node/22.23.4/bin",
    "/home/.bun/bin",
    "/opt/homebrew/bin",
  ]);

  const devMachineEnv = withPinnedToolchainEnv({
    cwd: directory,
    env: { MISE_DATA_DIR: "/mise", PATH: "/home/.local/share/dev-machine/bin:/home/.bun/bin" },
    preserveDevMachineFirst: true,
    exists: (file) => miseFiles.has(file),
  });
  assert.deepEqual(devMachineEnv.PATH.split(path.delimiter).slice(0, 4), [
    "/home/.local/share/dev-machine/bin",
    "/mise/installs/bun/1.4.4/bin",
    "/mise/installs/foundry/1.7.1",
    "/mise/installs/node/22.23.4/bin",
  ]);
});

test("reexecUnderCompatibleNodeIfNeeded reads .mise.toml from configRoot while preserving caller cwd", (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "reexec-config-root-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repoRoot = path.join(root, "repo");
  const packageCwd = path.join(repoRoot, "packages/contracts");
  const externalCwd = path.join(root, "outside");
  const miseData = path.join(root, "mise");
  const pinnedNode = path.join(miseData, "installs/node/22.23.4/bin/node");
  const pinnedBun = path.join(miseData, "installs/bun/1.4.4/bin/bun");
  const pinnedForge = path.join(miseData, "installs/foundry/1.7.1/forge");
  const shimNode = path.join(miseData, "shims/node");
  for (const directory of [packageCwd, externalCwd]) {
    mkdirSync(directory, { recursive: true });
  }
  for (const executable of [pinnedNode, pinnedBun, pinnedForge, shimNode]) {
    mkdirSync(path.dirname(executable), { recursive: true });
    writeFileSync(executable, "#!/bin/sh\necho 22.23.4\n");
    chmodSync(executable, 0o755);
  }
  writeFileSync(
    path.join(repoRoot, ".mise.toml"),
    '[tools]\nnode = "22.23.4"\nbun = "1.4.4"\nfoundry = "1.7.1"\n',
  );

  const originalMiseData = process.env.MISE_DATA_DIR;
  process.env.MISE_DATA_DIR = miseData;
  try {
    for (const callerCwd of [packageCwd, externalCwd]) {
      const probed = [];
      let child;
      let exitCode;
      const reexecuted = reexecUnderCompatibleNodeIfNeeded({
        scriptPath: path.join(repoRoot, "scripts/dev/node-cli.js"),
        sentinel: "GREEN_GOODS_TEST_CONFIG_ROOT_REEXEC",
        cwd: callerCwd,
        configRoot: repoRoot,
        isSupported: (version) => version === "fixture-pinned-22",
        probe(candidate) {
          probed.push(candidate);
          return candidate === pinnedNode ? "fixture-pinned-22" : "24.20.0";
        },
        spawn(command, args, options) {
          child = { command, args, options };
          return { status: 0 };
        },
        exit(code) {
          exitCode = code;
        },
      });
      assert.equal(reexecuted, true, callerCwd);
      assert.deepEqual(probed, [pinnedNode], callerCwd);
      assert.equal(child.command, pinnedNode, callerCwd);
      assert.equal(child.options.cwd, callerCwd, callerCwd);
      assert.deepEqual(child.options.env.PATH.split(path.delimiter).slice(0, 3), [
        path.dirname(pinnedBun),
        path.dirname(pinnedForge),
        path.dirname(pinnedNode),
      ], callerCwd);
      assert.equal(exitCode, 0, callerCwd);
    }
  } finally {
    if (originalMiseData === undefined) delete process.env.MISE_DATA_DIR;
    else process.env.MISE_DATA_DIR = originalMiseData;
  }
});
