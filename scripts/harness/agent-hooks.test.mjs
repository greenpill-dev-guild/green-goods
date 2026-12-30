import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { commandValues, evaluateCommand } from "./command-policy.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const claude = JSON.parse(readFileSync(join(root, ".claude/settings.json"), "utf8"));
const codex = JSON.parse(readFileSync(join(root, ".codex/hooks.json"), "utf8"));

// A busy machine can take tens of seconds to start a hook (a 20-second limit still timed out on a loaded dev
// machine); a hook that hangs still fails at this limit.
const HOOK_TIMEOUT_MS = 60_000;

function invoke(command, input, env = {}) {
  const result = spawnSync("/bin/bash", ["-c", command], {
    cwd: root,
    input: typeof input === "string" ? input : JSON.stringify(input),
    env: { ...process.env, CLAUDE_PROJECT_DIR: root, ...env },
    encoding: "utf8",
    timeout: HOOK_TIMEOUT_MS,
  });
  // A hook may decide without reading its event, as an edit floor that only prints its message does. When it exits
  // before Node has written the event, the write fails with EPIPE, but the hook ran and exited on its own, so its exit
  // code and message are its answer.
  const exitedWithoutReading = result.error?.code === "EPIPE" && result.status !== null;
  if (!exitedWithoutReading) assert.ifError(result.error);
  return { code: result.status, output: `${result.stdout}${result.stderr}` };
}

function eventHook(eventName, input, env) {
  const hooks = claude.hooks[eventName].flatMap((entry) => entry.hooks);
  assert.equal(hooks.length, 1);
  return invoke(hooks[0].command, { hook_event_name: eventName, ...input }, env);
}

function commandHooks(harness, command) {
  const config = harness === "claude" ? claude : codex;
  return config.hooks.PreToolUse.filter((entry) => entry.matcher === "Bash")
    .flatMap((entry) => entry.hooks)
    .map((hook) => invoke(hook.command, { tool_name: "Bash", tool_input: { command } }));
}

test("a hook that exits without reading its event still gives its exit code and message", () => {
  // More than a pipe holds, so the hook is always gone before the whole event is written.
  const result = invoke("echo 'BLOCKED: stop' >&2; exit 2", "x".repeat(1 << 20));
  assert.equal(result.code, 2);
  assert.match(result.output, /BLOCKED: stop/);
});

test("completion reports documented stdin identity without interpreting failure words", () => {
  const result = eventHook("TaskCompleted", {
    task_id: "task-42", task_subject: "Fix failed uploads",
    task_description: "Regression proof covers the error and crash paths.", teammate_name: "builder",
  }, { CLAUDE_HOOK_EVENT_DETAILS: '{"subject":"stale event","id":"wrong"}' });
  assert.equal(result.code, 0);
  for (const text of ["task-42", "Fix failed uploads", "builder"]) assert.ok(result.output.includes(text));
  assert.doesNotMatch(result.output, /advisory pass|validation passed|stale event/);
});

test("idle is advisory even when legacy metadata describes a blocker", () => {
  const result = eventHook("TeammateIdle", { teammate_name: "reviewer", team_name: "team-one" }, {
    CLAUDE_HOOK_EVENT_DETAILS: '{"reason":"failed, blocked, timeout"}',
  });
  assert.equal(result.code, 0);
  assert.match(result.output, /reviewer/);
  assert.doesNotMatch(result.output, /retry|without error|passed/i);
});

test("advisory hooks tolerate missing fields, malformed events, and missing jq", () => {
  for (const event of ["TaskCompleted", "TeammateIdle"]) {
    const command = claude.hooks[event][0].hooks[0].command;
    for (const input of ["{", "null", "[]", "{}", ""]) {
      const result = invoke(command, input);
      assert.equal(result.code, 0, event);
      assert.match(result.output, /missing|invalid|unavailable/i);
    }
    // Use the script directly: the configured command needs bash on PATH.
    const script = join(root, ".claude/scripts", event === "TaskCompleted" ? "task-completion-gate.sh" : "teammate-idle-gate.sh");
    const noJq = invoke(`/bin/bash "${script}"`, "{}", { PATH: "/nonexistent" });
    assert.equal(noJq.code, 0);
    assert.match(noJq.output, /jq unavailable/i);
  }
});

const harmless = [
  "bun run test", "bun run contracts test", "cat env.schema .env.example env.template",
  "rg 'production deployment|deploy mainnet|bun test' AGENTS.md",
  "printf '%s\\n' 'vercel --prod; bun test; cat .env'",
  "git log --grep='deploy mainnet'", "git push origin feature/main --force",
  "git push main feature/fix --force", "rg '.env' README.md", "grep -e '.env' README.md",
  "rg --glob '.env' 'placeholder' docs", "cat <<-'DOC'\n\tbun test\n\tDOC\nbun run test",
  "cat <<'ONE' <<'TWO'\nbun test\nONE\nvercel --prod\nTWO\nbun run test",
  "git push origin feature/fix; printf '%s' 'main --force'",
  "cat <<'DOC'\nvercel --prod\nbun test\ncat .env\nDOC\nbun run test",
  "python3 - <<'PY'\nlabels = ['PRODUCTION DEPLOYMENT', 'Production/mainnet']\nPY",
  "# deploy mainnet\nbun run test # bun test",
  // Lookups name a command without running it.
  "command -v bun test", "command -V bun test", "command -pv bun test",
  // Bun's global options before a subcommand that is not `test`, and wrappers around safe commands.
  // Bun reads a separate word after an option as the subcommand: these run package scripts.
  "bun --cwd packages/shared test", "bun --port 3000 test", "bun --cwd packages/shared run test",
  "bun --bun run test", "env -S 'bun run test'", "xargs -n 1 bun run test", "xargs -I{} echo {}",
  "fly status", "fly releases -a green-goods",
  // A broadcast whose last network is a test network, and a release rehearsal, stay unprompted.
  "bun run contracts -- deploy core --network sepolia --mode broadcast",
  "bun run contracts -- deploy core --network=localhost --mode=broadcast",
  "bun script/upgrade.ts signal-pool-yield-wiring --network arbitrum --network sepolia --broadcast",
  "bun run contracts -- release source-upgrades --mode broadcast --mode simulate --plan plan.json",
  // Help and explain never broadcast; a broadcast flag outside the contracts package needs a live network.
  "bun run contracts -- release operator --help",
  "bun run contracts -- release source-upgrades --mode broadcast --explain",
  "bun run contracts -- help release operator",
  "node scripts/tool.mjs --mode broadcast",
  "bun run test -- --mode broadcast",
  "bun run lint packages/contracts/script/release-operator.ts",
  "bun script/deploy.ts core -n sepolia -b",
];
for (const command of harmless) {
  test(`harmless shell input: ${command.split("\n")[0]}`, () => {
    for (const harness of ["claude", "codex"]) {
      for (const result of commandHooks(harness, command)) {
        assert.equal(result.code, 0, `${harness}: ${result.output}`);
        assert.doesNotMatch(result.output, /BLOCKED|PRODUCTION DEPLOYMENT/);
      }
    }
  });
}

for (const command of [
  "bun test", "bun run test && bun test", "bun run test\nbun test", "MODE=qa bun test",
  "bun test | cat", "'bun' 'test'", "bun te\\st", "bun \\\n test",
  "git push --force origin main", "git push origin HEAD:main --force-with-lease",
  "git -C /tmp push -f origin master", "cat '.env'", "head -n 1 /tmp/.env.production",
  "rg 'secret' .env", "grep -e 'secret' .env", "sed -n '1p' .env", "cat 0<.env",
  "cat .env.secrets", "cat .env.production.local",
  "cat <<'DOC'\nbun run test\nDOC\nbun test",
  // Path-qualified wrappers and package-runner call strings: the floor reads them, the guards do not yet.
  "/usr/bin/env bun test", "/usr/bin/timeout 5 bun test", "npm exec --call 'bun test'", "npx --call='bun test'",
  "npx -c cat <.env",
  // Bun's global options before the subcommand, env's split string and xargs: the floor reads them.
  "bun --bun test", "bun --cwd=packages/shared test", "bun --smol test src", "bun -- test", "env -S 'bun test'",
  "env -S'bun test'", "env -iS 'bun test'", "env -uDISPLAY bun test", "env -uSSH_AUTH_SOCK bun test", "env --split-string='bun test --watch'", "printf a | xargs bun test",
  "xargs -n 1 bun test < files.txt", "xargs -J % bun test", "xargs -R 1 bun test",
]) {
  test(`restricted command: ${command.split("\n")[0]}`, () => {
    for (const harness of ["claude", "codex"]) {
      assert.ok(commandHooks(harness, command).some((result) => result.code === 2), harness);
    }
  });
}

test("deployment and direct Forge enforcement retain the harness differences", () => {
  // The contracts package retired its deploy scripts, so the direct script stands in for one.
  for (const command of ["vercel --prod", "npx -c 'vercel --prod'", "bun script/deploy.ts core --network mainnet --broadcast", "bun run contracts upgrade --network mainnet"]) {
    const warning = commandHooks("claude", command);
    assert.ok(warning.every((result) => result.code === 0));
    assert.ok(warning.some((result) => /PRODUCTION DEPLOYMENT/.test(result.output)));
    assert.ok(commandHooks("codex", command).some((result) => result.code === 2));
  }
  // Claude's floor warns where the shared guards ask, as for the deployments above.
  for (const command of ["forge build", "forge test", "fly deploy", "flyctl deploy"]) {
    const warning = commandHooks("claude", command);
    assert.ok(warning.every((result) => result.code === 0), command);
    assert.ok(warning.some((result) => /forge build\/test|PRODUCTION DEPLOYMENT/.test(result.output)), command);
    assert.ok(commandHooks("codex", command).some((result) => result.code === 2), command);
  }
});

test("hook inspection never evaluates command input", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "agent-hook-input-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const sentinel = join(directory, "must-not-exist");
  for (const harness of ["claude", "codex"]) {
    commandHooks(harness, `printf '%s' "$(touch '${sentinel}')"; touch '${sentinel}'`);
    assert.equal(existsSync(sentinel), false);
  }
});

function runBraveDevTools(t, overrides = {}) {
  const directory = mkdtempSync(join(tmpdir(), "brave-devtools-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const nodeLog = join(directory, "node.log");
  const npxLog = join(directory, "npx.log");
  const nodeStub = join(directory, "node");
  writeFileSync(
    nodeStub,
    '#!/bin/sh\nprintf "%s\\n" "$@" >> "$NODE_LOG"\nprintf "v22.23.4\\n"\n',
    { mode: 0o700 },
  );
  writeFileSync(join(directory, "npx"), '#!/bin/sh\nprintf "%s\\n" "$@" >> "$NPX_LOG"\nexit 0\n', {
    mode: 0o700,
  });

  // Use an explicit Node candidate and browser URL so the local path needs no installed tools.
  const result = spawnSync(process.execPath, [join(root, "scripts/mcp/brave-devtools.mjs")], {
    env: {
      HOME: directory,
      PATH: directory,
      TMPDIR: directory,
      NODE_LOG: nodeLog,
      NPX_LOG: npxLog,
      GREEN_GOODS_MCP_NODE_BIN: nodeStub,
      GREEN_GOODS_MCP_BRAVE_BROWSER_URL: "http://127.0.0.1:9222",
      ...overrides,
    },
    encoding: "utf8",
    timeout: 5000,
  });
  assert.ifError(result.error);
  return { result, nodeLog, npxLog };
}

test("Brave DevTools skips cloud sessions before calling node or npx", (t) => {
  const { result, nodeLog, npxLog } = runBraveDevTools(t, { CLAUDE_CODE_REMOTE: "true" });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    result.stderr,
    "[green-goods:mcp] Skipped in a Claude Code cloud session: the Brave DevTools MCP runs locally only.\n",
  );
  assert.equal(existsSync(nodeLog), false, "cloud startup must skip Node version probing");
  assert.equal(existsSync(npxLog), false, "cloud startup must skip npx");
});

test("Brave DevTools launches the pinned MCP package with an isolated profile locally", (t) => {
  const { result, npxLog } = runBraveDevTools(t);
  assert.equal(result.status, 0, result.stderr);
  const args = readFileSync(npxLog, "utf8").trimEnd().split("\n");
  assert.ok(args.includes("chrome-devtools-mcp@1.13.0"));
  assert.ok(args.includes("--isolated"));
});

test("shared policy decisions distinguish executable commands from data", () => {
  for (const command of ["bun test", "forge build", "git push origin main --force", "cat .env", "vercel --prod", "bun run test && bun test"]) {
    assert.ok(evaluateCommand(command, "codex").decisions.some((decision) => decision.action === "block"), command);
  }
  for (const command of harmless) assert.deepEqual(evaluateCommand(command, "codex").decisions, [], command);
  assert.equal(evaluateCommand("vercel --prod", "claude").decisions[0].action, "warn");
});

test("unsupported shell programs are explicitly partial and events never certify safety", () => {
  for (const command of ["bash -c 'bun test'", "eval '$PROGRAM'", "printf '%s' \"$(date)\""]) {
    assert.equal(evaluateCommand(command, "codex").partial, true);
  }
  for (const harness of ["claude", "codex"]) {
    for (const input of ["{", "null", "{}", '{"tool_input":{"command":42}}']) {
      const result = invoke(`node "${root}/scripts/harness/command-policy.mjs" ${harness}`, input);
      assert.equal(result.code, 0);
      assert.match(result.output, /no policy decision/i);
    }
  }
});

// .agents/policy.json declares these rules for the machine-wide guards. This repository's own
// hooks stay their floor where those guards are absent (cloud sessions, other contributors), so
// every declared rule keeps an enforcer here, in the harnesses named, with the matching action.
const policy = JSON.parse(readFileSync(join(root, ".agents/policy.json"), "utf8"));
const production = { claude: "warn", codex: "block" };
const commandFloor = {
  "bun-test": {
    samples: ["bun test", "MODE=qa bun test", "timeout 600 bun test", "/opt/homebrew/bin/bun test"],
    claude: "block",
    codex: "block",
  },
  "forge-direct": { samples: ["forge build", "forge test"], claude: "warn", codex: "block" },
  "vercel-prod": { samples: ["vercel --prod", "npx vercel@62.1.0 --prod"], ...production },
  "fly-deploy": { samples: ["fly deploy"], ...production },
  "mainnet-deploy": {
    samples: ["bun script/deploy.ts core --network mainnet --broadcast", "bash scripts/deploy-mainnet.sh", "bun script/deploy-mainnet.ts --broadcast"],
    ...production,
  },
  "mainnet-contracts": {
    samples: ["bun run contracts upgrade --network mainnet", "bun run contracts --network mainnet upgrade all"],
    ...production,
  },
  "production-broadcast": {
    samples: [
      "bun run contracts -- upgrade signal-pool-yield-wiring --network arbitrum --mode broadcast",
      "bun run contracts -- ens migrate --network=mainnet --mode=broadcast",
      "bun run contracts -- deploy core --network gnosis --mode broadcast",
      "bun run contracts -- ens deploy-mainnet --network mainnet --mode broadcast",
      "bun script/deploy/backfill-pools.ts --network arbitrum --broadcast",
      "bun script/upgrade.ts signal-pool-yield-wiring --network sepolia --network arbitrum --broadcast",
      // The networkless release operations act on the live chains, in every live mode.
      "bun run contracts -- release source-upgrades --mode broadcast --plan plan.json --step 1",
      "bun run contracts -- release downstream --mode broadcast --manifest manifest.json",
      "bun run contracts -- release source-upgrades --mode broadcast-safe --plan plan.json",
      "bun run contracts -- release source-upgrades --mode sign-safe --plan plan.json",
      "bun run contracts -- release source-upgrades --mode simulate --mode broadcast --plan plan.json",
      "bun run contracts -- release operator --stage garden-roles --commit 0123456789abcdef0123456789abcdef01234567",
      "bun script/release-operator.ts --commit 0123456789abcdef0123456789abcdef01234567",
      // The deploy parser's short spellings, the last network winning, and overrides that pick the chain.
      "bun script/deploy.ts core -n arbitrum -b",
      "bun script/deploy.ts core --network sepolia -n arbitrum --broadcast",
      "bun script/migrate-vaults.ts --network=sepolia --broadcast --rpc-url https://arb.example --chain-id 42161",
      // The source-upgrade script's own live flags, and the tsx launcher.
      "bun script/deploy/source-upgrade-release.ts --broadcast-safe --plan plan.json",
      "bun script/deploy/source-upgrade-release.ts --sign-safe --plan plan.json",
      "npx tsx script/migrate-vaults.ts --broadcast",
    ],
    ...production,
  },
};
const critical = { claude: "notice", codex: "notice" };
const pathFloor = {
  // .env.example, not .env.local: the secret-file rule would block a .env.local by itself.
  "package-env": { file: "packages/app/.env.example", claude: "block", codex: "block" },
  "app-hooks": { file: "packages/app/src/hooks/useThing.ts", claude: "block", codex: "block" },
  "hub-hooks": { file: "packages/hub/src/hooks/useThing.ts", claude: "block", codex: "block" },
  "critical-contracts": { file: "packages/contracts/src/Garden.sol", ...critical },
  "critical-auth-provider": { file: "packages/shared/src/providers/Auth.tsx", ...critical },
  "critical-job-queue-provider": { file: "packages/shared/src/providers/JobQueue.tsx", ...critical },
  "critical-work-provider": { file: "packages/shared/src/providers/Work.tsx", ...critical },
  "critical-job-queue": { file: "packages/shared/src/modules/job-queue/send.ts", ...critical },
  "critical-auth-hooks": { file: "packages/shared/src/hooks/auth/useThing.ts", ...critical },
  "critical-work-hooks": { file: "packages/shared/src/hooks/work/useThing.ts", ...critical },
  "critical-vault-hooks": { file: "packages/shared/src/hooks/vault/useThing.ts", ...critical },
  "critical-blockchain-hooks": { file: "packages/shared/src/hooks/blockchain/useThing.ts", ...critical },
  "config-manifests": { file: "packages/app/package.json", codex: "notice" },
  "config-lockfile": { file: "bun.lock", codex: "notice" },
  "config-workflows": { file: ".github/workflows/app.yml", codex: "notice" },
  "config-codex": { file: ".codex/hooks.json", codex: "notice" },
  "config-claude": { file: ".claude/settings.json", codex: "notice" },
  "config-agents": { file: ".agents/policy.json", codex: "notice" },
};
// Files no path rule may name, so an over-broad glob fails here.
const ordinaryFiles = ["README.md", "docs/docs/index.mdx", "packages/app/src/views/Home.tsx", "packages/shared/src/utils/format.ts"];
// The floor's counterpart of each policy action: Claude's hook only warns where the guard asks.
const floorKind = {
  block: { claude: "block", codex: "block" },
  ask: { claude: "warn", codex: "block" },
  notice: { claude: "notice", codex: "notice" },
};
const noticeText = { claude: /CRITICAL SURFACE/, codex: /Green Goods edit context/ };
const hasJq = spawnSync("jq", ["--version"]).status === 0;

// The shared guards' glob rule: ** spans folders, * and ? stay inside one.
function globRegex(glob) {
  const source = glob.replace(/\*\*\/|\*\*|\*|\?|[.+^${}()|[\]\\]/g, (token) =>
    ({ "**/": "(?:.*/)?", "**": ".*", "*": "[^/]*", "?": "[^/]" })[token] ?? `\\${token}`);
  return new RegExp(`^${source}$`);
}

function policyMatches(rule, command) {
  return commandValues(command).some((values) => Array.isArray(rule.prefix)
    ? rule.prefix.every((word, index) => values[index] === word)
    : new RegExp(rule.pattern).test(values.filter(Boolean).join(" ")));
}

function editHooks(harness, file) {
  if (harness === "codex") {
    const patch = `*** Begin Patch\n*** Update File: ${file}\n*** End Patch`;
    return codex.hooks.PreToolUse.filter((entry) => /apply_patch/.test(entry.matcher)).flatMap((entry) => entry.hooks)
      .map((hook) => invoke(hook.command, { tool_name: "apply_patch", tool_input: { command: patch }, cwd: root }));
  }
  // Claude Code runs a hook only when its `if` condition names the tool and matches the path.
  const absolute = join(root, file);
  return claude.hooks.PreToolUse.filter((entry) => /Write/.test(entry.matcher)).flatMap((entry) => entry.hooks)
    .filter((hook) => {
      const condition = /^([\w|]+)\((.+)\)$/.exec(hook.if ?? "");
      return !hook.if || (condition[1].split("|").includes("Write") && globRegex(condition[2]).test(absolute));
    })
    .map((hook) => invoke(hook.command, { tool_name: "Write", tool_input: { file_path: absolute } }));
}

function assertFloor(harness, want, results, label, notice = /\S/) {
  if (want === "block") {
    assert.ok(results.some((result) => result.code === 2 && /BLOCKED/.test(result.output)), `${label} must block`);
    return;
  }
  assert.ok(results.every((result) => result.code === 0), `${label} must not block`);
  assert.ok(results.some((result) => notice.test(result.output)), `${label} must say why`);
}

test("every .agents/policy.json rule keeps an enforcer in this repository's own hooks", (t) => {
  assert.deepEqual(policy.commands.map((rule) => rule.id).sort(), Object.keys(commandFloor).sort());
  assert.deepEqual(policy.paths.map((rule) => rule.id).sort(), Object.keys(pathFloor).sort());
  for (const rule of policy.commands) {
    const floor = commandFloor[rule.id];
    assert.ok(floor.claude || floor.codex, `${rule.id} has no floor enforcer`);
    for (const sample of floor.samples) {
      assert.ok(policyMatches(rule, sample), `${rule.id} must match ${sample}`);
      for (const harness of ["claude", "codex"]) {
        if (!floor[harness]) continue;
        assert.equal(floor[harness], floorKind[rule.action][harness], `${rule.id}: ${rule.action} needs a ${harness} ${floorKind[rule.action][harness]}`);
        const results = commandHooks(harness, sample);
        assertFloor(harness, floor[harness], results, `${harness} ${sample}`);
        assert.ok(results.some((result) => result.output.includes(rule.message)), `${harness} ${sample}: same message as ${rule.id}`);
      }
    }
  }
  for (const rule of policy.paths) {
    const floor = pathFloor[rule.id];
    assert.ok(floor.claude || floor.codex, `${rule.id} has no floor enforcer`);
    assert.ok(globRegex(rule.glob).test(floor.file), `${rule.id} must match ${floor.file}`);
    for (const file of ordinaryFiles) assert.equal(globRegex(rule.glob).test(file), false, `${rule.id} must not match ${file}`);
    for (const harness of ["claude", "codex"]) {
      if (!floor[harness]) continue;
      assert.equal(floor[harness], floorKind[rule.action][harness], `${rule.id}: ${rule.action} needs a ${harness} ${floorKind[rule.action][harness]}`);
      if (harness === "codex" && !hasJq) {
        t.diagnostic(`jq is not installed, so the Codex edit hooks do nothing here: ${rule.id} is unchecked for Codex`);
        continue;
      }
      assertFloor(harness, floor[harness], editHooks(harness, floor.file), `${harness} ${floor.file}`, noticeText[harness]);
    }
  }
});

test("no .agents/policy.json command rule fires on harmless input", () => {
  for (const command of harmless) {
    for (const rule of policy.commands) assert.equal(policyMatches(rule, command), false, `${rule.id}: ${command}`);
  }
});

test("Claude SessionStart hook pins .mise.toml Node and Bun via CLAUDE_ENV_FILE", (t) => {
  const sessionHooks = claude.hooks.SessionStart.flatMap((entry) => entry.hooks);
  const toolchainHook = sessionHooks.find((hook) => hook.command.includes("scripts/harness/session-toolchain.mjs"));
  assert.ok(toolchainHook, ".claude/settings.json must register scripts/harness/session-toolchain.mjs on SessionStart");

  const dir = mkdtempSync(join(tmpdir(), "claude-session-toolchain-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const miseConfig = readFileSync(join(root, ".mise.toml"), "utf8");
  const pinnedNode = miseConfig.match(/^node\s*=\s*"([^"]+)"/m)[1];
  const pinnedBun = miseConfig.match(/^bun\s*=\s*"([^"]+)"/m)[1];

  const writeBin = (file, output) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `#!/bin/sh\necho ${output}\n`);
    chmodSync(file, 0o755);
  };

  // Simulate a Claude Code shell whose PATH puts Bun 1.4.2 and Node 24 ahead of mise.
  const staleBin = join(dir, "stale-bin");
  writeBin(join(staleBin, "bun"), "1.4.2");
  writeBin(join(staleBin, "node"), "24.20.0");

  const miseData = join(dir, "mise");
  const pinnedBunDir = join(miseData, "installs/bun", pinnedBun, "bin");
  const pinnedNodeDir = join(miseData, "installs/node", pinnedNode, "bin");
  writeBin(join(pinnedBunDir, "bun"), pinnedBun);
  writeBin(join(pinnedNodeDir, "node"), pinnedNode);

  const envFile = join(dir, "claude-env.sh");
  writeFileSync(envFile, "");

  const result = invoke(
    `"${process.execPath}" "${root}/scripts/harness/session-toolchain.mjs"`,
    {},
    {
      CLAUDE_ENV_FILE: envFile,
      MISE_DATA_DIR: miseData,
      PATH: `${staleBin}${process.platform === "win32" ? ";" : ":"}${dirname(process.execPath)}:/usr/bin:/bin`,
    },
  );
  assert.equal(result.code, 0, result.output);
  assert.equal(result.output.trim(), "", "matched pinned toolchain produces no warning noise");

  const exported = readFileSync(envFile, "utf8");
  assert.match(exported, /^export PATH=/m);
  // Sourcing CLAUDE_ENV_FILE makes subsequent shell commands resolve the pinned Bun and Node.
  const verified = spawnSync("/bin/bash", ["-c", `. "${envFile}" && printf "%s|%s" "$(bun --version)" "$(node -p 1)"`], {
    cwd: root,
    encoding: "utf8",
  });
  assert.equal(verified.status, 0, verified.stderr);
  assert.equal(verified.stdout, `${pinnedBun}|${pinnedNode}`);

  // When pinned installs are absent, SessionStart exits 0 and warns with the exact .mise.toml versions.
  const missingEnvFile = join(dir, "claude-env-missing.sh");
  writeFileSync(missingEnvFile, "");
  const warned = invoke(
    `"${process.execPath}" "${root}/scripts/harness/session-toolchain.mjs"`,
    {},
    {
      CLAUDE_ENV_FILE: missingEnvFile,
      MISE_DATA_DIR: join(dir, "absent-mise"),
      PATH: `${staleBin}:${dirname(process.execPath)}:/usr/bin:/bin`,
    },
  );
  assert.equal(warned.code, 0, warned.output);
  assert.match(warned.output, new RegExp(`\\.mise\\.toml pins ${pinnedNode.replaceAll(".", "\\.")}`));
  assert.match(warned.output, new RegExp(`\\.mise\\.toml pins ${pinnedBun.replaceAll(".", "\\.")}`));
});
