#!/usr/bin/env node
// Holds the Client's and Admin's total shipped JavaScript and CSS to a measured budget. The Client
// and Admin `Lint And Build` jobs run it on the build they just made; it fails when any total grows
// past its budget by more than the margin. It measures whole-app totals only: the Client's
// check:pwa-precache owns the per-entry, per-route and offline-shell ceilings and the modules each
// startup path may load. Record a new measurement with `--write`, in the change that explains it.
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const BUDGET_PATH = "scripts/data/bundle-budget.json";
export const APPS = ["client", "admin"];
export const METRICS = ["jsBytes", "jsGzipBytes", "cssBytes", "cssGzipBytes"];
const USAGE =
  "Usage: node scripts/quality/check-bundle-budget.mjs --app client|admin [--dist <dir>] [--budget <path>] [--write]";

export function parseArgs(argv) {
  const options = { budget: BUDGET_PATH, write: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--write") {
      options.write = true;
      continue;
    }
    const key = { "--app": "app", "--dist": "dist", "--budget": "budget" }[arg];
    const value = argv[index + 1];
    if (!key) throw new Error(`Unknown argument: ${arg}\n${USAGE}`);
    if (!value || value.startsWith("--")) throw new Error(`${arg} needs a value\n${USAGE}`);
    options[key] = value;
    index += 1;
  }
  if (!APPS.includes(options.app)) throw new Error(`--app must be one of ${APPS.join(", ")}\n${USAGE}`);
  options.dist ??= `packages/${options.app}/dist`;
  return options;
}

function filesUnder(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    return entry.isDirectory() ? filesUnder(full) : [full];
  });
}

/** Raw and gzip bytes of every .js, .mjs and .css file the build emitted. */
export function measureDist(distDirectory) {
  if (!existsSync(distDirectory) || !statSync(distDirectory).isDirectory()) {
    throw new Error(`No build output at ${distDirectory}; run the app's build first.`);
  }
  const totals = Object.fromEntries(METRICS.map((metric) => [metric, 0]));
  let files = 0;
  for (const file of filesUnder(distDirectory)) {
    const kind = /\.m?js$/.test(file) ? "js" : file.endsWith(".css") ? "css" : null;
    if (!kind) continue;
    const bytes = readFileSync(file);
    totals[`${kind}Bytes`] += bytes.length;
    totals[`${kind}GzipBytes`] += gzipSync(bytes, { level: 9 }).length;
    files += 1;
  }
  if (files === 0) throw new Error(`${distDirectory} holds no JavaScript or CSS; is it a build output?`);
  return totals;
}

/** Each metric with its budget, its limit, and whether it passed. */
export function compareToBudget(measured, budget, margin) {
  return METRICS.map((metric) => {
    const allowed = budget[metric];
    if (!Number.isFinite(allowed) || allowed <= 0) {
      return { metric, measured: measured[metric], budget: allowed, limit: null, over: true, missing: true };
    }
    const limit = Math.floor(allowed * (1 + margin));
    return {
      metric,
      measured: measured[metric],
      budget: allowed,
      limit,
      over: measured[metric] > limit,
      // Far enough under that the budget should come down, so a later regression cannot use the room.
      roomy: measured[metric] < allowed * (1 - margin),
    };
  });
}

function kib(bytes) {
  return Number.isFinite(bytes) ? `${(bytes / 1024).toFixed(1)} KiB` : "none";
}

export function renderSummary(app, rows, margin) {
  const lines = [
    `## ${app === "client" ? "Client" : "Admin"} bundle budget`,
    "",
    `Fails when a total grows more than ${Math.round(margin * 100)}% past its budget in \`${BUDGET_PATH}\`.`,
    "",
    "| Total | Measured | Budget | Limit | Result |",
    "| --- | ---: | ---: | ---: | --- |",
  ];
  for (const row of rows) {
    const result = row.missing ? "no budget" : row.over ? "over" : row.roomy ? "under, lower the budget" : "ok";
    lines.push(`| ${row.metric} | ${kib(row.measured)} | ${kib(row.budget)} | ${kib(row.limit)} | ${result} |`);
  }
  return `${lines.join("\n")}\n\n`;
}

export function run(argv, { root = repoRoot, env = process.env, log = console.log, error = console.error } = {}) {
  let options;
  let measured;
  let budgetFile;
  try {
    options = parseArgs(argv);
    measured = measureDist(path.resolve(root, options.dist));
    budgetFile = JSON.parse(readFileSync(path.resolve(root, options.budget), "utf8"));
  } catch (problem) {
    error(problem instanceof Error ? problem.message : String(problem));
    return 2;
  }

  if (options.write) {
    budgetFile.apps = { ...budgetFile.apps, [options.app]: measured };
    writeFileSync(path.resolve(root, options.budget), `${JSON.stringify(budgetFile, null, 2)}\n`);
    log(`Recorded the ${options.app} totals in ${options.budget}.`);
    return 0;
  }

  const margin = budgetFile.margin;
  if (!Number.isFinite(margin) || margin < 0) {
    error(`${options.budget} needs a non-negative margin.`);
    return 2;
  }
  const rows = compareToBudget(measured, budgetFile.apps?.[options.app] ?? {}, margin);
  const summary = renderSummary(options.app, rows, margin);
  log(summary);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, summary);

  const failing = rows.filter((row) => row.over);
  if (failing.length > 0) {
    error(
      `${options.app} bundle budget exceeded: ${failing.map((row) => row.metric).join(", ")}. ` +
        `Shrink the bundle, or record the growth with \`node scripts/quality/check-bundle-budget.mjs --app ${options.app} --write\` and say why in the change.`,
    );
    return 1;
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Bun compresses differently, so the budget is measured with Node's zlib only.
  if (process.versions.bun) {
    console.error("Run the bundle budget with node, not bun: Bun's gzip sizes differ from Node's.");
    process.exit(2);
  }
  process.exitCode = run(process.argv.slice(2));
}
