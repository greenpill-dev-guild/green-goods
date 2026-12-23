import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { buildBaseline, compareRuns, main, median, renderMarkdown, runFromLhr } from "./lighthouse-report.mjs";

const MOBILE = { formFactor: "mobile", throttlingMethod: "simulate", throttling: { cpuSlowdownMultiplier: 4, rttMs: 150, throughputKbps: 1638.4 } };

function lhr({ url = "http://localhost:4173/?presentation=website", finalUrl = url, lcp = 3000, tbt = 400, cls = 0.01, cpu = 4, fetchTime = "2026-12-22T07:23:00.000Z" } = {}) {
  return {
    requestedUrl: url,
    finalDisplayedUrl: finalUrl,
    fetchTime,
    lighthouseVersion: "13.6.0",
    environment: { hostUserAgent: "Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/143.0.7499.40 Safari/537.36", benchmarkIndex: 1850 },
    configSettings: { ...MOBILE, throttling: { ...MOBILE.throttling, cpuSlowdownMultiplier: cpu } },
    audits: {
      "largest-contentful-paint": { numericValue: lcp },
      "total-blocking-time": { numericValue: tbt },
      "cumulative-layout-shift": { numericValue: cls },
    },
    categories: { performance: { score: 0.71 } },
    runWarnings: [],
  };
}

const runs = (values, options = {}) => values.map((lcp, index) => runFromLhr(lhr({ lcp, fetchTime: `2026-12-22T07:2${index}:00.000Z`, ...options }), { app: "client", commit: "a".repeat(40) }));

test("a run keeps the commit, browser, CPU and network settings beside its three numbers", () => {
  const [run] = runs([3000]);
  assert.equal(run.route, "/?presentation=website");
  assert.equal(run.commit, "a".repeat(40));
  assert.equal(run.browser, "143.0.7499.40");
  assert.deepEqual([run.formFactor, run.throttlingMethod, run.cpuSlowdownMultiplier, run.rttMs, run.throughputKbps, run.benchmarkIndex], ["mobile", "simulate", 4, 150, 1638.4, 1850]);
  assert.deepEqual([run.lcp, run.tbt, run.cls, run.scores.performance], [3000, 400, 0.01, 0.71]);
});

test("routes group by the requested URL, so a redirect does not fold into the page it reached", () => {
  const login = runFromLhr(lhr({ url: "http://localhost:4173/login", finalUrl: "http://localhost:4173/" }), { app: "client", commit: "c" });
  const home = runFromLhr(lhr({ url: "http://localhost:4173/" }), { app: "client", commit: "c" });
  const keys = compareRuns([login, home], null).rows.map((row) => `${row.key} ${row.metric}`);
  assert.deepEqual([...new Set(keys.map((key) => key.split(" ").slice(0, 2).join(" ")))], ["client /", "client /login"]);
  assert.equal(login.finalRoute, "/");
});

test("median and range come from every cold run of a route", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  const lcpRow = compareRuns(runs([3200, 2900, 3100]), null).rows.find((row) => row.metric === "lcp");
  assert.deepEqual([lcpRow.runs, lcpRow.median, lcpRow.min, lcpRow.max, lcpRow.result], [3, 3100, 2900, 3200, "no baseline"]);
});

test("the warning line sits above the slowest baseline run by the margin or the floor", () => {
  const baseline = buildBaseline(runs([3000, 3100, 2900], { tbt: 0, cls: 0 }), { profile: "mobile" });
  const route = baseline.routes["client /?presentation=website"];
  assert.equal(route.label, "Website");
  // 3,100 x 1.2 = 3,720 is above 3,100 + 250.
  assert.deepEqual(route.lcp, { median: 3000, min: 2900, max: 3100, warnAbove: 3720 });
  // A zero TBT or CLS warns only past its floor, never on any change.
  assert.equal(route.tbt.warnAbove, 100);
  assert.equal(route.cls.warnAbove, 0.02);
  assert.equal(baseline.settings.cpuSlowdownMultiplier, 4);
  assert.equal(baseline.measured.runs, 3);
});

test("a median past its warning line warns, and one under it does not", () => {
  const baseline = buildBaseline(runs([3000, 3100, 2900]), { profile: "mobile" });
  assert.deepEqual(compareRuns(runs([3500, 3600, 3400]), baseline).warnings, []);
  const { warnings, rows } = compareRuns(runs([3800, 3900, 3300]), baseline);
  assert.equal(rows.find((row) => row.metric === "lcp").result, "warn");
  assert.deepEqual(warnings, ["Website: Largest Contentful Paint median 3,800 ms is above the 3,720 ms warning line (baseline median 3,000 ms)."]);
});

test("a controlled slowdown warns and says its settings are not the baseline's", () => {
  const baseline = buildBaseline(runs([3000, 3100, 2900]), { profile: "mobile" });
  const { warnings, settingsDiffer } = compareRuns(runs([4400, 4500, 4300], { cpu: 8 }), baseline);
  assert.deepEqual(settingsDiffer, ["cpuSlowdownMultiplier"]);
  assert.equal(warnings.length, 2);
  assert.match(warnings[1], /cpuSlowdownMultiplier 8 \(baseline 4\)\. A controlled slowdown/);
});

test("a run with no Largest Contentful Paint warns instead of counting as zero", () => {
  const missing = runFromLhr({ ...lhr(), audits: { ...lhr().audits, "largest-contentful-paint": { scoreDisplayMode: "error" } } }, { app: "client", commit: "c" });
  const { rows, warnings } = compareRuns([...runs([3000, 3100]), missing], null);
  assert.equal(rows.find((row) => row.metric === "lcp").result, "missing");
  assert.deepEqual(warnings, ["Website: 1 of 3 runs recorded no Largest Contentful Paint."]);
  assert.throws(() => buildBaseline([missing], { profile: "mobile" }), /recorded no lcp/);
});

test("a baseline refuses runs measured on different settings", () => {
  assert.throws(() => buildBaseline([...runs([3000]), ...runs([3000], { cpu: 8 })], { profile: "mobile" }), /differ in cpuSlowdownMultiplier/);
});

test("the summary lists every run and the medians beside the baseline", () => {
  const measured = runs([3000, 3100, 2900]);
  const baseline = buildBaseline(measured, { profile: "mobile" });
  const markdown = renderMarkdown({ title: "Lighthouse Client, mobile", profile: "mobile", runs: measured, baseline, comparison: compareRuns(measured, baseline) });
  assert.match(markdown, /Commit `aaaaaaaaaaaa`, Lighthouse 13\.6\.0, Chrome 143\.0\.7499\.40, mobile on simulate throttling: CPU slowdown 4x, RTT 150 ms, 1638\.4 Kbps/);
  assert.match(markdown, /\| Website `client \/\?presentation=website` \| Largest Contentful Paint \| 3 \| 3,000 ms \| 2,900 ms to 3,100 ms \| 3,000 ms \| 3,720 ms \| ok \|/);
  assert.equal(markdown.match(/^\| `client \/\?presentation=website` \| `\/\?presentation=website` \|/gm).length, 3);
  assert.match(markdown, /\| Route \| Runs \| performance \|\n/);
  assert.match(renderMarkdown({ title: "T", profile: "mobile", runs: measured, baseline: null, comparison: compareRuns(measured, null) }), /No baseline recorded yet in scripts\/data\/lighthouse-mobile-baseline\.json/);
  assert.match(renderMarkdown({ title: "T", profile: "desktop", runs: [], baseline: null, comparison: compareRuns([], null) }), /Lighthouse wrote no reports/);
});

test("the command writes the summary and the run record, and prints warnings for the runner", () => {
  const dir = mkdtempSync(join(tmpdir(), "lighthouse-report-"));
  try {
    writeFileSync(join(dir, "lhr-1.json"), JSON.stringify(lhr({ url: "http://localhost:4173/" })));
    const summary = join(dir, "summary.md");
    const printed = [];
    assert.equal(main(["--app", "admin", "--profile", "desktop", "--dir", dir, "--summary", summary], { log: (line) => printed.push(line) }), 0);
    assert.match(readFileSync(summary, "utf8"), /^## Lighthouse Admin, desktop/);
    const record = JSON.parse(readFileSync(join(dir, "cold-runs.json"), "utf8"));
    assert.deepEqual([record.app, record.profile, record.runs.length, record.runs[0].route], ["admin", "desktop", 1, "/"]);
    assert.deepEqual(printed, []);

    const baselineFile = join(dir, "baseline.json");
    main(["baseline", join(dir, "cold-runs.json"), "--out", baselineFile]);
    assert.equal(JSON.parse(readFileSync(baselineFile, "utf8")).routes["admin /"].label, "Hub, signed out");

    const empty = mkdtempSync(join(tmpdir(), "lighthouse-report-empty-"));
    const lines = [];
    main(["--app", "client", "--profile", "desktop", "--dir", empty], { log: (line) => lines.push(line) });
    assert.equal(lines.at(-1), "::warning title=Lighthouse Client, desktop::Lighthouse wrote no reports.");
    rmSync(empty, { recursive: true, force: true });

    assert.throws(() => main(["--app", "docs", "--profile", "mobile"]), /--app must be/);
    assert.throws(() => main(["--app", "client", "--profile", "mobile", "--summary"]), /requires a value/);
    assert.throws(() => main(["baseline"]), /needs one or more/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
