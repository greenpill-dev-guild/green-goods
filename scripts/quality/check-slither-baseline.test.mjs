import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { compareCounts, countFindings, parseArgs, parseBaselineCounts, parseSlitherReport, run } from "./check-slither-baseline.mjs";

function detector(check, file, line, impact = "Medium") {
  return {
    check,
    impact,
    confidence: "High",
    description: `${check} in ${file} at line ${line}\nmore detail`,
    elements: [{ type: "function", name: "f", source_mapping: { filename_relative: file, lines: [line] } }],
  };
}

function report(detectors) {
  return JSON.stringify({ success: true, error: null, results: { detectors } });
}

function withFixture(detectors, counts, assertions) {
  const root = mkdtempSync(join(tmpdir(), "slither-baseline-"));
  try {
    writeFileSync(join(root, "report.json"), report(detectors));
    writeFileSync(join(root, "baseline.json"), JSON.stringify({ counts }));
    const out = [];
    const err = [];
    const code = run(
      ["--report", "report.json", "--baseline", "baseline.json", "--write", "next.json", "--summary", "summary.md"],
      { root, log: (line) => out.push(line), error: (line) => err.push(line) },
    );
    assertions({ code, out: out.join("\n"), err: err.join("\n"), root });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const SOURCE = "src/tokens/Garden.sol";

test("findings key on detector and file, so moved code keeps its baseline", () => {
  const before = countFindings(parseSlitherReport(report([detector("reentrancy-no-eth", SOURCE, 10)])));
  const after = countFindings(parseSlitherReport(report([detector("reentrancy-no-eth", SOURCE, 90)])));
  assert.deepEqual(before, { "reentrancy-no-eth": { [SOURCE]: 1 } });
  assert.deepEqual(compareCounts(after, before), { grown: [], shrunk: [] });
});

test("a report that matches the baseline passes and writes the same counts", () => {
  withFixture([detector("unused-return", SOURCE, 4)], { "unused-return": { [SOURCE]: 1 } }, ({ code, out, root }) => {
    assert.equal(code, 0);
    assert.match(out, /Every count matches the baseline/);
    assert.deepEqual(JSON.parse(readFileSync(join(root, "next.json"), "utf8")).counts, { "unused-return": { [SOURCE]: 1 } });
    assert.match(readFileSync(join(root, "summary.md"), "utf8"), /1 Medium/);
  });
});

test("a new finding fails and names the detector and file", () => {
  const detectors = [detector("unused-return", SOURCE, 4), detector("arbitrary-send-eth", SOURCE, 40, "High")];
  withFixture(detectors, { "unused-return": { [SOURCE]: 1 } }, ({ code, out, err }) => {
    assert.equal(code, 1);
    assert.match(out, /### New findings/);
    assert.match(out, /\| arbitrary-send-eth \| src\/tokens\/Garden\.sol \| 0 \| 1 \|/);
    assert.match(out, /\*\*arbitrary-send-eth\*\* \(High\): arbitrary-send-eth in src\/tokens\/Garden\.sol at line 40$/m);
    assert.match(err, /grew past/);
  });
});

test("a fallen count is reported without failing, and the written copy is the shrink", () => {
  withFixture([], { "unused-return": { [SOURCE]: 2 } }, ({ code, out, err, root }) => {
    assert.equal(code, 0);
    assert.match(out, /### Fixed findings/);
    assert.match(out, /lower the baseline once the fall holds/);
    assert.equal(err, "");
    assert.deepEqual(JSON.parse(readFileSync(join(root, "next.json"), "utf8")).counts, {});
  });
});

test("bad input stops with usage instead of comparing", () => {
  assert.throws(() => parseArgs(["--report"]), /--report needs a value/);
  assert.throws(() => parseArgs(["--baseline", "b.json"]), /--report is required/);
  assert.throws(() => parseArgs(["--report", "r.json", "--surprise", "x"]), /Unknown argument: --surprise/);
  assert.throws(() => parseSlitherReport(JSON.stringify({ success: false, error: "solc failed" })), /Slither did not finish: solc failed/);
  const root = mkdtempSync(join(tmpdir(), "slither-baseline-"));
  try {
    const err = [];
    assert.equal(run(["--report", "missing.json"], { root, log: () => {}, error: (line) => err.push(line) }), 2);
    assert.match(err.join("\n"), /ENOENT/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("--growth fails a count above the base revision's baseline and passes a shrink", () => {
  const root = mkdtempSync(join(tmpdir(), "slither-growth-"));
  const git = (...args) => {
    const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const writeBaseline = (counts) => {
    mkdirSync(join(root, "scripts/data"), { recursive: true });
    writeFileSync(join(root, "scripts/data/slither-baseline.json"), JSON.stringify({ counts }));
  };
  const growth = (...extra) => {
    const out = [];
    const err = [];
    const code = run(["--growth", ...extra], { root, env: {}, log: (line) => out.push(line), error: (line) => err.push(line) });
    return { code, out: out.join("\n"), err: err.join("\n") };
  };
  try {
    git("init", "-q", "-b", "develop");
    git("config", "user.email", "fixture@example.com");
    git("config", "user.name", "Fixture");
    writeFileSync(join(root, "README"), "fixture\n");
    git("add", "README");
    git("commit", "-q", "-m", "before the baseline");
    const beforeBaseline = git("rev-parse", "HEAD");
    writeBaseline({ "unused-return": { [SOURCE]: 1 } });
    git("add", "scripts/data/slither-baseline.json");
    git("commit", "-q", "-m", "baseline");
    const base = git("rev-parse", "HEAD");

    writeBaseline({ "unused-return": { [SOURCE]: 1 }, "arbitrary-send-eth": { [SOURCE]: 1 } });
    const grown = growth("--base", base);
    assert.equal(grown.code, 1);
    assert.match(grown.err, /arbitrary-send-eth in src\/tokens\/Garden\.sol: 0 on [0-9a-f]+, 1 here\./);

    writeBaseline({});
    assert.equal(growth("--base", base).code, 0);
    // The baseline's first appearance has nothing to grow from.
    writeBaseline({ "unused-return": { [SOURCE]: 3 } });
    assert.equal(growth("--base", beforeBaseline).code, 0);
    assert.equal(growth("--base", "no-such-ref").code, 2);
    assert.throws(() => parseArgs(["--growth", "--report", "r.json"]), /takes no report/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a malformed baseline count stops both modes instead of passing", () => {
  assert.deepEqual(parseBaselineCounts(JSON.stringify({ counts: { "unused-return": { [SOURCE]: 0 } } }), "b"), { "unused-return": { [SOURCE]: 0 } });
  for (const bad of ["unlimited", -1, 1.5, null]) {
    assert.throws(() => parseBaselineCounts(JSON.stringify({ counts: { "unused-return": { [SOURCE]: bad } } }), "b"), /non-negative integers/);
  }
  assert.throws(() => parseBaselineCounts(JSON.stringify({ counts: { "unused-return": [1] } }), "b"), /must map files to counts/);
  withFixture([detector("unused-return", SOURCE, 4), detector("unused-return", SOURCE, 9)], { "unused-return": { [SOURCE]: "unlimited" } }, ({ code, err }) => {
    assert.equal(code, 2);
    assert.match(err, /has count "unlimited"/);
  });
});
