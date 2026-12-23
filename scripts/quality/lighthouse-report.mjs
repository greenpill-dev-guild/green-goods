#!/usr/bin/env node

// Cold-load report for one Lighthouse Weekly job, written as Markdown for the job summary.
// It keeps every run with the commit, browser, CPU and network settings it ran under, and gives
// each route's median and range for Largest Contentful Paint, total blocking time and layout
// shift beside the measured baseline. A median past its warning line, or a run with no LCP
// sample, prints a GitHub warning; the exit code stays 0, because the lane is advisory.
//
//   node scripts/quality/lighthouse-report.mjs --app client --profile mobile [--summary <file>]
//   node scripts/quality/lighthouse-report.mjs baseline <cold-runs.json>... [--out <file>]
//
// `baseline` turns the run records of repeated measurements into the baseline and its warning
// lines. tests/README.md says how to rerun the comparison.

import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { isDirectRun } from "../lib/command-runner.mjs";

const ROOT = resolve(import.meta.dirname, "../..");
export const BASELINE_FILES = { mobile: "scripts/data/lighthouse-mobile-baseline.json" };

export const METRICS = [
  { key: "lcp", audit: "largest-contentful-paint", name: "Largest Contentful Paint", unit: "ms", floor: 250 },
  { key: "tbt", audit: "total-blocking-time", name: "Total blocking time", unit: "ms", floor: 100 },
  { key: "cls", audit: "cumulative-layout-shift", name: "Layout shift", unit: "", floor: 0.02 },
];
// A week is judged on each route's median of three runs, so its warning line comes from the
// medians of the baseline's dispatches: it sits above the slowest of them by this share, or by the
// metric's floor when that is larger (a near-zero TBT or CLS would otherwise warn on noise).
export const WARN_MARGIN = 0.2;
const CATEGORIES = ["performance", "accessibility", "best-practices", "seo"];
// Settings a run must share with the baseline before its numbers compare like for like.
const SETTINGS = ["formFactor", "throttlingMethod", "cpuSlowdownMultiplier", "rttMs", "throughputKbps"];

const LABELS = {
  "client /": "Website",
  "client /?presentation=website": "Website",
  "client /login": "Legacy login link",
  "client /home/login?presentation=pwa": "App, signed out",
  "admin /": "Hub, signed out",
};

const routeOf = (url) => {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
};
const browserOf = (userAgent = "") => userAgent.match(/(?:HeadlessChrome|Chrome)\/([\d.]+)/)?.[1] ?? "unknown";

/** One run record from a Lighthouse result: what it measured and everything it ran under. */
export function runFromLhr(lhr, { app, commit }) {
  const settings = lhr.configSettings ?? {};
  const throttling = settings.throttling ?? {};
  const numeric = (audit) => {
    const value = lhr.audits?.[audit]?.numericValue;
    return typeof value === "number" && Number.isFinite(value) ? value : null;
  };
  return {
    app,
    route: routeOf(lhr.requestedUrl),
    finalRoute: routeOf(lhr.finalDisplayedUrl ?? lhr.finalUrl ?? lhr.requestedUrl),
    fetchTime: lhr.fetchTime,
    commit,
    lighthouse: lhr.lighthouseVersion,
    browser: browserOf(lhr.environment?.hostUserAgent),
    benchmarkIndex: lhr.environment?.benchmarkIndex ?? null,
    formFactor: settings.formFactor,
    throttlingMethod: settings.throttlingMethod,
    cpuSlowdownMultiplier: throttling.cpuSlowdownMultiplier,
    rttMs: throttling.rttMs,
    throughputKbps: throttling.throughputKbps,
    ...Object.fromEntries(METRICS.map(({ key, audit }) => [key, numeric(audit)])),
    scores: Object.fromEntries(CATEGORIES.map((id) => [id, lhr.categories?.[id]?.score ?? null])),
    runWarnings: lhr.runWarnings ?? [],
  };
}

export function median(values) {
  const sorted = values.filter((value) => typeof value === "number").sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function stats(values) {
  const present = values.filter((value) => typeof value === "number");
  return {
    median: median(present),
    min: present.length ? Math.min(...present) : null,
    max: present.length ? Math.max(...present) : null,
    missing: values.length - present.length,
  };
}

export const routeKey = (run) => `${run.app} ${run.route}`;

function groupRuns(runs) {
  const groups = new Map();
  for (const run of runs) {
    if (!groups.has(routeKey(run))) groups.set(routeKey(run), []);
    groups.get(routeKey(run)).push(run);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b));
}

const roundUp = (value, unit) => (unit === "ms" ? Math.ceil(value / 10) * 10 : Math.ceil(value * 1000) / 1000);
const roundTo = (value, unit) => (unit === "ms" ? Math.round(value) : Math.round(value * 10000) / 10000);

/**
 * The baseline from repeated measurements: one record per dispatch and app. Per route, each
 * metric's median and range over every run, the slowest dispatch median, and the warning line.
 */
export function buildBaseline(records, { profile }) {
  const runs = records.flatMap((record) => record.runs);
  if (runs.length === 0) throw new Error("No runs to build a baseline from");
  const routes = {};
  for (const [key, group] of groupRuns(runs)) {
    const dispatches = records.map((record) => record.runs.filter((run) => routeKey(run) === key)).filter((list) => list.length);
    routes[key] = { label: LABELS[key] ?? key, runs: group.length, dispatches: dispatches.length };
    for (const { key: metric, unit, floor } of METRICS) {
      const { median: middle, min, max, missing } = stats(group.map((run) => run[metric]));
      if (missing) throw new Error(`${key}: ${missing} run(s) recorded no ${metric}; measure again before setting a baseline`);
      const slowestMedian = Math.max(...dispatches.map((list) => median(list.map((run) => run[metric]))));
      const warnAbove = roundUp(Math.max(slowestMedian * (1 + WARN_MARGIN), slowestMedian + floor), unit);
      const [roundedMedian, roundedMin, roundedMax, roundedSlowest] = [middle, min, max, slowestMedian].map((value) => roundTo(value, unit));
      routes[key][metric] = { median: roundedMedian, min: roundedMin, max: roundedMax, slowestMedian: roundedSlowest, warnAbove };
    }
  }
  const settings = Object.fromEntries(SETTINGS.map((name) => [name, runs[0][name]]));
  const mixed = SETTINGS.filter((name) => runs.some((run) => run[name] !== settings[name]));
  if (mixed.length) throw new Error(`The runs differ in ${mixed.join(", ")}; a baseline needs one profile`);
  const unique = (values) => [...new Set(values)].sort();
  return {
    profile,
    rule: `A route warns when its median passes the slowest dispatch median in the baseline by ${WARN_MARGIN * 100}% or by the metric's floor (${METRICS.map(({ key, floor, unit }) => `${key} ${floor}${unit ? ` ${unit}` : ""}`).join(", ")}), whichever is larger.`,
    measured: {
      runs: runs.length,
      commits: unique(runs.map((run) => run.commit)),
      from: unique(runs.map((run) => run.fetchTime))[0],
      to: unique(runs.map((run) => run.fetchTime)).at(-1),
      browsers: unique(runs.map((run) => run.browser)),
      lighthouse: unique(runs.map((run) => run.lighthouse)),
      benchmarkIndex: stats(runs.map((run) => run.benchmarkIndex)),
    },
    settings,
    routes,
  };
}

/**
 * Each route's median and range beside the baseline, and the warnings that comparison raises.
 * `app` names the job's app, so a baseline route of that app with no runs this week warns too.
 */
export function compareRuns(runs, baseline, { app = runs[0]?.app } = {}) {
  const settingsDiffer = baseline
    ? SETTINGS.filter((name) => runs.some((run) => run[name] !== baseline.settings[name]))
    : [];
  // A Lighthouse or Chrome upgrade can shift every number, so it is named beside any warning.
  const toolsDiffer = baseline
    ? [["lighthouse", baseline.measured.lighthouse], ["browser", baseline.measured.browsers]].filter(([name, known]) =>
        runs.some((run) => !known.includes(run[name])),
      )
    : [];
  const rows = [];
  const warnings = [];
  const groups = groupRuns(runs);
  if (baseline) {
    const present = new Set(groups.map(([key]) => key));
    for (const key of Object.keys(baseline.routes).filter((route) => route.startsWith(`${app} `) && !present.has(route))) {
      warnings.push(`${baseline.routes[key].label}: the baseline route \`${key}\` recorded no runs.`);
    }
  }
  for (const [key, group] of groups) {
    const label = LABELS[key] ?? key;
    const expected = baseline?.routes[key];
    if (baseline && !expected) warnings.push(`${label}: \`${key}\` has no baseline line; build the baseline again.`);
    const expectedRuns = expected ? Math.round(expected.runs / expected.dispatches) : null;
    if (expectedRuns && group.length < expectedRuns) warnings.push(`${label}: ${group.length} of ${expectedRuns} runs recorded.`);
    for (const { key: metric, name, unit } of METRICS) {
      const spread = stats(group.map((run) => run[metric]));
      const line = expected?.[metric];
      let result = line ? "ok" : "no baseline";
      if (spread.missing) {
        result = "missing";
        warnings.push(`${label}: ${spread.missing} of ${group.length} runs recorded no ${name}.`);
      }
      // The samples that did arrive still meet the line.
      if (line && spread.median !== null && spread.median > line.warnAbove) {
        result = "warn";
        warnings.push(`${label}: ${name} median ${format(spread.median, unit)} is above the ${format(line.warnAbove, unit)} warning line (baseline median ${format(line.median, unit)}).`);
      }
      rows.push({ key, label, metric, name, unit, runs: group.length, ...spread, baseline: line ?? null, result });
    }
  }
  if (settingsDiffer.length && warnings.length) {
    const changed = settingsDiffer.map((name) => `${name} ${[...new Set(runs.map((run) => run[name]))].join("/")} (baseline ${baseline.settings[name]})`);
    warnings.push(`These runs used other settings than the baseline: ${changed.join(", ")}. A controlled slowdown or a changed profile, not a like-for-like regression.`);
  }
  if (toolsDiffer.length && warnings.length) {
    const changed = toolsDiffer.map(([name, known]) => `${name} ${[...new Set(runs.map((run) => run[name]))].join("/")} (baseline ${known.join("/")})`);
    warnings.push(`These runs used another ${toolsDiffer.map(([name]) => name).join(" and ")} than the baseline: ${changed.join(", ")}. An upgrade can shift the numbers; measure again before reading a warning as a regression.`);
  }
  return { rows, warnings, settingsDiffer, toolsDiffer: toolsDiffer.map(([name]) => name) };
}

export function format(value, unit) {
  if (value === null || value === undefined) return "n/a";
  return unit === "ms" ? `${Math.round(value).toLocaleString("en-US")} ms` : value.toFixed(3);
}
const range = (row) => (row.min === null ? "n/a" : `${format(row.min, row.unit)} to ${format(row.max, row.unit)}`);
const cell = (text) => String(text).replaceAll("|", "\\|");

export function renderMarkdown({ title, profile, runs, baseline, comparison }) {
  const lines = [`## ${title}`, ""];
  if (runs.length === 0) return [...lines, "Lighthouse wrote no reports; see the Run Lighthouse step.", ""].join("\n");
  const settings = (name, suffix = "") => [...new Set(runs.map((run) => `${run[name]}${suffix}`))].join(", ");
  lines.push(
    `Cold loads: each run starts a fresh browser profile with an empty cache. Commit \`${settings("commit").slice(0, 12)}\`, Lighthouse ${settings("lighthouse")}, Chrome ${settings("browser")}, ${settings("formFactor")} on ${settings("throttlingMethod")} throttling: CPU slowdown ${settings("cpuSlowdownMultiplier", "x")}, RTT ${settings("rttMs", " ms")}, ${settings("throughputKbps", " Kbps")}.`,
    "",
    baseline
      ? `Baseline: ${baseline.measured.runs} runs on ${baseline.measured.commits.map((commit) => `\`${commit.slice(0, 12)}\``).join(", ")}, ${baseline.measured.from.slice(0, 10)} to ${baseline.measured.to.slice(0, 10)}. ${baseline.rule}`
      : BASELINE_FILES[profile]
        ? `No baseline recorded yet in ${BASELINE_FILES[profile]}; tests/README.md says how to build one.`
        : "No baseline for this profile: its Lighthouse CI assertions warn in the Run Lighthouse step.",
    "",
    "| Route | Metric | Runs | Median | Range | Baseline median | Warn above | Result |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |",
  );
  for (const row of comparison.rows) {
    const baselineCells = row.baseline ? [format(row.baseline.median, row.unit), format(row.baseline.warnAbove, row.unit)] : ["n/a", "n/a"];
    lines.push(`| ${cell(`${row.label} \`${row.key}\``)} | ${row.name} | ${row.runs} | ${format(row.median, row.unit)} | ${range(row)} | ${baselineCells.join(" | ")} | ${row.result} |`);
  }
  const differ = [...comparison.settingsDiffer, ...comparison.toolsDiffer];
  if (differ.length) lines.push("", `These runs differ from the baseline in ${differ.join(", ")}.`);
  lines.push("", "<details><summary>Every run</summary>", "", "| Route | Final route | Fetched | Commit | Chrome | Benchmark index | CPU | LCP | TBT | CLS | Performance | Run warnings |", "| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |");
  for (const run of runs) {
    const score = run.scores.performance === null ? "n/a" : Math.round(run.scores.performance * 100);
    lines.push(`| \`${cell(routeKey(run))}\` | \`${cell(run.finalRoute)}\` | ${run.fetchTime} | \`${run.commit.slice(0, 12)}\` | ${run.browser} | ${run.benchmarkIndex ?? "n/a"} | ${run.cpuSlowdownMultiplier}x | ${format(run.lcp, "ms")} | ${format(run.tbt, "ms")} | ${format(run.cls, "")} | ${score} | ${cell(run.runWarnings.join(" ") || "none")} |`);
  }
  // The mobile profile collects the performance category only.
  const categories = CATEGORIES.filter((id) => runs.some((run) => run.scores[id] !== null));
  lines.push("", "</details>", "", "| Route | Runs | " + categories.join(" | ") + " |", "| --- | ---: | " + categories.map(() => "---:").join(" | ") + " |");
  for (const [key, group] of groupRuns(runs)) {
    const scores = categories.map((id) => {
      const value = median(group.map((run) => run.scores[id]));
      return value === null ? "n/a" : Math.round(value * 100);
    });
    lines.push(`| \`${cell(key)}\` | ${group.length} | ${scores.join(" | ")} |`);
  }
  return [...lines, ""].join("\n");
}

function readRuns(dir, { app, commit }) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => /^lhr-.*\.json$/.test(file))
    .map((file) => runFromLhr(JSON.parse(readFileSync(join(dir, file), "utf8")), { app, commit }))
    .sort((a, b) => routeKey(a).localeCompare(routeKey(b)) || a.fetchTime.localeCompare(b.fetchTime));
}

function currentCommit() {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

function parseArgs(argv) {
  const options = { files: [] };
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    if (["--app", "--profile", "--summary", "--out", "--dir"].includes(token)) {
      const value = argv[++index];
      if (!value || value.startsWith("--")) throw new Error(`${token} requires a value`);
      options[token.slice(2)] = value;
    } else if (token.startsWith("--")) throw new Error(`Unknown argument: ${token}`);
    else options.files.push(token);
  }
  return options;
}

// The runner splits a command's properties at commas and colons, and its message at line breaks.
const escapeData = (text) => text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
const escapeProperty = (text) => escapeData(text).replaceAll(":", "%3A").replaceAll(",", "%2C");
export const warningCommand = (title, message) => `::warning title=${escapeProperty(title)}::${escapeData(message)}`;

export function main(argv = process.argv.slice(2), { log = console.log } = {}) {
  if (argv[0] === "baseline") {
    const options = parseArgs(argv.slice(1));
    if (options.files.length === 0) throw new Error("baseline needs one or more cold-runs.json files");
    const records = options.files.map((file) => JSON.parse(readFileSync(resolve(file), "utf8")));
    const profiles = [...new Set(records.map((record) => record.profile))];
    if (profiles.length !== 1) throw new Error(`The records mix profiles: ${profiles.join(", ")}`);
    const baseline = `${JSON.stringify(buildBaseline(records, { profile: profiles[0] }), null, 2)}\n`;
    if (options.out) writeFileSync(resolve(options.out), baseline);
    else log(baseline.trimEnd());
    return 0;
  }
  const options = parseArgs(argv);
  if (!["client", "admin"].includes(options.app)) throw new Error("--app must be client or admin");
  if (!["desktop", "mobile"].includes(options.profile)) throw new Error("--profile must be desktop or mobile");
  if (options.files.length) throw new Error(`Unexpected argument: ${options.files[0]}`);
  const dir = resolve(options.dir ?? join(ROOT, `packages/${options.app}/.lighthouseci`));
  const runs = readRuns(dir, { app: options.app, commit: currentCommit() });
  const baselineFile = BASELINE_FILES[options.profile];
  const baselinePath = baselineFile && join(ROOT, baselineFile);
  const baseline = baselinePath && existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, "utf8")) : null;
  const comparison = compareRuns(runs, baseline, { app: options.app });
  const title = `Lighthouse ${options.app === "client" ? "Client" : "Admin"}, ${options.profile}`;
  const markdown = renderMarkdown({ title, profile: options.profile, runs, baseline, comparison });
  if (runs.length) writeFileSync(join(dir, "cold-runs.json"), `${JSON.stringify({ app: options.app, profile: options.profile, runs }, null, 2)}\n`);
  if (options.summary) appendFileSync(options.summary, markdown);
  else log(markdown);
  // Workflow commands go to stdout, where the runner reads them; the summary file never parses them.
  const warnings = runs.length ? comparison.warnings : ["Lighthouse wrote no reports."];
  for (const warning of warnings) log(warningCommand(title, warning));
  return 0;
}

if (isDirectRun(import.meta.url)) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
