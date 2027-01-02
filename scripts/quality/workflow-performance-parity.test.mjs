import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, mkdtempSync, mkdirSync, statSync, writeFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import test from "node:test";

import { resolvePackageCommand } from "../dev/package-commands.mjs";
import { isAcceptedNodeVersion, readEnginesNodeFloor, readPinnedBunVersion, readPinnedNodeVersion } from "../lib/dev-shared.js";
import { needsOwnGraph, ownGraphReason, partitionNodeTests } from "../lib/vitest-shared-graph.mjs";

import { classifySupplyChainChanges } from "./classify-supply-chain-changes.mjs";
import { sharedGraphProblems } from "./check-shared-graph-tests.mjs";
import {
  classOnlyCases,
  classOnlyNewTestCases,
  countTestCases,
  hasSmallTestFileAllowance,
  MINIMUM_NEW_FILE_CASES,
  smallNewTestFiles,
} from "./check-small-test-files.mjs";
import { cnMockLines, testFilesIn } from "./check-cn-mocks.mjs";
import { diagnosticExpiryProblem, isDiagnosticSpec, unguardedConditionalSkips } from "./check-temporary-tests.mjs";
import { testUtilsBarrelImports } from "./check-test-utils-barrel.mjs";
import {
  addedQuerySetupFromDiff,
  hasQuerySetupAllowance,
  newQuerySetupFromSource,
} from "./check-test-query-setup.mjs";

const root = resolve(import.meta.dirname, "../..");
const workflowsDir = join(root, ".github/workflows");

function read(relativePath) {
  return readFileSync(join(root, relativePath), "utf8");
}

// .mise.toml is the authority; every other copy of these versions is a mirror this suite guards.
const toolchain = { node: readPinnedNodeVersion(root), bun: readPinnedBunVersion(root) };

function workflowEventBlock(source, event) {
  const marker = `  ${event}:\n`;
  const start = source.indexOf(marker);
  assert.ok(start >= 0, `missing ${event} workflow trigger`);
  const remainder = source.slice(start + marker.length);
  const nextSection = remainder.search(/^(?:  [a-z_]+|permissions):\n/m);
  return nextSection < 0 ? remainder : remainder.slice(0, nextSection);
}

function workflowSources() {
  return readdirSync(workflowsDir)
    .filter((file) => file.endsWith(".yml") && file !== "ci-gate.yml")
    .sort()
    .map((file) => [file, read(`.github/workflows/${file}`)]);
}

function sourceFiles(relativeDirectory) {
  const directory = join(root, relativeDirectory);
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const relativePath = join(relativeDirectory, entry.name);
    return entry.isDirectory()
      ? sourceFiles(relativePath)
      : /\.(?:ts|tsx)$/.test(entry.name)
        ? [relativePath]
        : [];
  });
}

function coverageGlobFloors(packageName) {
  const source = read(`packages/${packageName}/vitest.config.ts`);
  const entries = [...source.matchAll(/"(src\/[^\"]+)":\s*\{\s*branches:\s*(\d+),\s*functions:\s*(\d+),\s*lines:\s*(\d+),\s*statements:\s*(\d+),\s*\}/g)]
    .map(([, glob, ...values]) => [glob, values.map(Number)]);
  for (const [glob] of entries) {
    const path = `packages/${packageName}/${glob}`;
    if (glob.endsWith("/**")) {
      assert.ok(sourceFiles(path.slice(0, -3)).length > 0, `${glob} must match source files`);
    } else {
      assert.ok(existsSync(join(root, path)), `${glob} must match a source file`);
    }
  }
  return Object.fromEntries(entries);
}

test("the Agents Doctor caller runs the doctor script from the guild commit it pins the workflow to", () => {
  const workflow = read(".github/workflows/agents-doctor.yml");
  const pinned = workflow.match(/uses: greenpill-dev-guild\/\.github\/\.github\/workflows\/agents-doctor\.yml@([0-9a-f]{40})\b/)?.[1];
  assert.ok(pinned, "the caller pins the guild workflow to a full SHA");
  // Without doctor-ref the script floats on the guild's main; with another SHA it drifts from the workflow.
  assert.equal(workflow.match(/^\s*doctor-ref: ([0-9a-f]{40})\s*$/m)?.[1], pinned);
});

test("shared JS setup pins the toolchain and installs from the frozen lockfile", () => {
  const action = read(".github/actions/setup-js/action.yml");

  assert.equal(action.match(/node-version:\s*["']([^"']+)["']/)?.[1], toolchain.node);
  assert.equal(action.match(/bun-version:\s*["']([^"']+)["']/)?.[1], toolchain.bun);
  assert.match(action, /uses:\s*actions\/setup-node@[0-9a-f]{40}/);
  assert.match(action, /uses:\s*oven-sh\/setup-bun@[0-9a-f]{40}/);
  assert.match(action, /bun install --frozen-lockfile/);
});

// Measured regression guard, not a style preference. Restoring the Bun download
// store cost more than the install it replaced and evicted the Foundry caches
// that do pay off, so the shared setup stays cacheless until new evidence says
// otherwise. See the rationale comment in the action itself.
test("shared JS setup does not restore a dependency cache without fresh evidence", () => {
  const action = read(".github/actions/setup-js/action.yml");

  assert.doesNotMatch(action, /uses:\s*actions\/cache@/);
  assert.doesNotMatch(action, /~\/\.bun\/install\/cache/);
  const cachedPaths = [...action.matchAll(/^\s*path:\s*(.+)$/gm)].map(
    (match) => match[1],
  );
  assert.deepEqual(cachedPaths, []);
});

test("dependency-installing workflow jobs use shared JS setup", () => {
  for (const [file, source] of workflowSources()) {
    assert.doesNotMatch(
      source,
      /run:\s*bun install --frozen-lockfile/,
      `${file} must not duplicate dependency setup`,
    );
  }

  const expectedUsers = [
    "hub.yml",
    "agent.yml",
    "app.yml",
    "contracts-nightly.yml",
    "contracts.yml",
    "coverage-nightly.yml",
    "design.yml",
    "docs.yml",
    "indexer.yml",
    "lighthouse-weekly.yml",
    "shared.yml",
    "slither-weekly.yml",
    "supply-chain-guardrails.yml",
    "webkit-nightly.yml",
  ];
  for (const file of expectedUsers) {
    const source = read(`.github/workflows/${file}`);
    assert.match(
      source,
      /uses:\s*\.\/\.github\/actions\/setup-js/,
      `${file} must use the shared setup action`,
    );
    // Only a workflow that filters on paths can miss a change to the action; scheduled ones run regardless.
    if (/^\s+paths:/m.test(source)) {
      assert.match(
        source,
        /\.github\/actions\/setup-js\/action\.yml/,
        `${file} must rerun when the shared action changes`,
      );
    }
  }
});

test("workflow parity is an independently classified Supply Chain guard", () => {
  const source = read(".github/workflows/supply-chain-guardrails.yml");
  const parityJobIndex = source.indexOf("  parity:\n");
  const callerIndex = source.indexOf("name: Run workflow performance parity tests");

  assert.ok(parityJobIndex >= 0 && callerIndex > parityJobIndex);
  assert.match(source.slice(parityJobIndex, callerIndex), /if: needs\.changes\.outputs\.parity == 'true'/);
  assert.match(
    source.slice(callerIndex, callerIndex + 180),
    /node --test scripts\/quality\/workflow-performance-parity\.test\.mjs/,
  );
  assert.equal(source.match(/- "\.mise\.toml"/g)?.length, 2);
});

test("Supply Chain classifies format, guidance, audit, and parity work independently", () => {
  const source = read(".github/workflows/supply-chain-guardrails.yml");

  assert.match(source, /changes:\s*\n\s+name: Classify changes/);
  for (const output of ["format", "guidance", "supply", "parity"]) {
    assert.match(source, new RegExp(`${output}:\\s*\\$\\{\\{\\s*steps\\.classify\\.outputs\\.${output}`));
  }
  // Formatting, dead code and regrowth share one job and one install, each step on its own trigger.
  const repository = source.slice(source.indexOf("  repository-checks:"), source.indexOf("\n  audit:\n"));
  assert.match(repository, /repository-checks:\s*\n\s+name: Repository checks/);
  assert.equal(repository.match(/uses: \.\/\.github\/actions\/setup-js/g)?.length, 1);
  for (const [step, trigger] of [
    ["Check repository formatting", /needs\.changes\.outputs\.format == 'true'/],
    ["Hold knip's findings to their baseline", /needs\.changes\.outputs\.deadcode == 'true'/],
    ["Test the knip baseline check", /needs\.changes\.outputs\.deadcode == 'true'/],
    ["Hold purged comments and report markdown off added lines", /github\.event_name == 'pull_request' \|\| github\.ref == 'refs\/heads\/develop'/],
    ["Test the regrowth check", /github\.event_name == 'pull_request' \|\| github\.ref == 'refs\/heads\/develop'/],
  ]) {
    const block = repository.slice(repository.indexOf(`- name: ${step}`)).split("\n      - name:")[0];
    assert.match(block, /if: \$\{\{ !cancelled\(\) && steps\.setup\.outcome == 'success' && /, step);
    assert.match(block, trigger, step);
  }
  assert.doesNotMatch(source, /\n  (?:format|dead-code|regrowth):\n/);
  assert.match(source, /guidance:\s*\n\s+name: Guidance integrity/);
  assert.match(source, /audit:\s*\n\s+name: Supply-chain guardrails/);
  assert.match(source, /parity:\s*\n\s+name: Workflow performance parity/);
  assert.match(source, /if: needs\.changes\.outputs\.guidance == 'true'/);
  assert.match(source, /if: needs\.changes\.outputs\.supply == 'true'/);
  assert.match(source, /if: needs\.changes\.outputs\.parity == 'true'/);
  assert.match(source, /node scripts\/quality\/classify-supply-chain-changes\.mjs/);
});

test("Indexer handler tests, lint and build share one install and keep every step", () => {
  const source = read(".github/workflows/indexer.yml");
  const job = source.slice(source.indexOf("  test-lint-build:"), source.indexOf("\n  contract-events:\n"));
  assert.match(job, /test-lint-build:\s*\n\s+name: Test, Lint And Build/);
  assert.equal(job.match(/uses: \.\/\.github\/actions\/setup-js/g)?.length, 1);
  // The source-structure check diffs against its base ref, so the checkout needs full history.
  assert.match(job, /fetch-depth: 0/);
  // Only this job and the contract-event replay install: the handler tests no longer pay for their own.
  assert.equal(source.match(/uses: \.\/\.github\/actions\/setup-js/g)?.length, 2);
  assert.doesNotMatch(source, /\n  (?:test|lint-build):\n/);

  // Cheap checks first; each runs after an earlier failure, and the tests need their own codegen.
  const afterSetup = /if: \$\{\{ !cancelled\(\) && steps\.setup\.outcome == 'success' \}\}/;
  const steps = [
    ["Check source structure", /run: node scripts\/quality\/check-source-structure\.js/, afterSetup],
    ["Check indexing boundary", /run: bun run check:indexing-boundary/, afterSetup],
    ["Run indexer lint", /run: bun run lint/, afterSetup],
    ["Build indexer", /run: bun run build/, afterSetup],
    ["Generate indexer code", /run: bun run codegen/, afterSetup],
    [
      "Run indexer tests with coverage",
      /run: bun run test --scope handlers --coverage --reporter text --reporter json\n\s+env:\n\s+CI: true/,
      /if: \$\{\{ !cancelled\(\) && steps\.codegen\.outcome == 'success' \}\}/,
    ],
  ];
  let previous = -1;
  for (const [step, command, trigger] of steps) {
    const index = job.indexOf(`- name: ${step}\n`);
    assert.ok(index > previous, `${step} must follow the step before it`);
    previous = index;
    const block = job.slice(index).split("\n      - name:")[0];
    assert.match(block, command, step);
    assert.match(block, trigger, step);
    if (step !== "Check source structure") assert.match(block, /working-directory: packages\/indexer/, step);
  }
  assert.match(job, /- name: Generate indexer code\n\s+id: codegen\n/);
  assert.match(job, /SOURCE_STRUCTURE_BASE_REF: \$\{\{ github\.event_name == 'pull_request' &&/);
  assert.equal(job.match(/\n      - name: /g)?.length, steps.length + 2);
});

test("the parity job runs for every file its suites read or import", () => {
  const suite = read("scripts/quality/workflow-performance-parity.test.mjs");
  const job = read(".github/workflows/supply-chain-guardrails.yml").match(
    /- name: Run workflow performance parity tests\n\s+run: node --test ([^\n]+)/,
  );
  assert.ok(job, "missing the parity test step");
  const testFiles = job[1].trim().split(/\s+/);
  const inputs = new Set([
    ...testFiles,
    // A test file's subject sits beside it.
    ...testFiles.map((file) => file.replace(/\.test\.mjs$/, ".mjs")).filter((file) => existsSync(join(root, file))),
    // Modules the suite imports.
    ...[...suite.matchAll(/^import [^;]*? from "(\.{1,2}\/[^"]+)";$/gm)].map(([, specifier]) =>
      relative(root, resolve(root, "scripts/quality", specifier)).split(sep).join("/"),
    ),
    // Files it reads by a literal path; a directory it walks is source, not configuration.
    ...[...suite.matchAll(/\bread\("([^"]+)"\)/g)].map(([, path]) => path).filter((path) => statSync(join(root, path)).isFile()),
    // Files it reads in a loop over packages.
    ...["hub", "agent", "app", "shared"].map((name) => `packages/${name}/vitest.config.ts`),
    ...["hub", "app"].flatMap((name) => [`packages/${name}/package.json`, `packages/${name}/tsconfig.json`]),
  ]);
  const missing = [...inputs].filter((path) => !classifySupplyChainChanges([path]).parity).sort();
  assert.deepEqual(missing, [], "add these to parityExact in classify-supply-chain-changes.mjs");
});

test("Supply Chain classifier routes each change class without broad fallthrough", () => {
  assert.deepEqual(classifySupplyChainChanges(["packages/shared/src/utils/calendar-date.ts"]), {
    format: true,
    guidance: false,
    supply: false,
    parity: false,
    deadcode: true,
  });
  assert.deepEqual(classifySupplyChainChanges([".claude/skills/ship-change/SKILL.md"]), {
    format: true,
    guidance: true,
    supply: false,
    parity: false,
    deadcode: true,
  });
  assert.deepEqual(classifySupplyChainChanges(["bun.lock"]), {
    format: true,
    guidance: false,
    supply: true,
    parity: false,
    deadcode: true,
  });
  assert.deepEqual(classifySupplyChainChanges([".github/workflows/design.yml"]), {
    format: true,
    guidance: false,
    supply: true,
    parity: true,
    deadcode: true,
  });
  assert.deepEqual(classifySupplyChainChanges([], { workflowDispatch: true }), {
    format: true,
    guidance: true,
    supply: true,
    parity: true,
    deadcode: true,
  });
  // Catalog and ledger edits reach the guidance job, where the cross-revision
  // Test ID guard runs; a data-only PR must not skip it.
  for (const dataPath of ["scripts/data/qa-test-catalog.json", "scripts/data/qa-test-id-ledger.json"]) {
    assert.deepEqual(classifySupplyChainChanges([dataPath]), {
      format: true,
      guidance: true,
      supply: false,
      parity: false,
      deadcode: true,
    });
  }
  // The parity suite holds the tests for these test-quality inputs, so a change to one runs it.
  for (const membershipPath of [
    "packages/shared/vitest.config.ts",
    "scripts/lib/vitest-shared-graph.mjs",
    "scripts/quality/check-shared-graph-tests.mjs",
    "scripts/quality/check-small-test-files.mjs",
    "scripts/quality/check-cn-mocks.mjs",
    "scripts/quality/check-temporary-tests.mjs",
    "scripts/quality/check-test-utils-barrel.mjs",
  ]) {
    assert.deepEqual(classifySupplyChainChanges([membershipPath]), {
      format: true,
      guidance: false,
      supply: false,
      parity: true,
      deadcode: true,
    });
  }
  // Knip reads workflows, hooks and tool configs as well as code, so the dead-code job runs on every run.
  for (const knipInput of [".husky/pre-commit", ".mcp.json", ".gitignore", "docs/docs/index.mdx"]) {
    assert.equal(classifySupplyChainChanges([knipInput]).deadcode, true, knipInput);
  }
});

test("QA runtime and catalog changes reach the existing required behavioral job", () => {
  const source = read(".github/workflows/supply-chain-guardrails.yml");
  const start = source.search(/^  guidance:\n/m);
  assert.notEqual(start, -1);
  const job = source.slice(start, source.indexOf("\n  parity:", start));
  assert.match(job, /run: bun run check --only agent-tools-test/);
  for (const path of ["packages/qa/store.ts", "packages/qa/runs.ts", "packages/qa/api/runs.ts", "packages/qa/index.html", "scripts/agents/qa-app-store.test.ts", "scripts/data/qa-test-catalog.json"]) {
    assert.equal(classifySupplyChainChanges([path]).guidance, true, path);
  }
  for (const event of ["push", "pull_request"]) {
    assert.ok(workflowEventBlock(source, event).includes('"packages/qa/**"'));
    assert.ok(workflowEventBlock(source, event).includes('"scripts/agents/**"'));
    assert.ok(workflowEventBlock(read(".github/workflows/app.yml"), event).includes('"packages/agent/src/**"'));
  }
});

test("pre-push forwards focused proof paths and gate arguments without shell expansion", () => {
  const hook = read(".husky/pre-push");
  // Both variables are set explicitly: the hook reads the pushing shell's environment, so a value
  // exported for a real push must not reach the hook under test.
  const cases = [
    { paths: "", gateArgs: "" },
    { paths: "app:src/views/example.test.tsx shared:src/**/example.test.ts", gateArgs: "" },
    { paths: "", gateArgs: "--check ontology" },
    { paths: "docs:scripts/llms.test.mjs", gateArgs: "--check ontology --check docs-generated" },
  ];
  for (const { paths, gateArgs } of cases) {
    const result = spawnSync("sh", ["-c", `
git() { :; }
bun() { :; }
node() { printf '%s\\n' "$@"; }
${hook}
`], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, GREEN_GOODS_PUSH_TEST_PATHS: paths, GG_PUSH_GATE_ARGS: gateArgs },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.stdout.trim().split("\n"), [
      "🔍 Running the focused ready-for-CI gate...",
      "scripts/dev/node-cli.js", "scripts/dev/ci-local.js", "--intent", "push",
      "--reuse-passing-receipts",
      ...paths.split(" ").filter(Boolean).flatMap((path) => ["--test-path", path]),
      ...gateArgs.split(" ").filter(Boolean),
    ]);
  }
  // Only the focus flags pass through: a value that would change what the gate runs stops the
  // push before the gate starts, so an exported variable cannot downgrade validation.
  // --base is refused too: "--base HEAD" would hand the gate an empty diff and an empty check list.
  for (const gateArgs of ["--plan", "--only-lint", "--skip-docs", "--check", "--base HEAD", "--base origin/develop --check ontology", "--check ontology --plan"]) {
    const result = spawnSync("sh", ["-c", `
git() { :; }
bun() { :; }
node() { printf '%s\\n' "$@"; }
${hook}
`], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, GREEN_GOODS_PUSH_TEST_PATHS: "", GG_PUSH_GATE_ARGS: gateArgs },
    });
    assert.equal(result.status, 1, gateArgs);
    assert.match(result.stderr, /GG_PUSH_GATE_ARGS/, gateArgs);
    assert.doesNotMatch(result.stdout, /ci-local\.js/, `the gate must not run for ${gateArgs}`);
  }
});

test("local hooks keep commit light and reuse the focused push contract", () => {
  const preCommit = read(".husky/pre-commit");
  const prePush = read(".husky/pre-push");
  const settings = JSON.parse(read(".claude/settings.json"));
  const completionGate = read(".claude/scripts/task-completion-gate.sh");

  for (const hook of [preCommit, prePush]) {
    assert.match(hook, /^export PATH="\$PATH:\$HOME\/\.bun\/bin:\$HOME\/\.local\/bin"$/m);
  }
  assert.match(preCommit, /bunx lint-staged/);
  assert.doesNotMatch(preCommit, /ci-local|bun run lint|bun run test|typecheck/);
  assert.match(
    prePush,
    /node scripts\/dev\/node-cli\.js scripts\/dev\/ci-local\.js --intent push --reuse-passing-receipts/,
  );
  assert.doesNotMatch(prePush, /verify:contracts|format:check|check:source-structure|agentic:check/);

  const preToolCommands = JSON.stringify(settings.hooks.PreToolUse ?? []);
  const postToolCommands = JSON.stringify(settings.hooks.PostToolUse ?? []);
  assert.doesNotMatch(preToolCommands, /bun run lint/);
  assert.doesNotMatch(postToolCommands, /@green-goods\/shared typecheck/);
  assert.doesNotMatch(completionGate, /bun run|ci-local\.js|typecheck/);
  // agent-hooks.test.mjs exercises advisory completion through real event fixtures.
});

test("CI, container, and manifest runtime pins mirror .mise.toml", () => {
  const setupPaths = [".github/actions/setup-js/action.yml", ".github/workflows/ci-gate.yml"];
  for (const [file, source] of [...workflowSources(), ...setupPaths.map((file) => [file, read(file)])]) {
    for (const match of source.matchAll(/node-version:\s*["']?([^\s"']+)/g)) {
      assert.equal(match[1], toolchain.node, `${file} has a drifting Node pin`);
    }
    for (const match of source.matchAll(/bun-version:\s*["']?([^\s"']+)/g)) {
      assert.equal(match[1], toolchain.bun, `${file} has a drifting Bun pin`);
    }
  }
  const manifest = JSON.parse(read("package.json"));
  assert.equal(manifest.packageManager, `bun@${toolchain.bun}`);
  // engines is a range for hosts that choose their own patch, so it must contain the pin.
  assert.ok(isAcceptedNodeVersion(toolchain.node, { pinned: toolchain.node, minimum: readEnginesNodeFloor(root) }));
  assert.equal(manifest.engines.node.match(/<(\d+)$/)?.[1], String(Number.parseInt(toolchain.node, 10) + 1));
  assert.equal(JSON.parse(read("docs/package.json")).engines.node, manifest.engines.node);
  assert.equal(read("packages/agent/Dockerfile").match(/^ARG BUN_VERSION=(\S+)/m)?.[1], toolchain.bun);
  const indexer = read("packages/indexer/Dockerfile");
  assert.equal(indexer.match(/^FROM oven\/bun:([^\s]+)-slim AS bun$/m)?.[1], toolchain.bun);
  assert.equal(indexer.match(/^FROM node:([^\s]+)-slim$/m)?.[1], toolchain.node);
});

test("raw Solidity source does not fan out to mocked consumer workflows", () => {
  for (const file of ["hub.yml", "app.yml", "indexer.yml"]) {
    const source = read(`.github/workflows/${file}`);
    assert.doesNotMatch(source, /packages\/contracts\/src\/\*\*/);
    assert.match(source, /packages\/contracts\/abis\/\*\*/);
    assert.match(source, /packages\/contracts\/deployments\/\*\*/);
  }
});

test("lockfile changes run package validation and Supply Chain Guardrails", () => {
  for (const file of [
    "hub.yml",
    "agent.yml",
    "app.yml",
    "contracts.yml",
    "docs.yml",
    "indexer.yml",
    "shared.yml",
  ]) {
    const source = read(`.github/workflows/${file}`);
    for (const event of ["push", "pull_request"]) {
      assert.equal(
        workflowEventBlock(source, event).match(/- "bun\.lock"/g)?.length,
        1,
        `${file}:${event} must include bun.lock exactly once`,
      );
    }
  }

  const design = read(".github/workflows/design.yml").split("permissions:", 1)[0];
  assert.ok(!design.includes('"bun.lock"'), "Design is not a package validation workflow");

  const supplyChain = read(".github/workflows/supply-chain-guardrails.yml");
  for (const event of ["push", "pull_request"]) {
    assert.equal(
      workflowEventBlock(supplyChain, event).match(/- "bun\.lock"/g)?.length,
      1,
      `${event} must include bun.lock exactly once`,
    );
  }
});

test("owning workflows enforce strict test and story typechecks", () => {
  for (const [file, packageName] of [
    ["shared.yml", "shared"],
    ["hub.yml", "hub"],
    ["app.yml", "app"],
  ]) {
    const source = read(`.github/workflows/${file}`);
    assert.match(
      source,
      new RegExp(`working-directory: packages/${packageName}\\n\\s+run: bun run typecheck --scope tests`),
      `${file} must typecheck ${packageName} tests and stories`,
    );
  }
});

test("app and hub production builds follow their full consumer project graphs", () => {
  for (const packageName of ["app", "hub"]) {
    const packageJson = JSON.parse(read(`packages/${packageName}/package.json`));
    const solution = JSON.parse(read(`packages/${packageName}/tsconfig.json`));
    const references = solution.references.map(({ path }) => path);

    // The app also builds its service worker, which needs the worker library.
    assert.deepEqual(
      references,
      packageName === "app"
        ? [
            "./tsconfig.app.json",
            "./tsconfig.node.json",
            "./tsconfig.sw.json",
            "./tsconfig.test.json",
          ]
        : ["./tsconfig.app.json", "./tsconfig.node.json", "./tsconfig.test.json"],
    );
    const full = resolvePackageCommand(packageName, "typecheck", ["--scope", "full"]);
    assert.equal(full.steps.length, 1);
    assert.deepEqual(full.steps[0].args.slice(1), ["tsc", "-b", packageName === "hub" ? "packages/hub/tsconfig.json" : "tsconfig.json"]);
    assert.equal(full.steps[0].cwd, packageName === "hub" ? root : join(root, "packages/app"));
    assert.match(packageJson.scripts.build, /tsc -b(?:\s|$)/);
    assert.doesNotMatch(packageJson.scripts.build, /tsc --noEmit/);
  }
});

test("consumer workflows exclude Shared tests and stories", () => {
  for (const file of ["hub.yml", "agent.yml", "app.yml"]) {
    const outer = read(`.github/workflows/${file}`).split("permissions:", 1)[0];
    for (const pattern of [
      "!packages/shared/**/__tests__/**",
      "!packages/shared/**/*.test.*",
      "!packages/shared/**/*.spec.*",
      "!packages/shared/**/*.stories.*",
      "!packages/shared/.storybook/**",
    ]) {
      const occurrences = outer.match(
        new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"),
      )?.length;
      assert.equal(occurrences, 2, `${file} must exclude ${pattern} for push and pull_request`);
    }
  }
});

test("Shared outer routing matches the internal shared-impact detector", () => {
  const source = read(".github/workflows/shared.yml");
  const outer = source.slice(0, source.indexOf("permissions:"));

  for (const required of [
    "package.json",
    "bun.lock",
    "biome.json",
    "env.schema",
    ".github/actions/setup-js/action.yml",
    ".github/workflows/shared.yml",
    "scripts/quality/check-source-structure.js",
    "scripts/lib/vitest-shared-graph.mjs",
    "scripts/lib/dev-shared.js",
    "packages/shared/**",
    "packages/contracts/abis/**",
    "packages/contracts/deployments/**",
  ]) {
    assert.equal(
      outer.match(new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"))
        ?.length,
      2,
      `Shared push and pull_request routing must include ${required}`,
    );
  }
  // The Shared config reads the membership and worker-count helpers, so the internal detector
  // must see them too.
  const detectorStart = source.indexOf("const exact = new Set([");
  const detector = source.slice(detectorStart, source.indexOf("]);", detectorStart));
  for (const helper of ["scripts/lib/vitest-shared-graph.mjs", "scripts/lib/dev-shared.js"]) {
    assert.ok(detector.includes(`"${helper}",`), `the shared-impact detector must include ${helper}`);
  }

  for (const forbidden of [
    ".github/workflows/**",
    "scripts/**/*.ts",
    "packages/**/*.ts",
    "packages/**/package.json",
  ]) {
    assert.ok(!outer.includes(forbidden), `Shared outer routing is too broad: ${forbidden}`);
  }
  assert.match(source, /schedule:\s*\n\s*- cron:/);
  assert.match(source, /id:\s*filter/);
  assert.match(source, /"scripts\/dev\/package-commands\.mjs",/g);
});

test("Shared CI runs both coverage shards and checks its floors over their merged reports", () => {
  const source = read(".github/workflows/shared.yml");
  const testJob = source.slice(source.indexOf("  test:"), source.indexOf("  coverage:"));
  assert.deepEqual([...testJob.matchAll(/- shard: ["']?(\d\/2)/g)].map((match) => match[1]), ["1/2", "2/2"]);
  assert.match(testJob, /name: Test \(\$\{\{ matrix\.shard \}\}\)/);
  assert.match(testJob, /run: bun run test --scope all-configured --coverage --shard \$\{\{ matrix\.shard \}\}/);
  assert.doesNotMatch(testJob, /fail-fast:\s*true/);
  assert.match(testJob, /path: packages\/shared\/\.vitest\/blob\/\n\s+include-hidden-files: true\n\s+if-no-files-found: error/);

  const coverageJob = source.slice(source.indexOf("  coverage:"), source.indexOf("  lint-"));
  assert.match(coverageJob, /needs: \[changes, test\]/);
  assert.match(coverageJob, /pattern: shared-vitest-blob-\*\n\s+path: packages\/shared\/\.vitest\/blob\n\s+merge-multiple: true/);
  assert.match(coverageJob, /run: bun run test --scope all-configured --coverage --mergeReports/);

  // A shard reports partial coverage, so only the merge may apply the floors.
  const shard = resolvePackageCommand("shared", "test", ["--scope", "all-configured", "--coverage", "--shard", "1/2"]);
  assert.equal(shard.steps[0].env.GG_COVERAGE_SHARD, "1");
  assert.match(read("packages/shared/vitest.config.ts"), /\.\.\.\(process\.env\.GG_COVERAGE_SHARD === "1" \? \{ thresholds: undefined \} : \{\}\)/);
  const merge = resolvePackageCommand("shared", "test", ["--scope", "all-configured", "--coverage", "--mergeReports"]);
  assert.equal(merge.steps[0].env.GG_COVERAGE_SHARD, undefined);
});

test("test churn summary is informational in the existing Supply Chain workflow", () => {
  const source = read(".github/workflows/supply-chain-guardrails.yml");
  const changesJob = source.slice(source.indexOf("  changes:"), source.indexOf("\n  # Formatting, dead code and regrowth"));
  assert.match(changesJob, /name: Summarize test and source changes\n\s+if: github\.event_name == 'pull_request'\n\s+continue-on-error: true/);
  assert.match(changesJob, /node scripts\/quality\/summarize-test-churn\.mjs/);
  assert.match(source, /node --test scripts\/quality\/workflow-performance-parity\.test\.mjs scripts\/quality\/summarize-test-churn\.test\.mjs scripts\/quality\/test-infra-health\.test\.mjs scripts\/quality\/lighthouse-report\.test\.mjs\n/);
});

test("CI coverage drops HTML generation without weakening local reports or thresholds", () => {
  const configs = {
    "packages/hub/vitest.config.ts": [47, 44, 53, 51],
    "packages/agent/vitest.config.ts": [37, 45, 46, 44],
    "packages/app/vitest.config.ts": [56, 62, 64, 63],
    "packages/shared/vitest.config.ts": [52, 59, 62, 61],
  };

  for (const [file, thresholds] of Object.entries(configs)) {
    const source = read(file);
    assert.match(source, /process\.env\.CI/);
    assert.match(source, /\["text", "json"\]/);
    assert.match(source, /\["text", "json", "html"\]|\["text", "html", "json"\]/);
    assert.doesNotMatch(source, /thresholds:\s*\{\s*global:/);
    const global = source.match(/thresholds:\s*\{\s*branches:\s*(\d+),\s*functions:\s*(\d+),\s*lines:\s*(\d+),\s*statements:\s*(\d+),/);
    assert.ok(global, `${file} must retain explicit global thresholds`);
    const actualThresholds = global.slice(1).map(Number);
    assert.deepEqual(actualThresholds, thresholds, `${file} thresholds drifted`);
  }

  const c8 = JSON.parse(read("packages/indexer/.c8rc.json"));
  assert.deepEqual(c8.reporter, ["text", "json", "html"]);
  assert.deepEqual(
    [c8.branches, c8.functions, c8.lines, c8.statements],
    [50, 50, 50, 50],
  );
  const indexerCoverage = resolvePackageCommand("indexer", "test", ["--scope", "handlers", "--coverage", "--reporter", "text", "--reporter", "json"]);
  assert.equal(indexerCoverage.steps.length, 1);
  const coverageArgs = indexerCoverage.steps[0].args;
  assert.deepEqual(coverageArgs.slice(1, 6), ["c8", "--reporter", "text", "--reporter", "json"]);
  assert.deepEqual(coverageArgs.slice(8), [
    "mocha", "--node-option", "no-experimental-require-module", "--node-option", "import=tsx",
    "--timeout", "30000", "test/**/*.ts",
  ]);
  assert.match(
    read(".github/workflows/indexer.yml"),
    /run:\s*bun run test --scope handlers --coverage --reporter text --reporter json/,
  );
});

test("Shared critical, Cookie Jar, and image-compression coverage globs preserve measured floors", () => {
  assert.deepEqual(coverageGlobFloors("shared"), {
    "src/modules/work/**": [80, 85, 87, 85],
    "src/modules/job-queue/**": [76, 82, 85, 82],
    "src/hooks/auth/**": [73, 76, 77, 75],
    "src/hooks/vault/**": [57, 66, 71, 69],
    "src/hooks/cookie-jar/useCookieJarDepositMutation.ts": [58, 74, 86, 86],
    "src/hooks/cookie-jar/useCampaignCookieJar.ts": [43, 33, 39, 38],
    "src/utils/work/image-compression.ts": [35, 67, 69, 68],
  });
});

test("App critical coverage globs preserve measured aggregate floors", () => {
  assert.deepEqual(coverageGlobFloors("app"), {
    "src/views/Home/WalletSheet/**": [67, 60, 75, 74],
    "src/views/Profile/**": [78, 88, 86, 85],
  });
});

test("Hub critical coverage globs preserve measured aggregate floors", () => {
  assert.deepEqual(coverageGlobFloors("hub"), {
    "src/components/Vault/**": [59, 50, 65, 63],
    "src/views/Garden/Pool/**": [65, 68, 75, 73],
  });
});

test("consumer Vitest configs share the local resource-aware worker policy", () => {
  for (const file of [
    "packages/shared/vitest.config.ts",
    "packages/app/vitest.config.ts",
    "packages/hub/vitest.config.ts",
  ]) {
    const source = read(file);
    assert.match(
      source,
      /import \{ resolveVitestMaxWorkers \} from ["']\.\.\/\.\.\/scripts\/lib\/dev-shared\.js["'];/,
      `${file} must import the shared worker policy`,
    );
    assert.match(
      source,
      /maxWorkers:\s*resolveVitestMaxWorkers\(\{/,
      `${file} must resolve its local worker cap through the shared policy`,
    );
  }
});

test("consumer Vitest projects separate Node and DOM without project coverage", () => {
  for (const [file, projectCount] of [
    ["packages/shared/vitest.config.ts", 3],
    ["packages/app/vitest.config.ts", 2],
    ["packages/hub/vitest.config.ts", 2],
  ]) {
    const source = read(file);
    assert.equal(source.match(/\bprojects\s*:/g)?.length, 1, `${file} must declare projects once`);
    assert.equal(
      source.match(/\bcoverage\s*:/g)?.length,
      1,
      `${file} must keep coverage only at the root`,
    );
    assert.equal(
      source.match(/extends:\s*true/g)?.length,
      projectCount,
      `${file} projects must inherit the root config`,
    );
    assert.match(source, /name:\s*["']node["']/);
    assert.match(source, /name:\s*["']dom["']/);
  }
});

test("Shared Node tests share one module graph unless they mock, stub, assign globals, or declare a leak", () => {
  const source = read("packages/shared/vitest.config.ts");
  const project = (name) => {
    const start = source.search(new RegExp(`name:\\s*["']${name}["']`));
    assert.ok(start >= 0, `Shared must declare the ${name} project`);
    const end = source.indexOf("\n      },\n", start);
    return source.slice(start, end);
  };
  const sharedGraph = project("node-shared-graph");
  for (const option of [
    /include:\s*nodeTests\.sharedGraph\b/,
    /setupFiles:\s*\[["']\.\/src\/__tests__\/setupTests\.shared-graph\.ts["']\]/,
    /isolate:\s*false/,
    /restoreMocks:\s*true/,
    /unstubGlobals:\s*true/,
    /unstubEnvs:\s*true/,
  ]) {
    assert.match(sharedGraph, option, `the shared graph must keep ${option}`);
  }
  assert.match(project("node"), /include:\s*nodeTests\.isolated\b/);
  assert.match(project("node"), /setupTests\.node\.ts/);
  assert.doesNotMatch(project("node"), /isolate:\s*false/);
  assert.match(project("dom"), /\.\.\.nodeTests\.isolated,\s*\.\.\.nodeTests\.sharedGraph/);
  assert.match(source, /partitionNodeTests\(\{\s*root:\s*__dirname,\s*include:\s*nodeTestFiles\s*\}\)/);

  const fixture = mkdtempSync(join(tmpdir(), "shared-graph-partition-"));
  try {
    const files = {
      "plain.test.ts": 'import { expect, it } from "vitest";\nit("adds", () => expect(1 + 1).toBe(2));\n',
      "mocks.test.ts": 'vi.mock("../config/appkit");\n',
      "hoisted.test.ts": "const state = vi.hoisted(() => ({}));\n",
      "stubs-global.test.ts": 'vi.stubGlobal("fetch", vi.fn());\n',
      "stubs-env.test.ts": 'vi.stubEnv("VITE_CHAIN_ID", "1");\n',
      "resets.test.ts": "vi.resetModules();\n",
      "indexeddb.test.ts": 'const request = indexedDB.open("jobs");\n',
      "assigns-global.test.ts": "const originalFetch = globalThis.fetch;\nglobalThis.fetch = vi.fn();\n",
      "defines-global.test.ts": 'Object.defineProperty(global, "navigator", { value: {} });\n',
      "reads-global.test.ts": 'it("reads", () => expect(globalThis.fetch === undefined).toBe(false));\n',
      "marked.test.ts": "// @shared-graph isolate: a dependency patches a built-in when it loads.\n",
      "mentions.test.ts": '// Unlike its siblings, this file needs no vi.mock call.\nit("names", () => "vi.mock");\n',
      "dom.test.ts": "/** @vitest-environment jsdom */\nvi.mock(\"../x\");\n",
      "casts-global.test.ts": '(globalThis as Record<string, unknown>).flag = "set";\n',
      // A test helper runs inside its importer, directly or through another helper; a production
      // module does not count, because the shared-graph setup gives each file fresh copies of it.
      "helper-stubs.test.ts": 'import { stubLocks } from "./__tests__/stubs";\nit("locks", () => stubLocks());\n',
      "helper-chain.test.ts": 'import { openStore } from "@/__tests__/chain";\nit("opens", () => openStore());\n',
      "helper-clean.test.ts": 'import { makeGarden } from "./__tests__/factories";\nit("makes", () => makeGarden());\n',
      "production-db.test.ts": 'import { readJobs } from "./modules/db";\nit("reads", () => readJobs());\n',
    };
    mkdirSync(join(fixture, "src/__tests__"), { recursive: true });
    mkdirSync(join(fixture, "src/modules"));
    for (const [name, text] of Object.entries(files)) writeFileSync(join(fixture, "src", name), text);
    writeFileSync(join(fixture, "src/__tests__/stubs.ts"), 'export const stubLocks = () => vi.stubGlobal("navigator", {});\n');
    writeFileSync(join(fixture, "src/__tests__/chain.ts"), 'export { openStore } from "./idb";\n');
    writeFileSync(join(fixture, "src/__tests__/idb.ts"), 'export const openStore = () => indexedDB.open("jobs");\n');
    writeFileSync(join(fixture, "src/__tests__/factories.ts"), "export const makeGarden = () => ({ name: \"garden\" });\n");
    writeFileSync(join(fixture, "src/modules/db.ts"), 'export const readJobs = () => indexedDB.open("jobs");\n');
    assert.deepEqual(partitionNodeTests({ root: fixture, include: ["src/*.test.ts"] }), {
      sharedGraph: [
        "src/helper-clean.test.ts",
        "src/mentions.test.ts",
        "src/plain.test.ts",
        "src/production-db.test.ts",
        "src/reads-global.test.ts",
      ],
      isolated: [
        "src/assigns-global.test.ts",
        "src/casts-global.test.ts",
        "src/defines-global.test.ts",
        "src/helper-chain.test.ts",
        "src/helper-stubs.test.ts",
        "src/hoisted.test.ts",
        "src/indexeddb.test.ts",
        "src/marked.test.ts",
        "src/mocks.test.ts",
        "src/resets.test.ts",
        "src/stubs-env.test.ts",
        "src/stubs-global.test.ts",
      ],
      dom: ["src/dom.test.ts"],
    });
    assert.equal(
      ownGraphReason("src/helper-chain.test.ts", { root: fixture }),
      "it imports src/__tests__/idb.ts, which does",
    );
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});

// The production import seams moved to check-source-structure.js, which the package workflows
// and the push gate run for source changes; this suite never ran for them.
test("Shared's public-contracts subpaths target real leaves, not the barrel", () => {
  const sharedExports = JSON.parse(read("packages/shared/package.json")).exports;
  const publicContractsBarrelTarget = sharedExports["./public-contracts"];
  for (const [specifier, target] of Object.entries(sharedExports)) {
    if (!specifier.startsWith("./public-contracts/")) continue;
    assert.ok(
      existsSync(join(root, "packages/shared", target)),
      `${specifier} must target an existing public-contracts leaf`,
    );
    assert.notEqual(
      target,
      publicContractsBarrelTarget,
      `${specifier} must target a real leaf instead of aliasing the public-contracts barrel`,
    );
  }
});

test("test quality Check 5 enforces direct-tested seams", () => {
  const source = read("scripts/quality/check-test-quality.sh");
  assert.match(source, /Check 5: Direct-tested seam integrity/);
  assert.match(source, /scripts\/quality\/check-direct-tested-seams\.mjs/);
  assert.match(source, /Check 6: Diff-aware query setup/);
  assert.match(source, /scripts\/quality\/check-test-query-setup\.mjs/);
  assert.match(source, /Check 7: Shared-graph membership/);
  assert.match(source, /scripts\/quality\/check-shared-graph-tests\.mjs/);
  assert.match(source, /Check 8: New small test files/);
  assert.match(source, /scripts\/quality\/check-small-test-files\.mjs/);
  assert.match(source, /Check 9: Shared tests import test-utils leaves/);
  assert.match(source, /scripts\/quality\/check-test-utils-barrel\.mjs/);
  assert.match(source, /Check 11: Mocks of the class-merge helper/);
  assert.match(source, /scripts\/quality\/check-cn-mocks\.mjs/);
  assert.match(source, /Check 12: Conditional skips and diagnostic specs/);
  assert.match(source, /scripts\/quality\/check-temporary-tests\.mjs/);
});

test("test quality rejects the test-utils barrel in Shared tests but keeps its own tests", () => {
  const sources = {
    "packages/shared/src/__tests__/hooks/leaf.test.ts": 'import { renderHookWithProviders } from "../test-utils/render-helpers";\n',
    "packages/shared/src/__tests__/hooks/barrel.test.ts": 'import { createMockGarden } from "../test-utils";\n',
    "packages/shared/src/__tests__/deep/alias.test.tsx": 'import {\n  render,\n} from "@green-goods/shared/testing";\n',
    "packages/shared/src/__tests__/test-utils/controller-fixtures.test.ts": 'import { fixtures } from "./index";\n',
    "packages/shared/src/modules/work/work.test.ts": 'import { flushPromises } from "../../__tests__/test-utils/index";\n',
  };
  assert.deepEqual(testUtilsBarrelImports(Object.keys(sources), (file) => sources[file]), [
    { file: "packages/shared/src/__tests__/deep/alias.test.tsx", specifier: "@green-goods/shared/testing" },
    { file: "packages/shared/src/__tests__/hooks/barrel.test.ts", specifier: "../test-utils" },
    { file: "packages/shared/src/modules/work/work.test.ts", specifier: "../../__tests__/test-utils/index" },
  ]);
});

test("test quality counts the cases a test file declares, tables by their rows", () => {
  const cases = [
    ['it("a", f); it("b", f); test.todo("c");', 3],
    ['it.each([[1, 2], [3, 4]])("x %s", f);', 2],
    // A table whose rows are not written inline counts as the minimum.
    ['it.each(rows)("x", f);', MINIMUM_NEW_FILE_CASES],
    ['describe.each([{ a: 1 }, { a: 2 }, { a: 3 }])("x", () => { it("y", f); });', 4],
    ["it.each`\n  a | b\n  ${1} | ${2}\n  ${3} | ${4}\n`(\"sum\", f);", 2],
    ['it.skipIf(ci)("name", f); it.concurrent.each([[1], [2]])("c", f);', 3],
    // Methods, comments and strings are not cases.
    ['expect(pattern.test(value)).toBe(true); // it("commented", f)\nconst s = "it(\'x\')";', 0],
  ];
  for (const [source, expected] of cases) assert.equal(countTestCases(source), expected, source);
});

test("test quality fails a new small test file unless it gives a reason", () => {
  const sources = {
    "packages/shared/src/__tests__/tiny.test.ts": 'it("one", f); it("two", f);',
    "packages/shared/src/__tests__/reasoned.test.ts":
      '// TEST-QUALITY: allow-small-test-file - the only DOM-free proof of this contract\nit("one", f);',
    "packages/hub/src/__tests__/four.test.tsx": 'it.each([1, 2, 3, 4])("n", f);',
    "packages/shared/src/__tests__/helper.ts": 'it("not a test file", f);',
  };
  assert.deepEqual(smallNewTestFiles(Object.keys(sources), (file) => sources[file]), [
    { file: "packages/shared/src/__tests__/tiny.test.ts", cases: 2 },
  ]);
  assert.equal(hasSmallTestFileAllowance("// TEST-QUALITY: allow-small-test-file - "), false);
  // The reason is the rest of the marker's own comment line, in words; code on the next line, a
  // template, a lone word or a marker inside a string gives none.
  for (const source of [
    '// TEST-QUALITY: allow-small-test-file -\nit("one", f);',
    '// TEST-QUALITY: allow-small-test-file - \nit("one", f);',
    "// TEST-QUALITY: allow-small-test-file - <reason>",
    "// TEST-QUALITY: allow-small-test-file - <why it cannot join its subject>",
    "// TEST-QUALITY: allow-small-test-file - TODO",
    "// TEST-QUALITY: allow-small-test-file - TODO explain later",
    "// TEST-QUALITY: allow-small-test-file - reason",
    'const note = "TEST-QUALITY: allow-small-test-file - the reason lives in a string";',
  ]) {
    assert.equal(hasSmallTestFileAllowance(source), false, source);
  }
  for (const source of [
    "/* TEST-QUALITY: allow-small-test-file - the subject needs the jsdom File constructor */",
    "/**\n * TEST-QUALITY: allow-small-test-file - runs in its own worker environment\n */",
    "  // TEST-QUALITY: allow-small-test-file - one table row per supported locale",
  ]) {
    assert.equal(hasSmallTestFileAllowance(source), true, source);
  }
});

test("test quality refuses new cases whose every assertion is a class name, unless they say why", () => {
  const source = [
    'it("styles the chip", () => {',
    '  expect(chip).toHaveClass("bg-primary");',
    '  expect(chip).not.toHaveClass("bg-muted");',
    "});",
    'it("names the chip and styles it", () => {',
    '  expect(chip).toHaveAccessibleName("Approved");',
    '  expect(chip).toHaveClass("bg-primary");',
    "});",
    'it("renders", () => render(<Chip />));',
    'it.skipIf(isCi)("styles the dense chip", () => {',
    '  expect(chip).toHaveClass("text-sm");',
    "});",
    'it("keeps the brand ring", () => {',
    "  // TEST-QUALITY: allow-class-only - the ring class is the documented focus contract",
    '  expect(chip).toHaveClass("ring-brand");',
    "});",
    'it("keeps the old ring", () => {',
    "  // TEST-QUALITY: allow-class-only - <reason>",
    '  expect(chip).toHaveClass("ring-old");',
    "});",
    '// it("commented out", () => { expect(chip).toHaveClass("gone"); });',
    "it.each(['a', 'b', 'c', 'd'])('styles %s', (name) => {",
    "  expect(chip).toHaveClass(name);",
    "});",
    "test.for([['a'], ['b']])('names %s', ([name]) => {",
    "  expect(chip).toHaveAccessibleName(name);",
    "});",
    "it.each`",
    "  tone",
    "  ${'ok'}",
    "`('tones $tone', ({ tone }) => {",
    "  expect(chip).toHaveClass(tone);",
    "});",
    "describe.each([['dense']])('%s chips', (size) => {",
    "  it('names the chip', () => expect(chip).toHaveAccessibleName(size));",
    "});",
    'it("styles a lowered name", () => {',
    "  expect(chip).toHaveClass(name.toLowerCase());",
    "});",
    'it("keeps the later ring", () => {',
    "  // TEST-QUALITY: allow-class-only - TODO later",
    '  expect(chip).toHaveClass("ring-later");',
    "});",
    'it("shows the paragraph", () => {',
    "  render(<p>hi</p>);",
    '  expect(screen.getByText("hi")).toBeVisible();',
    "});",
    'it("styles the paragraph", () => {',
    '  expect(screen.getByText("hi")).toHaveClass("lead");',
    "});",
    'it("styles the saved button", () => {',
    "  render(<Button>Save</Button>);",
    '  expect(button).toHaveClass("bg-primary");',
    "});",
    'it("enables the saved button", () => {',
    "  render(<Button onClick={save} />);",
    "  expect(button).toBeEnabled();",
    "});",
    'it("styles the note and its rule", () => {',
    "  const rule = /> \\[data-note\\]\\s*\\{/;",
    '  expect(note).toHaveClass("note");',
    "});",
    'it("names the note", () => {',
    '  expect(note).toHaveAccessibleName("Note");',
    "});",
  ].join("\n");
  // Only the class-only cases count, a table's one callback included: a mixed case, a case with
  // no assertion, a reasoned one, a commented-out one and a describe table do not. A method
  // inside a matcher's argument, like toLowerCase, is not a second assertion. A TODO is no
  // reason. A JSX closing tag shifts no reported line, and the bracket after it still closes its
  // case, so a class-only case is not merged with the next one (line 51), and a regular
  // expression that starts with `>` stays a regular expression (line 59).
  const expected = [1, 10, 17, 22, 28, 37, 40, 48, 51, 59];
  assert.deepEqual(classOnlyCases(source), expected);
  assert.deepEqual(
    classOnlyNewTestCases(["packages/app/src/__tests__/Chip.test.tsx", "packages/app/src/Chip.tsx"], () => source),
    expected.map((line) => ({ file: "packages/app/src/__tests__/Chip.test.tsx", line })),
  );
});

test("test quality finds real mocks of the cn helper, wrapped or not, but not text about one", () => {
  const source = [
    'vi.mock("@green-goods/shared/utils/styles/cn", () => ({ cn: () => "" }));',
    "vi.mock(",
    '  "../../utils/styles/cn",',
    "  () => ({ cn: () => '' }),",
    ");",
    "vi.doMock('@/utils/styles/cn.ts');",
    'vi.mock(import("@green-goods/shared/utils/styles/cn"));',
    '// vi.mock("@green-goods/shared/utils/styles/cn", factory);',
    'const fixture = \'vi.mock("@green-goods/shared/utils/styles/cn")\';',
    'vi.mock("@green-goods/shared/utils/styles/cnx");',
    'vi.mock("@green-goods/shared/hooks/app/useOnlineStatus");',
    "const templated = `${'vi.mock(\"@green-goods/shared/utils/styles/cn\")'}`;",
    'const commented = `${/* vi.mock("@green-goods/shared/utils/styles/cn") */ 1}`;',
    'const nested = `${`vi.mock("@green-goods/shared/utils/styles/cn")`}`;',
    'const quote = /"/; vi.mock("@green-goods/shared/utils/styles/cn");',
    'const leaf = "🌱"; vi.mock("@green-goods/shared/utils/styles/cn");',
    'vi.mock("@green-goods/shared/utils", () => ({',
    "  cn: (...args) => args.filter(Boolean).join(' '),",
    "}));",
    'vi.mock("./Badge", async (importOriginal) => ({ ...(await importOriginal()), cnx: 1, label: "cn: x" }));',
    'vi.mock("./Feedback", () => ({ Feedback: () => <div>saved</div> }));',
    'const locale = { cn: "中文" };',
  ].join("\n");
  // Lines 1, 2 (path on the next line), 6 and 7 mock cn, and so do 15, after a regular expression
  // holding a quote, 16, after an emoji, and 17, a barrel whose factory defines cn. A comment, a
  // fixture string, a string, comment or template inside a template expression, a module whose
  // name starts with cn, an unrelated mock, and a factory with only a cnx key or "cn:" in a
  // string do not. A JSX closing tag ends with its mock call, so a cn key after it (line 22)
  // does not count against that call (line 21).
  assert.deepEqual(cnMockLines(source), [1, 2, 6, 7, 15, 16, 17]);
  // The checker reads every test file check-test-quality.sh finds, not only package sources.
  assert.deepEqual(
    testFilesIn([
      "packages/indexer/test/garden.test.ts",
      "scripts/quality/check-regrowth.test.mjs",
      "tests/specs/app.smoke.spec.ts",
      "packages/app/src/__tests__/views/Home.test.tsx",
      "packages/contracts/test/unit/Garden.t.sol",
      "packages/app/src/views/Home.tsx",
    ]),
    [
      "packages/app/src/__tests__/views/Home.test.tsx",
      "packages/indexer/test/garden.test.ts",
      "scripts/quality/check-regrowth.test.mjs",
      "tests/specs/app.smoke.spec.ts",
    ],
  );
});

test("test quality lets a conditional skip pass only when a runner runs it or it says why not", () => {
  const source = [
    'const hasFfmpeg = available("ffmpeg");',
    'const requireFfmpeg = process.env.GITHUB_ACTIONS === "true";',
    'describe.skipIf(!hasFfmpeg && !requireFfmpeg)("voice", () => {});',
    'it.skipIf(!hasFfmpeg)("drops on a runner without ffmpeg", () => {});',
    'it.skipIf(!hasFfmpeg || !requireFfmpeg)("still drops on a runner", () => {});',
    'const skipOnRunner = process.env.CI === "true";',
    'it.skipIf(skipOnRunner)("never runs in CI", () => {});',
    "// TEST-QUALITY: allow-ci-skip - reads a live RPC, so it runs by hand",
    "const describeLive = process.env.RUN_LIVE === \"true\" ? describe : describe.skip;",
    "const describeFork = process.env.FORK_LOGS ? describe : describe.skip;",
    "// TEST-QUALITY: allow-ci-skip - TODO",
    'it.runIf(hasTool)("has no real reason", () => {});',
    "// TEST-QUALITY: allow-ci-skip - Node 22 has no Temporal yet",
    "const hasTemporal = isTemporalSupported();",
    'it.skipIf(!hasTemporal)("reads its reason from the declaration", () => {});',
    '// it.skipIf(!hasFfmpeg)("commented out", () => {});',
    'const text = "it.skipIf(!hasFfmpeg)";',
    'it.runIf(hasFfmpeg || requireFfmpeg)("runs on a runner", () => {});',
    'it.runIf(hasFfmpeg && !requireFfmpeg)("never runs on a runner", () => {});',
    'it.runIf(hasFfmpeg || !requireFfmpeg)("drops on a runner without ffmpeg", () => {});',
    'it.skipIf(!hasFfmpeg && requireFfmpeg)("skips on a runner without ffmpeg", () => {});',
    'it.skipIf(!(!hasFfmpeg && !requireFfmpeg))("inverts the whole chain", () => {});',
    'it.runIf(hasFfmpeg || requireFfmpeg === false)("compares the flag away", () => {});',
    'it.runIf((hasFfmpeg && isLinux) || requireFfmpeg)("runs on a runner", () => {});',
    'it.skipIf((!hasFfmpeg || !isLinux) && !requireFfmpeg)("runs on a runner", () => {});',
    'it.runIf(hasFfmpeg || (requireFfmpeg && isLinux))("needs more than the flag", () => {});',
    "const describeE2e = process.env.E2E ? test.describe : test.describe.skip;",
    'it.skipIf(() => !hasFfmpeg && !requireFfmpeg)("passes a function", () => {});',
    'it.skipIf(!hasFfmpeg, isLinux && !requireFfmpeg)("hides the flag in a second argument", () => {});',
    'const note = "// TEST-QUALITY: allow-ci-skip - a string is not a comment";',
    'it.skipIf(!hasFfmpeg)("has only a string above it", () => {});',
    // Joined here so the governed-skip check does not read this fixture as a real skip.
    `${["it", "skip"].join(".")}("a direct skip belongs to the governed-skip check", () => {});`,
  ].join("\n");
  // Line 3 cannot skip on a runner. Line 4 has no runner flag, line 5 joins it with ||, and line 7
  // uses the flag to skip on a runner rather than to run there. Line 9 gives a reason on the line
  // above; line 10 gives none; line 12's reason is a TODO. Line 15 reads the reason on its
  // condition's declaration. A comment and a string are not conditional skips. `runIf` has the
  // opposite sense: line 18 runs on a runner, line 19 never does, line 20 negates the flag, and
  // line 21 is a skipIf holding the flag unnegated, which skips there. The flag counts only as a
  // whole term of the outermost chain: line 22 inverts the chain, line 23 compares the flag, and
  // line 26 nests it, while lines 24 and 25 keep it whole beside a bracketed term. Line 27 is
  // Playwright's spelling of a skip used as a value, line 28 passes a function, line 29 puts the
  // flag in an argument nothing reads, and line 31 has marker text in a string, not a comment. A
  // direct skip call (line 32) is not a conditional skip.
  assert.deepEqual(unguardedConditionalSkips(source), [4, 5, 7, 10, 12, 19, 20, 21, 22, 23, 26, 27, 28, 29, 31]);

  // The flag is certified only when the file binds its name once, with a plain const: a shadow, a
  // reassignable declaration, a parameter or a destructured binding could be what the skip reads.
  const flag = 'process.env.GITHUB_ACTIONS === "true"';
  const skip = 'it.skipIf(!hasTool && !requireTool)("a", () => {});';
  for (const [name, lines, expected] of [
    ["one const", [`const requireTool = ${flag};`, skip], []],
    ["shadowed in a block", [`const requireTool = ${flag};`, "{", "const requireTool = false;", skip, "}"], [4]],
    ["let, reassigned", [`let requireTool = ${flag};`, "requireTool = false;", skip], [3]],
    ["var, declared twice", [`var requireTool = ${flag};`, "var requireTool = false;", skip], [3]],
    ["an arrow parameter", [`const requireTool = ${flag};`, `const make = (requireTool) => ${skip}`], [2]],
    ["a function parameter", [`const requireTool = ${flag};`, `function make(hasTool, requireTool) { ${skip} }`], [2]],
    ["destructured", [`const requireTool = ${flag};`, "{", "const { requireTool } = options;", skip, "}"], [4]],
    ["runIf, shadowed", [`const requireTool = ${flag};`, "{", "const requireTool = false;", 'it.runIf(hasTool || requireTool)("a", () => {});', "}"], [4]],
    ["typed arrow parameters", [`const requireTool = ${flag};`, `const make = (hasTool: boolean, requireTool: boolean) => ${skip}`], [2]],
    ["a typed function parameter", [`const requireTool = ${flag};`, `function make(requireTool: boolean) { ${skip} }`], [2]],
    ["a function with a return type", [`const requireTool = ${flag};`, `function make(requireTool): void { ${skip} }`], [2]],
    ["a destructured parameter", [`const requireTool = ${flag};`, `const make = ({ requireTool }) => ${skip}`], [2]],
    ["destructured with a default", [`const requireTool = ${flag};`, "{", "const { requireTool = false } = options;", skip, "}"], [4]],
    ["a function of that name", [`const requireTool = ${flag};`, "{", "function requireTool() { return false; }", skip, "}"], [4]],
    ["a second declarator", [`const requireTool = ${flag};`, "{", "const a = 1, requireTool = false;", skip, "}"], [4]],
    ["a parameter inside the condition", [`const requireTool = ${flag};`, 'it.skipIf(tools.every((requireTool) => !requireTool) && !requireTool)("a", () => {});'], [2]],
    // Reading the flag in a control statement's condition is not binding it.
    ["read by if", [`const requireTool = ${flag};`, "if (requireTool) {", "  install();", "}", skip], []],
    ["read by while", [`const requireTool = ${flag};`, "while (!requireTool) {", "  wait();", "}", skip], []],
    ["read by switch", [`const requireTool = ${flag};`, "switch (requireTool) {", "  default:", "}", skip], []],
    // A callback inside the condition is not the condition: only a condition that is itself a
    // function, always truthy, is declined.
    ["a callback in a skipIf", [`const requireTool = ${flag};`, 'it.skipIf(!tools.every((t) => has(t)) && !requireTool)("a", () => {});'], []],
    ["a callback in a runIf", [`const requireTool = ${flag};`, 'it.runIf(tools.some((t) => has(t)) || requireTool)("a", () => {});'], []],
    ["an async arrow condition", [`const requireTool = ${flag};`, 'it.skipIf(async () => !hasTool && !requireTool)("a", () => {});'], [2]],
  ]) {
    assert.deepEqual(unguardedConditionalSkips(lines.join("\n")), expected, name);
  }

  // A reason comment counts after code holding an odd number of one quote character, and not
  // inside a string that does.
  const reason = "TEST-QUALITY: allow-ci-skip - runs by hand where the tool is installed";
  const plain = 'it.skipIf(!hasTool)("a", () => {});';
  for (const [name, lines, expected] of [
    ["after an apostrophe", [`it.skipIf(!hasTool)("doesn't run offline", () => {}); // ${reason}`], []],
    ["inside a string after an apostrophe", [`const note = "it's // ${reason}";`, plain], [2]],
    ["inside a template", ["const note = `", `// ${reason}`, `\`; ${plain}`], [3]],
    ["in a block comment", [`/* ${reason} */`, plain], []],
    ["on a block comment's inner line", ["/*", ` * ${reason} */`, plain], []],
    ["on a template's inner line", ["const note = `", ` * ${reason}`, `\`; ${plain}`], [3]],
    // A reason on a declaration excuses a condition that reads only that name. One that reads more
    // names, or one bound again, needs its reason on the skip, and a skip used as a value may carry
    // it on or above the first line of its statement.
    ["the one name's declaration", [`// ${reason}`, "const hasTemporal = probe();", "", 'it.skipIf(!hasTemporal)("a", () => {});'], []],
    ["a name bound again", [`// ${reason}`, "const hasTool = probe();", "function check() {", "  const hasTool = other();", '  it.skipIf(!hasTool)("a", () => {});', "}"], [5]],
    ["one name of two", [`// ${reason}`, "const hasTemporal = probe();", "", 'it.skipIf(!ffmpeg && hasTemporal)("a", () => {});'], [4]],
    ["a statement's first line", [`// ${reason}`, "const describeLocal =", '  process.env.LOCAL === "1" ? describe : describe.skip;'], []],
  ]) {
    assert.deepEqual(unguardedConditionalSkips(lines.join("\n")), expected, name);
  }
});

test("test quality gives a diagnostic spec an expiry date that has not passed", () => {
  assert.equal(isDiagnosticSpec("tests/specs/ios-bottom-gap.diagnostic.spec.ts"), true);
  assert.equal(isDiagnosticSpec("tests/specs/app.smoke.spec.ts"), false);
  const spec = (header) => `${header}\nimport { test } from "@playwright/test";\n`;
  const dated = spec("// EXPIRES: 2026-12-31 - measures the iOS bottom gap until the sheet fix lands");
  assert.equal(diagnosticExpiryProblem(dated, "2026-12-12"), undefined);
  assert.equal(diagnosticExpiryProblem(dated, "2026-12-31"), undefined);
  assert.match(diagnosticExpiryProblem(dated, "2027-01-01"), /expired on 2026-12-31/);
  assert.match(diagnosticExpiryProblem(spec("// a probe"), "2026-12-12"), /has no/);
  // A date with no reason in words, or a template, is not an expiry line.
  assert.match(diagnosticExpiryProblem(spec("// EXPIRES: 2026-12-31 - <reason>"), "2026-12-12"), /has no/);
  assert.match(diagnosticExpiryProblem(spec("// EXPIRES: 2026-13-45 - waits for the sheet fix"), "2026-12-12"), /not a date/);
  assert.match(diagnosticExpiryProblem(spec("// EXPIRES: 2027-02-30 - waits for the sheet fix"), "2026-12-12"), /not a date/);
  // The date is at most 90 days ahead, counted across month and year ends.
  const until = (date) => spec(`// EXPIRES: ${date} - measures the iOS bottom gap until the sheet fix lands`);
  assert.equal(diagnosticExpiryProblem(until("2027-03-12"), "2026-12-12"), undefined);
  assert.match(diagnosticExpiryProblem(until("2027-03-13"), "2026-12-12"), /more than 90 days ahead/);
  assert.equal(diagnosticExpiryProblem(until("2027-02-28"), "2026-11-30"), undefined);
  assert.match(diagnosticExpiryProblem(until("2027-03-01"), "2026-11-30"), /more than 90 days ahead/);
  assert.match(diagnosticExpiryProblem(until("9999-12-31"), "2026-12-12"), /more than 90 days ahead/);
});

test("every Playwright project has a caller", () => {
  const projects = [...read("playwright.config.ts").matchAll(/^\s{6}name: "([^"]+)",$/gm)].map(([, name]) => name);
  assert.ok(projects.length >= 5, "the project list could not be read from playwright.config.ts");
  // A project runs only when something names it: a preset in the E2E runner, or a workflow step.
  // A commented-out step or preset runs nothing, so comments are left out first: `#` ones in a
  // workflow and the shell it runs, `//` and `/* */` ones in the runner (a URL's `//` aside).
  const workflowCode = (text) => text.replace(/(^|\s)#.*$/gm, "$1");
  const scriptCode = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  const calls = (callers, name) => new RegExp(`--project=${name}(?![\\w-])`).test(callers);
  assert.equal(calls(workflowCode("      # run: bunx playwright test --project=mobile-safari\n"), "mobile-safari"), false);
  assert.equal(calls(workflowCode("        run: | # --project=mobile-safari\n          bunx playwright test\n"), "mobile-safari"), false);
  assert.equal(calls(workflowCode("        run: bunx playwright test --project=mobile-safari\n"), "mobile-safari"), true);
  assert.equal(calls(scriptCode("  // fork: { args: ['test', '--project=anvil-fork'] },\n"), "anvil-fork"), false);
  assert.equal(calls(scriptCode("  /* fork: { args: ['test', '--project=anvil-fork'] }, */\n"), "anvil-fork"), false);
  assert.equal(calls(scriptCode("  fork: { args: ['test', '--project=anvil-fork'], url: 'http://localhost' },\n"), "anvil-fork"), true);
  const callers = [
    scriptCode(read("scripts/dev/test-e2e.js")),
    ...readdirSync(workflowsDir)
      .filter((file) => file.endsWith(".yml"))
      .map((file) => workflowCode(read(`.github/workflows/${file}`))),
  ].join("\n");
  const uncalled = projects.filter((name) => !calls(callers, name));
  assert.deepEqual(uncalled, [], "delete the project or give it a preset or a workflow step");
});

test("test quality flags Shared test files that leak through the shared graph or run twice", () => {
  const sources = {
    "src/plain.test.ts": 'it("adds", () => expect(1 + 1).toBe(2));',
    "src/mocks.test.ts": 'vi.mock("../config/appkit");',
    "src/marked.test.ts": "// @shared-graph isolate: a dependency patches a built-in when it loads.",
    "src/twice.test.ts": 'it("adds", () => expect(1 + 1).toBe(2));',
  };
  const entries = [
    { file: "src/plain.test.ts", projectName: "node-shared-graph" },
    { file: "src/mocks.test.ts", projectName: "node-shared-graph" },
    { file: "src/marked.test.ts", projectName: "node-shared-graph" },
    { file: "src/twice.test.ts", projectName: "node-shared-graph" },
    { file: "src/twice.test.ts", projectName: "dom" },
  ];
  const reasonFor = (file) => (needsOwnGraph(sources[file]) ? "its own code does" : null);
  assert.deepEqual(sharedGraphProblems(entries, reasonFor), [
    "src/marked.test.ts: shares the module graph but needs its own, because its own code does (scripts/lib/vitest-shared-graph.mjs)",
    "src/mocks.test.ts: shares the module graph but needs its own, because its own code does (scripts/lib/vitest-shared-graph.mjs)",
    "src/twice.test.ts: runs in node-shared-graph and dom",
  ]);
  // The same files in the isolated project are fine.
  assert.deepEqual(
    sharedGraphProblems(
      entries.slice(1, 3).map((entry) => ({ ...entry, projectName: "node" })),
      (file) => sources[file],
    ),
    [],
  );
});

test("test quality only flags added local query setup in package tests", () => {
  const diff = [
    "+++ b/packages/shared/src/__tests__/example.test.ts",
    "@@ -4,1 +4,3 @@",
    "-const old = true;",
    "+const old = true;",
    "+function createWrapper(client) {}",
    "+const queryClient = new QueryClient();",
    "+++ b/packages/shared/src/query.ts",
    "@@ -0,0 +1 @@",
    "+new QueryClient();",
  ].join("\n");
  assert.deepEqual(addedQuerySetupFromDiff(diff), [
    { file: "packages/shared/src/__tests__/example.test.ts", line: 5 },
    { file: "packages/shared/src/__tests__/example.test.ts", line: 6 },
  ]);
});

test("test quality allows nearby reasoned query setup in new files", () => {
  const file = "packages/app/src/__tests__/example.test.tsx";
  const source = [
    "// TEST-QUALITY: allow-local-query-setup - custom retry is the subject",
    "const client = new QueryClient();",
    "function createWrapper() {}",
  ].join("\n");
  assert.deepEqual(newQuerySetupFromSource(source, file), [
    { file, line: 2 },
    { file, line: 3 },
  ]);
  assert.equal(hasQuerySetupAllowance(source, 2), true);
  assert.equal(hasQuerySetupAllowance(source, 3), true);
  assert.equal(hasQuerySetupAllowance("const client = new QueryClient();", 1), false);
  assert.deepEqual(newQuerySetupFromSource(source, "packages/agent/src/example.test.ts"), []);
});

test("App CI keeps staged modules isolated", () => {
  const source = read(".github/workflows/app.yml");
  for (const event of ["push", "pull_request"]) {
    const trigger = workflowEventBlock(source, event);
    assert.match(trigger, /scripts\/quality\/check-staged-modules\.mjs/);
    assert.match(trigger, /scripts\/quality\/check-staged-modules\.test\.mjs/);
  }
  assert.match(source, /name: Check staged app modules\n\s+run: bun run check --only staged-modules/);
});

test("App, Hub and Shared PRs hold their coverage floors; the nightly holds only the contract floors", () => {
  const testJob = (file) => {
    const source = read(`.github/workflows/${file}`);
    return source.slice(source.indexOf("  test:"), source.indexOf("  lint-", source.indexOf("  test:")));
  };
  // A whole suite in one job can hold the package's floors on every pull request.
  for (const file of ["app.yml", "hub.yml"]) {
    assert.match(testJob(file), /run:\s*bun run test --coverage(?:\s|$)/, `${file} Test must hold its coverage floors`);
  }
  // Shared's shards collect coverage over every configured test; the merge holds the floors.
  const shard = resolvePackageCommand("shared", "test", ["--scope", "all-configured", "--coverage", "--shard", "1/2"]);
  assert.ok(!shard.steps[0].args.includes("--exclude"), "Shared coverage shards must retain all configured tests");
  assert.match(testJob("shared.yml"), /run:\s*bun run test --scope all-configured --coverage --mergeReports/);

  const source = read(".github/workflows/coverage-nightly.yml");
  assert.match(source, /schedule:\s*\n\s*- cron:/);
  assert.match(workflowEventBlock(source, "push"), /branches:\s*\[main\]/);
  assert.match(source, /workflow_dispatch:\s*\{\}/);
  assert.match(source, /fail-fast:\s*false/);
  // A package lane here would share one red run with the contract floors again.
  assert.doesNotMatch(source, /working-directory: packages\/(?:shared|app|hub)\b/);
  assert.doesNotMatch(source, /bun run test \$\{\{ matrix\.args \}\}/);
  assert.match(source, /uses:\s*\.\/\.github\/actions\/setup-js/);
});

test("scheduled quality lanes stay off pull requests and keep their approved shapes", () => {
  const lanes = {
    "deploy-smoke.yml": "0 */6 * * *",
    "webkit-nightly.yml": /^\d+ \d+ \* \* \*$/,
    "slither-weekly.yml": /^\d+ \d+ \* \* [0-6]$/,
    "lighthouse-weekly.yml": /^\d+ \d+ \* \* [0-6]$/,
    "test-infra-health-weekly.yml": /^\d+ \d+ \* \* [0-6]$/,
  };
  // Every lane reads only; the health report also reads runs, jobs and merged pull requests.
  const permissions = {
    "test-infra-health-weekly.yml": ["actions: read", "contents: read", "pull-requests: read"],
  };
  const { workflowRules } = JSON.parse(read("scripts/data/validation-policy.json"));
  for (const [file, cron] of Object.entries(lanes)) {
    const source = read(`.github/workflows/${file}`);
    const schedule = source.match(/schedule:\s*\n\s*- cron: "([^"]+)"/)?.[1];
    assert.ok(schedule, `${file} runs on a schedule`);
    if (typeof cron === "string") assert.equal(schedule, cron, file);
    else assert.match(schedule, cron, file);
    // Lighthouse Weekly takes one optional input, the controlled slowdown; the others take none.
    const dispatch = file === "lighthouse-weekly.yml" ? /workflow_dispatch:\n\s+inputs:\n\s+cpu_slowdown_multiplier:/ : /workflow_dispatch:\s*\{\}/;
    assert.match(source, dispatch, `${file} can be run by hand`);
    // Not a merge blocker: no pull request or push trigger, and CI Gate never expects it.
    assert.doesNotMatch(source, /^\s{2}(?:pull_request|pull_request_target|push|workflow_run):/m, `${file} must stay off pull requests`);
    assert.doesNotMatch(source, /^on:[ \t]*\S/m, `${file} lists its triggers as a block the check above can read`);
    const name = source.match(/^name: (.+)$/m)[1];
    assert.ok(!Object.hasOwn(workflowRules, name), `CI Gate must not wait for ${name}`);
    const granted = source.match(/^permissions:\n((?:[ ]{2}\S.*\n)+)\n/m)?.[1].trim().split(/\n\s*/);
    assert.deepEqual(granted, permissions[file] ?? ["contents: read"], `${file} reads only`);
  }

  const webkit = read(".github/workflows/webkit-nightly.yml");
  assert.match(webkit, /uses: \.\/\.github\/actions\/setup-playwright\n\s+with:\n\s+browser: webkit/);
  assert.match(webkit, /bunx playwright test --project=mobile-safari\n/);
  // tests/global-setup.ts launches Chromium before the WebKit project runs.
  assert.match(webkit, /uses: \.\/\.github\/actions\/setup-playwright\n\n/);

  const smoke = read(".github/workflows/deploy-smoke.yml");
  assert.match(smoke, /node scripts\/dev\/smoke-prod\.js --mode public/);
  // Without pipefail the tee into the summary would turn a failed smoke into a green run.
  assert.match(smoke, /shell: bash\n\s+run: \|\n\s+set -o pipefail\n/);
  // The indexer URL is the only secret the read-only smoke needs.
  assert.deepEqual([...smoke.matchAll(/secrets\.(\w+)/g)].map(([, secret]) => secret), ["VITE_ENVIO_INDEXER_URL"]);

  const slither = read(".github/workflows/slither-weekly.yml");
  assert.match(slither, /SLITHER_VERSION: "\d+\.\d+\.\d+"/);
  assert.match(slither, /CRYTIC_COMPILE_VERSION: "\d+\.\d+\.\d+"/);
  assert.match(slither, /run: bun run build -- --mode fast/);
  // The first-party src/lib stays in the scan: only dependency lib/ folders are filtered.
  assert.match(slither, /--filter-paths '\(\^\|\/\)\(\?<!src\/\)\(lib\|node_modules\|test\|script\)\/\|src\/\(mocks\|vendor\)\/'/);
  assert.match(slither, /node scripts\/quality\/check-slither-baseline\.mjs/);
  // A pull request cannot raise a baseline count: CI Gate compares it with the base commit.
  const gate = read(".github/workflows/ci-gate.yml");
  assert.match(gate, /SLITHER_BASELINE_BASE_REF: \$\{\{ github\.event\.pull_request\.base\.sha \}\}\n\s+run: node scripts\/quality\/check-slither-baseline\.mjs --growth\n/);
  assert.match(gate, /node --test [^\n]*scripts\/quality\/check-slither-baseline\.test\.mjs/);
  // A code scanning upload would put the findings under the rulesets' code_scanning merge rule.
  assert.doesNotMatch(slither, /sarif|codeql-action|security-events/i);

  // Desktop keeps its results; mobile adds the pinned profile for the same two apps.
  const lighthouse = read(".github/workflows/lighthouse-weekly.yml");
  assert.deepEqual([...lighthouse.matchAll(/^\s+app: (\w+)\n\s+profile: (\w+)$/gm)].map(([, app, profile]) => `${app} ${profile}`), ["app desktop", "hub desktop", "app mobile", "hub mobile"]);
  assert.match(lighthouse, /run: bun run browser lighthouse --app \$\{\{ matrix\.app \}\} --profile \$\{\{ matrix\.profile \}\} \$\{CPU_SLOWDOWN:\+--cpu-slowdown "\$CPU_SLOWDOWN"\}\n/);
  // The slowdown reaches the shell through the environment, never as an expression in the script.
  assert.match(lighthouse, /CPU_SLOWDOWN: \$\{\{ matrix\.profile == 'mobile' && inputs\.cpu_slowdown_multiplier \|\| '' \}\}/);
  assert.doesNotMatch(lighthouse, /run:[^\n]*\$\{\{\s*inputs\./);
  assert.match(lighthouse, /if: always\(\)\n\s+run: node --test scripts\/quality\/lighthouse-report\.test\.mjs\n/);
  assert.match(lighthouse, /if: always\(\)\n\s+run: node scripts\/quality\/lighthouse-report\.mjs --app \$\{\{ matrix\.app \}\} --profile \$\{\{ matrix\.profile \}\} --summary "\$GITHUB_STEP_SUMMARY"\n/);
  // Both mobile configs extend one pinned profile and name their routes' presentation outright:
  // on localhost a phone's user agent would otherwise open the App where the Website was meant.
  const mobile = (app) => JSON.parse(read(`packages/${app}/.lighthouserc.mobile.json`)).ci;
  for (const app of ["app", "hub"]) assert.equal(mobile(app).extends, "../../scripts/data/lighthouse-mobile-profile.json");
  assert.deepEqual(mobile("app").collect.url.map((url) => new URL(url).search), ["?presentation=website", "?presentation=pwa"]);
  assert.deepEqual(mobile("hub").collect.url, ["http://localhost:4173/"]);
  const profile = JSON.parse(read("scripts/data/lighthouse-mobile-profile.json")).ci.collect;
  assert.equal(profile.numberOfRuns, 3);
  assert.deepEqual([profile.settings.formFactor, profile.settings.throttlingMethod, profile.settings.throttling.cpuSlowdownMultiplier], ["mobile", "simulate", 4]);
  // The report finds a route's line by app and requested path, so every mobile URL needs one,
  // measured on the profile the configs run.
  const baseline = JSON.parse(read("scripts/data/lighthouse-mobile-baseline.json"));
  const routes = ["app", "hub"].flatMap((app) => mobile(app).collect.url.map((url) => `${app} ${new URL(url).pathname}${new URL(url).search}`));
  assert.deepEqual(Object.keys(baseline.routes).sort(), routes.sort());
  const { throttling } = profile.settings;
  assert.deepEqual(baseline.settings, { formFactor: profile.settings.formFactor, throttlingMethod: profile.settings.throttlingMethod, cpuSlowdownMultiplier: throttling.cpuSlowdownMultiplier, rttMs: throttling.rttMs, throughputKbps: throttling.throughputKbps });

  // Advisory: the report goes to the summary, its own tests run first, and the only credential is the default token.
  const health = read(".github/workflows/test-infra-health-weekly.yml");
  assert.match(health, /run: node --test scripts\/quality\/test-infra-health\.test\.mjs\n/);
  assert.match(health, /GITHUB_TOKEN: \$\{\{ github\.token \}\}\n\s+run: node scripts\/quality\/test-infra-health\.mjs --summary "\$GITHUB_STEP_SUMMARY"\n/);
  assert.doesNotMatch(health, /secrets\.|continue-on-error|: write/);
  // Suite counts, baselines and merged pull request diffs come from history.
  assert.match(health, /fetch-depth: 0\n\s+persist-credentials: false\n/);
});

test("App and Hub builds hold their bundle budget in Lint And Build", () => {
  for (const app of ["app", "hub"]) {
    const source = read(`.github/workflows/${app}.yml`);
    const job = source.slice(source.indexOf("  lint-build:"), source.indexOf("\n  sourcemaps:"));
    const build = job.indexOf(`- name: Build ${app}`);
    const check = job.indexOf(`run: node scripts/quality/check-bundle-budget.mjs --app ${app}\n`);
    assert.ok(build >= 0 && check > build, `${app}.yml checks the budget after its build`);
    assert.match(job, /run: node --test scripts\/quality\/check-bundle-budget\.test\.mjs/);
    for (const path of ["scripts/quality/check-bundle-budget.mjs", "scripts/data/bundle-budget.json"]) {
      assert.equal(source.split(`- "${path}"`).length - 1, 2, `${app}.yml reruns on ${path} for pushes and pull requests`);
    }
  }
});

test("contract PRs reuse only an exact-input production tree; pushes, releases and the nightly rebuild it", () => {
  const source = read(".github/workflows/contracts.yml");
  const unit = source.slice(source.indexOf("  unit:"), source.indexOf("  lint-build:"));
  const releaseCache = unit.slice(unit.indexOf("id: release-build"), unit.indexOf("- name:", unit.indexOf("id: release-build")));
  assert.ok(releaseCache.length > 0, "the unit job caches the production tree in its own step");
  assert.match(releaseCache, /packages\/contracts\/\.generated\/foundry\/out\/production/);
  assert.match(releaseCache, /packages\/contracts\/\.generated\/foundry\/cache\/production/);
  assert.match(releaseCache, /packages\/contracts\/\.generated\/foundry\/out\/karma-release/);
  assert.match(unit, /fetch-depth:\s*0/, "the production rebuild can read the reviewed compiler source set");
  // An exact key over every build input, and no partial restore: a miss rebuilds from scratch.
  assert.doesNotMatch(releaseCache, /restore-keys/);
  for (const input of [
    "packages/contracts/foundry.toml",
    "packages/contracts/foundry.lock",
    "packages/contracts/remappings.txt",
    "packages/contracts/src/**",
    "packages/contracts/test/**",
    "packages/contracts/script/**/*.sol",
    "packages/contracts/lib/**",
    "packages/contracts/config/commitment-pooling-release.json",
    "packages/contracts/config/karma-gap-module-pin.json",
    "packages/contracts/script/utils/karma-release-artifact.ts",
    "packages/contracts/script/utils/run-release-gas-gate.ts",
    "bun.lock",
  ]) {
    assert.ok(releaseCache.includes(`'${input}'`), `the production cache key must hash ${input}`);
  }
  assert.match(releaseCache, /forge-v1\.7\.1/);
  // The general Foundry cache holds only the test profile, so it cannot restore a production tree.
  const general = unit.slice(unit.indexOf("name: Cache Foundry build"), unit.indexOf("id: release-build"));
  assert.match(general, /\.generated\/foundry\/out\/test/);
  assert.doesNotMatch(general, /\.generated\/foundry\/out\n|foundry\/out\/production|foundry\/out$/m);
  // Only a pull request into develop with an exact hit reuses the tree.
  assert.match(
    unit,
    /GG_RELEASE_GAS_GATE_BUILD: \$\{\{ github\.event_name == 'pull_request' && github\.base_ref == 'develop' && steps\.release-build\.outputs\.cache-hit == 'true' && 'cached' \|\| 'fresh' \}\}/,
  );

  const nightly = read(".github/workflows/contracts-nightly.yml");
  assert.match(nightly, /run: bun run test --suite release-gas\n/);
  assert.match(nightly, /fetch-depth:\s*0/, "the nightly rebuild can read the reviewed compiler source set");
  assert.doesNotMatch(nightly, /GG_RELEASE_GAS_GATE_BUILD/);
});

test("contracts realism remains equivalent without unrelated tool setup", () => {
  const source = read(".github/workflows/contracts.yml");
  const realism = source.slice(
    source.indexOf("  realism-audit:"),
    source.indexOf("  fork-readiness-core:"),
  );

  assert.doesNotMatch(
    realism,
    /Install Foundry|setup-bun|bun install|submodules:\s*recursive/,
  );
  assert.equal(realism.match(/node-version:\s*["']([^"']+)["']/)?.[1], toolchain.node);
  assert.match(realism, /bash scripts\/contracts\/validate-test-realism-tooling\.sh/);
  assert.match(realism, /bash scripts\/contracts\/check-test-realism\.sh/);
});

test("repository formatting runs once, early in the broad guardrail", () => {
  for (const file of ["hub.yml", "agent.yml", "app.yml", "shared.yml"]) {
    assert.doesNotMatch(
      read(`.github/workflows/${file}`),
      /bun run format --check/,
      `${file} must not duplicate repository formatting`,
    );
  }

  const guardrails = read(".github/workflows/supply-chain-guardrails.yml");
  const formatIndex = guardrails.indexOf("name: Check repository formatting");
  const guidanceIndex = guardrails.indexOf("name: Check Codex guidance parity");
  assert.ok(formatIndex >= 0 && formatIndex < guidanceIndex);
  assert.match(
    guardrails.slice(formatIndex, guardrails.indexOf("\n      - name:", formatIndex)),
    /bun run format --check/,
  );
});

test("contract fork CI selects the same shards through the argument-based runner", () => {
  const source = read(".github/workflows/contracts.yml");
  const core = source.slice(source.indexOf("  fork-readiness-core:"), source.indexOf("  fork-readiness-arbitrum:"));
  assert.deepEqual([...core.matchAll(/- shard: ([\w-]+)/g)].map((match) => match[1]), [
    "sepolia", "ethereum", "garden-account-release", "garden-roles", "gnosis-vouchers",
  ]);
  assert.match(core, /working-directory: packages\/contracts\s+run: bun run test:shard run \$\{\{ matrix\.shard \}\}/);
  const sequential = source.slice(source.indexOf("  fork-readiness-arbitrum:"));
  assert.deepEqual([...sequential.matchAll(/bun run test:shard run ([\w-]+)/g)].map((match) => match[1]), [
    "arbitrum", "gardens", "octant", "settlement-lane",
  ]);
  assert.doesNotMatch(source, /test:fork:[\w:-]+/);
});

// Three tests run the fixture in sequence inside the push gate's 180s budget. A hang in one
// chain is systemic, so the rest skip instead of each waiting out their own cap.
let aggregateFixtureHung = false;

function aggregateFixture(command, failingPackage) {
  assert.equal(aggregateFixtureHung, false, "an earlier aggregate chain hung; skipping this one");
  const fixture = mkdtempSync(join(tmpdir(), "gg-aggregate-selection-"));
  const log = join(fixture, "calls");
  const rootScripts = JSON.parse(read("package.json")).scripts;
  writeFileSync(log, "");
  for (const relative of ["scripts/dev/test.js", "scripts/lib/command-runner.mjs"]) {
    mkdirSync(join(fixture, relative, ".."), { recursive: true });
    writeFileSync(join(fixture, relative), read(relative));
  }
  mkdirSync(join(fixture, "bin"));
  writeFileSync(join(fixture, "bin/bun"), `#!/bin/sh
if [ "$1" = "--bun" ] && [ "$2" = "x" ] && [ "$3" = "vitest" ]; then
  echo tools >> "$CALL_LOG"
else
  PATH="$AGGREGATE_PATH" exec bun "$@"
fi
`, { mode: 0o755 });
  writeFileSync(join(fixture, "package.json"), JSON.stringify({
    private: true,
    type: "module",
    workspaces: ["packages/*", "docs"],
    scripts: { test: rootScripts.test, build: rootScripts.build, "test:agent-tools": 'echo tools >> "$CALL_LOG"' },
  }));
  for (const name of ["contracts", "shared", "indexer", "app", "hub", "agent", "docs"]) {
    const directory = join(fixture, name === "docs" ? "docs" : `packages/${name}`);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "package.json"), JSON.stringify({
      name: `@green-goods/${name}`,
      scripts: Object.fromEntries(["test", "build"].map((script) => [script,
        `echo ${name} >> "$CALL_LOG"${failingPackage === name ? " && exit 23" : ""}`,
      ])),
    }));
  }
  try {
    if (command === "test") assert.equal(rootScripts.test, "node scripts/dev/test.js");
    const result = spawnSync(command === "test" ? "node" : "bun", command === "test" ? ["scripts/dev/test.js"] : ["--no-env-file", "run", command], {
      // The chain spawns five to seven `bun run` processes; under the load of several push gates
      // at once each spawn slows and a 10s cap failed runs whose diffs never touched this file.
      // The tests check order, not speed, so the cap only has to catch a hang, and three caps
      // in a row still fit the 180s push budget.
      cwd: fixture, encoding: "utf8", timeout: 45_000,
      env: { ...process.env, CALL_LOG: log, AGGREGATE_PATH: process.env.PATH, PATH: `${join(fixture, "bin")}:${process.env.PATH}` },
    });
    if (result.error?.code === "ETIMEDOUT" || result.signal === "SIGTERM") aggregateFixtureHung = true;
    return { ...result, calls: readFileSync(log, "utf8").trim().split("\n") };
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
}

test("root aggregate build retains dependency order without package forwarding aliases", () => {
  const result = aggregateFixture("build");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.calls, ["contracts", "shared", "indexer", "app", "hub"]);
});

test("root aggregate tests retain every package and parallel-stage boundaries", () => {
  const result = aggregateFixture("test");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.calls.slice(0, 2), ["tools", "contracts"]);
  assert.deepEqual(result.calls.slice(2, 4).sort(), ["docs", "shared"]);
  assert.equal(result.calls[4], "indexer");
  assert.deepEqual(result.calls.slice(5).sort(), ["agent", "app", "hub"]);
});

test("root aggregate tests stop before downstream stages when a parallel member fails", () => {
  const result = aggregateFixture("test", "shared");
  assert.notEqual(result.status, 0);
  assert.ok(result.calls.includes("shared"), `${result.stderr}\n${JSON.stringify(result.calls)}`);
  for (const downstream of ["indexer", "app", "hub", "agent"]) {
    assert.ok(!result.calls.includes(downstream), `${downstream} must not run after a failing stage`);
  }
});
