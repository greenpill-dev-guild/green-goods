import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import manifest from "../data/agent-benchmark.json";
import { isDirectRun, parseOptions } from "../lib/command-runner.mjs";

export const { suite, tasks } = manifest;
const pilot = "green-goods-pilot";
const pilotTasks = [851, 1085, 1088, 1257, 1278, 1438, 1439, 1448, 1467, 1536, 1651].map(String);

function check(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Error(reason);
}

function taskFor(id: unknown) {
  const task = tasks.find((item) => item.id === id);
  check(task, "Unknown benchmark task");
  return task;
}

export function brief(id: string) {
  const { base, prompt, scope } = taskFor(id);
  return { suite, task: id, base, prompt, scope };
}

function verify() {
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
  check(new Set(tasks.map((task) => task.id)).size === tasks.length, "Duplicate task");
  for (const { id, base, reference, scope, prompt, correct, regression, check: path } of tasks) {
    check(prompt && correct && regression, `Missing rubric for ${id}`);
    check(
      /^[a-f0-9]{40}$/.test(reference) && git("rev-parse", reference + "^1") === base,
      `Wrong base for ${id}`
    );
    git("cat-file", "-e", reference + ":" + path);
    const changed = git("diff", "--name-only", base, reference).split("\n");
    check(
      scope.every((file) => changed.includes(file) || file === path),
      `Unrelated scope for ${id}`
    );
  }
  return { suite, verified: tasks.length };
}

function object(value: unknown) {
  check(value && typeof value === "object" && !Array.isArray(value), "Expected an object");
  return value as Record<string, unknown>;
}

function flag(value: unknown) {
  check(typeof value === "boolean", "Expected a boolean verdict");
  return value;
}

function measurement(value: unknown, integer = false) {
  if (value === null) return null;
  check(
    typeof value === "number" &&
      Number.isFinite(value) &&
      value >= 0 &&
      (!integer || Number.isSafeInteger(value)),
    "Invalid measurement"
  );
  return value;
}

function candidate(value: unknown) {
  check(
    typeof value === "string" && /^[a-z0-9][a-z0-9._-]{0,79}$/i.test(value),
    "Expected a candidate label"
  );
  return value;
}

function grade(value: unknown) {
  const row = object(value);
  const task = taskFor(row.task);
  check(task.base === row.base, "Mismatched task revision");
  const paths = row.paths;
  check(
    Array.isArray(paths) &&
      paths.every(
        (p) =>
          typeof p === "string" &&
          !p.includes("\\") &&
          !p.split("/").some((s) => !s || s === "." || s === "..")
      ),
    "Expected repository-relative paths"
  );
  const inScope =
    task.scope.length === 0
      ? paths.length === 0
      : paths.length > 0 && paths.every((p) => task.scope.includes(p));
  const correct = flag(row.correct);
  const proof = flag(row.proof);
  const review = flag(row.review);
  const regressions = measurement(row.regressions, true);
  check(!proof || regressions !== null, "Passing proof requires a regression verdict");
  return {
    task: task.id,
    candidate: candidate(row.candidate),
    attempts: 1,
    valid: true,
    accepted: correct && inScope && proof && review && regressions === 0,
    correct,
    proof,
    review,
    inScope,
    regressions,
    corrections: measurement(row.corrections, true),
    attentionMinutes: measurement(row.attentionMinutes),
    seconds: measurement(row.seconds),
    costUsd: measurement(row.costUsd),
    tokens: measurement(row.tokens, true),
    disqualified: false,
    tests: null,
    gate: null,
  };
}

// The replay export contains the latest attempt only. Never use a reviewer request
// as a human correction, or a failed gate as evidence of a new regression.
function replay(value: unknown) {
  const row = object(value);
  const task = object(row.task);
  const run = object(row.replay);
  check(
    row.kind === "dev-surfaces/evals/outcome@1" &&
      row.source === "replay" &&
      run.set === pilot &&
      task.repo === "greenpill-dev-guild/green-goods" &&
      typeof task.number === "number" &&
      pilotTasks.includes(String(task.number)),
    "Wrong pilot record"
  );
  const attempts = measurement(row.attempts, true);
  check(attempts, "Missing attempt count");
  const valid = flag(run.valid);
  const accepted = row.accepted === null ? null : flag(row.accepted);
  const pass = run.pass === null ? {} : object(run.pass);
  const tests = pass.tests == null ? null : flag(object(pass.tests).ok);
  const gate = pass.gate == null ? null : flag(object(pass.gate).ok);
  const disqualified = Array.isArray(run.disqualified) && run.disqualified.length > 0;
  check(run.disqualified === null || disqualified, "Invalid disqualification");
  check(!accepted || (valid && !disqualified && tests && gate), "Contradictory acceptance");
  return {
    task: String(task.number),
    candidate: candidate(run.candidate),
    attempts,
    valid,
    accepted,
    correct: null,
    proof: null,
    review: null,
    inScope: null,
    regressions: null,
    corrections: null,
    attentionMinutes: null,
    seconds: measurement(run.seconds),
    costUsd: measurement(run.costUsd),
    tokens: row.tokens === "unknown" ? null : measurement(object(row.tokens).total, true),
    disqualified,
    tests,
    gate,
  };
}

type Outcome = ReturnType<typeof grade> | ReturnType<typeof replay>;

function totals(values: (number | null)[]) {
  const known = values.filter((n): n is number => n !== null);
  return { known: known.length, total: known.length ? known.reduce((a, b) => a + b, 0) : null };
}

function summarize(rows: Outcome[], historical: boolean) {
  const valid = rows.filter((r) => r.valid);
  const accepted = valid.filter((r) => r.accepted);
  const decided = valid.filter((r) => r.accepted !== null).length;
  const times = valid.flatMap((r) => (r.seconds === null ? [] : [r.seconds])).sort((a, b) => a - b);
  const mid = Math.floor(times.length / 2);
  const costUsd = totals(valid.map((r) => r.costUsd));
  const corrections = totals(valid.map((r) => r.corrections));
  const regressions = totals(valid.map((r) => r.regressions));
  // Charge rejected solutions to the batch too. Partial totals are not unit costs.
  function perAcceptance(metric: ReturnType<typeof totals>) {
    return metric.total !== null && metric.known === valid.length && accepted.length
      ? metric.total / accepted.length
      : null;
  }
  return {
    attempts: rows.reduce((n, r) => n + r.attempts, 0),
    latest: rows.length,
    valid: valid.length,
    invalid: rows.length - valid.length,
    pending: valid.length - decided,
    decided,
    accepted: accepted.length,
    acceptanceRate: decided ? accepted.length / decided : null,
    missing: (historical ? pilotTasks : tasks.map((t) => t.id)).filter(
      (id) => !valid.some((r) => r.task === id)
    ),
    ...(historical
      ? {
          disqualified: valid.filter((r) => r.disqualified).length,
          testsPassed: valid.filter((r) => r.tests).length,
          gatePassed: valid.filter((r) => r.gate).length,
          correct: null,
        }
      : {
          correct: valid.filter((r) => r.correct).length,
          scopeViolations: valid.filter((r) => !r.inScope).length,
          proofFailures: valid.filter((r) => !r.proof).length,
          reviewFailures: valid.filter((r) => !r.review).length,
        }),
    regressions: regressions.known === valid.length ? regressions.total : null,
    regressionChecks: regressions.known,
    autonomous: accepted.some((r) => r.corrections !== null)
      ? accepted.filter((r) => r.corrections === 0).length
      : null,
    corrections,
    correctionsPerAccepted: perAcceptance(corrections),
    attentionMinutes: totals(valid.map((r) => r.attentionMinutes)),
    seconds: totals(times),
    medianSeconds: !times.length
      ? null
      : times.length % 2
        ? times[mid]
        : (times[mid - 1] + times[mid]) / 2,
    tokens: totals(valid.map((r) => r.tokens)),
    costUsd,
    costPerAcceptedUsd: perAcceptance(costUsd),
  };
}

export function benchmark(input: unknown) {
  const batch = object(input);
  const historical = batch.schema === "dev-surfaces/evals/replay-results@1";
  check(
    historical
      ? batch.set === pilot && !("runs" in batch)
      : batch.suite === suite && !("records" in batch),
    "Wrong benchmark suite"
  );
  const raw = historical ? batch.records : batch.runs;
  check(Array.isArray(raw) && raw.length, "Expected a non-empty batch");
  const rows: Outcome[] = raw.map((row) => (historical ? replay(row) : grade(row)));
  const groups = new Map<string, Outcome[]>();
  for (const row of rows) {
    const group = groups.get(row.candidate) ?? [];
    check(!group.some((r) => r.task === row.task), "Duplicate candidate and task");
    group.push(row);
    groups.set(row.candidate, group);
  }
  const byCandidate = Object.fromEntries(
    Array.from(groups, ([id, group]) => [id, summarize(group, historical)])
  );
  return { suite: historical ? pilot : suite, overall: summarize(rows, historical), byCandidate };
}

if (isDirectRun(import.meta.url)) {
  try {
    const options = parseOptions(process.argv.slice(2), {
      flags: ["--score", "--verify"],
      values: ["--brief"],
    });
    check(Object.keys(options).length <= 1, "Choose one benchmark mode");
    let output: unknown = { suite, tasks: tasks.map((t) => t.id) };
    if (options["--verify"]) output = verify();
    if (options["--brief"]) output = brief(options["--brief"]);
    if (options["--score"]) output = benchmark(JSON.parse(readFileSync(0, "utf8")));
    console.log(JSON.stringify(output, null, 2));
  } catch (error) {
    console.error(
      error instanceof SyntaxError ? "Invalid benchmark JSON" : (error as Error).message
    );
    process.exitCode = 1;
  }
}
