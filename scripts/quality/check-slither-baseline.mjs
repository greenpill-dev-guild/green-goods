#!/usr/bin/env node
// Holds Slither's findings on the contract sources to a shrink-only baseline: per detector and
// file, a count may go down, never up. Counts do not name findings, so a fixed finding replaced by
// another of the same detector in the same file leaves its count unchanged and passes. The weekly Slither workflow is the only caller. A count above
// its baseline is a new finding and fails the run. A count below it is only reported: Slither's
// count can vary between runs on unchanged code (reentrancy-events in one file read 2, then 3), so
// a fall is not proof of a fix. `--write` saves the counts this report shows, which the workflow
// uploads so lowering the baseline is one copy. Slither's own line numbers stay out of the key, so moving code does not churn it.
// `--growth` needs no report: CI Gate runs it on every pull request so a change cannot raise a count
// in the baseline, which would let a new finding pass the weekly run. It compares with the base's
// copy (`--base`, SLITHER_BASELINE_BASE_REF, or origin/develop).
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const BASELINE_PATH = "scripts/data/slither-baseline.json";
const NOTE =
  "Shrink-only: per Slither detector and contract source file, the findings the weekly Slither workflow still reports. Counts may go down, never up. The workflow uploads a regenerated copy as the slither-report artifact when a count changes.";
const USAGE =
  "Usage: node scripts/quality/check-slither-baseline.mjs --report <slither.json> [--baseline <path>] [--write <path>] [--summary <path>]\n" +
  "       node scripts/quality/check-slither-baseline.mjs --growth [--base <ref>] [--baseline <path>]";

export function parseArgs(argv) {
  const options = { baseline: BASELINE_PATH, growth: false };
  const names = { "--report": "report", "--baseline": "baseline", "--write": "write", "--summary": "summary", "--base": "base" };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--growth") {
      options.growth = true;
      continue;
    }
    const key = names[argv[index]];
    const value = argv[index + 1];
    if (!key) throw new Error(`Unknown argument: ${argv[index]}\n${USAGE}`);
    if (!value || value.startsWith("--")) throw new Error(`${argv[index]} needs a value\n${USAGE}`);
    options[key] = value;
    index += 1;
  }
  if (!options.growth && !options.report) throw new Error(`--report is required\n${USAGE}`);
  if (options.growth && (options.report || options.write || options.summary)) {
    throw new Error(`--growth compares baselines only; it takes no report\n${USAGE}`);
  }
  return options;
}

function findingFile(detector) {
  const element = (detector.elements ?? []).find((entry) => entry?.source_mapping?.filename_relative);
  return element?.source_mapping.filename_relative ?? "(no source)";
}

/** Slither's JSON report as detector findings, each with the file its first element sits in. */
export function parseSlitherReport(text) {
  const report = JSON.parse(text);
  if (report?.success !== true) {
    throw new Error(`Slither did not finish: ${report?.error ?? "the report has no success flag"}`);
  }
  return (report.results?.detectors ?? []).map((detector) => ({
    check: detector.check,
    impact: detector.impact,
    confidence: detector.confidence,
    file: findingFile(detector),
    description: String(detector.description ?? "").trim().split("\n")[0],
  }));
}

/**
 * A baseline file's counts, `{ [check]: { [file]: count } }`. Every count must be a non-negative
 * safe integer: a malformed one (a string, a fraction) would fail both comparisons and silently
 * stop watching its detector and file.
 */
export function parseBaselineCounts(text, label) {
  const counts = JSON.parse(text)?.counts;
  if (counts === undefined) return {};
  const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  if (!isObject(counts)) throw new Error(`${label}: counts must be an object of detectors`);
  for (const [check, files] of Object.entries(counts)) {
    if (!isObject(files)) throw new Error(`${label}: ${check} must map files to counts`);
    for (const [file, count] of Object.entries(files)) {
      if (!Number.isSafeInteger(count) || count < 0) {
        throw new Error(`${label}: ${check} in ${file} has count ${JSON.stringify(count)}; counts are non-negative integers`);
      }
    }
  }
  return counts;
}

/** Findings as `{ [check]: { [file]: count } }`, sorted so the saved baseline diffs cleanly. */
export function countFindings(findings) {
  const counts = {};
  for (const { check, file } of findings) {
    counts[check] ??= {};
    counts[check][file] = (counts[check][file] ?? 0) + 1;
  }
  return Object.fromEntries(
    Object.keys(counts)
      .sort()
      .map((check) => [check, Object.fromEntries(Object.keys(counts[check]).sort().map((file) => [file, counts[check][file]]))]),
  );
}

/** Each detector and file whose count differs from the baseline. */
export function compareCounts(current, baseline) {
  const grown = [];
  const shrunk = [];
  const keys = new Set();
  for (const source of [current, baseline]) {
    for (const [check, files] of Object.entries(source)) {
      for (const file of Object.keys(files)) keys.add(`${check}\u0000${file}`);
    }
  }
  for (const key of [...keys].sort()) {
    const [check, file] = key.split("\u0000");
    const now = current[check]?.[file] ?? 0;
    const before = baseline[check]?.[file] ?? 0;
    if (now > before) grown.push({ check, file, before, now });
    if (now < before) shrunk.push({ check, file, before, now });
  }
  return { grown, shrunk };
}

function escapeCell(value) {
  return String(value).replaceAll("|", "\\|");
}

export function renderSummary(findings, { grown, shrunk }) {
  const byImpact = {};
  for (const { impact } of findings) byImpact[impact] = (byImpact[impact] ?? 0) + 1;
  const lines = ["## Slither", ""];
  const impacts = ["High", "Medium", "Low", "Informational", "Optimization"].filter((impact) => byImpact[impact]);
  lines.push(
    findings.length === 0
      ? "Slither reported no findings."
      : `Slither reported ${findings.length} finding(s): ${impacts.map((impact) => `${byImpact[impact]} ${impact}`).join(", ")}.`,
    "",
  );
  if (grown.length > 0) {
    lines.push("### New findings", "", "| Detector | File | Baseline | Now |", "| --- | --- | ---: | ---: |");
    for (const row of grown) lines.push(`| ${escapeCell(row.check)} | ${escapeCell(row.file)} | ${row.before} | ${row.now} |`);
    lines.push("");
    const newChecks = new Set(grown.map((row) => `${row.check}\u0000${row.file}`));
    const examples = findings.filter((finding) => newChecks.has(`${finding.check}\u0000${finding.file}`)).slice(0, 20);
    lines.push("Findings in those files (up to 20):", "");
    for (const finding of examples) lines.push(`- **${finding.check}** (${finding.impact}): ${finding.description}`);
    lines.push("");
  }
  if (shrunk.length > 0) {
    lines.push(
      "### Fixed findings",
      "",
      `These counts fell, which does not fail the run. Once a fall holds across runs, lower them in \`${BASELINE_PATH}\`: the slither-report artifact holds the regenerated baseline.`,
      "",
      "| Detector | File | Baseline | Now |",
      "| --- | --- | ---: | ---: |",
    );
    for (const row of shrunk) lines.push(`| ${escapeCell(row.check)} | ${escapeCell(row.file)} | ${row.before} | ${row.now} |`);
    lines.push("");
  }
  if (grown.length === 0 && shrunk.length === 0) lines.push("Every count matches the baseline.", "");
  return `${lines.join("\n")}\n`;
}

function git(root, args) {
  return spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
}

/** Fails a baseline count above the base revision's copy. A base without the file passes. */
function checkGrowth(options, { root, env, log, error }) {
  const required = options.base ?? env.SLITHER_BASELINE_BASE_REF;
  const base = required ?? "origin/develop";
  if (git(root, ["rev-parse", "--verify", "--quiet", `${base}^{commit}`]).status !== 0) {
    if (!required) {
      log(`No ${base} to compare the Slither baseline with; skipped.`);
      return 0;
    }
    error(`The base ${base} is not available, so the Slither baseline cannot be compared with it.`);
    return 2;
  }
  const ref = git(root, ["merge-base", "HEAD", base]).stdout.trim() || base;
  const shown = git(root, ["show", `${ref}:${options.baseline}`]);
  if (shown.status !== 0) {
    log(`${base} has no ${options.baseline}; nothing to grow from.`);
    return 0;
  }
  let current;
  try {
    current = parseBaselineCounts(readFileSync(path.resolve(root, options.baseline), "utf8"), options.baseline);
  } catch (problem) {
    error(problem instanceof Error ? problem.message : String(problem));
    return 2;
  }
  let previous;
  try {
    previous = parseBaselineCounts(shown.stdout, `${base}:${options.baseline}`);
  } catch (problem) {
    error(problem instanceof Error ? problem.message : String(problem));
    return 2;
  }
  const { grown } = compareCounts(current, previous);
  if (grown.length === 0) {
    log(`The Slither baseline does not grow over ${base}.`);
    return 0;
  }
  for (const row of grown) error(`${row.check} in ${row.file}: ${row.before} on ${base}, ${row.now} here.`);
  error(`${options.baseline} only shrinks: fix the finding instead of raising its count.`);
  return 1;
}

export function run(argv, { root = repoRoot, env = process.env, log = console.log, error = console.error } = {}) {
  let options;
  let findings;
  let baseline;
  try {
    options = parseArgs(argv);
    if (options.growth) return checkGrowth(options, { root, env, log, error });
    findings = parseSlitherReport(readFileSync(path.resolve(root, options.report), "utf8"));
    baseline = parseBaselineCounts(readFileSync(path.resolve(root, options.baseline), "utf8"), options.baseline);
  } catch (problem) {
    error(problem instanceof Error ? problem.message : String(problem));
    return 2;
  }
  const counts = countFindings(findings);
  const difference = compareCounts(counts, baseline);
  const summary = renderSummary(findings, difference);
  log(summary);
  if (options.summary) appendFileSync(path.resolve(root, options.summary), summary);
  if (options.write) {
    writeFileSync(path.resolve(root, options.write), `${JSON.stringify({ note: NOTE, counts }, null, 2)}\n`);
  }
  if (difference.grown.length > 0) {
    error(`${difference.grown.length} detector and file count(s) grew past ${options.baseline}.`);
    return 1;
  }
  if (difference.shrunk.length > 0) {
    log(`${difference.shrunk.length} detector and file count(s) fell below ${options.baseline}; lower the baseline once the fall holds.`);
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = run(process.argv.slice(2));
}
