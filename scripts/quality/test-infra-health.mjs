#!/usr/bin/env node

// Weekly test-infrastructure health report, written as Markdown for a job summary.
// The pure functions below take GitHub Actions run and job records and return numbers;
// main() is the thin layer that reads the Actions API and the checkout. It never writes
// to GitHub. Run it by hand with `gh` signed in: node scripts/quality/test-infra-health.mjs

import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { summarizeTestChurn } from "./summarize-test-churn.mjs";

// What the "Needs a look" list highlights. They change only the highlights, never the exit code.
export const THRESHOLDS = {
  // A scheduled lane this many failed runs in a row is no longer a one-off.
  laneFailureStreak: 2,
  // A p90 this much above the previous week's (0.25 is 25% slower) counts as a slowdown.
  p90Growth: 0.25,
  // Green reruns above this share of completed runs point at flaky lanes.
  flakeShare: 0.02,
  // Any entry added to a shrink-only baseline since the previous week is growth.
  baselineGrowth: 0,
};

// How far back the report reads: the current week and the week before it.
export const WINDOW_DAYS = 7;
// The Actions API lists at most 1,000 runs for one filtered query, so a busier time range is halved until each half fits.
const API_RESULT_CAP = 1000;
// Ranges are not halved below an hour; an hour with more runs is read in part, and the report says so.
const MIN_RANGE_MS = 60 * 60 * 1000;
// Job records cost one call per run; above this the week's runs are sampled evenly per workflow.
export const JOB_CALL_CAP = 150;
// The workflow's token shares 1,000 requests an hour with every other workflow in the repository,
// CI Gate's polling among them. No call is made with fewer than this many requests left.
export const RATE_LIMIT_RESERVE = 500;
// The report's calls other than job records: run listings, lanes, pull requests (about 200 in December 2026).
const ESSENTIAL_CALLS = 250;
// Job reads stop this far above the reserve, so the reads that follow them still fit.
const JOB_READ_MARGIN = 50;
// Pages of 100 scheduled runs read per workflow when looking for its last pass.
const LANE_PAGES = 3;
// A 5xx, or a secondary rate limit that names its wait, is retried this many times.
const RETRIES = 2;
// Merged pull requests the test-to-source ratio reads.
export const CHURN_PULL_COUNT = 30;
const JOB_FETCH_CONCURRENCY = 4;

// Steps that use these actions are checkout and dependency setup; their "Post" steps count too.
export const SETUP_ACTIONS = [
  "actions/checkout",
  "./.github/actions/setup-js",
  "./.github/actions/setup-playwright",
  "actions/setup-node",
  "oven-sh/setup-bun",
  "foundry-rs/foundry-toolchain",
];

// The shrink-only baselines the scripts README lists, with the key that holds their entries.
export const BASELINES = [
  { path: "scripts/data/storybook-a11y-todo-baseline.json", key: "stories", unit: "stories" },
  { path: "scripts/data/slither-baseline.json", key: "counts", unit: "findings" },
  { path: "scripts/data/source-structure-baseline.json", key: "violations", unit: "violations" },
  { path: "scripts/data/knip-baseline.json", key: "findings", unit: "findings" },
  { path: "scripts/data/solhint-baseline.json", key: "counts", unit: "warnings" },
  { path: "scripts/data/direct-tested-seam-baseline.json", key: "violations", unit: "violations" },
  { path: "scripts/quality/data/lint-rules-baseline.json", key: "counts", unit: "matches" },
];

const DAY_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------- pure arithmetic

/** Escape API text (workflow, branch, step names) so it renders as plain text in a Markdown table. */
export function md(text) {
  return String(text ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/([\\`*_{}[\]()<>#+!|~])/g, "\\$1");
}

/**
 * API or file text as an inline code span in a table. Escapes do not work inside a code span, but
 * a GFM table still needs its pipes escaped, so a backslash is doubled first to keep a pipe after
 * it escaped. No text passed here holds a backslash: git refuses one in a branch name, and the
 * crons and paths come from this repository's files.
 */
export function code(text) {
  const escaped = String(text ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/`/g, "'")
    .replace(/\\/g, "\\\\")
    .replace(/\|/g, "\\|");
  return `\`${escaped}\``;
}

/** Nearest-rank percentile of a list of numbers; null for an empty list. */
export function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

/** Seconds from a run's latest attempt starting to its last update; null when either is missing. */
export function runSeconds(run) {
  const start = Date.parse(run.run_started_at);
  const end = Date.parse(run.updated_at);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return (end - start) / 1000;
}

/** Runs on pull requests, and runs of any event on the default branch. */
export function inScope(run, defaultBranch) {
  return run.event === "pull_request" || run.head_branch === defaultBranch;
}

/** Split runs by created_at into the current window [now - days, now) and the one before it. */
export function splitWindows(runs, now, days = WINDOW_DAYS) {
  const end = now.getTime();
  const middle = end - days * DAY_MS;
  const start = middle - days * DAY_MS;
  const current = [];
  const previous = [];
  for (const run of runs) {
    const created = Date.parse(run.created_at);
    if (created >= middle && created < end) current.push(run);
    else if (created >= start && created < middle) previous.push(run);
  }
  return { current, previous };
}

const FINISHED = new Set(["success", "failure"]);
// A scheduled lane fails on these too; cancelled, skipped and neutral runs neither pass nor fail it.
const LANE_FAILURES = new Set(["failure", "timed_out", "startup_failure"]);

/**
 * p50 and p90 in minutes, per workflow, of completed pull request runs that succeeded or failed.
 * Cancelled and skipped runs are left out: cancel-in-progress ends many early.
 */
export function feedbackTimes(runs, names) {
  return names.map((name) => {
    const minutes = runs
      .filter((run) => run.name === name && run.event === "pull_request" && run.status === "completed" && FINISHED.has(run.conclusion))
      .map(runSeconds)
      .filter((seconds) => seconds !== null)
      .map((seconds) => seconds / 60);
    return { name, n: minutes.length, p50: percentile(minutes, 50), p90: percentile(minutes, 90) };
  });
}

// Events whose reruns say something about test lanes; comment- and review-triggered runs are left out.
export const FLAKE_EVENTS = ["pull_request", "push"];

/** Pull request and push runs that succeeded or failed, and those whose latest attempt is above 1 and ended green. */
export function flakeSignal(runs) {
  const completed = runs.filter((run) => run.status === "completed" && FINISHED.has(run.conclusion) && FLAKE_EVENTS.includes(run.event));
  const reruns = completed.filter((run) => (run.run_attempt ?? 1) > 1 && run.conclusion === "success");
  const byWorkflow = new Map();
  for (const run of reruns) byWorkflow.set(run.name, (byWorkflow.get(run.name) ?? 0) + 1);
  return {
    completed: completed.length,
    greenReruns: reruns.length,
    share: completed.length === 0 ? null : reruns.length / completed.length,
    byWorkflow: [...byWorkflow].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
  };
}

/**
 * The read of a workflow file the report needs: its name, its cron lines, and the step names that
 * use a setup action. A line scanner, not a YAML parser: it reads `name:`, `schedule:` crons and
 * each `steps:` item's `name:` and `uses:` keys, which is all the repository's workflows use. A job
 * that calls a reusable workflow (`uses:` at job level) has its steps elsewhere, so it is flagged.
 */
export function parseWorkflow(source) {
  const lines = source.split(/\r?\n/);
  const name = unquote(lines.find((line) => /^name:\s*\S/.test(line))?.replace(/^name:\s*/, "") ?? "");
  const crons = [...source.matchAll(/^\s*-\s*cron:\s*["']?([^"'\n]+?)["']?\s*$/gm)].map(([, cron]) => cron);
  const callsReusable = /^ {4}uses:\s*\S/m.test(source);
  const steps = [];
  let stepsIndent = null;
  let step = null;
  let itemIndent = null;
  const flush = () => {
    if (step) steps.push(step);
    step = null;
  };
  for (const line of lines) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const indent = line.length - line.trimStart().length;
    const stepsMatch = line.match(/^(\s*)steps:\s*$/);
    if (stepsMatch) {
      flush();
      stepsIndent = stepsMatch[1].length;
      itemIndent = null;
      continue;
    }
    if (stepsIndent === null) continue;
    if (indent <= stepsIndent && !/^\s*-\s/.test(line)) {
      flush();
      stepsIndent = null;
      continue;
    }
    const item = line.match(/^(\s*)-\s+([A-Za-z_-]+):\s*(.*)$/);
    if (item && (itemIndent === null || item[1].length === itemIndent)) {
      flush();
      itemIndent = item[1].length;
      step = {};
      setStepKey(step, item[2], item[3]);
      continue;
    }
    const key = line.match(/^(\s*)([A-Za-z_-]+):\s*(.*)$/);
    if (step && key && key[1].length === itemIndent + 2) setStepKey(step, key[2], key[3]);
  }
  flush();
  return { name, crons, steps, callsReusable };
}

function setStepKey(step, key, value) {
  if (key === "name" || key === "uses") step[key] = unquote(value.trim());
}

function unquote(value) {
  return value.replace(/^(["'])(.*)\1$/, "$2").trim();
}

/** The job-step names that count as setup for one workflow: named setup steps, their defaults, and their Post steps. */
export function setupStepNames(steps) {
  const names = new Set();
  for (const step of steps) {
    if (!step.uses) continue;
    const action = step.uses.split("@")[0];
    if (!SETUP_ACTIONS.includes(action)) continue;
    const shown = step.name || `Run ${step.uses}`;
    names.add(shown);
    names.add(`Post ${shown}`);
  }
  return names;
}

function stepSeconds(item) {
  const start = Date.parse(item.started_at);
  const end = Date.parse(item.completed_at);
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? (end - start) / 1000 : 0;
}

/** A run's job seconds across every attempt, and the part spent in setup steps; setup is null when its step names are unknown. */
export function jobTime(jobs, setupNames) {
  let total = 0;
  let setup = 0;
  for (const job of jobs) {
    total += stepSeconds(job);
    if (setupNames) for (const step of job.steps ?? []) if (setupNames.has(step.name)) setup += stepSeconds(step);
  }
  return { total, setup: setupNames ? setup : null };
}

/** Halve [start, end) at a whole second, for a range the API cannot list in one query. */
export function splitRange(start, end) {
  const middle = start + Math.floor((end - start) / 2000) * 1000;
  return [
    [start, middle],
    [middle, end],
  ];
}

/** The created filter for [start, end), both ends inclusive in the API, so the end steps back one second. */
export function createdRange(start, end) {
  const iso = (time) => new Date(time).toISOString().replace(/\.\d{3}Z$/, "Z");
  return `${iso(start)}..${iso(end - 1000)}`;
}

/** Up to k items, evenly spaced over the list, first and last included. */
export function sampleEvenly(items, k) {
  if (k >= items.length) return [...items];
  if (k <= 0) return [];
  if (k === 1) return [items[0]];
  const picked = new Set();
  for (let index = 0; index < k; index += 1) picked.add(Math.round((index * (items.length - 1)) / (k - 1)));
  return [...picked].map((index) => items[index]);
}

/** Split a call budget over workflows in proportion to their run counts, at least one each. */
export function allocateSample(countsByWorkflow, cap) {
  const total = [...countsByWorkflow.values()].reduce((sum, count) => sum + count, 0);
  const allocation = new Map();
  if (total <= cap) {
    for (const [name, count] of countsByWorkflow) allocation.set(name, count);
    return allocation;
  }
  for (const [name, count] of countsByWorkflow) {
    allocation.set(name, Math.min(count, Math.max(1, Math.floor((count / total) * cap))));
  }
  return allocation;
}

/**
 * Runner minutes per workflow. Where every run was read the minutes are measured; where only a
 * sample was read they are the sample's mean per run times the run count, and marked estimated.
 */
export function runnerTime(samples) {
  const rows = samples.map(({ name, runs, timings }) => {
    const read = timings.length;
    const total = timings.reduce((sum, timing) => sum + timing.total, 0);
    const setupKnown = timings.every((timing) => timing.setup !== null);
    const setup = timings.reduce((sum, timing) => sum + (timing.setup ?? 0), 0);
    const measured = read === runs;
    const minutes = read === 0 ? null : measured ? total / 60 : (total / read / 60) * runs;
    return { name, runs, read, measured, minutes, setupShare: total === 0 || !setupKnown ? null : setup / total };
  });
  rows.sort((a, b) => (b.minutes ?? -1) - (a.minutes ?? -1) || a.name.localeCompare(b.name));
  const counted = rows.filter((row) => row.minutes !== null);
  const total = counted.reduce((sum, row) => sum + row.minutes, 0);
  const estimated = counted.filter((row) => !row.measured).length;
  return {
    rows,
    total,
    measured: estimated === 0 && counted.length === rows.length,
    // Which label the total takes: "measured", "estimated" (every counted row) or "part estimated".
    totalKind: estimated === 0 ? "measured" : estimated === counted.length ? "estimated" : "part estimated",
    unread: rows.length - counted.length,
  };
}

/**
 * Where a scheduled lane stands, from its scheduled and manual runs, newest first. A timed-out run
 * or one that could not start counts as a failure; cancelled and skipped runs are passed over.
 */
export function laneStatus(runs) {
  const results = runs.filter(
    (run) => run.status === "completed" && (run.event === "schedule" || run.event === "workflow_dispatch") && (run.conclusion === "success" || LANE_FAILURES.has(run.conclusion)),
  );
  if (results.length === 0) return { last: null, lastAt: null, streak: 0, lastPassAt: null, passFound: false, read: 0 };
  let streak = 0;
  for (const run of results) {
    if (run.conclusion === "success") break;
    streak += 1;
  }
  const pass = results.find((run) => run.conclusion === "success");
  return {
    last: results[0].conclusion,
    lastAt: results[0].created_at,
    streak,
    lastPassAt: pass?.created_at ?? null,
    passFound: Boolean(pass),
    read: results.length,
  };
}

/** Test and story files among tracked paths. */
export function suiteShape(paths) {
  let tests = 0;
  let stories = 0;
  for (const path of paths) {
    if (/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path) || /\.t\.sol$/.test(path)) tests += 1;
    else if (/\.stories\.(?:[cm]?[jt]sx?|mdx)$/.test(path)) stories += 1;
  }
  return { tests, stories };
}

/** Entries in a baseline value: a number is a count, a string one entry, arrays and objects the sum of their parts. */
export function countEntries(value) {
  if (typeof value === "number") return value;
  if (typeof value === "string") return 1;
  if (Array.isArray(value)) return value.reduce((sum, item) => sum + countEntries(item), 0);
  if (value && typeof value === "object") return Object.values(value).reduce((sum, item) => sum + countEntries(item), 0);
  return 0;
}

/** Added test and source lines summed over pull request churn results from summarizeTestChurn. */
export function churnRatio(results) {
  const testAdded = results.reduce((sum, result) => sum + result.test.added, 0);
  const sourceAdded = results.reduce((sum, result) => sum + result.source.added, 0);
  return { pulls: results.length, testAdded, sourceAdded, ratio: sourceAdded === 0 ? null : testAdded / sourceAdded };
}

/** The highlights for the top of the report. */
export function needsALook({ feedback, flake, lanes, baselines }, thresholds = THRESHOLDS) {
  const items = [];
  for (const lane of lanes) {
    if (lane.status.streak >= thresholds.laneFailureStreak) {
      const since = lane.status.lastPassAt ? `last passed ${day(lane.status.lastPassAt)}` : `no pass in the ${lane.status.read} runs read`;
      items.push(`${md(lane.name)}: ${lane.status.streak}${lane.status.passFound ? "" : " or more"} failed runs in a row, ${since}.`);
    }
  }
  for (const row of feedback) {
    if (row.p90 !== null && row.previousP90) {
      const growth = row.p90 / row.previousP90 - 1;
      if (growth > thresholds.p90Growth) {
        items.push(`${md(row.name)}: pull request p90 ${minutes(row.p90)} against ${minutes(row.previousP90)} the week before (+${Math.round(growth * 100)}%).`);
      }
    }
  }
  if (flake.share !== null && flake.share > thresholds.flakeShare) {
    items.push(`Green reruns: ${percent(flake.share)} of completed runs (${flake.greenReruns} of ${flake.completed}).`);
  }
  for (const baseline of baselines) {
    if (baseline.previous !== null && baseline.current - baseline.previous > thresholds.baselineGrowth) {
      items.push(`${md(baseline.path)} grew from ${baseline.previous} to ${baseline.current} ${baseline.unit}.`);
    }
  }
  return items;
}

// ---------------------------------------------------------------- rendering

function day(iso) {
  return iso ? iso.slice(0, 10) : "n/a";
}

function minutes(value) {
  return value === null || value === undefined ? "n/a" : `${value.toFixed(1)} min`;
}

function percent(value) {
  return value === null || value === undefined ? "n/a" : `${(value * 100).toFixed(1)}%`;
}

function change(current, previous) {
  if (current === null || previous === null || previous === undefined || previous === 0) return "n/a";
  const delta = current / previous - 1;
  return `${delta >= 0 ? "+" : ""}${Math.round(delta * 100)}%`;
}

export function renderReport(report) {
  const { window, feedback, gate, flake, previousFlake, lanes, runner, suite, baselines, churn, notes, leftOut, calls, seconds } = report;
  const out = [];
  const range = `${day(window.start)} to ${day(window.end)}`;
  out.push("# Test infrastructure health", "");
  out.push(
    `Week of ${range} (UTC, ${WINDOW_DAYS} days to ${window.end.slice(0, 16).replace("T", " ")}), compared with the ${WINDOW_DAYS} days before. ` +
      `Runs with the \`pull_request\` event, and runs of any event on ${code(window.defaultBranch)} (pushes, schedules, and runs started by comments and reviews, which run on the default branch). Read from ${md(window.repo)} at ${md(window.head.slice(0, 12))}.`,
    "",
  );

  out.push("## Needs a look", "");
  const look = needsALook({ feedback: [gate, ...feedback], flake, lanes, baselines });
  out.push(...(look.length ? look.map((item) => `- ${item}`) : ["Nothing crossed a threshold this week."]), "");
  out.push(
    `Thresholds: a scheduled lane with ${THRESHOLDS.laneFailureStreak} or more failures in a row, a p90 more than ${Math.round(THRESHOLDS.p90Growth * 100)}% above the week before, ` +
      `a green-rerun share above ${percent(THRESHOLDS.flakeShare)}, or a shrink-only baseline that grew.`,
    "",
  );

  out.push("## Feedback time", "");
  out.push(
    "Minutes from a run's latest attempt starting (`run_started_at`) to its last update (`updated_at`), on pull requests, for runs that succeeded or failed. " +
      "This is wall-clock time, so it includes jobs waiting for a free runner, which a busy week lengthens. A rerun counts from its own start, and a run that is updated after it ends counts long. Percentiles are nearest-rank; n is the number of runs.",
    "",
  );
  out.push("| Workflow | n | p50 | p90 | p90 the week before (n) | p90 change |", "| --- | ---: | ---: | ---: | ---: | ---: |");
  for (const row of [gate, ...feedback]) {
    out.push(`| ${md(row.name)} | ${row.n} | ${minutes(row.p50)} | ${minutes(row.p90)} | ${minutes(row.previousP90)} (${row.previousN}) | ${change(row.p90, row.previousP90)} |`);
  }
  out.push("", "CI Gate is first; the workflows it waits for (`workflowRules` in `scripts/data/validation-policy.json`) follow, slowest p90 first.", "");

  out.push("## Flake signal", "");
  out.push(
    `Pull request and push runs that succeeded or failed, and of those the ones whose latest attempt is above 1 and ended green: ${flake.greenReruns} of ${flake.completed} (${percent(flake.share)}); ` +
      `the week before, ${previousFlake.greenReruns} of ${previousFlake.completed} (${percent(previousFlake.share)}). ` +
      "Cancelled and skipped runs, and runs started by comments and reviews, are left out. A run rerun by hand for another reason (CI Gate re-checked after a fix elsewhere) counts too.",
    "",
  );
  if (flake.byWorkflow.length) {
    out.push("| Workflow | Green reruns |", "| --- | ---: |", ...flake.byWorkflow.map(([name, count]) => `| ${md(name)} | ${count} |`), "");
  }

  out.push("## Scheduled lanes", "");
  out.push(
    `Every workflow file with a \`schedule:\` trigger, from its scheduled and manual runs on ${code(window.defaultBranch)} (cancelled and skipped runs passed over), ` +
      `reading up to ${LANE_PAGES * 100} scheduled runs and the last 100 manual ones per workflow. A workflow this checkout adds shows as not on GitHub yet until it reaches the default branch.`,
    "",
  );
  out.push("| Workflow | Cron (UTC) | Last result | Failures in a row | Last passed |", "| --- | --- | --- | ---: | --- |");
  for (const lane of lanes) {
    const status = lane.status;
    const last = status.last ? `${status.last} (${day(status.lastAt)})` : lane.registered === false ? "not on GitHub yet" : "no runs";
    const streak = status.passFound || status.streak === 0 ? String(status.streak) : `${status.streak} or more`;
    const lastPass = status.lastPassAt ? day(status.lastPassAt) : status.read ? `not in ${status.read} runs read` : "n/a";
    out.push(`| ${md(lane.name)} | ${lane.crons.map(code).join(", ")} | ${last} | ${streak} | ${lastPass} |`);
  }
  out.push("");

  out.push("## Runner time and setup share", "");
  out.push(
    `Job time, \`completed_at\` minus \`started_at\` for every job of every attempt, before GitHub rounds each job up to the minute. ` +
      `${runner.measured ? "Every run in the week was read, so every number is measured." : `Job records cost one call per run, so the week's runs were sampled evenly per workflow (${runner.rows.reduce((sum, row) => sum + row.read, 0)} of ${runner.rows.reduce((sum, row) => sum + row.runs, 0)} runs); a sampled workflow's minutes are its sample's mean per run times its run count, marked estimated.`} ` +
      "This week only: reading the week before would double the calls.",
    "",
  );
  out.push(
    "Setup share is the part of job time spent in steps that use `" +
      SETUP_ACTIONS.join("`, `") +
      "`, named as the workflow file names them (or `Run <action>` when unnamed), plus their `Post` steps. GitHub's own `Set up job` and `Complete job` steps are not counted. It is n/a where the steps are not in a workflow file here: a job that calls a reusable workflow, or GitHub's own dynamic runs such as CodeQL.",
    "",
  );
  out.push("| Workflow | Runs | Runs read | Runner minutes | Setup share |", "| --- | ---: | ---: | ---: | ---: |");
  for (const row of runner.rows) {
    const value = row.minutes === null ? "n/a" : `${Math.round(row.minutes)}${row.measured ? "" : " (estimated)"}`;
    out.push(`| ${md(row.name)} | ${row.runs} | ${row.read} | ${value} | ${percent(row.setupShare)} |`);
  }
  out.push(`| **Total** | ${runner.rows.reduce((sum, row) => sum + row.runs, 0)} | ${runner.rows.reduce((sum, row) => sum + row.read, 0)} | ${Math.round(runner.total)}${runner.totalKind === "measured" ? "" : ` (${runner.totalKind})`} | |`, "");
  if (runner.unread) out.push(`The total leaves out ${runner.unread} workflow${runner.unread === 1 ? "" : "s"} with no run read.`, "");

  out.push("## Suite shape", "");
  out.push(
    `Tracked files at this commit and at ${md(suite.previousRef ? suite.previousRef.slice(0, 12) : "n/a")}, the last ${code(window.defaultBranch)} commit before the week began. ` +
      "Tests are `*.test.*` and `*.spec.*` JavaScript and TypeScript files and Foundry `*.t.sol` files; stories are `*.stories.*` files.",
    "",
  );
  out.push("| Count | Now | The week before |", "| --- | ---: | ---: |");
  out.push(`| Test files | ${suite.current.tests} | ${suite.previous?.tests ?? "n/a"} |`);
  out.push(`| Story files | ${suite.current.stories} | ${suite.previous?.stories ?? "n/a"} |`, "");
  out.push("Shrink-only baselines, entries counted as each file's unit (a count of findings adds its number, a listed name adds one):", "");
  out.push("| Baseline | Unit | Now | The week before |", "| --- | --- | ---: | ---: |");
  for (const baseline of baselines) {
    out.push(`| ${code(baseline.path)} | ${baseline.unit} | ${baseline.current} | ${baseline.previous ?? "n/a"} |`);
  }
  out.push("");
  if (churn) {
    out.push(
      `Added test lines to added source lines over the last ${churn.pulls} pull requests merged into ${code(window.defaultBranch)}, each diffed against its merge's first parent and sorted by \`summarize-test-churn.mjs\`: ` +
        `${churn.ratio === null ? "n/a" : churn.ratio.toFixed(2)} (${churn.testAdded} test / ${churn.sourceAdded} source).`,
      "",
    );
  }

  if (notes.length) out.push("## Notes on this run", "", ...notes.map((note) => `- ${note}`), "");

  out.push("## Left out", "");
  out.push(...leftOut.map((item) => `- ${item}`), "");
  out.push(`_${calls} API calls, ${Math.round(seconds)} s._`, "");
  return out.join("\n");
}

// ---------------------------------------------------------------- the API and checkout layer

/** The summary for a week the report stood down to leave the token's budget to other workflows. */
export function renderSkipped(reason) {
  return ["# Test infrastructure health", "", `Skipped this run: ${reason} Dispatch it again later in the hour or wait for next week.`, ""].join("\n");
}

/**
 * A read-only GitHub client that counts its calls, refuses any call once the rate limit is below
 * `reserve`, and retries a 5xx or a secondary rate limit that names a short wait.
 * A refusal carries `status: "reserve"`; main() reports it as a skipped week, not a failure.
 */
export function createGitHub({ token, repo, reserve = 0, fetchImpl = fetch, sleep = (ms) => new Promise((done) => setTimeout(done, ms)), apiUrl = "https://api.github.com" }) {
  const state = { calls: 0, remaining: null };
  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "User-Agent": "test-infra-health",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  async function request(path, { counted }) {
    for (let attempt = 0; ; attempt += 1) {
      if (counted && state.remaining !== null && state.remaining < reserve) {
        throw Object.assign(new Error(`Stopped with ${state.remaining} API requests left, under the ${reserve} kept for CI Gate and the other workflows.`), { status: "reserve" });
      }
      if (counted) state.calls += 1;
      const response = await fetchImpl(`${apiUrl}${path}`, { headers });
      const remaining = response.headers.get("x-ratelimit-remaining");
      if (remaining !== null && counted) state.remaining = Number(remaining);
      if (response.ok) return response.json();
      const wait = Number(response.headers.get("retry-after"));
      const retryable = response.status >= 500 || ([403, 429].includes(response.status) && wait > 0 && wait <= 60);
      if (retryable && attempt < RETRIES) {
        // A long Retry-After on a 5xx would outlast the job's timeout, so no wait is longer than a minute.
        await sleep(Math.min(wait > 0 ? wait : 2 ** (attempt + 1), 60) * 1000);
        continue;
      }
      const body = await response.text();
      throw Object.assign(new Error(`GitHub API ${response.status} for ${path}: ${body.slice(0, 200)}`), { status: response.status });
    }
  }
  const get = (path) => request(path, { counted: true });
  /** The core rate limit left; GitHub does not count this call against it. */
  async function rateLimitRemaining() {
    state.remaining = (await request("/rate_limit", { counted: false })).resources.core.remaining;
    return state.remaining;
  }
  return { get, rateLimitRemaining, state, repo, reserve };
}

async function listRuns(github, filter, start, end, notes) {
  const base = `/repos/${github.repo}/actions/runs?${filter}&created=${encodeURIComponent(createdRange(start, end))}&per_page=100`;
  const first = await github.get(`${base}&page=1`);
  if (first.total_count > API_RESULT_CAP && end - start > MIN_RANGE_MS) {
    const runs = [];
    for (const [from, to] of splitRange(start, end)) runs.push(...(await listRuns(github, filter, from, to, notes)));
    return runs;
  }
  const runs = [...first.workflow_runs];
  const listable = Math.min(first.total_count, API_RESULT_CAP);
  for (let page = 2; runs.length < listable; page += 1) {
    const body = await github.get(`${base}&page=${page}`);
    if (body.workflow_runs.length === 0) break;
    runs.push(...body.workflow_runs);
  }
  if (first.total_count > runs.length) {
    notes.push(`${createdRange(start, end)} (${filter}): the API listed ${runs.length} of ${first.total_count} runs, so that range is read in part.`);
  }
  return runs;
}

async function mapLimit(items, limit, task) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await task(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function git(root, args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

function tryGit(root, args) {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

function readWorkflows(root) {
  const directory = join(root, ".github/workflows");
  return readdirSync(directory)
    .filter((file) => file.endsWith(".yml") || file.endsWith(".yaml"))
    .sort()
    .map((file) => ({ file, path: `.github/workflows/${file}`, ...parseWorkflow(readFileSync(join(directory, file), "utf8")) }));
}

function baselineSizes(root, previousRef) {
  return BASELINES.map(({ path, key, unit }) => {
    const current = countEntries(JSON.parse(readFileSync(join(root, path), "utf8"))[key]);
    const old = previousRef ? tryGit(root, ["show", `${previousRef}:${path}`]) : null;
    const previous = old === null ? null : countEntries(JSON.parse(old)[key]);
    return { path, unit, current, previous };
  });
}

async function churnOverPulls(github, root, defaultBranch, notes) {
  const pulls = [];
  for (let page = 1; page <= 2; page += 1) {
    const body = await github.get(`/repos/${github.repo}/pulls?state=closed&base=${encodeURIComponent(defaultBranch)}&sort=updated&direction=desc&per_page=100&page=${page}`);
    pulls.push(...body.filter((pull) => pull.merged_at && pull.merge_commit_sha));
    if (body.length < 100) break;
  }
  pulls.sort((a, b) => Date.parse(b.merged_at) - Date.parse(a.merged_at));
  const results = [];
  let missing = 0;
  for (const pull of pulls.slice(0, CHURN_PULL_COUNT)) {
    const sha = pull.merge_commit_sha;
    if (tryGit(root, ["cat-file", "-e", `${sha}^1^{commit}`]) === null) {
      missing += 1;
      continue;
    }
    const args = ["--no-renames", "--no-ext-diff", "-z", `${sha}^1`, sha];
    results.push(summarizeTestChurn(git(root, ["diff", "--numstat", ...args]), git(root, ["diff", "--name-status", ...args])));
  }
  if (missing) notes.push(`${missing} of the last ${CHURN_PULL_COUNT} merged pull requests are not in this checkout's history, so the ratio covers ${results.length}.`);
  return results.length ? churnRatio(results) : null;
}

export async function collect({ github, root, now = new Date(), log = () => {} }) {
  const started = Date.now();
  const notes = [];
  const reserve = github.reserve ?? 0;
  const available = await github.rateLimitRemaining();
  if (available < reserve + ESSENTIAL_CALLS) {
    throw Object.assign(new Error(`Only ${available} API requests are left this hour; the report needs about ${ESSENTIAL_CALLS} and keeps ${reserve} for CI Gate and the other workflows.`), { status: "reserve" });
  }
  const repoInfo = await github.get(`/repos/${github.repo}`);
  const defaultBranch = repoInfo.default_branch;
  const head = git(root, ["rev-parse", "HEAD"]).trim();
  const workflows = readWorkflows(root);
  const policy = JSON.parse(readFileSync(join(root, "scripts/data/validation-policy.json"), "utf8"));
  const waited = Object.keys(policy.workflowRules ?? {});

  log("Listing runs");
  // Two filtered listings, pull request runs and runs on the default branch, joined by run id.
  const byId = new Map();
  const windowStart = Math.floor((now.getTime() - 2 * WINDOW_DAYS * DAY_MS) / 1000) * 1000;
  const windowEnd = Math.ceil(now.getTime() / 1000) * 1000;
  for (const filter of ["event=pull_request", `branch=${encodeURIComponent(defaultBranch)}`]) {
    for (const run of await listRuns(github, filter, windowStart, windowEnd, notes)) byId.set(run.id, run);
  }
  const scoped = [...byId.values()].filter((run) => inScope(run, defaultBranch));
  const { current, previous } = splitWindows(scoped, now);

  const previousTimes = new Map(feedbackTimes(previous, ["CI Gate", ...waited]).map((row) => [row.name, row]));
  const withPrevious = (row) => ({ ...row, previousP90: previousTimes.get(row.name)?.p90 ?? null, previousN: previousTimes.get(row.name)?.n ?? 0 });
  const [gate, ...feedback] = feedbackTimes(current, ["CI Gate", ...waited]).map(withPrevious);
  feedback.sort((a, b) => (b.p90 ?? -1) - (a.p90 ?? -1) || a.name.localeCompare(b.name));

  log("Reading scheduled lanes");
  const lanes = [];
  for (const workflow of workflows.filter((entry) => entry.crons.length)) {
    // Scheduled and manual runs on the default branch only: a pull request run of a workflow that
    // also has a cron (Shared) or a dispatch on a feature branch says nothing about the lane.
    const base = `/repos/${github.repo}/actions/workflows/${encodeURIComponent(workflow.file)}/runs?branch=${encodeURIComponent(defaultBranch)}&status=completed&per_page=100`;
    const laneRuns = [];
    let registered = true;
    try {
      laneRuns.push(...(await github.get(`${base}&event=workflow_dispatch`)).workflow_runs);
      for (let page = 1; page <= LANE_PAGES; page += 1) {
        const body = await github.get(`${base}&event=schedule&page=${page}`);
        laneRuns.push(...body.workflow_runs);
        if (body.workflow_runs.some((entry) => entry.conclusion === "success") || body.workflow_runs.length < 100) break;
      }
    } catch (error) {
      // A workflow file GitHub has not seen on the default branch yet, such as one a pull request adds.
      if (error.status !== 404) throw error;
      registered = false;
    }
    laneRuns.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    lanes.push({ name: workflow.name, crons: workflow.crons, registered, status: laneStatus(laneRuns) });
  }

  log("Reading job records");
  const setupByPath = new Map(workflows.filter((workflow) => !workflow.callsReusable).map((workflow) => [workflow.path, setupStepNames(workflow.steps)]));
  const completed = current.filter((run) => run.status === "completed");
  const byWorkflow = new Map();
  for (const run of completed) {
    if (!byWorkflow.has(run.name)) byWorkflow.set(run.name, []);
    byWorkflow.get(run.name).push(run);
  }
  const allocation = allocateSample(new Map([...byWorkflow].map(([name, list]) => [name, list.length])), JOB_CALL_CAP);
  const toRead = [...byWorkflow].flatMap(([name, list]) =>
    sampleEvenly([...list].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)), allocation.get(name)),
  );
  let stoppedForRateLimit = 0;
  const timings = await mapLimit(toRead, JOB_FETCH_CONCURRENCY, async (run) => {
    if (github.state.remaining !== null && github.state.remaining < reserve + JOB_READ_MARGIN) {
      stoppedForRateLimit += 1;
      return null;
    }
    const jobs = [];
    for (let page = 1; page <= 5; page += 1) {
      const body = await github.get(`/repos/${github.repo}/actions/runs/${run.id}/jobs?filter=all&per_page=100&page=${page}`);
      jobs.push(...body.jobs);
      if (body.jobs.length < 100) break;
    }
    return { name: run.name, ...jobTime(jobs, setupByPath.get(run.path) ?? null) };
  });
  if (stoppedForRateLimit) notes.push(`The API rate limit came near the ${reserve} requests kept for other workflows, so ${stoppedForRateLimit} sampled runs were not read; their workflows are estimated from the runs that were.`);
  const runner = runnerTime(
    [...byWorkflow].map(([name, list]) => ({ name, runs: list.length, timings: timings.filter((timing) => timing && timing.name === name) })),
  );
  if (!runner.measured && !stoppedForRateLimit) notes.push(`${completed.length} completed runs is above the ${JOB_CALL_CAP}-call cap for job records, so runner time is sampled.`);

  log("Reading the checkout");
  const weekStart = new Date(now.getTime() - WINDOW_DAYS * DAY_MS).toISOString();
  const previousRef = tryGit(root, ["rev-list", "-1", "--first-parent", `--before=${weekStart}`, `origin/${defaultBranch}`])?.trim() || null;
  const lsTree = (ref) => git(root, ["ls-tree", "-r", "--name-only", "-z", ref]).split("\0").filter(Boolean);
  const suite = {
    current: suiteShape(lsTree("HEAD")),
    previous: previousRef ? suiteShape(lsTree(previousRef)) : null,
    previousRef,
  };
  if (!previousRef) notes.push(`No \`origin/${defaultBranch}\` commit from before the week is in this checkout, so suite counts and baselines have no comparison.`);
  const baselines = baselineSizes(root, previousRef);
  const churn = await churnOverPulls(github, root, defaultBranch, notes);

  const leftOut = [
    "Local push-gate budget drift: gate receipts live on developer machines, not in the API.",
    "Coverage headroom: no CI artifact carries measured coverage against the floors except Coverage Nightly's contract summary, a zip this script does not unpack without a new dependency. Client and Admin apply their floors inside their test jobs, and Shared's shard artifacts hold raw Vitest blobs, not a summary.",
    "Runner time and setup share for the week before: one call per run would double the job reads.",
    "Queue time on its own: job records carry it (`created_at` to `started_at`), but the report does not split it out yet. Feedback time includes it; runner minutes do not.",
  ];
  if (!churn) leftOut.push("Test-to-source added-line ratio: none of the merged pull requests' commits are in this checkout.");

  return {
    window: { start: weekStart, end: now.toISOString(), defaultBranch, repo: github.repo, head },
    gate,
    feedback,
    flake: flakeSignal(current),
    previousFlake: flakeSignal(previous),
    lanes,
    runner,
    suite,
    baselines,
    churn,
    notes,
    leftOut,
    calls: github.state.calls,
    seconds: (Date.now() - started) / 1000,
  };
}

function parseArgs(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index];
    const value = argv[index + 1];
    if (!["--repo", "--summary"].includes(key) || !value) throw new Error(`Expected --repo or --summary with a value; received ${key ?? "nothing"}`);
    options[key.slice(2)] = value;
  }
  return options;
}

function repoFromRemote(root) {
  const url = git(root, ["remote", "get-url", "origin"]).trim();
  const match = url.match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/);
  if (!match) throw new Error(`Cannot read owner/name from origin ${url}; pass --repo`);
  return match[1];
}

function readToken() {
  const fromEnv = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (fromEnv) return fromEnv;
  try {
    return execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
  } catch {
    throw new Error("No token: set GITHUB_TOKEN or sign in with `gh auth login`");
  }
}

async function main() {
  const root = resolve(import.meta.dirname, "../..");
  const options = parseArgs(process.argv.slice(2));
  const repo = options.repo || process.env.GITHUB_REPOSITORY || repoFromRemote(root);
  const github = createGitHub({ token: readToken(), repo, reserve: RATE_LIMIT_RESERVE });
  let markdown;
  try {
    markdown = renderReport(await collect({ github, root, log: (line) => process.stderr.write(`${line}\n`) }));
  } catch (error) {
    // Standing down to keep the budget is the report working as meant, so the job stays green.
    if (error.status !== "reserve") throw error;
    markdown = renderSkipped(error.message);
  }
  if (options.summary) appendFileSync(resolve(options.summary), markdown);
  else process.stdout.write(markdown);
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main().catch((error) => {
    process.stderr.write(`${error.stack ?? error.message}\n`);
    process.exitCode = 1;
  });
}
