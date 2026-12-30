import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";

import {
  buildReport,
  checkResultFromOutput,
  checksForScope,
  collectGitContext,
  parseArgs,
  scopes,
} from "./drift-check.mjs";
import { describeOldEvidence, listOldEvidence } from "./check-ontology.mjs";

const fixedNow = () => new Date("2026-05-12T00:00:00.000Z");
const cleanGit = { available: true, dirty: false, entries: [] };

test("warn-only docs audit output becomes a finding", () => {
  const report = buildReport({
    scope: "docs",
    git: cleanGit,
    now: fixedNow,
    run: (check) =>
      checkResultFromOutput(check, {
        exitCode: 0,
        stdout: [
          "docs-audit: 2 warning(s).",
          "- docs/docs/example.mdx: Missing required frontmatter field: source_of_truth",
          "docs-audit: CI mode is warn-only; exiting with code 0.",
        ].join("\n"),
      }),
  });

  assert.equal(report.ok, false);
  assert.equal(report.checks[0].status, "warn");
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].status, "warn");
  assert.equal(report.findings[0].title, "Docs audit drift detected");
  assert.equal(report.findings[0].recommended_route, "review");
});

test("passing checks produce no findings", () => {
  const report = buildReport({
    scope: "guidance",
    git: cleanGit,
    now: fixedNow,
    run: (check) => checkResultFromOutput(check, { exitCode: 0, stdout: "ok" }),
  });

  assert.equal(report.ok, true);
  assert.equal(report.checks.length, 2);
  assert.deepEqual(report.findings, []);
});

test("failed check becomes a routed finding", () => {
  const [check] = checksForScope("cleanup");
  const result = checkResultFromOutput(check, {
    exitCode: 1,
    stderr: "source file exceeds frozen limit",
  });

  assert.equal(result.status, "fail");
  assert.equal(result.route, "clean --dry-run");
});

test("warning patterns inspect full output, not just the displayed tail", () => {
  const report = buildReport({
    scope: "cleanup",
    git: cleanGit,
    now: fixedNow,
    run: (check) => {
      if (check.id !== "react-patterns") {
        return checkResultFromOutput(check, { exitCode: 0, stdout: "ok" });
      }

      return checkResultFromOutput(check, {
        exitCode: 0,
        stdout: [
          "check-react-patterns: 64 new warning(s):",
          ...Array.from({ length: 24 }, (_, index) => `tail line ${index}`),
        ].join("\n"),
      });
    },
  });

  assert.equal(report.ok, false);
  assert.equal(report.checks[1].status, "warn");
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].title, "React pattern lint drift detected");
  assert.equal(report.findings[0].recommended_route, "clean --dry-run");
  assert.doesNotMatch(report.findings[0].output_tail, /64 new warning/);
});

test("dirty git context is included in reports", () => {
  const git = collectGitContext({
    env: {
      DRIFT_CHECK_FAKE_GIT_STATUS: " M packages/client/src/App.tsx\n?? tmp.txt",
    },
  });

  assert.equal(git.available, true);
  assert.equal(git.dirty, true);
  assert.deepEqual(git.entries, [" M packages/client/src/App.tsx", "?? tmp.txt"]);
});

test("cleanup is a supported scope", () => {
  const parsed = parseArgs(["--scope", "cleanup", "--json"]);

  assert.deepEqual(parsed, { scope: "cleanup", json: true });
  assert.equal(scopes.cleanup.length, 2);
});

test("infraExitCode maps to a distinct error status instead of fail", () => {
  const check = {
    id: "ontology",
    label: "Ontology drift",
    command: ["node", "scripts/quality/check-ontology.mjs"],
    route: "review",
    severity: "medium",
    infraExitCode: 2,
  };

  const infra = checkResultFromOutput(check, { exitCode: 2, stderr: "missing sidecar" });
  assert.equal(infra.status, "error");
  assert.match(infra.summary, /could not run \(tooling\/infrastructure fault\)\./);

  const drift = checkResultFromOutput(check, { exitCode: 1, stderr: "unlisted drift" });
  assert.equal(drift.status, "fail");
});

test("old ontology evidence is listed in full and never fails the drift check", () => {
  const marketing_claims = Array.from({ length: 34 }, (_, index) => ({ id: `claim-${index}`, verified_at: "2026-02-01" }));
  const today = fixedNow().toISOString().slice(0, 10);
  const reportWith = (evidence) =>
    buildReport({
      scope: "ontology",
      git: cleanGit,
      now: fixedNow,
      run: (check) => checkResultFromOutput(check, check.id === "ontology-evidence" ? evidence : { stdout: "ok" }),
    });

  const report = reportWith({ stdout: describeOldEvidence(listOldEvidence({ capabilities: [], marketing_claims }, today)) });
  assert.equal(report.ok, true);
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].status, "warn");
  // The usual 16-line tail would drop the count and the oldest records.
  assert.match(report.findings[0].output_tail, /^ontology-evidence: 34 record\(s\)/);
  assert.match(report.findings[0].output_tail, /claim-33: last checked 2026-02-01, 100 days ago$/);

  // Only the age is advisory: a list that could not be made is still a failure.
  assert.equal(reportWith({ exitCode: 2, stderr: "missing projections" }).ok, false);
});

test("the drift check's evidence command reaches the list, not the ordinary gate", () => {
  // The gate ignores a flag it does not know and passes, so a broken link would read as nothing old.
  const { command } = scopes.ontology.find((check) => check.id === "ontology-evidence");
  assert.match(execFileSync(command[0], command.slice(1), { encoding: "utf8" }), /^ontology-evidence: /m);
});
