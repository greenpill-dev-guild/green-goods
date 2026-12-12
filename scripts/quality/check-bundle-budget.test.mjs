import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";

import { compareToBudget, measureDist, parseArgs, run } from "./check-bundle-budget.mjs";

const JS = "export const value = 'garden';\n".repeat(200);
const CSS = ".garden { color: green; }\n".repeat(100);

function withBuild(budget, assertions) {
  const root = mkdtempSync(join(tmpdir(), "bundle-budget-"));
  try {
    mkdirSync(join(root, "dist/assets"), { recursive: true });
    writeFileSync(join(root, "dist/assets/index-abc.js"), JS);
    writeFileSync(join(root, "dist/assets/index-abc.css"), CSS);
    writeFileSync(join(root, "dist/assets/index-abc.js.map"), "x".repeat(50_000));
    writeFileSync(join(root, "dist/index.html"), "<html></html>");
    writeFileSync(join(root, "budget.json"), JSON.stringify(budget));
    const out = [];
    const err = [];
    const summary = join(root, "summary.md");
    const call = (...extra) =>
      run(["--app", "client", "--dist", "dist", "--budget", "budget.json", ...extra], {
        root,
        env: { GITHUB_STEP_SUMMARY: summary },
        log: (line) => out.push(line),
        error: (line) => err.push(line),
      });
    assertions({ root, call, out, err, summary });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const exact = {
  jsBytes: JS.length,
  jsGzipBytes: gzipSync(JS, { level: 9 }).length,
  cssBytes: CSS.length,
  cssGzipBytes: gzipSync(CSS, { level: 9 }).length,
};

test("totals count shipped JavaScript and CSS, never source maps or HTML", () => {
  withBuild({}, ({ root }) => {
    assert.deepEqual(measureDist(join(root, "dist")), exact);
  });
});

test("growth inside the margin passes; growth past it fails and names the total", () => {
  const smaller = { ...exact, jsBytes: Math.ceil(exact.jsBytes / 1.04) };
  withBuild({ margin: 0.05, apps: { client: smaller } }, ({ call, err, summary }) => {
    assert.equal(call(), 0, err.join("\n"));
    assert.match(readFileSync(summary, "utf8"), /\| jsBytes \| .* \| ok \|/);
  });
  const muchSmaller = { ...exact, cssGzipBytes: Math.floor(exact.cssGzipBytes / 1.2) };
  withBuild({ margin: 0.05, apps: { client: muchSmaller } }, ({ call, err, out }) => {
    assert.equal(call(), 1);
    assert.match(out.join("\n"), /\| cssGzipBytes \| .* \| over \|/);
    assert.match(err.join("\n"), /client bundle budget exceeded: cssGzipBytes/);
  });
});

test("a missing budget fails, a roomy one asks to come down, and --write records the build", () => {
  assert.equal(compareToBudget(exact, {}, 0.05).every((row) => row.over && row.missing), true);
  const roomy = compareToBudget(exact, { ...exact, jsBytes: exact.jsBytes * 2 }, 0.05);
  assert.deepEqual(roomy.map((row) => [row.metric, row.over, row.roomy]), [
    ["jsBytes", false, true],
    ["jsGzipBytes", false, false],
    ["cssBytes", false, false],
    ["cssGzipBytes", false, false],
  ]);
  withBuild({ margin: 0.05, apps: { admin: { jsBytes: 1 } } }, ({ root, call }) => {
    assert.equal(call("--write"), 0);
    const saved = JSON.parse(readFileSync(join(root, "budget.json"), "utf8"));
    assert.deepEqual(saved, { margin: 0.05, apps: { admin: { jsBytes: 1 }, client: exact } });
  });
});

test("bad input stops before measuring", () => {
  assert.throws(() => parseArgs([]), /--app must be one of client, admin/);
  assert.throws(() => parseArgs(["--app", "docs"]), /--app must be one of/);
  assert.throws(() => parseArgs(["--app", "client", "--dist"]), /--dist needs a value/);
  assert.throws(() => parseArgs(["--app", "client", "--fast"]), /Unknown argument: --fast/);
  assert.equal(parseArgs(["--app", "admin"]).dist, "packages/admin/dist");
  withBuild({ margin: 0.05, apps: { client: exact } }, ({ root, err }) => {
    rmSync(join(root, "dist"), { recursive: true });
    assert.equal(run(["--app", "client", "--dist", "dist", "--budget", "budget.json"], { root, env: {}, log: () => {}, error: (line) => err.push(line) }), 2);
    assert.match(err.join("\n"), /No build output at/);
  });
});
