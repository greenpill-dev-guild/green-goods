import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ADMIN_HUB_TESTS, SHARED_LIVE_TESTS, resolvePackageCommand as resolve, executePackageCommand } from "./package-commands.mjs";
import {
  TEST_LEASE_TIMEOUT_EXIT_CODE,
  TestLeaseTimeoutError,
  acquireTestLease,
  listSystemProcesses,
  listUnleasedVitestRuns,
  resolveTestLeaseDirectory,
  resolveTestLeaseSettings,
  runsInContinuousIntegration,
  waitForUnleasedVitestRuns,
} from "./test-lease.mjs";

// A leased run also waits for Vitest runs that hold no lease; tests keep the real process list out.
const clearMachine = async () => ({ status: "clear" });

test("package test selections retain their actual scope", () => {
  const admin = resolve("hub", "test", ["--suite", "hub"]);
  assert.equal(ADMIN_HUB_TESTS.length, 13);
  for (const path of ADMIN_HUB_TESTS) {
    assert.ok(existsSync(new URL(`../../packages/hub/${path}`, import.meta.url)), path);
  }
  assert.ok(ADMIN_HUB_TESTS.includes("src/__tests__/routes/IndexRoute.test.tsx"));
  assert.ok(ADMIN_HUB_TESTS.includes("src/__tests__/components/CanvasLayout.test.tsx"));
  assert.deepEqual(admin.steps[0].args.slice(3), ADMIN_HUB_TESTS);
  assert.equal(admin.steps[0].env.APP_ENV, "test");
  assert.ok(resolve("shared", "test").steps[0].args.includes("src/**/*.live.test.ts"));
  assert.equal(resolve("shared", "test", ["--scope", "all-configured", "--coverage"]).steps[0].args.includes("--exclude"), false);
  const live = resolve("shared", "test", ["--scope", "live"]);
  assert.deepEqual(live.steps[0].args.slice(3), SHARED_LIVE_TESTS);
  assert.equal(live.steps[0].env.RUN_LIVE_RPC_TESTS, "true");
  assert.deepEqual(resolve("app", "test", ["--coverage"]).steps[0].args.slice(1), ["vitest", "run", "--coverage"]);
});

test("Shared CI shards forward through the test wrapper, and coverage shards defer the floors to the merge", () => {
  const unsharded = resolve("shared", "test").steps[0].args;
  for (const shard of ["1/2", "2/2"]) {
    const args = resolve("shared", "test", ["--shard", shard]).steps[0].args;
    assert.deepEqual(args, [...unsharded, "--shard", shard]);
  }
  const whole = resolve("shared", "test", ["--scope", "all-configured", "--coverage"]).steps[0];
  assert.ok(!whole.args.includes("--shard"));
  assert.equal(whole.env.GG_COVERAGE_SHARD, undefined, "an unsharded coverage run checks the floors itself");

  const coverageShard = resolve("shared", "test", ["--scope", "all-configured", "--coverage", "--shard", "2/2"]);
  assert.deepEqual(coverageShard.steps[0].args.slice(1), ["vitest", "run", "--coverage", "--shard", "2/2", "--reporter", "default", "--reporter", "blob"]);
  assert.equal(coverageShard.steps[0].env.GG_COVERAGE_SHARD, "1");
  assert.equal(coverageShard.lease.required, true);

  const merge = resolve("shared", "test", ["--scope", "all-configured", "--coverage", "--mergeReports"]);
  assert.deepEqual(merge.steps[0].args.slice(1), ["vitest", "run", "--merge-reports", "--coverage"]);
  assert.equal(merge.steps[0].env.GG_COVERAGE_SHARD, undefined);
  assert.equal(merge.lease.required, false, "merging reports runs no tests");

  for (const args of [
    ["--shard", "0/2"], ["--shard", "1/3"], ["--shard", "1/2", "--coverage"], ["--shard", "1/2", "--scope", "live"],
    ["--shard", "1/2", "--scope", "all-configured"], ["--shard", "1/2", "--testNamePattern", "only"], ["--shard", "1/2", "--exclude", "src/foo.test.ts"],
    ["--scope", "all-configured", "--coverage", "--shard", "1/2", "--reporter", "dot"],
    ["--scope", "all-configured", "--coverage", "--shard", "1/2", "src/foo.test.ts"],
    ["--scope", "all-configured", "--coverage", "--shard", "1/2", "--mergeReports"],
    ["--scope", "all-configured", "--mergeReports"], ["--coverage", "--mergeReports"],
    ["--scope", "all-configured", "--coverage", "--mergeReports", "src/foo.test.ts"],
  ]) {
    assert.throws(() => resolve("shared", "test", args), undefined, args.join(" "));
  }
  assert.throws(() => resolve("app", "test", ["--shard", "1/2"]));
  for (const pkg of ["app", "hub", "agent", "indexer"]) {
    assert.throws(() => resolve(pkg, "test", ["--mergeReports"]), /only for Shared/, pkg);
  }
  assert.throws(() => resolve("indexer", "test", ["--scope", "handlers", "--coverage", "--mergeReports"]), /only for Shared/);
});

test("agent default and explicit paths preserve Node and SQLite lanes", () => {
  const all = resolve("agent", "test");
  assert.equal(all.steps.length, 2);
  assert.equal(all.steps[0].executable, "node");
  assert.equal(all.steps[1].executable, "bun");
  assert.deepEqual(all.steps[1].args, ["--bun", "run", "vitest", "run"]);
  assert.equal(all.steps[1].env.AGENT_SQLITE_INTEGRATION, "true");
  assert.deepEqual(resolve("agent", "test", ["--scope", "sqlite"]).steps, [all.steps[1]]);

  const storage = "src/__tests__/storage.sqlite.test.ts";
  const reportFlow = "src/__tests__/reporting/report-flow.sqlite.test.ts";
  const sqlite = resolve("agent", "test", [storage]);
  assert.equal(sqlite.steps.length, 1);
  assert.deepEqual(sqlite.steps[0], { ...all.steps[1], args: ["--bun", "run", "vitest", "run", storage] });
  assert.deepEqual(resolve("agent", "test", ["--scope", "sqlite", storage, reportFlow]).steps, [
    { ...all.steps[1], args: ["--bun", "run", "vitest", "run", storage, reportFlow] },
  ]);

  const mixed = resolve("agent", "test", ["src/__tests__/handlers.test.ts", reportFlow]);
  assert.equal(mixed.steps.length, 2);
  assert.deepEqual(mixed.steps[0].args.slice(1), ["vitest", "run", "src/__tests__/handlers.test.ts"]);
  assert.deepEqual(mixed.steps[1].args, ["--bun", "run", "vitest", "run", reportFlow]);

  assert.equal(resolve("agent", "test", ["--scope", "unit", "--coverage"]).steps[0].args[0], "scripts/run-coverage.mjs");
});

test("indexer preserves codegen, full assertion, coverage reporter and integration timeout", () => {
  const full = resolve("indexer", "test");
  assert.deepEqual(full.steps[0].args.slice(1), ["envio", "codegen"]);
  assert.equal(full.steps[1].env.GG_RUN_FULL_INDEXER_TEST_SUITE, "1");
  const covered = resolve("indexer", "test", ["--scope", "handlers", "--coverage", "--reporter", "text", "--reporter", "json"]);
  assert.equal(covered.steps.length, 1);
  assert.deepEqual(covered.steps[0].args.slice(1, 6), ["c8", "--reporter", "text", "--reporter", "json"]);
  assert.deepEqual(covered.steps[0].env, {});
  const events = resolve("indexer", "test", ["--scope", "contract-events"]);
  assert.ok(events.steps[0].args.includes("780000"));
  assert.equal(events.steps[0].env.GG_RUN_LOCAL_CONTRACT_EVENT_INTEGRATION, "1");
});

test("indexer development and Docker actions preserve exact process boundaries", () => {
  const dev = resolve("indexer", "dev", ["--restart"]);
  assert.equal(dev.steps[0].executable, "bun");
  assert.deepEqual(dev.steps[0].args.slice(-3), ["envio", "dev", "--restart"]);
  assert.deepEqual(resolve("indexer", "docker", ["up", "--detach"]).steps[0].args, ["compose", "-f", "docker-compose.indexer.yaml", "up", "--build", "-d"]);
  assert.deepEqual(resolve("indexer", "docker", ["logs"]).steps[0].args.slice(-3), ["logs", "-f", "indexer"]);
  assert.deepEqual(resolve("indexer", "docker", ["down"]).steps[0].args.slice(-1), ["down"]);
  assert.throws(() => resolve("indexer", "docker", []));
  assert.throws(() => resolve("indexer", "docker", ["reset"]));
  assert.throws(() => resolve("indexer", "docker", ["logs", "--detach"]));
});

test("typecheck full keeps frontend solution projects and shared compiler flags", () => {
  assert.ok(resolve("hub", "typecheck", ["--scope", "full"]).steps[0].args.includes("packages/hub/tsconfig.json"));
  assert.ok(resolve("app", "typecheck", ["--scope", "full"]).steps[0].args.includes("-b"));
  const full = resolve("shared", "typecheck", ["--scope", "full"]);
  assert.equal(full.steps.length, 2);
  assert.ok(full.steps[0].args.includes("--composite"));
  assert.ok(full.steps[1].args.includes("tsconfig.test.json"));
});

test("format read/write selection preserves package roots", () => {
  for (const pkg of ["root", "shared", "app", "hub", "agent"]) {
    assert.deepEqual(resolve(pkg, "format").steps[0].args, ["format", "--write", pkg === "agent" ? "src" : "."]);
    assert.deepEqual(resolve(pkg, "format", ["--check"]).steps[0].args, ["format", pkg === "agent" ? "src" : "."]);
  }
});

test("invalid scope and options fail before any subprocess", () => {
  for (const [pkg, action, args] of [["shared", "test", ["--coverage"]], ["agent", "test", ["--coverage"]], ["indexer", "test", ["--coverage"]], ["indexer", "test", ["--scope", "handlers", "--shard", "1/2"]], ["app", "test", ["--ui"]], ["hub", "test", ["--suite", "hub", "extra.ts"]], ["hub", "test", ["--wat"]], ["shared", "typecheck", ["--scope", "none"]], ["app", "typecheck", ["--scope", "--help"]], ["root", "format", ["--check", "--check"]]]) assert.throws(() => resolve(pkg, action, args));
});

test("package executor stops after failure and preserves process boundaries", async () => {
  const calls = [];
  const signalHost = new EventEmitter();
  const code = await executePackageCommand(resolve("agent", "test"), { signals: signalHost, environment: {}, acquire: async () => ({ status: "acquired", slot: 0, release() {} }), awaitUnleasedRuns: clearMachine, resources: { cpus: 4, totalMemoryBytes: 8 * 1024 ** 3 }, spawnImpl(command, args, options) { calls.push({ command, args, options }); const child = new EventEmitter(); queueMicrotask(() => child.emit("close", 9, null)); return child; } });
  assert.equal(code, 9);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.shell, false);
  assert.match(calls[0].options.cwd, /packages\/agent$/);
  assert.equal(signalHost.listenerCount("SIGINT"), 0);
});

test("package-wide test runs take the machine test lease; focused, watch and live runs do not", () => {
  for (const [pkg, args] of [["shared", []], ["shared", ["--coverage", "--scope", "all-configured"]], ["shared", ["--shard", "1/2"]], ["app", []], ["hub", []], ["agent", []], ["indexer", []], ["shared", ["--project", "node"]]]) {
    assert.equal(resolve(pkg, "test", args).lease.required, true, `${pkg} ${args.join(" ")}`);
  }
  for (const [pkg, args] of [["shared", ["src/utils/date.test.ts"]], ["shared", ["--watch"]], ["shared", ["--scope", "live"]], ["hub", ["--suite", "hub"]], ["hub", ["--ui"]], ["agent", ["src/__tests__/storage.sqlite.test.ts"]], ["indexer", ["--scope", "handlers", "test/garden.test.ts"]]]) {
    assert.equal(resolve(pkg, "test", args).lease.required, false, `${pkg} ${args.join(" ")}`);
  }
  assert.equal(resolve("shared", "typecheck").lease, null);
  assert.equal(resolve("shared", "test", ["--maxWorkers", "2"]).lease.pinnedWorkers, true);
  assert.equal(resolve("shared", "test").lease.pinnedWorkers, false);
});

function leaseFixture(t) {
  const root = mkdtempSync(join(tmpdir(), "test-lease-"));
  t.after(() => {
    chmodSync(root, 0o700);
    rmSync(root, { recursive: true, force: true });
  });
  return { root, directory: join(root, "lease") };
}

const holderRecord = (overrides = {}) => ({ pid: process.pid, cwd: "/work/a", package: "shared", ...overrides });

test("the test lease records its holder in a slot and releases it", async (t) => {
  const { directory } = leaseFixture(t);
  const lease = await acquireTestLease({ directory, holder: holderRecord(), timeoutMs: 1_000, report: () => {} });
  assert.equal(lease.status, "acquired");
  const stored = JSON.parse(readFileSync(join(directory, "slot-0.json"), "utf8"));
  assert.equal(stored.pid, process.pid);
  assert.equal(stored.cwd, "/work/a");
  assert.equal(stored.package, "shared");
  assert.ok(Number.isFinite(stored.startedAt));
  lease.release();
  lease.release();
  assert.equal(existsSync(join(directory, "slot-0.json")), false);
  assert.deepEqual(readdirSync(directory), []);
});

test("a second full run waits for the holder, names it, and starts once it is released", async (t) => {
  const { directory } = leaseFixture(t);
  const first = await acquireTestLease({ directory, holder: holderRecord({ cwd: "/work/first" }), timeoutMs: 1_000, report: () => {} });
  const lines = [];
  let polls = 0;
  const second = await acquireTestLease({
    directory,
    holder: holderRecord({ cwd: "/work/second", package: "app" }),
    timeoutMs: 60_000,
    report: (line) => lines.push(line),
    sleep: async () => {
      polls += 1;
      if (polls === 3) first.release();
    },
  });
  assert.equal(second.status, "acquired");
  assert.equal(polls, 3);
  assert.match(lines[0], new RegExp(`pid ${process.pid}`));
  assert.match(lines[0], /shared test in \/work\/first/);
  assert.match(lines.at(-1), /acquired/);
  assert.equal(JSON.parse(readFileSync(join(directory, "slot-0.json"), "utf8")).cwd, "/work/second");
  second.release();
});

test("extra slots let that many full runs proceed at once", async (t) => {
  const { directory } = leaseFixture(t);
  const leases = [];
  for (const cwd of ["/work/a", "/work/b"]) {
    leases.push(await acquireTestLease({ directory, slots: 2, holder: holderRecord({ cwd }), timeoutMs: 1_000, report: () => {} }));
  }
  assert.deepEqual(leases.map((lease) => lease.slot), [0, 1]);
  for (const lease of leases) lease.release();
});

test("a slot whose holder process is gone is recovered instead of waited on", async (t) => {
  const { directory } = leaseFixture(t);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "slot-0.json"), JSON.stringify({ token: "old", pid: 4_000_000, cwd: "/work/crashed", package: "hub", startedAt: 1 }));
  const lease = await acquireTestLease({
    directory,
    holder: holderRecord(),
    timeoutMs: 1_000,
    processAlive: (pid) => pid === process.pid,
    report: () => {},
    sleep: async () => assert.fail("a stale holder must not make the run wait"),
  });
  assert.equal(lease.status, "acquired");
  assert.equal(JSON.parse(readFileSync(join(directory, "slot-0.json"), "utf8")).cwd, "/work/a");
  lease.release();
});

test("waiting ends with a timeout that names the holder and the overrides", async (t) => {
  const { directory } = leaseFixture(t);
  const holder = await acquireTestLease({ directory, holder: holderRecord({ cwd: "/work/busy" }), timeoutMs: 1_000, report: () => {} });
  let clock = 0;
  await assert.rejects(
    acquireTestLease({
      directory,
      holder: holderRecord({ cwd: "/work/late" }),
      timeoutMs: 5_000,
      pollMs: 1_000,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
      report: () => {},
    }),
    (error) => {
      assert.ok(error instanceof TestLeaseTimeoutError);
      assert.match(error.message, /after 5s/);
      assert.match(error.message, /shared test in \/work\/busy/);
      assert.match(error.message, /GREEN_GOODS_TEST_LEASE_TIMEOUT_SECONDS/);
      assert.match(error.message, /GREEN_GOODS_TEST_LEASE_SLOTS/);
      return true;
    },
  );
  holder.release();
});

test("an unwritable lease directory reports unavailable instead of failing", async (t) => {
  const { root } = leaseFixture(t);
  chmodSync(root, 0o500);
  const outcome = await acquireTestLease({ directory: join(root, "lease"), holder: holderRecord(), timeoutMs: 1_000, report: () => {} });
  assert.equal(outcome.status, "unavailable");
  assert.match(outcome.reason, /lease/);
});

test("lease settings read positive overrides and reject malformed ones", () => {
  assert.deepEqual(resolveTestLeaseSettings({}), { slots: 1, timeoutSeconds: 900 });
  assert.deepEqual(resolveTestLeaseSettings({ GREEN_GOODS_TEST_LEASE_SLOTS: "2", GREEN_GOODS_TEST_LEASE_TIMEOUT_SECONDS: "60" }), { slots: 2, timeoutSeconds: 60 });
  for (const value of ["0", "-1", "two", "1.5"]) {
    assert.throws(() => resolveTestLeaseSettings({ GREEN_GOODS_TEST_LEASE_SLOTS: value }), /GREEN_GOODS_TEST_LEASE_SLOTS/);
  }
  assert.equal(runsInContinuousIntegration({ CI: "true", GITHUB_ACTIONS: "true" }), true);
  assert.equal(runsInContinuousIntegration({ CI: "true", GITHUB_ACTIONS: "true", GREEN_GOODS_LOCAL_GATE: "1" }), false);
  // A hand-run Coverage Nightly exports CI=true on this machine; it is not a runner.
  assert.equal(runsInContinuousIntegration({ CI: "true" }), false);
  assert.equal(runsInContinuousIntegration({ CI: "false", GITHUB_ACTIONS: "true" }), false);
  assert.equal(runsInContinuousIntegration({}), false);
});

// The dev machine mounts .git read-only, so a lease in the git common directory was never taken.
test("the lease lives in the machine's cache folder, which every worktree can write", () => {
  assert.equal(resolveTestLeaseDirectory(), join(homedir(), ".cache", "green-goods", "leases", "green-goods-test-lease"));
});

function recordingSpawn(calls, { exitCode = 0 } = {}) {
  return (command, args, options) => {
    calls.push({ command, args, options });
    const child = new EventEmitter();
    child.kill = () => {};
    queueMicrotask(() => child.emit("close", exitCode, null));
    return child;
  };
}

const machine = { cpus: 10, totalMemoryBytes: 16 * 1024 ** 3 };

test("a leased run holds the slot for every step, gives Vitest the machine share, and releases", async (t) => {
  const { directory } = leaseFixture(t);
  const calls = [];
  const seen = [];
  const code = await executePackageCommand(resolve("agent", "test"), {
    signals: new EventEmitter(),
    environment: {},
    leaseDirectory: directory,
    awaitUnleasedRuns: clearMachine,
    resources: machine,
    report: () => {},
    spawnImpl: (command, args, options) => {
      seen.push(readdirSync(directory).includes("slot-0.json"));
      return recordingSpawn(calls)(command, args, options);
    },
  });
  assert.equal(code, 0);
  assert.deepEqual(seen, [true, true]);
  assert.equal(calls[0].options.env.VITEST_MAX_WORKERS, "8");
  assert.equal(existsSync(join(directory, "slot-0.json")), false);
});

test("a leased run keeps an explicit worker choice", async (t) => {
  const { directory } = leaseFixture(t);
  for (const [args, environment, expected] of [[[], { VITEST_MAX_WORKERS: "3" }, "3"], [["--maxWorkers", "2"], {}, "2"]]) {
    const calls = [];
    await executePackageCommand(resolve("shared", "test", args), { signals: new EventEmitter(), environment, leaseDirectory: directory, awaitUnleasedRuns: clearMachine, resources: machine, report: () => {}, spawnImpl: recordingSpawn(calls) });
    assert.equal(calls[0].options.env.VITEST_MAX_WORKERS, expected, JSON.stringify(args));
  }
});

test("an unavailable lease warns once and runs with a conservative worker cap", async (t) => {
  const { root } = leaseFixture(t);
  chmodSync(root, 0o500);
  const calls = [];
  const lines = [];
  const code = await executePackageCommand(resolve("agent", "test"), { signals: new EventEmitter(), environment: {}, leaseDirectory: join(root, "lease"), resources: machine, report: (line) => lines.push(line), spawnImpl: recordingSpawn(calls) });
  assert.equal(code, 0);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /conservative/);
  assert.equal(calls.length, 2);
  assert.ok(calls.every((call) => call.options.env.VITEST_MAX_WORKERS === "4"));
});

test("CI runners and focused runs never touch the lease; the local gate and a local CI=true take it", async (t) => {
  const { directory } = leaseFixture(t);
  const acquire = async () => assert.fail("the lease must not be taken");
  for (const [plan, environment] of [[resolve("shared", "test"), { CI: "true", GITHUB_ACTIONS: "true" }], [resolve("shared", "test", ["src/utils/date.test.ts"]), {}]]) {
    const calls = [];
    assert.equal(await executePackageCommand(plan, { signals: new EventEmitter(), environment, acquire, leaseDirectory: directory, resources: machine, spawnImpl: recordingSpawn(calls) }), 0);
    assert.equal(calls[0].options.env.VITEST_MAX_WORKERS, undefined);
  }
  let taken = 0;
  for (const environment of [{ CI: "true", GREEN_GOODS_LOCAL_GATE: "1" }, { CI: "true" }]) {
    await executePackageCommand(resolve("shared", "test"), {
      signals: new EventEmitter(),
      environment,
      acquire: async () => {
        taken += 1;
        return { status: "acquired", slot: 0, release: () => {} };
      },
      awaitUnleasedRuns: clearMachine,
      leaseDirectory: directory,
      resources: machine,
      spawnImpl: recordingSpawn([]),
    });
  }
  assert.equal(taken, 2);
});

test("a lease timeout exits with its own code and never starts the suite", async () => {
  const lines = [];
  const calls = [];
  const code = await executePackageCommand(resolve("shared", "test"), {
    signals: new EventEmitter(),
    environment: {},
    leaseDirectory: "/unused",
    acquire: async () => {
      throw new TestLeaseTimeoutError("test lease: gave up after 900s");
    },
    report: (line) => lines.push(line),
    spawnImpl: recordingSpawn(calls),
  });
  assert.equal(code, TEST_LEASE_TIMEOUT_EXIT_CODE);
  assert.equal(calls.length, 0);
  assert.match(lines.join("\n"), /gave up after 900s/);
});

test("an interrupt releases the lease while the suite runs and while it waits", async (t) => {
  const { directory } = leaseFixture(t);
  const signals = new EventEmitter();
  const running = executePackageCommand(resolve("shared", "test"), {
    signals,
    environment: {},
    leaseDirectory: directory,
    awaitUnleasedRuns: clearMachine,
    resources: machine,
    report: () => {},
    spawnImpl: () => {
      const child = new EventEmitter();
      child.kill = (signal) => queueMicrotask(() => child.emit("close", null, signal));
      queueMicrotask(() => signals.emit("SIGINT"));
      return child;
    },
  });
  assert.equal(await running, 130);
  assert.equal(existsSync(join(directory, "slot-0.json")), false);

  const holder = await acquireTestLease({ directory, holder: holderRecord({ cwd: "/work/other" }), timeoutMs: 1_000, report: () => {} });
  const waiting = executePackageCommand(resolve("app", "test"), {
    signals,
    environment: {},
    leaseDirectory: directory,
    resources: machine,
    report: () => queueMicrotask(() => signals.emit("SIGTERM")),
    spawnImpl: () => assert.fail("an interrupted wait must not start the suite"),
  });
  assert.equal(await waiting, 143);
  holder.release();
});

test("Turbo passes lease overrides and the local-gate marker through, and hashes an explicit worker choice", () => {
  const turbo = JSON.parse(readFileSync(new URL("../../turbo.json", import.meta.url), "utf8"));
  const matches = (entries, variable) =>
    (entries ?? []).some((entry) => entry === variable || (entry.endsWith("*") && variable.startsWith(entry.slice(0, -1))));
  // GITHUB_ACTIONS lets a suite under Turbo tell a runner from a local CI=true.
  for (const variable of ["GREEN_GOODS_TEST_LEASE_SLOTS", "GREEN_GOODS_TEST_LEASE_TIMEOUT_SECONDS", "GREEN_GOODS_LOCAL_GATE", "GITHUB_ACTIONS"]) {
    assert.ok(matches(turbo.globalPassThroughEnv, variable), variable);
  }
  // A worker count can change a suite's result, so Turbo's cache must not replay a pass made
  // under another one: the variable is hashed, not merely passed through.
  assert.ok(matches(turbo.globalEnv, "VITEST_MAX_WORKERS"));
  assert.ok(!matches(turbo.globalPassThroughEnv, "VITEST_MAX_WORKERS"));
});

test("an explicit worker count reaches Vitest through VITEST_MAX_WORKERS, which project configs cannot override", () => {
  for (const pkg of ["shared", "app", "hub"]) {
    const step = resolve(pkg, "test", ["--maxWorkers", "1"]).steps[0];
    assert.equal(step.env.VITEST_MAX_WORKERS, "1", pkg);
    assert.equal(step.args.includes("--maxWorkers"), false, pkg);
  }
  assert.equal(resolve("agent", "test", ["--scope", "unit", "--maxWorkers", "2"]).steps[0].env.VITEST_MAX_WORKERS, "2");
  assert.throws(() => resolve("agent", "test", ["--scope", "sqlite", "--maxWorkers", "2"]));
});

test("a run from code older than the lease is found by its process tree, not by a slot", (t) => {
  const { directory } = leaseFixture(t);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "slot-0.json"), `${JSON.stringify({ token: "t", pid: 100, cwd: "/work/leased", package: "shared", startedAt: 0 })}\n`);
  const processes = [
    { pid: 100, ppid: 1, command: "node scripts/dev/package-commands.mjs shared test" },
    { pid: 101, ppid: 100, command: "node /work/leased/scripts/dev/node-cli.js vitest run --exclude src/__tests__/integration/**" },
    { pid: 102, ppid: 101, command: "node /work/leased/node_modules/vitest/vitest.mjs run --exclude src/__tests__/integration/**" },
    // A worktree on a branch from before the lease: its gate runs the suite without a slot.
    { pid: 200, ppid: 1, command: "node ../../scripts/dev/package-commands.mjs shared test" },
    { pid: 201, ppid: 200, command: "node /work/old-worktree/scripts/dev/node-cli.js vitest run --exclude src/__tests__/integration/**" },
    { pid: 202, ppid: 201, command: "node /work/old-worktree/node_modules/vitest/vitest.mjs run --exclude src/__tests__/integration/**" },
    // Watch sessions, `vitest related`, and the caller's own ancestry are not waited on.
    { pid: 300, ppid: 1, command: "node /work/a/node_modules/vitest/vitest.mjs --watch" },
    { pid: 310, ppid: 1, command: "node /work/a/node_modules/vitest/vitest.mjs related src/x.ts --run" },
    { pid: 400, ppid: 1, command: "node /work/a/node_modules/vitest/vitest.mjs run src/spawns-a-suite.test.ts" },
    { pid: 401, ppid: 400, command: "node scripts/dev/package-commands.mjs agent test" },
  ];
  const runs = listUnleasedVitestRuns({ directory, self: 401, listProcesses: () => processes });
  assert.deepEqual(runs.map((run) => run.pid), [201]);
});

test("a leased run waits for a run that holds no lease, names it, and stops waiting when it ends or the wait runs out", async (t) => {
  const { directory } = leaseFixture(t);
  const foreign = [{ pid: 201, ppid: 1, command: "node /work/old-worktree/node_modules/vitest/vitest.mjs run" }];
  let clock = 0;
  const sleep = async (ms) => {
    clock += ms;
  };
  let polls = 0;
  const lines = [];
  const clear = await waitForUnleasedVitestRuns({
    directory,
    self: 9999,
    listProcesses: () => (polls++ < 8 ? foreign : []),
    now: () => clock,
    sleep,
    pollMs: 5_000,
    statusIntervalMs: 30_000,
    report: (line) => lines.push(line),
  });
  assert.equal(clear.status, "clear");
  assert.equal(lines.length, 3);
  assert.match(lines[0], /waiting for 1 Vitest run that holds no lease: pid 201 \(node \/work\/old-worktree/);
  assert.match(lines[2], /no Vitest run without a lease is left after 40s/);

  clock = 0;
  const stuck = await waitForUnleasedVitestRuns({ directory, self: 9999, listProcesses: () => foreign, now: () => clock, sleep, timeoutMs: 20_000, report: () => {} });
  assert.equal(stuck.status, "timeout");
  assert.deepEqual(stuck.runs.map((run) => run.pid), [201]);

  const aborted = new AbortController();
  aborted.abort();
  assert.equal((await waitForUnleasedVitestRuns({ directory, listProcesses: () => foreign, signal: aborted.signal, report: () => {} })).status, "cancelled");
});

test("a run that outlasts the wait starts the suite on the conservative worker cap; a GitHub runner never scans", async (t) => {
  const { directory } = leaseFixture(t);
  const calls = [];
  const lines = [];
  let heldWhileWaiting = false;
  const code = await executePackageCommand(resolve("shared", "test"), {
    signals: new EventEmitter(),
    environment: {},
    leaseDirectory: directory,
    resources: machine,
    report: (line) => lines.push(line),
    awaitUnleasedRuns: async (options) => {
      heldWhileWaiting = existsSync(join(options.directory, "slot-0.json"));
      return { status: "timeout", runs: [{ pid: 201, ppid: 1, command: "node vitest.mjs run" }] };
    },
    spawnImpl: recordingSpawn(calls),
  });
  assert.equal(code, 0);
  assert.equal(heldWhileWaiting, true);
  assert.equal(calls[0].options.env.VITEST_MAX_WORKERS, "4");
  assert.match(lines.join("\n"), /gave up waiting for 1 Vitest run that holds no lease: pid 201 .*; running with a conservative worker cap/);
  assert.equal(existsSync(join(directory, "slot-0.json")), false);

  let scanned = 0;
  await executePackageCommand(resolve("shared", "test"), {
    signals: new EventEmitter(),
    environment: { CI: "true", GITHUB_ACTIONS: "true", GREEN_GOODS_LOCAL_GATE: "1" },
    leaseDirectory: directory,
    resources: machine,
    report: () => {},
    awaitUnleasedRuns: async () => {
      scanned += 1;
      return { status: "clear" };
    },
    spawnImpl: recordingSpawn([]),
  });
  assert.equal(scanned, 0);
});

test("the process list parses ps output and is empty when the subprocess fails", (t) => {
  // Exercise the subprocess boundary without requiring host process-inspection permission.
  const root = mkdtempSync(join(tmpdir(), "process-list-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const ps = join(root, "ps");
  writeFileSync(ps, `#!/bin/sh
[ "$#" -eq 3 ] && [ "$1" = "-A" ] && [ "$2" = "-o" ] && [ "$3" = "pid=,ppid=,command=" ] || exit 2
printf '%s\\n' '  101   100 node /work/x/node_modules/vitest/vitest.mjs run' '    7     1 /sbin/launchd' 'malformed row'
`);
  chmodSync(ps, 0o700);
  const runPs = (command, args, options) => {
    assert.equal(command, "ps");
    return execFileSync(join(root, command), args, options);
  };
  assert.deepEqual(listSystemProcesses(runPs), [
    { pid: 101, ppid: 100, command: "node /work/x/node_modules/vitest/vitest.mjs run" },
    { pid: 7, ppid: 1, command: "/sbin/launchd" },
  ]);
  writeFileSync(ps, "#!/bin/sh\nexit 1\n");
  assert.deepEqual(listSystemProcesses(runPs), []);
  rmSync(ps);
  assert.deepEqual(listSystemProcesses(runPs), []);
});
