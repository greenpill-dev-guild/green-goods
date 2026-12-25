import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  immutableReportViolations,
  parseNameStatus,
} from "./check-immutable-plan-reports.mjs";

const script = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "check-immutable-plan-reports.mjs",
);

test("rejects edits, deletions, and renames of dated reports", () => {
  const entries = parseNameStatus(
    [
      "M\t.plans/active/example/reports/review-2026-08-10.md",
      "M\t.plans/active/example/reports/2026-08-11-audit.md",
      "D\t.plans/active/example/reports/audit-2026-08-09.md",
      "R100\t.plans/active/example/reports/input-2026-08-08.md\t.plans/active/example/reports/moved-2026-08-08.md",
    ].join("\n"),
  );
  assert.deepEqual(immutableReportViolations(entries), [
    "M: .plans/active/example/reports/review-2026-08-10.md",
    "M: .plans/active/example/reports/2026-08-11-audit.md",
    "D: .plans/active/example/reports/audit-2026-08-09.md",
    "R: .plans/active/example/reports/input-2026-08-08.md",
  ]);
});

test("allows dated report deletions only when the same diff retires the whole hub", () => {
  const entries = parseNameStatus(
    [
      "D\t.plans/archive/retired-hub/status.json",
      "D\t.plans/archive/retired-hub/reports/review-2026-08-10.md",
      "D\t.plans/archive/retired-hub/reports/nested/audit-2026-08-09.md",
      "D\t.plans/active/closed-hub/status.json",
      "D\t.plans/active/closed-hub/reports/review-2026-08-12.md",
      "D\t.plans/active/other-hub/reports/review-2026-08-11.md",
    ].join("\n"),
  );
  assert.deepEqual(immutableReportViolations(entries), [
    "D: .plans/active/other-hub/reports/review-2026-08-11.md",
  ]);
});

test("allows only byte-identical dated report moves into the matching archive hub", () => {
  const entries = parseNameStatus(
    [
      "R100\t.plans/backlog/example/reports/audit-2026-08-09.md\t.plans/archive/example/reports/audit-2026-08-09.md",
      "R99\t.plans/backlog/example/reports/review-2026-08-10.md\t.plans/archive/example/reports/review-2026-08-10.md",
      "R100\t.plans/active/example/reports/input-2026-08-08.md\t.plans/archive/other/reports/input-2026-08-08.md",
      "R100\t.plans/ideas/example/reports/source-2026-08-07.md\t.plans/archive/example/reports/renamed-2026-08-07.md",
    ].join("\n"),
  );
  assert.deepEqual(immutableReportViolations(entries), [
    "R: .plans/backlog/example/reports/review-2026-08-10.md",
    "R: .plans/active/example/reports/input-2026-08-08.md",
    "R: .plans/ideas/example/reports/source-2026-08-07.md",
  ]);
});

test("allows only byte-identical dated report moves with their hub between live stages", () => {
  const entries = parseNameStatus(
    [
      "R100\t.plans/backlog/example/reports/audit-2026-08-09.md\t.plans/active/example/reports/audit-2026-08-09.md",
      "R100\t.plans/ideas/example/reports/nested/note-2026-08-06.md\t.plans/backlog/example/reports/nested/note-2026-08-06.md",
      "R99\t.plans/backlog/example/reports/review-2026-08-10.md\t.plans/active/example/reports/review-2026-08-10.md",
      "R100\t.plans/backlog/example/reports/input-2026-08-08.md\t.plans/active/other/reports/input-2026-08-08.md",
      "R100\t.plans/backlog/example/reports/source-2026-08-07.md\t.plans/active/example/reports/renamed-2026-08-07.md",
    ].join("\n"),
  );
  assert.deepEqual(immutableReportViolations(entries), [
    "R: .plans/backlog/example/reports/review-2026-08-10.md",
    "R: .plans/backlog/example/reports/input-2026-08-08.md",
    "R: .plans/backlog/example/reports/source-2026-08-07.md",
  ]);
});

test("allows byte-identical dated report moves only when their whole hub is renamed", () => {
  const entries = parseNameStatus(
    [
      "R097\t.plans/ideas/example/status.json\t.plans/ideas/renamed/status.json",
      "R100\t.plans/ideas/example/reports/g0-2026-10-24.md\t.plans/ideas/renamed/reports/g0-2026-10-24.md",
      "R100\t.plans/ideas/example/reports/nested/note-2026-08-06.md\t.plans/ideas/renamed/reports/nested/note-2026-08-06.md",
      "R99\t.plans/ideas/example/reports/edited-2026-11-20.md\t.plans/ideas/renamed/reports/edited-2026-11-20.md",
      "R100\t.plans/ideas/example/reports/elsewhere-2026-11-21.md\t.plans/ideas/other/reports/elsewhere-2026-11-21.md",
      "R100\t.plans/ideas/example/reports/moved-2026-11-22.md\t.plans/ideas/renamed/reports/retitled-2026-11-22.md",
      "R100\t.plans/backlog/unrenamed/reports/audit-2026-08-09.md\t.plans/backlog/stranger/reports/audit-2026-08-09.md",
    ].join("\n"),
  );
  assert.deepEqual(immutableReportViolations(entries), [
    "R: .plans/ideas/example/reports/edited-2026-11-20.md",
    "R: .plans/ideas/example/reports/elsewhere-2026-11-21.md",
    "R: .plans/ideas/example/reports/moved-2026-11-22.md",
    "R: .plans/backlog/unrenamed/reports/audit-2026-08-09.md",
  ]);
});

test("a hub archived while git pairs its status.json with a new hub is not a rename", () => {
  const entries = parseNameStatus(
    [
      "R070\t.plans/ideas/archived/status.json\t.plans/backlog/new-hub/status.json",
      "D\t.plans/ideas/archived/plan.todo.md",
      "R100\t.plans/ideas/archived/reports/g0-2026-10-24.md\t.plans/backlog/new-hub/reports/g0-2026-10-24.md",
    ].join("\n"),
  );
  assert.deepEqual(immutableReportViolations(entries), ["R: .plans/ideas/archived/reports/g0-2026-10-24.md"]);
});

test("recognizes a NUL-delimited R100 canonical archive move", () => {
  const entries = parseNameStatus(
    "R100\0.plans/active/example/reports/review-2026-08-10.md\0.plans/archive/example/reports/review-2026-08-10.md\0",
  );
  assert.deepEqual(immutableReportViolations(entries), []);
});

test("allows new corrections and edits outside dated report paths", () => {
  const entries = parseNameStatus(
    [
      "A\t.plans/active/example/reports/correction-2026-08-11.md",
      "C100\t.plans/active/example/reports/audit-2026-08-09.md\t.plans/active/example/reports/audit-copy-2026-08-11.md",
      "M\t.plans/active/example/spec.md",
      "M\t.plans/active/example/reports/current-summary.md",
    ].join("\n"),
  );
  assert.deepEqual(immutableReportViolations(entries), []);
});

test("protects dated reports directly under .plans/reports", () => {
  const entries = parseNameStatus("M\t.plans/reports/root-audit-2026-08-09.md");
  assert.deepEqual(immutableReportViolations(entries), [
    "M: .plans/reports/root-audit-2026-08-09.md",
  ]);
});

test("protects dated reports in nested report directories", () => {
  const entries = parseNameStatus(
    "M\t.plans/active/example/reports/linear/update-2026-08-11.md",
  );
  assert.deepEqual(immutableReportViolations(entries), [
    "M: .plans/active/example/reports/linear/update-2026-08-11.md",
  ]);
});

test("parses NUL-delimited non-ASCII paths without Git quoting", () => {
  const path = ".plans/active/example/reports/résumé-2026-08-11.md";
  const entries = parseNameStatus(`M\0${path}\0`);
  assert.deepEqual(immutableReportViolations(entries), [`M: ${path}`]);
});

test("rejects unknown CLI arguments", () => {
  const result = spawnSync(process.execPath, [script, "--unknown"], { encoding: "utf8" });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /unknown argument/);
});

test("rejects a base ref that does not resolve", () => {
  const result = spawnSync(process.execPath, [script, "--base", "refs/heads/not-a-real-base"], {
    encoding: "utf8",
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /base ref does not resolve/);
});
