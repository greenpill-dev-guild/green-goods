/** @direct-test-command ./plan-hub.mjs */

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT_PATH = join(REPO_ROOT, "scripts", "harness", "plan-hub.mjs");
const BRANCH_POLICY_PATH = join(REPO_ROOT, "scripts", "quality", "branch-name-policy.mjs");
const TEMPLATE_PATH = join(REPO_ROOT, ".plans", "_templates", "feature");

function createFixture() {
  const root = mkdtempSync(join(tmpdir(), "plan-hub-test-"));
  mkdirSync(join(root, "scripts", "harness"), { recursive: true });
  mkdirSync(join(root, "scripts", "quality"), { recursive: true });
  mkdirSync(join(root, "scripts", "data"), { recursive: true });
  mkdirSync(join(root, ".plans", "_templates"), { recursive: true });
  cpSync(SCRIPT_PATH, join(root, "scripts", "harness", "plan-hub.mjs"));
  cpSync(BRANCH_POLICY_PATH, join(root, "scripts", "quality", "branch-name-policy.mjs"));
  cpSync(TEMPLATE_PATH, join(root, ".plans", "_templates", "feature"), { recursive: true });
  for (const baseline of ["plan-hub-validation-receipt-debt.json", "plan-hub-eval-evidence-debt.json"]) {
    writeFileSync(
      join(root, "scripts", "data", baseline),
      `${JSON.stringify({ version: 1, entries: [] }, null, 2)}\n`,
    );
  }
  symlinkSync(join(REPO_ROOT, "node_modules"), join(root, "node_modules"), "dir");
  return root;
}

function runPlanHub(root, args) {
  return spawnSync(process.execPath, ["scripts/harness/plan-hub.mjs", ...args], {
    cwd: root,
    encoding: "utf8",
  });
}

function readStatus(root, stage, slug) {
  return JSON.parse(readFileSync(join(root, ".plans", stage, slug, "status.json"), "utf8"));
}

function writeStatus(root, stage, slug, status) {
  writeFileSync(join(root, ".plans", stage, slug, "status.json"), `${JSON.stringify(status, null, 2)}\n`);
}

function writeValidationReceiptDebt(root, entries) {
  writeFileSync(
    join(root, "scripts", "data", "plan-hub-validation-receipt-debt.json"),
    `${JSON.stringify({ version: 1, entries }, null, 2)}\n`,
  );
}

function writeEvalEvidenceDebt(root, entries) {
  writeFileSync(
    join(root, "scripts", "data", "plan-hub-eval-evidence-debt.json"),
    `${JSON.stringify({ version: 1, entries }, null, 2)}\n`,
  );
}

// Marks qa_pass_1 passed after the receipt policy date, with a valid receipt, so the only proof
// gap left is the eval plan's.
function claimQaPassOne(root, stage, slug) {
  const status = readStatus(root, stage, slug);
  status.lanes.qa_pass_1.status = "passed";
  status.history.push({
    timestamp: "2026-08-12T11:59:00.000Z",
    actor: "human",
    lane: "qa_pass_1",
    status: "passed",
    branch: null,
    note: "Eval evidence fixture",
  });
  writeStatus(root, stage, slug, status);
  mkdirSync(join(root, ".plans", stage, slug, "handoffs"), { recursive: true });
  writeValidationReceipt(root, stage, slug, "qa_pass_1");
}

function evalPath(root, stage, slug) {
  return join(root, ".plans", stage, slug, "eval.md");
}

// Fills the Evidence cell of every scaffolded acceptance check, so a fixture that marks lanes
// passed or completed in an active hub satisfies the eval evidence gate.
function recordEvalEvidence(root, stage, slug) {
  const path = evalPath(root, stage, slug);
  writeFileSync(
    path,
    readFileSync(path, "utf8").replace(/^(\| AC-\d+ \|.*\| `[a-z0-9_]+` \|) \|$/gm, "$1 fixture proof recorded |"),
  );
}

function writeValidationReceipt(root, stage, slug, laneName, options = {}) {
  const status = readStatus(root, stage, slug);
  const handoffPath = join(root, ".plans", stage, slug, status.lanes[laneName].handoff);
  const dirty = options.dirty === true;
  const testedIdentity = dirty
    ? "not commit-attributable; dirty worktree limitation for the validated paths"
    : "0123456789abcdef0123456789abcdef01234567";
  const worktreeResult = dirty
    ? "`git status --porcelain=v1 --untracked-files=all -- packages/shared/src/example.ts` → `M packages/shared/src/example.ts` (dirty)"
    : "`git status --porcelain=v1 --untracked-files=all -- packages/shared/src/example.ts` → no output (clean)";
  const evidenceDiff = options.evidenceDiff ?? "not applicable";
  const evidenceWorktree = options.evidenceWorktree ?? "not applicable";

  writeFileSync(
    handoffPath,
    `# ${laneName} handoff

## Validation Receipt

- Tested implementation commit SHA: ${testedIdentity}
- Run at (UTC): \`2026-08-12T12:00:00Z\`
- Exact command(s): \`node --test scripts/harness/plan-hub.test.mjs\`
- Result: focused Plan Hub fixtures passed
- Validated paths: \`packages/shared/src/example.ts\`
- Worktree identity command and result: ${worktreeResult}
- Evidence-only diff command and result (if applicable): ${evidenceDiff}
- Evidence-only worktree-status command and result (if applicable): ${evidenceWorktree}
`,
  );
}

function withFixture(work) {
  const root = createFixture();
  try {
    return work(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("validate rejects unsupported plan-hub root entries", () =>
  withFixture((root) => {
    mkdirSync(join(root, ".plans", "reviews"), { recursive: true });

    const rejected = runPlanHub(root, ["validate"]);
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.stderr, /reviews: unsupported plan-hub root entry/);

    rmSync(join(root, ".plans", "reviews"), { recursive: true });
    const accepted = runPlanHub(root, ["validate"]);
    assert.equal(accepted.status, 0, accepted.stderr);
  }));

test("validate rejects malformed fenced YAML", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "yaml-fixture", "--stage", "active"]).status, 0);
    const specPath = join(root, ".plans", "active", "yaml-fixture", "config-spec.md");
    writeFileSync(specPath, "```yaml\nroot:\n  - event: valid\n    - event: invalid\n```\n");

    const rejected = runPlanHub(root, ["validate"]);
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.stderr, /config-spec\.md:4: invalid fenced YAML/);

    writeFileSync(specPath, "```yaml\nroot:\n  - event: valid\n  - event: corrected\n```\n");
    const accepted = runPlanHub(root, ["validate"]);
    assert.equal(accepted.status, 0, accepted.stderr);
  }));

test("scaffolded hubs include TDD metadata on implementation lanes", () =>
  withFixture((root) => {
    const scaffold = runPlanHub(root, ["scaffold", "tdd-fixture", "--stage", "active"]);
    assert.equal(scaffold.status, 0, scaffold.stderr);

    const status = readStatus(root, "active", "tdd-fixture");
    for (const laneName of ["ui", "state_api", "contracts"]) {
      assert.deepEqual(status.lanes[laneName].tdd, {
        mode: "required",
        status: "pending",
        red: { command: "", evidence: "" },
        green: { command: "", evidence: "" },
        note: "",
      });
    }

    assert.equal(status.lanes.qa_pass_1.tdd, undefined);
    assert.equal(status.lanes.qa_pass_2.tdd, undefined);
    for (const lane of Object.values(status.lanes)) {
      assert.equal(lane.branch, null);
    }
    assert.equal(status.lanes.qa_pass_2.branch_trigger, undefined);

    status.lanes.ui.branch = "codex/ui";
    writeStatus(root, "active", "tdd-fixture", status);
    const invalidBranch = runPlanHub(root, ["validate"]);
    assert.notEqual(invalidBranch.status, 0);
    assert.match(invalidBranch.stderr, /lane "ui" branch must use <type>\/<work-description>/);

    status.lanes.ui.branch = "feature/profile-avatar-editor";
    writeStatus(root, "active", "tdd-fixture", status);
    assert.equal(runPlanHub(root, ["validate"]).status, 0);
  }));

test("backlog scaffolds defer handoff files until activation", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "deferred-handoffs", "--stage", "backlog"]).status, 0);
    assert.equal(existsSync(join(root, ".plans", "backlog", "deferred-handoffs", "handoffs")), false);

    const moved = runPlanHub(root, ["move", "--feature", "deferred-handoffs", "--to", "active"]);
    assert.equal(moved.status, 0, moved.stderr);
    assert.equal(
      existsSync(join(root, ".plans", "active", "deferred-handoffs", "handoffs", "codex-state-api.md")),
      true,
    );
    assert.equal(runPlanHub(root, ["validate"]).status, 0);
  }));

test("terminal implementation lanes require recorded RED and GREEN evidence", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "terminal-proof", "--stage", "active"]).status, 0);
    recordEvalEvidence(root, "active", "terminal-proof");

    const blocked = runPlanHub(root, [
      "set-lane",
      "--feature",
      "terminal-proof",
      "--lane",
      "state-api",
      "--status",
      "completed",
    ]);
    assert.notEqual(blocked.status, 0);
    assert.match(blocked.stderr, /state_api.*TDD/);

    const recorded = runPlanHub(root, [
      "record-tdd",
      "--feature",
      "terminal-proof",
      "--lane",
      "state-api",
      "--red-command",
      "cd packages/shared && bun run test -- terminal-proof.test.ts",
      "--red-evidence",
      "handoffs/codex-state-api.md#red",
      "--green-command",
      "cd packages/shared && bun run test -- terminal-proof.test.ts",
      "--green-evidence",
      "handoffs/codex-state-api.md#green",
    ]);
    assert.equal(recorded.status, 0, recorded.stderr);

    const missingReceipt = runPlanHub(root, [
      "set-lane",
      "--feature",
      "terminal-proof",
      "--lane",
      "state-api",
      "--status",
      "completed",
    ]);
    assert.notEqual(missingReceipt.status, 0);
    assert.match(missingReceipt.stderr, /state_api.*Validation Receipt.*Tested implementation commit SHA/);

    writeValidationReceipt(root, "active", "terminal-proof", "state_api");
    const completed = runPlanHub(root, [
      "set-lane",
      "--feature",
      "terminal-proof",
      "--lane",
      "state-api",
      "--status",
      "completed",
    ]);
    assert.equal(completed.status, 0, completed.stderr);

    assert.equal(runPlanHub(root, ["validate"]).status, 0);
  }));

test("not_applicable and proof_limit TDD modes require notes", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "notes-required", "--stage", "active"]).status, 0);
    recordEvalEvidence(root, "active", "notes-required");
    const status = readStatus(root, "active", "notes-required");
    status.lanes.ui.status = "n/a";
    status.lanes.ui.tdd = {
      mode: "not_applicable",
      status: "pending",
      red: { command: "", evidence: "" },
      green: { command: "", evidence: "" },
      note: "",
    };
    status.lanes.state_api.status = "completed";
    status.lanes.state_api.tdd = {
      mode: "proof_limit",
      status: "green_recorded",
      red: { command: "", evidence: "" },
      green: { command: "node scripts/harness/plan-hub.mjs validate", evidence: "handoffs/codex-state-api.md" },
      note: "",
    };
    writeStatus(root, "active", "notes-required", status);

    const missingNotes = runPlanHub(root, ["validate"]);
    assert.notEqual(missingNotes.status, 0);
    assert.match(missingNotes.stderr, /ui.*not_applicable.*note/);
    assert.match(missingNotes.stderr, /state_api.*proof_limit.*note/);

    status.lanes.ui.tdd.note = "UI lane is not applicable for this API-only fixture.";
    status.lanes.state_api.tdd.note = "No deterministic RED state exists; fallback validation is recorded.";
    writeStatus(root, "active", "notes-required", status);
    writeValidationReceipt(root, "active", "notes-required", "state_api");

    assert.equal(runPlanHub(root, ["validate"]).status, 0);
  }));

test("terminal lanes accept an explicit non-commit dirty-tree receipt", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "dirty-receipt", "--stage", "active"]).status, 0);
    recordEvalEvidence(root, "active", "dirty-receipt");
    const status = readStatus(root, "active", "dirty-receipt");
    status.lanes.qa_pass_1.status = "passed";
    status.history.push({
      timestamp: "2026-08-12T11:59:00.000Z",
      actor: "human",
      lane: "qa_pass_1",
      status: "passed",
      branch: null,
      note: "Dirty-tree evidence fixture",
    });
    writeStatus(root, "active", "dirty-receipt", status);
    writeValidationReceipt(root, "active", "dirty-receipt", "qa_pass_1", { dirty: true });

    const accepted = runPlanHub(root, ["validate"]);
    assert.equal(accepted.status, 0, accepted.stderr);
  }));

test("evidence-only receipt reuse requires diff and clean path evidence", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "evidence-reuse", "--stage", "active"]).status, 0);
    recordEvalEvidence(root, "active", "evidence-reuse");
    const status = readStatus(root, "active", "evidence-reuse");
    status.lanes.qa_pass_1.status = "passed";
    status.history.push({
      timestamp: "2026-08-12T11:59:00.000Z",
      actor: "human",
      lane: "qa_pass_1",
      status: "passed",
      branch: null,
      note: "Evidence-only fixture",
    });
    writeStatus(root, "active", "evidence-reuse", status);
    writeValidationReceipt(root, "active", "evidence-reuse", "qa_pass_1", {
      evidenceDiff:
        "`git diff --exit-code 0123456..HEAD -- packages/shared/src/example.ts` → no output (clean)",
    });

    const rejected = runPlanHub(root, ["validate"]);
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.stderr, /qa_pass_1.*evidence-only reuse requires clean path-scoped worktree-status evidence/);

    writeValidationReceipt(root, "active", "evidence-reuse", "qa_pass_1", {
      evidenceDiff:
        "`git diff --exit-code 0123456..HEAD -- packages/shared/src/example.ts` → no output (clean)",
      evidenceWorktree:
        "`git status --porcelain=v1 --untracked-files=all -- packages/shared/src/example.ts` → no output (clean)",
    });
    assert.equal(runPlanHub(root, ["validate"]).status, 0);
  }));

test("legacy_unrecorded is limited to pre-policy completed active work", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "legacy-proof", "--stage", "active"]).status, 0);
    recordEvalEvidence(root, "active", "legacy-proof");
    const status = readStatus(root, "active", "legacy-proof");
    status.workflow.created_at = "2026-05-02T00:00:00.000Z";
    status.lanes.state_api.status = "completed";
    status.lanes.state_api.tdd = {
      mode: "legacy_unrecorded",
      status: "pending",
      red: { command: "", evidence: "" },
      green: { command: "", evidence: "" },
      note: "Completed before the TDD policy was applied.",
    };
    writeStatus(root, "active", "legacy-proof", status);

    const rejected = runPlanHub(root, ["validate"]);
    assert.notEqual(rejected.status, 0);
    assert.match(rejected.stderr, /legacy_unrecorded.*pre-policy/);

    status.workflow.created_at = "2026-04-30T00:00:00.000Z";
    writeStatus(root, "active", "legacy-proof", status);

    assert.equal(runPlanHub(root, ["validate"]).status, 0);

    status.history.push(
      {
        timestamp: "2026-08-12T10:00:00.000Z",
        actor: "human",
        lane: "state_api",
        status: "in_progress",
        branch: null,
        note: "Reopened after the receipt policy boundary",
      },
      {
        timestamp: "2026-08-12T11:00:00.000Z",
        actor: "human",
        lane: "state_api",
        status: "completed",
        branch: null,
        note: "Closed again after the receipt policy boundary",
      },
    );
    writeStatus(root, "active", "legacy-proof", status);

    const reopened = runPlanHub(root, ["validate"]);
    assert.notEqual(reopened.status, 0);
    assert.match(reopened.stderr, /state_api.*Validation Receipt/);

    writeValidationReceipt(root, "active", "legacy-proof", "state_api");
    assert.equal(runPlanHub(root, ["validate"]).status, 0);
  }));

test("Validation Receipt debt baseline is exact, owner-bound, expiry-bound, and bidirectional", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "receipt-debt", "--stage", "active"]).status, 0);
    recordEvalEvidence(root, "active", "receipt-debt");
    const status = readStatus(root, "active", "receipt-debt");
    status.workflow.created_at = "2026-08-12T10:00:00.000Z";
    status.lanes.qa_pass_1.status = "passed";
    status.history.push({
      timestamp: "2026-08-12T11:00:00.000Z",
      actor: "human",
      lane: "qa_pass_1",
      status: "passed",
      branch: null,
      note: "Receipt debt fixture",
    });
    writeStatus(root, "active", "receipt-debt", status);

    const unbaselined = runPlanHub(root, ["validate"]);
    assert.notEqual(unbaselined.status, 0);
    assert.match(unbaselined.stderr, /qa_pass_1.*Validation Receipt.*Tested implementation commit SHA/);

    const entry = {
      feature: "receipt-debt",
      lane: "qa_pass_1",
      owner: "claude",
      expires_at: "2099-01-01T00:00:00.000Z",
      burn_down: "Run fresh QA proof and replace the incomplete handoff receipt.",
    };
    writeValidationReceiptDebt(root, [entry]);
    const baselined = runPlanHub(root, ["validate"]);
    assert.equal(baselined.status, 0, baselined.stderr);
    assert.match(baselined.stdout, /Validation Receipt debt \(1 temporarily baselined lane gap\)/);
    assert.match(baselined.stdout, /receipt-debt\/qa_pass_1.*owner=claude.*expires=2099-01-01/);

    writeValidationReceiptDebt(root, [{ ...entry, owner: "codex" }]);
    const wrongOwner = runPlanHub(root, ["validate"]);
    assert.notEqual(wrongOwner.status, 0);
    assert.match(wrongOwner.stderr, /baseline owner "codex" does not match lane owner "claude"/);

    writeValidationReceiptDebt(root, [{ ...entry, expires_at: "2000-01-01T00:00:00.000Z" }]);
    const expired = runPlanHub(root, ["validate"]);
    assert.notEqual(expired.status, 0);
    assert.match(expired.stderr, /baseline expired at 2000-01-01T00:00:00.000Z/);

    writeValidationReceiptDebt(root, [entry]);
    writeValidationReceipt(root, "active", "receipt-debt", "qa_pass_1");
    const stale = runPlanHub(root, ["validate"]);
    assert.notEqual(stale.status, 0);
    assert.match(stale.stderr, /stale Validation Receipt debt baseline entry receipt-debt\/qa_pass_1/);

    writeValidationReceiptDebt(root, []);
    assert.equal(runPlanHub(root, ["validate"]).status, 0);
  }));

test("an active hub that claims a lane passed needs evidence for that lane's acceptance checks", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "eval-gate", "--stage", "active"]).status, 0);
    claimQaPassOne(root, "active", "eval-gate");
    const path = evalPath(root, "active", "eval-gate");
    const scaffolded = readFileSync(path, "utf8");
    const withRow = (evidence, extraRow = "") =>
      scaffolded.replace(
        "| AC-4 | QA review | | `qa_pass_1` | |",
        `| AC-4 | QA review | | \`qa_pass_1\` | ${evidence} |${extraRow}`,
      );

    const empty = runPlanHub(root, ["validate"]);
    assert.notEqual(empty.status, 0);
    assert.match(
      empty.stderr,
      /active\/eval-gate: lane "qa_pass_1" is passed but eval\.md records no evidence for acceptance check AC-4$/m,
    );

    const sharedRow = "\n| AC-6 | Shared review | | `qa-pass-1`, `ui` | |";
    writeFileSync(path, withRow("`pending`", sharedRow));
    const pending = runPlanHub(root, ["validate"]);
    assert.notEqual(pending.status, 0);
    assert.match(pending.stderr, /records no evidence for acceptance checks AC-4, AC-6$/m);

    writeFileSync(path, withRow("`node --test` passed; report in handoffs/claude-qa-pass-1.md", sharedRow));
    const stillShared = runPlanHub(root, ["validate"]);
    assert.notEqual(stillShared.status, 0);
    assert.match(stillShared.stderr, /records no evidence for acceptance check AC-6$/m);

    writeFileSync(path, withRow("`node --test` passed; report in handoffs/claude-qa-pass-1.md"));
    const recorded = runPlanHub(root, ["validate"]);
    assert.equal(recorded.status, 0, recorded.stderr);

    writeFileSync(path, withRow("` `"));
    const backticksOnly = runPlanHub(root, ["validate"]);
    assert.notEqual(backticksOnly.status, 0);
    assert.match(backticksOnly.stderr, /records no evidence for acceptance check AC-4$/m);

    const checks = (...lines) => ["# Eval", "", "## Acceptance Checks", "", ...lines, ""].join("\n");
    writeFileSync(path, checks("ID | Owner | Evidence", "--- | --- | ---", "AC-4 | `qa_pass_1` | `node --test` passed"));
    const pipeless = runPlanHub(root, ["validate"]);
    assert.equal(pipeless.status, 0, pipeless.stderr);

    const fencedTable = ["```bash", "# command output", "| ID | Owner | Evidence |", "|---|---|---|", "| AC-8 | `qa_pass_1` | fenced |", "```"];
    writeFileSync(
      path,
      checks(
        "| ID | Owner | Evidence |",
        "|---|---|---|",
        "| AC-4 | `qa_pass_1` | `node --test` passed |",
        "",
        ...fencedTable,
        "",
        "| ID | Owner | Evidence |",
        "|---|---|---|",
        "| AC-7 | `qa_pass_1` | |",
      ),
    );
    const afterFence = runPlanHub(root, ["validate"]);
    assert.notEqual(afterFence.status, 0);
    assert.match(afterFence.stderr, /records no evidence for acceptance check AC-7$/m);

    writeFileSync(path, checks(...fencedTable));
    const fencedOnly = runPlanHub(root, ["validate"]);
    assert.notEqual(fencedOnly.status, 0);
    assert.match(fencedOnly.stderr, /has no acceptance check owned by `qa_pass_1`/);

    writeFileSync(path, "# Eval\n\n## Acceptance Checks\n\n| ID | Scenario | Required observation |\n|---|---|---|\n| X-1 | a | b |\n");
    const uncheckable = runPlanHub(root, ["validate"]);
    assert.notEqual(uncheckable.status, 0);
    assert.match(uncheckable.stderr, /lane "qa_pass_1" is passed but eval\.md has no acceptance check owned by `qa_pass_1`/);
  }));

test("the eval evidence gate checks only active hubs and accepts exact shrink-only debt", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "backlog-claim", "--stage", "backlog"]).status, 0);
    claimQaPassOne(root, "backlog", "backlog-claim");
    const backlog = runPlanHub(root, ["validate"]);
    assert.equal(backlog.status, 0, backlog.stderr);

    assert.equal(runPlanHub(root, ["move", "--feature", "backlog-claim", "--to", "active"]).status, 0);
    const promoted = runPlanHub(root, ["validate"]);
    assert.notEqual(promoted.status, 0);
    assert.match(
      promoted.stderr,
      /active\/backlog-claim: lane "qa_pass_1" is passed but eval\.md records no evidence for acceptance check AC-4/,
    );
    recordEvalEvidence(root, "active", "backlog-claim");

    assert.equal(runPlanHub(root, ["scaffold", "eval-debt", "--stage", "active"]).status, 0);
    claimQaPassOne(root, "active", "eval-debt");
    writeEvalEvidenceDebt(root, [
      {
        feature: "eval-debt",
        lane: "qa_pass_1",
        owner: "claude",
        expires_at: "2099-01-01T00:00:00.000Z",
        burn_down: "Record the QA pass 1 command and result in eval.md AC-4.",
      },
    ]);
    const baselined = runPlanHub(root, ["validate"]);
    assert.equal(baselined.status, 0, baselined.stderr);
    assert.match(baselined.stdout, /eval evidence debt \(1 temporarily baselined lane gap\)/);
    assert.match(baselined.stdout, /eval-debt\/qa_pass_1.*owner=claude/);

    recordEvalEvidence(root, "active", "eval-debt");
    const stale = runPlanHub(root, ["validate"]);
    assert.notEqual(stale.status, 0);
    assert.match(stale.stderr, /stale eval evidence debt baseline entry eval-debt\/qa_pass_1/);

    writeEvalEvidenceDebt(root, []);
    assert.equal(runPlanHub(root, ["validate"]).status, 0);
  }));

test("an active hub cannot be archived past the eval evidence gate", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "eval-closeout", "--stage", "active"]).status, 0);
    claimQaPassOne(root, "active", "eval-closeout");
    const archive = ["move", "--feature", "eval-closeout", "--to", "archive", "--reason", "Closeout fixture."];

    const refused = runPlanHub(root, archive);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /lane "qa_pass_1" is passed but eval\.md records no evidence for acceptance check AC-4/);
    assert.equal(existsSync(join(root, ".plans", "active", "eval-closeout")), true);

    recordEvalEvidence(root, "active", "eval-closeout");
    const archived = runPlanHub(root, archive);
    assert.equal(archived.status, 0, archived.stderr);
    assert.equal(existsSync(join(root, ".plans", "active", "eval-closeout")), false);
  }));

test("active backlog and idea hubs require valid taxonomy", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "taxonomy-required", "--stage", "backlog"]).status, 0);
    const status = readStatus(root, "backlog", "taxonomy-required");
    delete status.taxonomy;
    writeStatus(root, "backlog", "taxonomy-required", status);

    const missing = runPlanHub(root, ["validate"]);
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /taxonomy is required/);

    status.taxonomy = {
      initiative: "unknown",
      tracks: ["shared", "mystery"],
      work_types: ["implementation", "unknown"],
      surfaces: ["packages/shared", "/absolute/path"],
      depends_on_features: [],
    };
    writeStatus(root, "backlog", "taxonomy-required", status);

    const invalid = runPlanHub(root, ["validate"]);
    assert.notEqual(invalid.status, 0);
    assert.match(invalid.stderr, /taxonomy.initiative/);
    assert.match(invalid.stderr, /taxonomy.tracks/);
    assert.match(invalid.stderr, /taxonomy.work_types/);
    assert.match(invalid.stderr, /taxonomy.surfaces/);
  }));

test("taxonomy depends_on_features must reference formal hubs", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "known-dependency", "--stage", "backlog"]).status, 0);
    assert.equal(runPlanHub(root, ["scaffold", "dependent-hub", "--stage", "backlog"]).status, 0);
    const status = readStatus(root, "backlog", "dependent-hub");
    status.taxonomy.depends_on_features = ["known-dependency", "missing-dependency"];
    writeStatus(root, "backlog", "dependent-hub", status);

    const invalid = runPlanHub(root, ["validate"]);
    assert.notEqual(invalid.status, 0);
    assert.match(invalid.stderr, /taxonomy.depends_on_features.*missing-dependency/);

    status.taxonomy.depends_on_features = ["known-dependency"];
    writeStatus(root, "backlog", "dependent-hub", status);

    assert.equal(runPlanHub(root, ["validate"]).status, 0);
  }));

test("summary filters hubs by initiative and track", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "yield-hub", "--stage", "active"]).status, 0);
    assert.equal(runPlanHub(root, ["scaffold", "agent-hub", "--stage", "backlog"]).status, 0);

    const yieldStatus = readStatus(root, "active", "yield-hub");
    yieldStatus.taxonomy = {
      initiative: "yield-to-impact",
      tracks: ["shared", "hub"],
      work_types: ["implementation", "qa"],
      surfaces: ["packages/shared", "packages/hub"],
      depends_on_features: [],
    };
    writeStatus(root, "active", "yield-hub", yieldStatus);

    const agentStatus = readStatus(root, "backlog", "agent-hub");
    agentStatus.taxonomy = {
      initiative: "agent-platform",
      tracks: ["agent", "ops"],
      work_types: ["observability", "implementation"],
      surfaces: ["packages/agent"],
      depends_on_features: [],
    };
    writeStatus(root, "backlog", "agent-hub", agentStatus);

    const initiative = runPlanHub(root, ["summary", "--initiative", "yield-to-impact", "--json"]);
    assert.equal(initiative.status, 0, initiative.stderr);
    assert.deepEqual(
      JSON.parse(initiative.stdout).map((item) => item.slug),
      ["yield-hub"],
    );

    const track = runPlanHub(root, ["summary", "--track", "agent", "--json"]);
    assert.equal(track.status, 0, track.stderr);
    assert.deepEqual(
      JSON.parse(track.stdout).map((item) => item.slug),
      ["agent-hub"],
    );
  }));

test("summary preserves stage status for research-only hubs with no implementation lanes", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "research-only", "--stage", "backlog"]).status, 0);
    const status = readStatus(root, "backlog", "research-only");
    status.taxonomy = {
      initiative: "environmental-data",
      tracks: ["docs"],
      work_types: ["research"],
      surfaces: [],
      depends_on_features: [],
    };
    for (const laneName of ["ui", "state_api", "contracts"]) {
      status.lanes[laneName].status = "n/a";
      status.lanes[laneName].tdd = {
        mode: "not_applicable",
        status: "pending",
        red: { command: "", evidence: "" },
        green: { command: "", evidence: "" },
        note: "Research-only hub with no behavior-changing implementation lane.",
      };
    }
    status.lanes.qa_pass_1.status = "n/a";
    status.lanes.qa_pass_2.status = "n/a";
    writeStatus(root, "backlog", "research-only", status);

    const summary = runPlanHub(root, ["summary", "--json"]);
    assert.equal(summary.status, 0, summary.stderr);
    const item = JSON.parse(summary.stdout).find((entry) => entry.slug === "research-only");
    assert.equal(item.overall_status, "backlog");
  }));

test("summary preserves an explicit lifecycle blocker when all lanes are terminal", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "proof-blocked", "--stage", "active"]).status, 0);
    const status = readStatus(root, "active", "proof-blocked");
    status.workflow.overall_status = "blocked";
    for (const lane of Object.values(status.lanes)) {
      lane.status = "passed";
    }
    writeStatus(root, "active", "proof-blocked", status);

    const summary = runPlanHub(root, ["summary", "--json"]);
    assert.equal(summary.status, 0, summary.stderr);
    const item = JSON.parse(summary.stdout).find((entry) => entry.slug === "proof-blocked");
    assert.equal(item.overall_status, "blocked");
  }));

test("archive closeouts append a ledger row and delete the hub", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "archived-hub", "--stage", "active"]).status, 0);
    const moved = runPlanHub(root, [
      "move",
      "--feature",
      "archived-hub",
      "--to",
      "archive",
      "--resolution",
      "closed",
      "--reason",
      "Fixture closeout.",
    ]);
    assert.equal(moved.status, 0, moved.stderr);
    assert.match(moved.stdout, /git history is the archive/);

    assert.equal(existsSync(join(root, ".plans", "active", "archived-hub")), false);
    assert.equal(existsSync(join(root, ".plans", "archive", "archived-hub")), false);
    const ledger = readFileSync(join(root, ".plans", "ARCHIVE.md"), "utf8");
    assert.match(ledger, /# Archived Plan Ledger/);
    const row = ledger.split("\n").find((line) => line.includes("`archived-hub`"));
    assert.ok(row, ledger);
    assert.match(row, /\| closed \|/);
    assert.match(row, /`\.plans\/active\/archived-hub`/);
    assert.match(row, /Fixture closeout\./);
    assert.equal(runPlanHub(root, ["validate"]).status, 0);

    assert.equal(runPlanHub(root, ["scaffold", "second-hub", "--stage", "backlog"]).status, 0);
    assert.equal(
      runPlanHub(root, [
        "move",
        "--feature",
        "second-hub",
        "--to",
        "archive",
        "--resolution",
        "closed",
        "--reason",
        "Second closeout.",
      ]).status,
      0,
    );
    const appended = readFileSync(join(root, ".plans", "ARCHIVE.md"), "utf8");
    assert.ok(appended.indexOf("`archived-hub`") < appended.indexOf("`second-hub`"));
    assert.equal((appended.match(/# Archived Plan Ledger/g) || []).length, 1);
  }));

test("a failed archive releases the archive lock", () =>
  withFixture((root) => {
    const lock = join(root, ".plans", "_templates", ".archive.lock");
    const archive = (slug) =>
      runPlanHub(root, [
        "move",
        "--feature",
        slug,
        "--to",
        "archive",
        "--resolution",
        "closed",
        "--reason",
        "Fixture closeout.",
      ]);
    assert.equal(runPlanHub(root, ["scaffold", "linked-hub", "--stage", "active"]).status, 0);
    const status = readStatus(root, "active", "linked-hub");
    status.links.ui_handoff = "handoffs/claude-ui.md";
    writeStatus(root, "active", "linked-hub", status);

    const refused = archive("linked-hub");
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /archive links must reference top-level files/);
    assert.equal(existsSync(lock), false);

    const missing = archive("missing-hub");
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr, /Could not find feature "missing-hub"/);
    assert.equal(existsSync(lock), false);

    delete status.links.ui_handoff;
    writeStatus(root, "active", "linked-hub", status);
    const archived = archive("linked-hub");
    assert.equal(archived.status, 0, archived.stderr);
  }));

test("linear-sync manifest keeps backlog hubs parent-only", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "linear-fixture", "--stage", "backlog"]).status, 0);
    const status = readStatus(root, "backlog", "linear-fixture");
    status.taxonomy = {
      initiative: "yield-to-impact",
      tracks: ["app", "shared"],
      work_types: ["implementation", "qa"],
      surfaces: ["packages/app", "packages/shared"],
      depends_on_features: [],
    };
    status.lanes.contracts.status = "n/a";
    writeStatus(root, "backlog", "linear-fixture", status);

    const result = runPlanHub(root, ["linear-sync", "--feature", "linear-fixture", "--json"]);
    assert.equal(result.status, 0, result.stderr);

    const manifest = JSON.parse(result.stdout);
    assert.equal(manifest.feature.slug, "linear-fixture");
    assert.equal(manifest.feature.path, ".plans/backlog/linear-fixture/");
    assert.equal(manifest.parent.action, "create");
    assert.equal(manifest.parent.title, "Linear Fixture roadmap");
    assert.deepEqual(manifest.parent.labels, [
      "architecture",
      "client",
      "green-goods",
      "plans",
    ]);
    assert.deepEqual(manifest.lanes, []);
    assert.match(manifest.warnings.join("\n"), /missing Linear parent issue/);
    assert.match(manifest.warnings.join("\n"), /unprojected/);
    assert.doesNotMatch(manifest.warnings.join("\n"), /missing Linear issue for lane/);
  }));

test("linear-sync manifest creates actionable lane issues for active hubs", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "active-linear-fixture", "--stage", "active"]).status, 0);
    const status = readStatus(root, "active", "active-linear-fixture");
    status.taxonomy = {
      initiative: "yield-to-impact",
      tracks: ["app", "shared"],
      work_types: ["implementation", "qa"],
      surfaces: ["packages/app", "packages/shared"],
      depends_on_features: [],
    };
    status.lanes.contracts.status = "n/a";
    writeStatus(root, "active", "active-linear-fixture", status);

    const result = runPlanHub(root, ["linear-sync", "--feature", "active-linear-fixture", "--json"]);
    assert.equal(result.status, 0, result.stderr);

    const manifest = JSON.parse(result.stdout);
    assert.equal(manifest.feature.slug, "active-linear-fixture");
    assert.equal(manifest.feature.path, ".plans/active/active-linear-fixture/");
    assert.equal(manifest.parent.action, "create");
    assert.equal(manifest.parent.title, "Active Linear Fixture roadmap");
    assert.deepEqual(
      manifest.lanes.map((lane) => [lane.lane, lane.action, lane.title, lane.state]),
      [
        ["ui", "create", "Build the interface for Active Linear Fixture", "Todo"],
        ["state_api", "create", "Build the data and API layer for Active Linear Fixture", "Todo"],
      ],
    );
    assert.deepEqual(manifest.lanes[0].labels, [
      "build",
      "client",
      "green-goods",
      "plans",
    ]);
    assert.deepEqual(manifest.lanes[1].labels, [
      "build",
      "green-goods",
      "plans",
      "shared",
    ]);
    for (const lane of manifest.lanes) {
      assert.equal(Object.hasOwn(lane, "branch"), false);
      assert.doesNotMatch(lane.description, /Branch signal/);
      // The handoff must stay plan-relative. `lane.handoff` is stored as
      // `handoffs/<file>.md`, so emitting it bare leaves a Linear-dispatched
      // agent unable to tell which plan hub owns it.
      assert.match(
        lane.description,
        /Handoff: `\.plans\/active\/active-linear-fixture\/handoffs\//,
        "canonical lane body must carry the full plan-relative handoff path",
      );
    }
    assert.match(manifest.warnings.join("\n"), /missing Linear parent issue/);
    assert.match(manifest.warnings.join("\n"), /missing Linear issue for lane ui/);
    assert.match(manifest.warnings.join("\n"), /unprojected/);
  }));

test("terminal implementation lanes and their active parent move to In Review", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "review-linear-fixture", "--stage", "active"]).status, 0);
    recordEvalEvidence(root, "active", "review-linear-fixture");
    const status = readStatus(root, "active", "review-linear-fixture");
    status.linear = {
      parentIssue: "PRD-800",
      syncDirection: "plans_to_linear_visibility",
      laneSyncMode: "lane_issues",
      lastSyncedAt: status.workflow.updated_at,
      lanes: { state_api: { issue: "PRD-801" } },
    };
    status.lanes.ui.status = "n/a";
    status.lanes.contracts.status = "n/a";
    status.lanes.qa_pass_1.status = "n/a";
    status.lanes.qa_pass_2.status = "n/a";
    writeStatus(root, "active", "review-linear-fixture", status);
    const recorded = runPlanHub(root, [
      "record-tdd",
      "--feature",
      "review-linear-fixture",
      "--lane",
      "state-api",
      "--red-command",
      "bun run test review-linear-fixture.test.ts",
      "--red-evidence",
      "handoffs/codex-state-api.md#red",
      "--green-command",
      "bun run test review-linear-fixture.test.ts",
      "--green-evidence",
      "handoffs/codex-state-api.md#green",
    ]);
    assert.equal(recorded.status, 0, recorded.stderr);
    writeValidationReceipt(root, "active", "review-linear-fixture", "state_api");
    const passed = runPlanHub(root, [
      "set-lane",
      "--feature",
      "review-linear-fixture",
      "--lane",
      "state-api",
      "--status",
      "passed",
    ]);
    assert.equal(passed.status, 0, passed.stderr);

    const result = runPlanHub(root, ["linear-sync", "--feature", "review-linear-fixture", "--json"]);
    assert.equal(result.status, 0, result.stderr);
    const manifest = JSON.parse(result.stdout);
    assert.equal(Object.hasOwn(manifest.parent, "state"), false);
    assert.equal(manifest.parent.stateFloor, "In Review");
    assert.deepEqual(manifest.parent.advanceStateFrom, ["Triage", "Backlog", "Todo", "In Progress"]);
    assert.deepEqual(
      manifest.lanes.map((lane) => [lane.lane, lane.issue, lane.stateFloor, lane.advanceStateFrom]),
      [["state_api", "PRD-801", "In Review", ["Triage", "Backlog", "Todo", "In Progress"]]],
    );
    assert.equal(Object.hasOwn(manifest.lanes[0], "state"), false);
  }));

// Existing mirrors can be Done/Canceled or research In Progress while local lanes
// remain uncertified. Preserved mirrors must emit no mutable issue fields.
for (const stage of ["ideas", "backlog", "active"]) {
  test(`linear-sync preserves existing parent records for reconciled ${stage} hubs`, () =>
    withFixture((root) => {
      assert.equal(runPlanHub(root, ["scaffold", "preserved-parent", "--stage", stage]).status, 0);
      const status = readStatus(root, stage, "preserved-parent");
      status.linear = {
        parentIssue: "RESR-9",
        laneSyncMode: "parent_only",
        stateSyncMode: "preserve_existing",
      };
      if (stage === "ideas") status.workflow.resolution = "cancelled";
      writeStatus(root, stage, "preserved-parent", status);
      const result = runPlanHub(root, ["linear-sync", "--feature", "preserved-parent", "--json"]);
      assert.equal(result.status, 0, result.stderr);
      const manifest = JSON.parse(result.stdout);
      assert.deepEqual(manifest.parent, { action: "preserve", issue: "RESR-9" });
      assert.equal(manifest.stateSyncMode, "preserve_existing");
      assert.match(manifest.warnings.join("\n"), /existing Linear records/);
    }));
}

test("linear-sync preserves existing canonical and execution records but initializes new issues", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "preserved-lanes", "--stage", "active"]).status, 0);
    const status = readStatus(root, "active", "preserved-lanes");
    status.linear = {
      parentIssue: "PRD-650",
      laneSyncMode: "lane_issues",
      stateSyncMode: "preserve_existing",
      lanes: { qa_pass_1: { issue: "PRD-729" } },
    };
    status.lanes.qa_pass_1.manual_blocked = true;
    status.lanes.qa_pass_1.blocked_reason = "Historical proof reconciliation remains.";
    status.execution_sub_lanes = {
      retained_source: {
        machine_lane: "state_api",
        owner: "codex",
        status: "blocked",
        blocked_reason: "Source delivered; receipt reconciliation remains.",
        branch: null,
        depends_on: [],
        handoff: "handoffs/codex-state-api.md",
        linear: { sync: true, issue: "PRD-700", parentIssue: "PRD-650" },
      },
      fresh_work: {
        machine_lane: "ui",
        owner: "claude",
        status: "todo",
        branch: null,
        depends_on: [],
        handoff: "handoffs/claude-ui.md",
        linear: { sync: true, issue: null, parentIssue: "PRD-650" },
      },
    };
    writeStatus(root, "active", "preserved-lanes", status);
    const result = runPlanHub(root, ["linear-sync", "--feature", "preserved-lanes", "--json"]);
    assert.equal(result.status, 0, result.stderr);
    const manifest = JSON.parse(result.stdout);
    const preserved = [manifest.parent, ...manifest.lanes].filter((record) => record.action === "preserve");
    assert.deepEqual(preserved, [
      { action: "preserve", issue: "PRD-650" },
      { action: "preserve", issue: "PRD-700", lane: "retained_source" },
      { action: "preserve", issue: "PRD-729", lane: "qa_pass_1" },
    ]);
    assert.equal([manifest.parent, ...manifest.lanes].some((record) => record.action === "update"), false);
    const created = manifest.lanes.find((record) => record.lane === "fresh_work");
    assert.equal(created.action, "create");
    assert.equal(created.state, "Todo");
    assert.equal(created.title, "Fresh Work for Preserved Lanes");
    assert.match(created.description, /handoffs\/claude-ui\.md/);
    assert.equal(created.parentId, "PRD-650");
  }));

// Preservation verifies all recorded mirrors even when dispatch selection excludes
// inactive, terminal, aggregate or sync-disabled lanes. It creates no missing mirror.
for (const stage of ["ideas", "backlog", "active"]) {
  for (const laneSyncMode of ["parent_only", "lane_issues"]) {
    test(`linear-sync includes all recorded mirrors for ${stage} ${laneSyncMode} preservation`, () =>
      withFixture((root) => {
        assert.equal(runPlanHub(root, ["scaffold", "all-mirrors", "--stage", stage]).status, 0);
        recordEvalEvidence(root, stage, "all-mirrors");
        const status = readStatus(root, stage, "all-mirrors");
        const canonical = ["ui", "state_api", "contracts", "qa_pass_1", "qa_pass_2"];
        status.linear = {
          parentIssue: "PRD-780",
          laneSyncMode,
          stateSyncMode: "preserve_existing",
          lanes: Object.fromEntries(canonical.map((lane, i) => [lane, { issue: `PRD-${785 + i}` }])),
        };
        for (const [i, lane] of canonical.entries()) {
          status.lanes[lane].status = ["n/a", "skipped", "todo", "passed", "completed"][i];
        }
        status.execution_sub_lanes = Object.fromEntries([false, true].map((sync, i) => [
          `historical_${i}`,
          {
            machine_lane: "state_api", owner: "codex", status: "n/a", branch: null,
            depends_on: [], handoff: "handoffs/codex-state-api.md",
            linear: { sync, issue: `PRD-${790 + i}`, parentIssue: "PRD-780" },
          },
        ]));
        writeStatus(root, stage, "all-mirrors", status);
        mkdirSync(join(root, ".plans", stage, "all-mirrors", "handoffs"), { recursive: true });
        writeValidationReceipt(root, stage, "all-mirrors", "qa_pass_1");
        writeValidationReceipt(root, stage, "all-mirrors", "qa_pass_2");
        const result = runPlanHub(root, ["linear-sync", "--feature", "all-mirrors", "--json"]);
        assert.equal(result.status, 0, result.stderr);
        const manifest = JSON.parse(result.stdout);
        assert.deepEqual(manifest.parent, { action: "preserve", issue: "PRD-780" });
        assert.deepEqual(
          manifest.lanes.map((r) => [r.lane, r.issue]).sort(),
          [...canonical.map((lane, i) => [lane, `PRD-${785 + i}`]),
            ["historical_0", "PRD-790"], ["historical_1", "PRD-791"]].sort(),
        );
        for (const record of manifest.lanes) {
          assert.equal(record.action, "preserve");
          assert.deepEqual(Object.keys(record).sort(), ["action", "issue", "lane"]);
        }
      }));
  }
}

test("linear-sync rejects an unknown state sync mode", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "invalid-state-mode", "--stage", "ideas"]).status, 0);
    const status = readStatus(root, "ideas", "invalid-state-mode");
    status.linear = { parentIssue: "RESR-71", stateSyncMode: "force_done" };
    writeStatus(root, "ideas", "invalid-state-mode", status);
    const result = runPlanHub(root, ["linear-sync", "--feature", "invalid-state-mode", "--json"]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /linear.stateSyncMode/);
  }));

test("linear-sync chooses package labels by lane for cross-package plans", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "lane-label-fixture", "--stage", "active"]).status, 0);
    const status = readStatus(root, "active", "lane-label-fixture");
    status.taxonomy = {
      initiative: "agent-platform",
      tracks: ["agent", "app", "contracts", "shared"],
      work_types: ["implementation", "qa"],
      surfaces: ["packages/agent", "packages/app", "packages/contracts", "packages/shared"],
      depends_on_features: [],
    };
    writeStatus(root, "active", "lane-label-fixture", status);

    const result = runPlanHub(root, ["linear-sync", "--feature", "lane-label-fixture", "--json"]);
    assert.equal(result.status, 0, result.stderr);
    const manifest = JSON.parse(result.stdout);
    assert.deepEqual(manifest.parent.labels, [
      "agent",
      "architecture",
      "green-goods",
      "plans",
    ]);
    assert.deepEqual(
      Object.fromEntries(manifest.lanes.map((lane) => [lane.lane, lane.labels])),
      {
        ui: ["build", "client", "green-goods", "plans"],
        state_api: ["build", "green-goods", "plans", "shared"],
        contracts: ["build", "contracts", "green-goods", "plans"],
      },
    );
  }));

test("linear-sync omits package labels on research-only plans", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "research-only-linear", "--stage", "backlog"]).status, 0);
    const status = readStatus(root, "backlog", "research-only-linear");
    status.taxonomy = {
      initiative: "environmental-data",
      tracks: ["contracts", "shared"],
      work_types: ["research"],
      surfaces: [],
      depends_on_features: [],
    };
    for (const laneName of ["ui", "state_api", "contracts"]) {
      status.lanes[laneName].status = "n/a";
      status.lanes[laneName].tdd = {
        mode: "not_applicable",
        status: "pending",
        red: { command: "", evidence: "" },
        green: { command: "", evidence: "" },
        note: "Research-only hub, no implementation lane.",
      };
    }
    status.lanes.qa_pass_1.status = "n/a";
    status.lanes.qa_pass_2.status = "n/a";
    writeStatus(root, "backlog", "research-only-linear", status);

    const result = runPlanHub(root, ["linear-sync", "--feature", "research-only-linear", "--json"]);
    assert.equal(result.status, 0, result.stderr);
    const manifest = JSON.parse(result.stdout);
    assert.deepEqual(
      manifest.parent.labels,
      ["architecture", "green-goods", "plans"],
      `research-only parent should carry no package label, got: ${manifest.parent.labels.join(", ")}`,
    );
  }));

test("linear-sync labels docs-owned state lanes as docs work", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "docs-lane-fixture", "--stage", "active"]).status, 0);
    const status = readStatus(root, "active", "docs-lane-fixture");
    status.taxonomy = {
      initiative: "public-experience",
      tracks: ["docs", "hub", "app"],
      work_types: ["maintenance", "review"],
      surfaces: ["docs", "packages/hub", "packages/app"],
      depends_on_features: [],
    };
    status.lanes.ui.status = "n/a";
    status.lanes.ui.tdd = {
      mode: "not_applicable",
      status: "pending",
      red: { command: "", evidence: "" },
      green: { command: "", evidence: "" },
      note: "Docs lane fixture has no UI lane.",
    };
    status.lanes.contracts.status = "n/a";
    status.lanes.contracts.tdd = {
      mode: "not_applicable",
      status: "pending",
      red: { command: "", evidence: "" },
      green: { command: "", evidence: "" },
      note: "Docs lane fixture has no contracts lane.",
    };
    writeStatus(root, "active", "docs-lane-fixture", status);

    const result = runPlanHub(root, ["linear-sync", "--feature", "docs-lane-fixture", "--json"]);
    assert.equal(result.status, 0, result.stderr);
    const manifest = JSON.parse(result.stdout);
    assert.equal(manifest.lanes[0].lane, "state_api");
    assert.deepEqual(manifest.lanes[0].labels, ["build", "docs", "green-goods", "plans"]);
  }));

test("linear-sync excludes QA lanes until dependencies are done or manually blocked", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "qa-linear-fixture", "--stage", "active"]).status, 0);
    let status = readStatus(root, "active", "qa-linear-fixture");
    status.lanes.ui.tdd = {
      mode: "not_applicable",
      status: "pending",
      red: { command: "", evidence: "" },
      green: { command: "", evidence: "" },
      note: "Fixture lane not needed.",
    };
    status.lanes.ui.status = "n/a";
    status.lanes.state_api.tdd = {
      mode: "not_applicable",
      status: "pending",
      red: { command: "", evidence: "" },
      green: { command: "", evidence: "" },
      note: "Fixture lane not needed.",
    };
    status.lanes.state_api.status = "n/a";
    status.lanes.contracts.status = "todo";
    writeStatus(root, "active", "qa-linear-fixture", status);

    let result = runPlanHub(root, ["linear-sync", "--feature", "qa-linear-fixture", "--json"]);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(
      JSON.parse(result.stdout).lanes.map((lane) => lane.lane),
      ["contracts"],
    );

    status = readStatus(root, "active", "qa-linear-fixture");
    status.lanes.contracts.tdd = {
      mode: "not_applicable",
      status: "pending",
      red: { command: "", evidence: "" },
      green: { command: "", evidence: "" },
      note: "Fixture lane not needed.",
    };
    status.lanes.contracts.status = "n/a";
    status.lanes.qa_pass_1.status = "blocked";
    status.lanes.qa_pass_1.manual_blocked = true;
    writeStatus(root, "active", "qa-linear-fixture", status);

    result = runPlanHub(root, ["linear-sync", "--feature", "qa-linear-fixture", "--json"]);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(
      JSON.parse(result.stdout).lanes.map((lane) => lane.lane),
      ["qa_pass_1"],
    );
  }));

test("linear-sync treats legacy linear.issue as the parent issue", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "legacy-linear", "--stage", "backlog"]).status, 0);
    const status = readStatus(root, "backlog", "legacy-linear");
    status.linear = {
      issue: "PRD-351",
      project: "completed-umbrella-project",
      syncDirection: "plans_to_linear_visibility",
      lastSyncedAt: "2026-05-03T01:35:00.000Z",
    };
    writeStatus(root, "backlog", "legacy-linear", status);

    const result = runPlanHub(root, ["linear-sync", "--feature", "legacy-linear", "--json"]);
    assert.equal(result.status, 0, result.stderr);
    const manifest = JSON.parse(result.stdout);
    assert.equal(manifest.parent.action, "update");
    assert.equal(manifest.parent.issue, "PRD-351");
    assert.equal(manifest.routing.project, null);
    assert.match(manifest.warnings.join("\n"), /legacy linear.issue/);
    assert.match(manifest.warnings.join("\n"), /Legacy linear.project ignored/);
  }));

test("ready-lane list exposes linear sync warnings before implementation handoff", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "list-linear-warning", "--stage", "active"]).status, 0);

    const result = runPlanHub(root, [
      "list",
      "--agent",
      "codex",
      "--lane",
      "state-api",
      "--stage",
      "active",
      "--json",
    ]);
    assert.equal(result.status, 0, result.stderr);

    const [item] = JSON.parse(result.stdout);
    assert.equal(item.slug, "list-linear-warning");
    assert.match(item.linear_sync_warnings.join("\n"), /missing Linear parent issue/);
    assert.match(item.linear_sync_warnings.join("\n"), /missing Linear issue for lane state_api/);
  }));

test("parent-only lane sync suppresses active lane issue actions and warnings", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "parent-only-linear", "--stage", "active"]).status, 0);
    const status = readStatus(root, "active", "parent-only-linear");
    status.linear = {
      parentIssue: null,
      syncDirection: "plans_to_linear_visibility",
      laneSyncMode: "parent_only",
      lastSyncedAt: "2026-07-06T00:00:00.000Z",
    };
    status.lanes.ui.status = "in_progress";
    writeStatus(root, "active", "parent-only-linear", status);

    const createSync = runPlanHub(root, ["linear-sync", "--feature", "parent-only-linear", "--json"]);
    assert.equal(createSync.status, 0, createSync.stderr);
    const createManifest = JSON.parse(createSync.stdout);
    assert.equal(createManifest.parent.action, "create");
    assert.equal(createManifest.parent.state, "In Progress");
    assert.match(createManifest.parent.description, /Lanes are not mirrored as child issues/);
    // The parent record carries state and priority only; milestone, due date,
    // and blocker relations live on lane records, which parent_only never
    // creates. The body must not promise them here. Its Linear state is
    // stage-derived, so it must not claim to carry the overall status either.
    assert.doesNotMatch(createManifest.parent.description, /dates,? and dependencies live on this issue/);
    assert.match(createManifest.parent.description, /The plan hub owns the overall status/);
    assert.doesNotMatch(createManifest.parent.description, /This issue carries the overall status/);

    status.linear.parentIssue = "PRD-900";
    writeStatus(root, "active", "parent-only-linear", status);

    const sync = runPlanHub(root, ["linear-sync", "--feature", "parent-only-linear", "--json"]);
    assert.equal(sync.status, 0, sync.stderr);
    const manifest = JSON.parse(sync.stdout);
    assert.equal(manifest.parent.action, "update");
    assert.equal(manifest.parent.issue, "PRD-900");
    assert.equal(Object.hasOwn(manifest.parent, "title"), false);
    assert.equal(Object.hasOwn(manifest.parent, "description"), false);
    assert.equal(Object.hasOwn(manifest.parent, "state"), false);
    assert.equal(manifest.parent.stateFloor, "In Progress");
    assert.deepEqual(manifest.parent.advanceStateFrom, ["Triage", "Backlog", "Todo"]);
    assert.equal(manifest.laneSyncMode, "parent_only");
    assert.deepEqual(manifest.lanes, []);
    assert.equal(manifest.warnings.some((warning) => warning.includes("Plan is missing Linear issue for lane")), false);

    const list = runPlanHub(root, [
      "list",
      "--agent",
      "codex",
      "--lane",
      "state-api",
      "--stage",
      "active",
      "--json",
    ]);
    assert.equal(list.status, 0, list.stderr);
    const [item] = JSON.parse(list.stdout);
    assert.equal(item.slug, "parent-only-linear");
    assert.equal(item.linear_sync_warnings.some((warning) => warning.includes("Plan is missing Linear issue for lane")), false);
  }));

test("linear-sync uses execution sub-lanes without duplicating aggregate implementation lanes", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "execution-linear", "--stage", "active"]).status, 0);
    const status = readStatus(root, "active", "execution-linear");
    status.linear = {
      parentIssue: "PRD-1000",
      project: "Execution Project",
      milestones: {
        build: "2026-07-31",
        release: "2026-08-12",
      },
      operationalCheckpoints: {
        settlement_evidence: "2026-09-30",
      },
      syncDirection: "plans_to_linear_visibility",
      laneSyncMode: "lane_issues",
      lastSyncedAt: "2026-07-20T00:00:00.000Z",
      lanes: {
        qa_pass_1: { issue: "PRD-1003", milestone: "build" },
        qa_pass_2: { issue: "PRD-1004", milestone: "build" },
      },
    };
    status.execution_sub_lanes = {
      contracts: {
        machine_lane: "contracts",
        owner: "codex",
        status: "ready",
        branch: "feature/commitment-pooling-contracts",
        depends_on: [],
        handoff: "handoffs/codex-contracts.md",
        linear: { sync: true, issue: "PRD-1001", parentIssue: "PRD-1000", milestone: "build" },
      },
      settlement_evidence: {
        machine_lane: null,
        owner: "human",
        status: "blocked",
        blocked_reason: "Definition inputs are not locked.",
        branch: null,
        depends_on: ["contracts"],
        handoff: "handoffs/codex-state-api.md",
        linear: {
          sync: true,
          issue: null,
          parentIssue: null,
          milestone: null,
          dueDate: "2026-09-30",
        },
      },
    };
    writeStatus(root, "active", "execution-linear", status);

    const result = runPlanHub(root, ["linear-sync", "--feature", "execution-linear", "--json"]);
    assert.equal(result.status, 0, result.stderr);
    const manifest = JSON.parse(result.stdout);
    assert.deepEqual(manifest.lanes.map((lane) => lane.lane), [
      "contracts",
      "settlement_evidence",
      "qa_pass_1",
      "qa_pass_2",
    ]);
    assert.deepEqual(manifest.warnings, []);
    assert.equal(manifest.lanes[0].issue, "PRD-1001");
    assert.equal(manifest.lanes[0].parentId, "PRD-1000");
    assert.equal(Object.hasOwn(manifest.lanes[0], "branch"), false);
    assert.equal(Object.hasOwn(manifest.lanes[0], "title"), false);
    assert.equal(Object.hasOwn(manifest.lanes[0], "description"), false);
    assert.equal(Object.hasOwn(manifest.lanes[0], "state"), false);
    assert.equal(manifest.lanes[0].stateFloor, "Todo");
    assert.deepEqual(manifest.lanes[0].advanceStateFrom, ["Triage", "Backlog"]);
    assert.deepEqual(manifest.lanes[0].milestone, { key: "build", targetDate: "2026-07-31" });
    assert.equal(Object.hasOwn(manifest.lanes[0], "dueDate"), false);
    assert.deepEqual(manifest.lanes[0].labels, ["build", "contracts", "green-goods", "plans"]);
    assert.equal(manifest.lanes[1].action, "create");
    assert.equal(manifest.lanes[1].title, "Settlement Evidence for Execution Linear");
    assert.equal(manifest.lanes[1].state, "Todo");
    assert.equal(manifest.lanes[1].parentId, null);
    assert.equal(manifest.lanes[1].milestone, null);
    assert.equal(manifest.lanes[1].dueDate, "2026-09-30");
    // A blocked lane's validated blocked_reason must reach the cold Linear
    // reader instead of an unverified "the handoff records it" claim.
    assert.match(
      manifest.lanes[1].description,
      /This lane is blocked: Definition inputs are not locked\./,
    );
    assert.deepEqual(manifest.lanes[1].labels, ["build", "green-goods", "plans"]);
    assert.equal(manifest.lanes.some((lane) => lane.lane === "ui" || lane.lane === "state_api"), false);
    assert.deepEqual(manifest.lanes[2].milestone, { key: "build", targetDate: "2026-07-31" });
    assert.deepEqual(manifest.schedule, {
      milestones: {
        build: "2026-07-31",
        release: "2026-08-12",
      },
      operationalCheckpoints: {
        settlement_evidence: "2026-09-30",
      },
    });
  }));

test("linear-sync update records leave out fields the hub does not record", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "unrecorded-fields", "--stage", "active"]).status, 0);
    const status = readStatus(root, "active", "unrecorded-fields");
    status.linear = {
      parentIssue: "PRD-1500",
      syncDirection: "plans_to_linear_visibility",
      laneSyncMode: "lane_issues",
      lastSyncedAt: "2026-07-20T00:00:00.000Z",
    };
    status.execution_sub_lanes = {
      release_ops: {
        machine_lane: null,
        owner: "human",
        status: "blocked",
        blocked_reason: "Waits for the release window.",
        branch: null,
        depends_on: [],
        handoff: "handoffs/codex-contracts.md",
        linear: { sync: true, issue: "PRD-1501", parentIssue: null },
      },
    };
    writeStatus(root, "active", "unrecorded-fields", status);

    const result = runPlanHub(root, ["linear-sync", "--feature", "unrecorded-fields", "--json"]);
    assert.equal(result.status, 0, result.stderr);
    const manifest = JSON.parse(result.stdout);
    const lane = manifest.lanes.find((record) => record.lane === "release_ops");
    assert.equal(lane.action, "update");
    // A null would tell the applier to clear a parent, milestone, due date, or
    // project someone set in Linear; an absent field leaves that value alone.
    for (const field of ["title", "description", "state", "parentId", "parentRef", "milestone", "dueDate", "project"]) {
      assert.equal(Object.hasOwn(lane, field), false, `${field} is sent on an update`);
    }
    assert.equal(manifest.parent.action, "update");
    assert.equal(Object.hasOwn(manifest.parent, "title"), false);
    assert.equal(Object.hasOwn(manifest.parent, "description"), false);
    assert.equal(Object.hasOwn(manifest.parent, "state"), false);
    assert.equal(Object.hasOwn(manifest.parent, "project"), false);
  }));

test("linear-sync omits title and description on updates while keeping them on creates", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "update-prose-guard", "--stage", "active"]).status, 0);
    const status = readStatus(root, "active", "update-prose-guard");
    status.linear = {
      parentIssue: "PRD-1600",
      syncDirection: "plans_to_linear_visibility",
      laneSyncMode: "lane_issues",
      lastSyncedAt: "2026-09-27T00:00:00.000Z",
      lanes: {
        ui: { issue: "PRD-1601" },
      },
    };
    status.lanes.contracts.status = "n/a";
    status.lanes.contracts.tdd = {
      mode: "not_applicable",
      status: "pending",
      red: { command: "", evidence: "" },
      green: { command: "", evidence: "" },
      note: "Fixture has no contracts lane.",
    };
    writeStatus(root, "active", "update-prose-guard", status);

    const result = runPlanHub(root, ["linear-sync", "--feature", "update-prose-guard", "--json"]);
    assert.equal(result.status, 0, result.stderr);
    const manifest = JSON.parse(result.stdout);

    assert.equal(manifest.parent.action, "update");
    assert.equal(Object.hasOwn(manifest.parent, "title"), false);
    assert.equal(Object.hasOwn(manifest.parent, "description"), false);

    const updatedLane = manifest.lanes.find((record) => record.lane === "ui");
    assert.equal(updatedLane.action, "update");
    assert.equal(Object.hasOwn(updatedLane, "title"), false);
    assert.equal(Object.hasOwn(updatedLane, "description"), false);

    const createdLane = manifest.lanes.find((record) => record.lane === "state_api");
    assert.equal(createdLane.action, "create");
    assert.equal(createdLane.title, "Build the data and API layer for Update Prose Guard");
    assert.match(createdLane.description, /Handoff: `\.plans\/active\/update-prose-guard\/handoffs\//);
  }));

test("linear-sync expresses update states as forward-only floors that never move Done issues backward", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "backlog-floor", "--stage", "backlog"]).status, 0);
    const backlogStatus = readStatus(root, "backlog", "backlog-floor");
    backlogStatus.linear = {
      parentIssue: "PRD-1700",
      syncDirection: "plans_to_linear_visibility",
      laneSyncMode: "parent_only",
    };
    writeStatus(root, "backlog", "backlog-floor", backlogStatus);

    const backlogManifest = JSON.parse(
      runPlanHub(root, ["linear-sync", "--feature", "backlog-floor", "--json"]).stdout,
    );
    assert.equal(Object.hasOwn(backlogManifest.parent, "state"), false);
    assert.equal(backlogManifest.parent.stateFloor, "Backlog");
    assert.deepEqual(backlogManifest.parent.advanceStateFrom, ["Triage"]);

    assert.equal(runPlanHub(root, ["scaffold", "active-floors", "--stage", "active"]).status, 0);
    recordEvalEvidence(root, "active", "active-floors");
    const activeStatus = readStatus(root, "active", "active-floors");
    activeStatus.linear = {
      parentIssue: "PRD-1710",
      syncDirection: "plans_to_linear_visibility",
      laneSyncMode: "lane_issues",
      lanes: {
        ui: { issue: "PRD-1711" },
        state_api: { issue: "PRD-1712" },
        contracts: { issue: "PRD-1713" },
      },
    };
    activeStatus.lanes.ui.status = "todo";
    activeStatus.lanes.state_api.status = "in_progress";
    activeStatus.lanes.contracts.status = "completed";
    activeStatus.lanes.contracts.tdd = {
      mode: "proof_limit",
      status: "green_recorded",
      red: { command: "", evidence: "" },
      green: { command: "node --test scripts/harness/plan-hub.test.mjs", evidence: "fixture proof" },
      note: "Fixture lane proof.",
    };
    writeStatus(root, "active", "active-floors", activeStatus);
    writeValidationReceipt(root, "active", "active-floors", "contracts");

    const activeResult = runPlanHub(root, ["linear-sync", "--feature", "active-floors", "--json"]);
    assert.equal(activeResult.status, 0, activeResult.stderr);
    const activeManifest = JSON.parse(activeResult.stdout);

    const expectedFloors = {
      parent: ["In Progress", ["Triage", "Backlog", "Todo"]],
      ui: ["Todo", ["Triage", "Backlog"]],
      state_api: ["In Progress", ["Triage", "Backlog", "Todo"]],
      contracts: ["In Review", ["Triage", "Backlog", "Todo", "In Progress"]],
    };
    const records = [
      ["parent", activeManifest.parent],
      ...activeManifest.lanes.map((lane) => [lane.lane, lane]),
    ];

    for (const [name, record] of records) {
      const [floor, advanceFrom] = expectedFloors[name];
      assert.equal(record.action, "update");
      assert.equal(Object.hasOwn(record, "state"), false, `${name} must not emit unconditional state`);
      assert.equal(record.stateFloor, floor);
      assert.deepEqual(record.advanceStateFrom, advanceFrom);
      for (const protectedState of [floor, "Done", "Canceled", "Duplicate"]) {
        assert.equal(
          record.advanceStateFrom.includes(protectedState),
          false,
          `${name} floor ${floor} must not move ${protectedState} backward`,
        );
      }
    }

    const textResult = runPlanHub(root, ["linear-sync", "--feature", "active-floors"]);
    assert.equal(textResult.status, 0, textResult.stderr);
    assert.match(textResult.stdout, /contracts \| update \| PRD-1713 \| stateFloor=In Review/);
    assert.doesNotMatch(textResult.stdout, /existing mirror \(read-only\)/);
  }));

test("linear-sync emits no ai:* labels and names every label with its bare Linear child name", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "bare-labels", "--stage", "active"]).status, 0);
    const status = readStatus(root, "active", "bare-labels");
    status.taxonomy = {
      initiative: "engineering-quality",
      tracks: ["hub", "app", "shared", "contracts"],
      work_types: ["implementation", "qa"],
      surfaces: ["packages/hub", "packages/app", "packages/shared", "packages/contracts"],
      depends_on_features: [],
    };
    status.linear = {
      parentIssue: "PRD-1800",
      syncDirection: "plans_to_linear_visibility",
      laneSyncMode: "lane_issues",
      lanes: {
        qa_pass_1: { issue: "PRD-1803" },
      },
    };
    status.lanes.qa_pass_1.manual_blocked = true;
    status.execution_sub_lanes = {
      ui_app: {
        machine_lane: "ui",
        owner: "claude",
        status: "ready",
        branch: "feature/bare-labels-app",
        depends_on: [],
        handoff: "handoffs/claude-ui.md",
        linear: { sync: true, issue: "PRD-1801", parentIssue: "PRD-1800" },
      },
      ui_hub: {
        machine_lane: "ui",
        owner: "codex",
        status: "ready",
        branch: "feature/bare-labels-hub",
        depends_on: [],
        handoff: "handoffs/codex-state-api.md",
        linear: { sync: true, issue: null, parentIssue: "PRD-1800" },
      },
    };
    writeStatus(root, "active", "bare-labels", status);

    const result = runPlanHub(root, ["linear-sync", "--feature", "bare-labels", "--json"]);
    assert.equal(result.status, 0, result.stderr);
    const manifest = JSON.parse(result.stdout);

    const allRecords = [manifest.parent, ...manifest.lanes];
    for (const record of allRecords) {
      assert.ok(Array.isArray(record.labels) && record.labels.length > 0);
      for (const label of record.labels) {
        assert.equal(label.includes(":"), false, `label "${label}" must be a bare child name, not group:name`);
        assert.equal(label === "claude" || label === "codex", false, `label "${label}" must not carry an agent tag`);
      }
    }

    assert.deepEqual(manifest.parent.labels, ["admin", "architecture", "green-goods", "plans"]);
    assert.deepEqual(
      manifest.lanes.find((lane) => lane.lane === "ui_app").labels,
      ["build", "client", "green-goods", "plans"],
    );
    assert.deepEqual(
      manifest.lanes.find((lane) => lane.lane === "ui_hub").labels,
      ["admin", "build", "green-goods", "plans"],
    );
    assert.deepEqual(
      manifest.lanes.find((lane) => lane.lane === "qa_pass_1").labels,
      ["admin", "green-goods", "plans", "qa"],
    );
  }));

test("execution and canonical lane scheduling metadata must reference valid project dates", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "bad-linear-schedule", "--stage", "active"]).status, 0);
    const status = readStatus(root, "active", "bad-linear-schedule");
    status.linear = {
      parentIssue: "PRD-1300",
      milestones: {
        build: "2026-02-30",
      },
      operationalCheckpoints: [],
      syncDirection: "plans_to_linear_visibility",
      laneSyncMode: "lane_issues",
      lanes: {
        qa_pass_1: {
          issue: "PRD-1302",
          milestone: "missing",
          dueDate: "2026-13-01",
          surprise: true,
        },
      },
    };
    status.execution_sub_lanes = {
      contracts: {
        machine_lane: "contracts",
        owner: "codex",
        status: "ready",
        branch: "feature/linear-schedule-validation",
        depends_on: [],
        handoff: "handoffs/codex-contracts.md",
        linear: {
          sync: true,
          issue: "PRD-1301",
          parentIssue: "PRD-1300",
          milestone: "release",
          dueDate: "2026-09-31",
        },
      },
    };
    writeStatus(root, "active", "bad-linear-schedule", status);

    const result = runPlanHub(root, ["validate"]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /linear\.milestones\.build must be a YYYY-MM-DD date/);
    assert.match(result.stderr, /linear\.operationalCheckpoints must be an object/);
    assert.match(result.stderr, /linear\.lanes\.qa_pass_1 has unsupported fields: surprise/);
    assert.match(result.stderr, /linear\.lanes\.qa_pass_1\.milestone must reference linear\.milestones\.missing/);
    assert.match(result.stderr, /linear\.lanes\.qa_pass_1\.dueDate must be a YYYY-MM-DD date or null/);
    assert.match(
      result.stderr,
      /execution_sub_lanes\.contracts\.linear\.milestone must reference linear\.milestones\.release/,
    );
    assert.match(
      result.stderr,
      /execution_sub_lanes\.contracts\.linear\.dueDate must be a YYYY-MM-DD date or null/,
    );
  }));

test("execution sub-lane validation rejects unsafe metadata and dependency drift", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "bad-execution-linear", "--stage", "active"]).status, 0);
    const status = readStatus(root, "active", "bad-execution-linear");
    status.execution_sub_lanes = {
      "Bad Lane": {
        machine_lane: "mystery",
        owner: "human",
        status: "ready",
        depends_on: ["missing_lane"],
        handoff: "handoffs/missing.md",
        linear: { sync: true, issue: null },
      },
    };
    writeStatus(root, "active", "bad-execution-linear", status);

    const result = runPlanHub(root, ["validate"]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /invalid name/);
    assert.match(result.stderr, /canonical machine lane/);
    assert.match(result.stderr, /cannot be ready with a human owner/);
    assert.match(result.stderr, /unknown lanes: missing_lane/);
    assert.match(result.stderr, /handoff file is missing/);
    assert.match(result.stderr, /linear\.parentIssue is required/);
  }));

test("execution sub-lane validation rejects parent drift and duplicate issue relationships", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "relationship-drift", "--stage", "active"]).status, 0);
    const status = readStatus(root, "active", "relationship-drift");
    status.linear = {
      parentIssue: "PRD-1200",
      syncDirection: "plans_to_linear_visibility",
      laneSyncMode: "lane_issues",
      lastSyncedAt: "2026-07-20T00:00:00.000Z",
      lanes: {
        qa_pass_1: { issue: "PRD-1203" },
        qa_pass_2: { issue: "PRD-1203" },
      },
    };
    status.execution_sub_lanes = {
      contracts: {
        machine_lane: "contracts",
        owner: "codex",
        status: "ready",
        branch: "feature/relationship-validation",
        depends_on: [],
        handoff: "handoffs/codex-contracts.md",
        linear: { sync: true, issue: "PRD-1203", parentIssue: "PRD-9999" },
      },
      docs: {
        machine_lane: "ui",
        owner: "claude",
        status: "blocked",
        blocked_reason: "Wait for source convergence.",
        branch: "docs/relationship-validation",
        depends_on: ["contracts"],
        handoff: "handoffs/codex-state-api.md",
        linear: { sync: true, issue: "PRD-1200", parentIssue: "PRD-1200" },
      },
    };
    writeStatus(root, "active", "relationship-drift", status);

    const result = runPlanHub(root, ["validate"]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /parentIssue must match canonical parent PRD-1200 or be null/);
    assert.match(result.stderr, /linear\.lanes\.qa_pass_2\.issue duplicates PRD-1203/);
    assert.match(result.stderr, /duplicates PRD-1203 already used by linear\.lanes\.qa_pass_1/);
    assert.match(result.stderr, /cannot reuse the canonical parent issue/);
  }));

// One sub-lane sits under the hub parent (PRD-1400) and one names PRD-1410, an
// umbrella tracker that is only valid when the hub records it in linear.trackers.
function writeTrackedSubLaneHub(root, slug, trackers) {
  assert.equal(runPlanHub(root, ["scaffold", slug, "--stage", "active"]).status, 0);
  const status = readStatus(root, "active", slug);
  status.linear = {
    parentIssue: "PRD-1400",
    ...(trackers ? { trackers } : {}),
    syncDirection: "plans_to_linear_visibility",
    laneSyncMode: "lane_issues",
    lastSyncedAt: "2026-07-20T00:00:00.000Z",
  };
  status.execution_sub_lanes = {
    contracts: {
      machine_lane: "contracts",
      owner: "codex",
      status: "ready",
      branch: "feature/tracker-direct-lane",
      depends_on: [],
      handoff: "handoffs/codex-contracts.md",
      linear: { sync: true, issue: "PRD-1401", parentIssue: "PRD-1400" },
    },
    follow_up: {
      machine_lane: "ui",
      owner: "claude",
      status: "ready",
      branch: "fix/tracker-follow-up",
      depends_on: [],
      handoff: "handoffs/codex-state-api.md",
      linear: { sync: true, issue: "PRD-1411", parentIssue: "PRD-1410" },
    },
  };
  writeStatus(root, "active", slug, status);
  return status;
}

test("execution sub-lanes can nest under a tracker recorded on the hub", () =>
  withFixture((root) => {
    const status = writeTrackedSubLaneHub(root, "tracked-linear", { follow_ups: "PRD-1410" });

    const result = runPlanHub(root, ["linear-sync", "--feature", "tracked-linear", "--json"]);
    assert.equal(result.status, 0, result.stderr);
    const parentIds = Object.fromEntries(
      JSON.parse(result.stdout).lanes.map((lane) => [lane.lane, lane.parentId]),
    );
    assert.equal(parentIds.follow_up, "PRD-1410");
    assert.equal(parentIds.contracts, "PRD-1400");

    // The registry is the only way in: a tracker cannot be the hub parent or a
    // lane's own issue, and a parent the hub has not recorded is still drift.
    status.linear.trackers.hub = "PRD-1400";
    status.execution_sub_lanes.contracts.linear.issue = "PRD-1410";
    status.execution_sub_lanes.follow_up.linear.parentIssue = "PRD-9999";
    writeStatus(root, "active", "tracked-linear", status);

    const invalid = runPlanHub(root, ["validate"]);
    assert.notEqual(invalid.status, 0);
    assert.match(invalid.stderr, /linear\.trackers\.hub cannot reuse the canonical parent issue/);
    assert.match(
      invalid.stderr,
      /contracts\.linear\.issue duplicates PRD-1410 already used by linear\.trackers\.follow_ups/,
    );
    assert.match(
      invalid.stderr,
      /follow_up\.linear\.parentIssue must match canonical parent PRD-1400 or an issue in linear\.trackers, or be null/,
    );
  }));

test("hubs without linear.trackers keep the canonical parent check", () =>
  withFixture((root) => {
    writeTrackedSubLaneHub(root, "untracked-linear", null);

    const result = runPlanHub(root, ["validate"]);
    assert.notEqual(result.status, 0);
    assert.match(
      result.stderr,
      /: execution_sub_lanes\.follow_up\.linear\.parentIssue must match canonical parent PRD-1400 or be null$/m,
    );
  }));

test("execution sub-lane validation rejects compatibility issue-list drift", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "compatibility-issue-drift", "--stage", "active"]).status, 0);
    const status = readStatus(root, "active", "compatibility-issue-drift");
    status.linear = {
      parentIssue: "PRD-1300",
      syncDirection: "plans_to_linear_visibility",
      laneSyncMode: "lane_issues",
      lastSyncedAt: "2026-07-20T00:00:00.000Z",
    };
    status.execution_sub_lanes = {
      contracts: {
        machine_lane: "contracts",
        owner: "codex",
        status: "ready",
        branch: "feature/compatibility-validation",
        depends_on: [],
        handoff: "handoffs/codex-contracts.md",
        linear: { sync: true, issue: "PRD-1301", parentIssue: "PRD-1300" },
        linear_issues: ["PRD-1300"],
      },
    };
    writeStatus(root, "active", "compatibility-issue-drift", status);

    const result = runPlanHub(root, ["validate"]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /linear_issues must include linear\.issue PRD-1301/);
  }));

test("parent-only mode remains authoritative when execution sub-lanes are present", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "parent-only-execution", "--stage", "active"]).status, 0);
    const status = readStatus(root, "active", "parent-only-execution");
    status.linear = {
      parentIssue: "PRD-1010",
      project: "Compatibility Project",
      syncDirection: "plans_to_linear_visibility",
      laneSyncMode: "parent_only",
      lastSyncedAt: "2026-07-20T00:00:00.000Z",
    };
    status.execution_sub_lanes = {
      contracts: {
        machine_lane: "contracts",
        owner: "codex",
        status: "ready",
        branch: "feature/parent-only-execution",
        depends_on: [],
        handoff: "handoffs/codex-contracts.md",
        linear: { sync: true, issue: "PRD-1011", parentIssue: "PRD-1010" },
      },
    };
    writeStatus(root, "active", "parent-only-execution", status);

    const result = runPlanHub(root, ["linear-sync", "--feature", "parent-only-execution", "--json"]);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).lanes, []);
  }));

test("linear lane sync mode must be recognized", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "bad-linear-mode", "--stage", "active"]).status, 0);
    const status = readStatus(root, "active", "bad-linear-mode");
    status.linear = {
      parentIssue: "PRD-901",
      syncDirection: "plans_to_linear_visibility",
      laneSyncMode: "compact",
      lastSyncedAt: "2026-07-06T00:00:00.000Z",
    };
    writeStatus(root, "active", "bad-linear-mode", status);

    const result = runPlanHub(root, ["validate"]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /linear.laneSyncMode/);
  }));

test("validate fails when a referenced lane handoff file is missing", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "missing-handoff", "--stage", "active"]).status, 0);
    rmSync(join(root, ".plans", "active", "missing-handoff", "handoffs", "codex-contracts.md"));

    const result = runPlanHub(root, ["validate"]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /lane "contracts" handoff file is missing: handoffs\/codex-contracts.md/);
  }));

test("validate rejects loose files and directories without status metadata", () =>
  withFixture((root) => {
    mkdirSync(join(root, ".plans", "ideas", "untracked-idea"), { recursive: true });
    writeFileSync(join(root, ".plans", "ideas", "untracked-idea", "brief.md"), "# Untracked idea\n");
    mkdirSync(join(root, ".plans", "backlog"), { recursive: true });
    writeFileSync(join(root, ".plans", "backlog", "loose-plan.md"), "# Loose plan\n");

    const result = runPlanHub(root, ["validate"]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /untracked-idea: missing status\.json/);
    assert.match(result.stderr, /loose-plan\.md: unsupported loose file/);
  }));

test("validate requires the four canonical plan document roles", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "missing-core-role", "--stage", "backlog"]).status, 0);
    const status = readStatus(root, "backlog", "missing-core-role");
    delete status.links.eval;
    writeStatus(root, "backlog", "missing-core-role", status);

    const result = runPlanHub(root, ["validate"]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /links\.eval is required/);
  }));

test("archive closeouts record explicit metadata in the ledger", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "closed-fixture", "--stage", "active"]).status, 0);
    const reportDir = join(root, ".plans", "active", "closed-fixture", "reports");
    mkdirSync(reportDir, { recursive: true });
    writeFileSync(join(reportDir, "review-2026-08-11.md"), "# Review 2026-08-11\n\nImmutable evidence.\n");
    const activeStatus = readStatus(root, "active", "closed-fixture");
    activeStatus.links.review = "reports/review-2026-08-11.md";
    writeStatus(root, "active", "closed-fixture", activeStatus);

    const moved = runPlanHub(root, [
      "move",
      "--feature",
      "closed-fixture",
      "--to",
      "archive",
      "--resolution",
      "closed_stale",
      "--reason",
      "No remaining live scope.",
    ]);
    assert.equal(moved.status, 0, moved.stderr);

    assert.equal(existsSync(join(root, ".plans", "active", "closed-fixture")), false);
    assert.equal(existsSync(join(root, ".plans", "archive", "closed-fixture")), false);
    const ledger = readFileSync(join(root, ".plans", "ARCHIVE.md"), "utf8");
    const row = ledger.split("\n").find((line) => line.includes("`closed-fixture`"));
    assert.ok(row, ledger);
    assert.match(row, /\| closed_stale \|/);
    assert.match(row, /No remaining live scope\./);
    const archivedAt = row.split("|")[1].trim();
    assert.ok(!Number.isNaN(Date.parse(archivedAt)), row);
    assert.equal(runPlanHub(root, ["validate"]).status, 0);
  }));

test("archive moves reject completed resolution until every lane is terminal", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "incomplete-fixture", "--stage", "active"]).status, 0);

    const rejected = runPlanHub(root, [
      "move",
      "--feature",
      "incomplete-fixture",
      "--to",
      "archive",
      "--resolution",
      "completed",
      "--reason",
      "Claimed complete.",
    ]);

    assert.notEqual(rejected.status, 0);
    assert.match(rejected.stderr, /archive resolution completed requires every lane to be terminal/);
    assert.equal(existsSync(join(root, ".plans", "active", "incomplete-fixture", "status.json")), true);
    assert.equal(existsSync(join(root, ".plans", "archive", "incomplete-fixture")), false);
    assert.equal(readStatus(root, "active", "incomplete-fixture").feature.stage, "active");
  }));

test("archive moves reject a malformed reports entry before mutation", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "malformed-reports", "--stage", "active"]).status, 0);
    writeFileSync(join(root, ".plans", "active", "malformed-reports", "reports"), "not a directory\n");

    const moved = runPlanHub(root, [
      "move",
      "--feature",
      "malformed-reports",
      "--to",
      "archive",
      "--resolution",
      "closed_stale",
      "--reason",
      "No remaining live scope.",
    ]);
    assert.notEqual(moved.status, 0);
    assert.match(moved.stderr, /reports must be a real directory inside the feature hub/);
    assert.equal(existsSync(join(root, ".plans", "active", "malformed-reports")), true);
    assert.equal(existsSync(join(root, ".plans", "archive", "malformed-reports")), false);
  }));

test("archive moves reject symlinked report directories", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "linked-reports", "--stage", "active"]).status, 0);
    const externalReports = join(root, "external-reports");
    mkdirSync(externalReports);
    symlinkSync(externalReports, join(root, ".plans", "active", "linked-reports", "reports"), "dir");

    const moved = runPlanHub(root, [
      "move",
      "--feature",
      "linked-reports",
      "--to",
      "archive",
      "--resolution",
      "closed_stale",
      "--reason",
      "No remaining live scope.",
    ]);
    assert.notEqual(moved.status, 0);
    assert.match(moved.stderr, /reports must be a real directory inside the feature hub/);
    assert.equal(existsSync(join(root, ".plans", "active", "linked-reports")), true);
  }));

test("archive moves reject symlinks nested inside report directories", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "nested-linked-reports", "--stage", "active"]).status, 0);
    const reportsDir = join(root, ".plans", "active", "nested-linked-reports", "reports");
    const externalReport = join(root, "external-report.md");
    mkdirSync(reportsDir);
    writeFileSync(externalReport, "# Mutable external evidence\n");
    symlinkSync(externalReport, join(reportsDir, "review-2026-08-11.md"), "file");

    const moved = runPlanHub(root, [
      "move",
      "--feature",
      "nested-linked-reports",
      "--to",
      "archive",
      "--resolution",
      "closed_stale",
      "--reason",
      "No remaining live scope.",
    ]);
    assert.notEqual(moved.status, 0);
    assert.match(moved.stderr, /reports must not contain symlinks/);
    assert.equal(existsSync(join(root, ".plans", "active", "nested-linked-reports")), true);
    assert.equal(existsSync(join(root, ".plans", "archive", "nested-linked-reports")), false);
  }));

test("archive moves reject hard-linked report files", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "hard-linked-reports", "--stage", "active"]).status, 0);
    const featureDir = join(root, ".plans", "active", "hard-linked-reports");
    const reportsDir = join(featureDir, "reports");
    mkdirSync(reportsDir);
    linkSync(join(featureDir, "brief.md"), join(reportsDir, "review-2026-08-11.md"));

    const moved = runPlanHub(root, [
      "move",
      "--feature",
      "hard-linked-reports",
      "--to",
      "archive",
      "--resolution",
      "closed_stale",
      "--reason",
      "No remaining live scope.",
    ]);
    assert.notEqual(moved.status, 0);
    assert.match(moved.stderr, /reports must not contain hard-linked files/);
    assert.equal(existsSync(join(root, ".plans", "active", "hard-linked-reports")), true);
    assert.equal(existsSync(join(root, ".plans", "archive", "hard-linked-reports")), false);
  }));

test("archive moves revalidate reports after waiting for the archive lock", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "locked-archive-move", "--stage", "active"]).status, 0);
    const reportsPath = join(root, ".plans", "active", "locked-archive-move", "reports");
    const externalReports = join(root, "external-locked-reports");
    const lockPath = join(root, ".plans", "_templates", ".archive.lock");
    mkdirSync(reportsPath);
    writeFileSync(join(reportsPath, "review.md"), "# Original evidence\n");
    mkdirSync(externalReports);
    mkdirSync(lockPath);
    spawn(
      process.execPath,
      [
        "-e",
        "const fs=require('node:fs');setTimeout(()=>{fs.rmSync(process.env.REPORTS,{recursive:true});fs.symlinkSync(process.env.EXTERNAL,process.env.REPORTS,'dir');fs.rmSync(process.env.LOCK,{recursive:true});},25);",
      ],
      {
        env: { ...process.env, REPORTS: reportsPath, EXTERNAL: externalReports, LOCK: lockPath },
        stdio: "ignore",
      },
    );

    const moved = runPlanHub(root, [
      "move",
      "--feature",
      "locked-archive-move",
      "--to",
      "archive",
      "--resolution",
      "closed_stale",
      "--reason",
      "No remaining live scope.",
    ]);
    assert.notEqual(moved.status, 0);
    assert.match(moved.stderr, /reports must be a real directory inside the feature hub/);
    assert.equal(existsSync(join(root, ".plans", "archive", "locked-archive-move")), false);
  }));

test("archive moves keep canonical document links at the top level", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "nested-canonical-link", "--stage", "active"]).status, 0);
    const featureDir = join(root, ".plans", "active", "nested-canonical-link");
    mkdirSync(join(featureDir, "reports"));
    writeFileSync(join(featureDir, "reports", "brief.md"), "# Replacement brief\n");
    const status = readStatus(root, "active", "nested-canonical-link");
    status.links.brief = "reports/brief.md";
    writeStatus(root, "active", "nested-canonical-link", status);

    const moved = runPlanHub(root, [
      "move",
      "--feature",
      "nested-canonical-link",
      "--to",
      "archive",
      "--resolution",
      "closed_stale",
      "--reason",
      "No remaining live scope.",
    ]);
    assert.notEqual(moved.status, 0);
    assert.match(moved.stderr, /archive canonical links must reference top-level files: brief/);
    assert.equal(existsSync(join(root, ".plans", "active", "nested-canonical-link", "brief.md")), true);
    assert.equal(existsSync(join(root, ".plans", "archive", "nested-canonical-link")), false);
  }));




test("validate rejects any hub left under .plans/archive", () =>
  withFixture((root) => {
    mkdirSync(join(root, ".plans", "archive", "legacy-hub"), { recursive: true });
    writeFileSync(join(root, ".plans", "archive", "legacy-hub", "status.json"), "{}\n");

    const result = runPlanHub(root, ["validate"]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /archived hubs must not exist in the working tree/);
  }));


test("stale reports live hubs whose status has not been refreshed", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "old-fixture", "--stage", "backlog"]).status, 0);
    assert.equal(runPlanHub(root, ["scaffold", "fresh-fixture", "--stage", "backlog"]).status, 0);
    const oldStatus = readStatus(root, "backlog", "old-fixture");
    oldStatus.workflow.updated_at = "2020-01-01T00:00:00.000Z";
    writeStatus(root, "backlog", "old-fixture", oldStatus);

    const result = runPlanHub(root, ["stale", "--days", "14", "--json"]);
    assert.equal(result.status, 0, result.stderr);
    const records = JSON.parse(result.stdout);
    assert.deepEqual(records.map((record) => record.slug), ["old-fixture"]);
    assert.ok(records[0].age_days > 14);
  }));

test("record-linear writes parent and lane issue ids into status.json", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "record-linear-fixture", "--stage", "backlog"]).status, 0);

    const result = runPlanHub(root, [
      "record-linear",
      "--feature",
      "record-linear-fixture",
      "--parent",
      "PRD-500",
      "--lane",
      "ui=PRD-501",
      "--lane",
      "state-api=PRD-502",
    ]);
    assert.equal(result.status, 0, result.stderr);

    const status = readStatus(root, "backlog", "record-linear-fixture");
    assert.equal(status.linear.parentIssue, "PRD-500");
    assert.equal(status.linear.syncDirection, "plans_to_linear_visibility");
    assert.equal(status.linear.lanes.ui.issue, "PRD-501");
    assert.equal(status.linear.lanes.state_api.issue, "PRD-502");
    assert.equal(status.linear.lastSyncedAt, null);
    assert.notEqual(status.workflow.updated_at, null);
    assert.equal(status.history.at(-1).status, "linear_recorded");
    assert.equal(status.history.at(-1).timestamp, status.workflow.updated_at);
    const archiveWithoutConfirmation = runPlanHub(root, [
      "move",
      "--feature",
      "record-linear-fixture",
      "--to",
      "archive",
      "--resolution",
      "closed",
    ]);
    assert.notEqual(archiveWithoutConfirmation.status, 0);
    assert.match(archiveWithoutConfirmation.stderr, /last confirmed Linear sync/);
    assert.equal(runPlanHub(root, ["validate"]).status, 0);
  }));

test("mirrored archives require a fresh confirmed Linear sync and retain the parent key", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "confirmed-linear-closeout", "--stage", "active"]).status, 0);
    const status = readStatus(root, "active", "confirmed-linear-closeout");
    status.linear = {
      parentIssue: "PRD-900",
      syncDirection: "plans_to_linear_visibility",
      laneSyncMode: "parent_only",
      lastSyncedAt: "2026-08-01T00:00:00.000Z",
    };
    status.workflow.updated_at = "2026-08-02T00:00:00.000Z";
    writeStatus(root, "active", "confirmed-linear-closeout", status);

    const stale = runPlanHub(root, [
      "move",
      "--feature",
      "confirmed-linear-closeout",
      "--to",
      "archive",
      "--resolution",
      "closed",
      "--reason",
      "Closeout proof is bounded.",
    ]);
    assert.notEqual(stale.status, 0);
    assert.match(stale.stderr, /changed after its last confirmed Linear sync/);
    assert.equal(existsSync(join(root, ".plans", "active", "confirmed-linear-closeout")), true);

    status.linear.lastSyncedAt = status.workflow.updated_at;
    writeStatus(root, "active", "confirmed-linear-closeout", status);
    const timestampOnly = runPlanHub(root, [
      "move",
      "--feature",
      "confirmed-linear-closeout",
      "--to",
      "archive",
      "--resolution",
      "closed",
      "--reason",
      "Closeout proof is bounded.",
    ]);
    assert.notEqual(timestampOnly.status, 0);
    assert.match(timestampOnly.stderr, /changed after its last confirmed Linear sync/);

    const confirmed = runPlanHub(root, [
      "confirm-linear-sync",
      "--feature",
      "confirmed-linear-closeout",
      "--actor",
      "codex",
    ]);
    assert.equal(confirmed.status, 0, confirmed.stderr);
    const synchronized = readStatus(root, "active", "confirmed-linear-closeout");
    assert.equal(synchronized.linear.lastSyncedAt, synchronized.workflow.updated_at);
    assert.equal(synchronized.history.at(-1).status, "linear_sync_confirmed");
    assert.equal(synchronized.history.at(-1).timestamp, synchronized.workflow.updated_at);

    const moved = runPlanHub(root, [
      "move",
      "--feature",
      "confirmed-linear-closeout",
      "--to",
      "archive",
      "--resolution",
      "closed",
      "--reason",
      "Closeout proof is bounded.",
    ]);
    assert.equal(moved.status, 0, moved.stderr);
    const ledger = readFileSync(join(root, ".plans", "ARCHIVE.md"), "utf8");
    const row = ledger.split("\n").find((line) => line.includes("`confirmed-linear-closeout`"));
    assert.match(row, /\| PRD-900 \|/);
  }));

test("record-linear records repeated execution sub-lane issue ids", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "record-execution-linear", "--stage", "active"]).status, 0);
    const status = readStatus(root, "active", "record-execution-linear");
    status.linear = {
      parentIssue: "PRD-1100",
      project: "Execution Project",
      syncDirection: "plans_to_linear_visibility",
      laneSyncMode: "lane_issues",
      lastSyncedAt: "2026-07-20T00:00:00.000Z",
    };
    status.execution_sub_lanes = {
      contracts: {
        machine_lane: "contracts",
        owner: "codex",
        status: "ready",
        branch: "feature/record-linear-execution",
        depends_on: [],
        handoff: "handoffs/codex-contracts.md",
        linear: { sync: true, issue: "PRD-1099", parentIssue: "PRD-1100" },
        linear_issues: ["PRD-1099", "PRD-1100", "PRD-1098"],
      },
      release_ops: {
        machine_lane: null,
        owner: "human",
        status: "blocked",
        blocked_reason: "Human release gate is closed.",
        branch: null,
        depends_on: ["contracts"],
        handoff: "handoffs/codex-state-api.md",
        linear: { sync: true, issue: null, parentIssue: null },
        linear_issues: [],
      },
    };
    writeStatus(root, "active", "record-execution-linear", status);

    const result = runPlanHub(root, [
      "record-linear",
      "--feature",
      "record-execution-linear",
      "--execution-lane",
      "contracts=PRD-1101",
      "--execution-lane",
      "release_ops=PRD-1102",
    ]);
    assert.equal(result.status, 0, result.stderr);

    const updated = readStatus(root, "active", "record-execution-linear");
    assert.equal(updated.execution_sub_lanes.contracts.linear.issue, "PRD-1101");
    assert.equal(updated.execution_sub_lanes.release_ops.linear.issue, "PRD-1102");
    assert.deepEqual(updated.execution_sub_lanes.contracts.linear_issues, ["PRD-1101", "PRD-1100", "PRD-1098"]);
    assert.deepEqual(updated.execution_sub_lanes.release_ops.linear_issues, ["PRD-1102"]);
    assert.equal(runPlanHub(root, ["validate"]).status, 0);
  }));

test("record-linear persists parent-only lane sync mode", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "parent-only-record-linear", "--stage", "active"]).status, 0);

    const result = runPlanHub(root, [
      "record-linear",
      "--feature",
      "parent-only-record-linear",
      "--parent",
      "PRD-910",
      "--lane-sync-mode",
      "parent_only",
    ]);
    assert.equal(result.status, 0, result.stderr);

    const status = readStatus(root, "active", "parent-only-record-linear");
    assert.equal(status.linear.parentIssue, "PRD-910");
    assert.equal(status.linear.laneSyncMode, "parent_only");

    const sync = runPlanHub(root, ["linear-sync", "--feature", "parent-only-record-linear", "--json"]);
    assert.equal(sync.status, 0, sync.stderr);
    const manifest = JSON.parse(sync.stdout);
    assert.equal(manifest.laneSyncMode, "parent_only");
    assert.deepEqual(manifest.lanes, []);
  }));

test("record-linear rejects lane ids while parent-only sync is effective", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "parent-only-lane-rejected", "--stage", "active"]).status, 0);
    const status = readStatus(root, "active", "parent-only-lane-rejected");
    status.linear = {
      parentIssue: "PRD-920",
      syncDirection: "plans_to_linear_visibility",
      laneSyncMode: "parent_only",
      lastSyncedAt: "2026-07-06T00:00:00.000Z",
    };
    writeStatus(root, "active", "parent-only-lane-rejected", status);

    const result = runPlanHub(root, [
      "record-linear",
      "--feature",
      "parent-only-lane-rejected",
      "--lane",
      "ui=PRD-921",
    ]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /cannot record lane issue IDs while linear\.laneSyncMode is parent_only/);
    assert.equal(existsSync(join(root, ".plans", "active", "parent-only-lane-rejected", ".status.lock")), false);

    const retry = runPlanHub(root, [
      "record-linear",
      "--feature",
      "parent-only-lane-rejected",
      "--parent",
      "PRD-922",
    ]);
    assert.equal(retry.status, 0, retry.stderr);
  }));

test("record-linear requires explicit lane issue mode to expand parent-only sync", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "parent-only-lane-expanded", "--stage", "active"]).status, 0);
    const status = readStatus(root, "active", "parent-only-lane-expanded");
    status.linear = {
      parentIssue: "PRD-930",
      syncDirection: "plans_to_linear_visibility",
      laneSyncMode: "parent_only",
      lastSyncedAt: "2026-07-06T00:00:00.000Z",
    };
    writeStatus(root, "active", "parent-only-lane-expanded", status);

    const result = runPlanHub(root, [
      "record-linear",
      "--feature",
      "parent-only-lane-expanded",
      "--lane-sync-mode",
      "lane_issues",
      "--lane",
      "ui=PRD-931",
    ]);
    assert.equal(result.status, 0, result.stderr);

    const updated = readStatus(root, "active", "parent-only-lane-expanded");
    assert.equal(updated.linear.laneSyncMode, "lane_issues");
    assert.equal(updated.linear.lanes.ui.issue, "PRD-931");
  }));

test("record-linear backfills parentIssue from legacy linear.issue when only lanes are recorded", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "legacy-record-linear", "--stage", "backlog"]).status, 0);
    const status = readStatus(root, "backlog", "legacy-record-linear");
    status.linear = {
      issue: "PRD-700",
      syncDirection: "plans_to_linear_visibility",
      lastSyncedAt: "2026-05-03T01:35:00.000Z",
    };
    writeStatus(root, "backlog", "legacy-record-linear", status);

    const result = runPlanHub(root, [
      "record-linear",
      "--feature",
      "legacy-record-linear",
      "--lane",
      "ui=PRD-701",
    ]);
    assert.equal(result.status, 0, result.stderr);

    const updated = readStatus(root, "backlog", "legacy-record-linear");
    assert.equal(updated.linear.issue, "PRD-700");
    assert.equal(updated.linear.parentIssue, "PRD-700");
    assert.equal(updated.linear.lanes.ui.issue, "PRD-701");
  }));

test("record-linear clears legacy project when backfilling parentIssue without an explicit project", () =>
  withFixture((root) => {
    assert.equal(runPlanHub(root, ["scaffold", "legacy-project-record-linear", "--stage", "backlog"]).status, 0);
    const status = readStatus(root, "backlog", "legacy-project-record-linear");
    status.linear = {
      issue: "PRD-800",
      project: "completed-umbrella-project",
      syncDirection: "plans_to_linear_visibility",
      lastSyncedAt: "2026-05-03T01:35:00.000Z",
    };
    writeStatus(root, "backlog", "legacy-project-record-linear", status);

    const result = runPlanHub(root, [
      "record-linear",
      "--feature",
      "legacy-project-record-linear",
      "--lane",
      "ui=PRD-801",
    ]);
    assert.equal(result.status, 0, result.stderr);

    const updated = readStatus(root, "backlog", "legacy-project-record-linear");
    assert.equal(updated.linear.issue, "PRD-800");
    assert.equal(updated.linear.parentIssue, "PRD-800");
    assert.equal(updated.linear.project, undefined);
    assert.equal(updated.linear.lanes.ui.issue, "PRD-801");

    const sync = runPlanHub(root, ["linear-sync", "--feature", "legacy-project-record-linear", "--json"]);
    assert.equal(sync.status, 0, sync.stderr);
    const manifest = JSON.parse(sync.stdout);
    assert.equal(manifest.parent.issue, "PRD-800");
    assert.equal(manifest.routing.project, null);
    assert.match(manifest.warnings.join("\n"), /No explicit linear.project/);
  }));
