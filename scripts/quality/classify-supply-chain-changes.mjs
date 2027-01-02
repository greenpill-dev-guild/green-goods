#!/usr/bin/env node

import { appendFileSync, existsSync, readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const guidanceExact = new Set([
  "AGENTS.md",
  "CLAUDE.md",
  "ONBOARDING.md",
  "scripts/quality/check-codex-docs.js",
  // check-codex-docs reads markers in the pattern checker, so editing it reaches that job too.
  "scripts/quality/check-react-patterns.js",
  // Catalog and ledger edits must reach the guidance job: it is where the
  // cross-revision Test ID guard (check:qa-id-ledger) runs.
  "scripts/data/qa-test-catalog.json",
  "scripts/data/qa-test-id-ledger.json",
]);
const guidancePrefixes = [
  ".agents/",
  "packages/qa/",
  "scripts/agents/",
  ".codex/",
  ".claude/",
  ".plans/",
  "scripts/harness/",
  "scripts/quality/check-guidance-links",
  "scripts/quality/check-skill-behavior-contracts",
  "scripts/quality/check-immutable-plan-reports",
  "scripts/quality/check-qa-id-ledger",
];

const supplyExact = new Set([
  "package.json",
  "bun.lock",
  "bun.lockb",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bunfig.toml",
  ".npmrc",
  "pnpm-workspace.yaml",
  ".yarnrc.yml",
  ".mise.toml",
]);

// Every file the parity job's suites read or import, so a change to one runs them. The parity
// suite's tests guard this list against what it reads.
const parityExact = new Set([
  ".mise.toml",
  ".github/actions/setup-js/action.yml",
  ".husky/pre-commit",
  ".husky/pre-push",
  ".claude/settings.json",
  ".claude/scripts/task-completion-gate.sh",
  "package.json",
  "docs/package.json",
  // Every Playwright project needs a caller: the parity suite reads the config and the E2E runner.
  "playwright.config.ts",
  "scripts/dev/test-e2e.js",
  "scripts/data/validation-policy.json",
  "scripts/dev/ci-local.js",
  "scripts/dev/ci-local.test.mjs",
  "scripts/dev/package-commands.mjs",
  "scripts/lib/dev-shared.js",
  "scripts/quality/check-test-quality.sh",
  "scripts/quality/classify-supply-chain-changes.mjs",
  "scripts/quality/select-validation.mjs",
  "scripts/quality/select-validation.test.mjs",
  "scripts/quality/summarize-test-churn.mjs",
  "scripts/quality/summarize-test-churn.test.mjs",
  "scripts/quality/test-infra-health.mjs",
  "scripts/quality/test-infra-health.test.mjs",
  "scripts/quality/lighthouse-report.mjs",
  "scripts/quality/lighthouse-report.test.mjs",
  "scripts/quality/workflow-performance-parity.test.mjs",
  // The Lighthouse Weekly shape the parity suite locks.
  "packages/hub/.lighthouserc.mobile.json",
  "packages/app/.lighthouserc.mobile.json",
  "scripts/data/lighthouse-mobile-baseline.json",
  "scripts/data/lighthouse-mobile-profile.json",
  // The package configurations whose shapes the parity suite locks.
  "packages/hub/package.json",
  "packages/hub/tsconfig.json",
  "packages/hub/vitest.config.ts",
  "packages/agent/Dockerfile",
  "packages/agent/vitest.config.ts",
  "packages/app/package.json",
  "packages/app/tsconfig.json",
  "packages/app/vitest.config.ts",
  "packages/indexer/.c8rc.json",
  "packages/indexer/Dockerfile",
  "packages/shared/package.json",
  "packages/shared/vitest.config.ts",
  // The parity suite holds the tests for these test-quality inputs.
  "scripts/lib/vitest-shared-graph.mjs",
  "scripts/quality/check-shared-graph-tests.mjs",
  "scripts/quality/check-small-test-files.mjs",
  "scripts/quality/check-test-query-setup.mjs",
  "scripts/quality/check-cn-mocks.mjs",
  "scripts/quality/check-temporary-tests.mjs",
  "scripts/quality/check-test-utils-barrel.mjs",
]);

function startsWithAny(path, prefixes) {
  return prefixes.some((prefix) => path.startsWith(prefix));
}

export function classifySupplyChainChanges(paths, { workflowDispatch = false } = {}) {
  const normalized = [...new Set(paths.filter(Boolean).map((path) => path.replaceAll("\\", "/")))];
  if (workflowDispatch) {
    return { format: true, guidance: true, supply: true, parity: true, deadcode: true };
  }

  return {
    // The workflow's outer path filter already limits this to repository text/config changes.
    // Keeping format true guarantees a successful non-skipped job for every triggered run.
    format: true,
    guidance: normalized.some(
      (path) => guidanceExact.has(path) || startsWithAny(path, guidancePrefixes),
    ),
    supply: normalized.some(
      (path) =>
        supplyExact.has(path) ||
        path.endsWith("/package.json") ||
        path.startsWith(".github/actions/") ||
        path.startsWith(".github/workflows/"),
    ),
    parity: normalized.some(
      (path) => parityExact.has(path) || path.startsWith(".github/workflows/"),
    ),
    // Knip reads far more than code: workflows, hooks, MCP and tool configs, .gitignore. A finding
    // that lands unchecked blocks the next pull request that runs it, so it runs on every run.
    deadcode: true,
  };
}

function parseArguments(argv) {
  const options = { workflowDispatch: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--workflow-dispatch") options.workflowDispatch = true;
    else if (arg === "--changed-file") options.changedFile = argv[++index];
    else if (arg === "--github-output") options.githubOutput = argv[++index];
    else throw new Error(`Unknown classifier argument: ${arg}`);
  }
  if (!options.changedFile && !options.workflowDispatch) {
    throw new Error("Supply Chain classifier requires --changed-file or --workflow-dispatch");
  }
  return options;
}

function main() {
  const options = parseArguments(process.argv.slice(2));
  const paths = options.changedFile
    ? readFileSync(resolve(options.changedFile), "utf8").split(/\r?\n/).filter(Boolean)
    : [];
  const result = classifySupplyChainChanges(paths, options);
  const output = `${Object.entries(result)
    .map(([name, value]) => `${name}=${value}`)
    .join("\n")}\n`;
  if (options.githubOutput) appendFileSync(resolve(options.githubOutput), output);
  else process.stdout.write(output);
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main();
