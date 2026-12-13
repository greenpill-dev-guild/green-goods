import assert from "node:assert/strict";
import test from "node:test";

import {
  allocateSample,
  churnRatio,
  code,
  countEntries,
  createGitHub,
  createdRange,
  feedbackTimes,
  flakeSignal,
  jobTime,
  laneStatus,
  md,
  needsALook,
  parseWorkflow,
  percentile,
  renderReport,
  renderSkipped,
  runnerTime,
  runSeconds,
  sampleEvenly,
  setupStepNames,
  splitRange,
  splitWindows,
  suiteShape,
} from "./test-infra-health.mjs";

const run = (overrides = {}) => ({
  id: 1,
  name: "Client",
  event: "pull_request",
  head_branch: "feature/x",
  status: "completed",
  conclusion: "success",
  run_attempt: 1,
  created_at: "2026-12-10T10:00:00Z",
  run_started_at: "2026-12-10T10:00:00Z",
  updated_at: "2026-12-10T10:06:00Z",
  ...overrides,
});

test("percentiles are nearest-rank and empty lists have none", () => {
  assert.equal(percentile([], 50), null);
  assert.equal(percentile([5], 90), 5);
  assert.equal(percentile([4, 1, 3, 2], 50), 2);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90), 9);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 90), 10);
});

test("run time is updated_at minus run_started_at, and unreadable times are dropped", () => {
  assert.equal(runSeconds(run()), 360);
  assert.equal(runSeconds(run({ run_started_at: null })), null);
  assert.equal(runSeconds(run({ updated_at: "2026-12-10T09:00:00Z" })), null);
});

test("runs fall into the current week or the one before by created_at", () => {
  const now = new Date("2026-12-14T00:00:00Z");
  const { current, previous } = splitWindows(
    [
      run({ id: 1, created_at: "2026-12-13T23:59:59Z" }),
      run({ id: 2, created_at: "2026-12-07T00:00:00Z" }),
      run({ id: 3, created_at: "2026-12-06T23:59:59Z" }),
      run({ id: 4, created_at: "2026-11-29T23:59:59Z" }),
      run({ id: 5, created_at: "2026-12-14T00:00:00Z" }),
    ],
    now,
  );
  assert.deepEqual(current.map((entry) => entry.id), [1, 2]);
  assert.deepEqual(previous.map((entry) => entry.id), [3]);
});

test("feedback time reads finished pull request runs of each named workflow only", () => {
  const runs = [
    run({ updated_at: "2026-12-10T10:02:00Z" }),
    run({ updated_at: "2026-12-10T10:04:00Z" }),
    run({ updated_at: "2026-12-10T10:10:00Z", conclusion: "failure" }),
    run({ updated_at: "2026-12-10T11:00:00Z", conclusion: "cancelled" }),
    run({ updated_at: "2026-12-10T11:00:00Z", event: "push", head_branch: "develop" }),
    run({ name: "Admin", updated_at: "2026-12-10T10:01:00Z" }),
  ];
  assert.deepEqual(feedbackTimes(runs, ["Client", "Docs"]), [
    { name: "Client", n: 3, p50: 4, p90: 10 },
    { name: "Docs", n: 0, p50: null, p90: null },
  ]);
});

test("the flake signal counts green reruns of pull request and push runs", () => {
  const signal = flakeSignal([
    run({ run_attempt: 2 }),
    run({ name: "CI Gate", run_attempt: 3 }),
    run({ name: "CI Gate", run_attempt: 2 }),
    run({ run_attempt: 2, conclusion: "failure" }),
    run({ run_attempt: 2, event: "issue_comment", name: "Merge Gate" }),
    run({ run_attempt: 2, status: "in_progress", conclusion: null }),
    run({ run_attempt: 2, conclusion: "cancelled" }),
    run({ event: "push", head_branch: "develop" }),
  ]);
  assert.equal(signal.completed, 5);
  assert.equal(signal.greenReruns, 3);
  assert.equal(signal.share, 3 / 5);
  assert.deepEqual(signal.byWorkflow, [
    ["CI Gate", 2],
    ["Client", 1],
  ]);
  assert.equal(flakeSignal([]).share, null);
});

const workflowSource = `name: "Client"

on:
  schedule:
    - cron: "17 6 * * *"
  workflow_dispatch: {}

jobs:
  test:
    steps:
      - name: Checkout
        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1
        with:
          fetch-depth: 0

      # A comment between steps
      - name: Setup JavaScript toolchain and dependencies
        uses: ./.github/actions/setup-js

      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1
        with:
          node-version: "22"

      - name: Run tests
        run: |
          - name: not a step
            uses: actions/checkout@v4
  build:
    steps:
    - uses: foundry-rs/foundry-toolchain@dba66c27052e63476d886f22216e119ba7e615bf
      name: Install Foundry
    - name: Build
      run: bun run build
`;

test("a workflow file gives its name, crons and steps", () => {
  const workflow = parseWorkflow(workflowSource);
  assert.equal(workflow.name, "Client");
  assert.equal(workflow.callsReusable, false);
  assert.equal(parseWorkflow("name: Caller\njobs:\n  call:\n    uses: ./.github/workflows/contracts.yml\n").callsReusable, true);
  assert.deepEqual(workflow.crons, ["17 6 * * *"]);
  assert.deepEqual(workflow.steps, [
    { name: "Checkout", uses: "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1" },
    { name: "Setup JavaScript toolchain and dependencies", uses: "./.github/actions/setup-js" },
    { uses: "actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1" },
    { name: "Run tests" },
    { uses: "foundry-rs/foundry-toolchain@dba66c27052e63476d886f22216e119ba7e615bf", name: "Install Foundry" },
    { name: "Build" },
  ]);
});

test("setup steps are the named or default names of setup actions, with their Post steps", () => {
  const names = setupStepNames(parseWorkflow(workflowSource).steps);
  assert.deepEqual([...names].sort(), [
    "Checkout",
    "Install Foundry",
    "Post Checkout",
    "Post Install Foundry",
    "Post Run actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1",
    "Post Setup JavaScript toolchain and dependencies",
    "Run actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1",
    "Setup JavaScript toolchain and dependencies",
  ]);

  const step = (name, start, end) => ({ name, started_at: `2026-12-10T10:${start}Z`, completed_at: `2026-12-10T10:${end}Z` });
  const jobs = [
    {
      started_at: "2026-12-10T10:00:00Z",
      completed_at: "2026-12-10T10:10:00Z",
      steps: [step("Set up job", "00:00", "00:05"), step("Checkout", "00:05", "00:35"), step("Run tests", "00:35", "09:55"), step("Post Checkout", "09:55", "10:00")],
    },
    { started_at: "2026-12-10T10:00:00Z", completed_at: "2026-12-10T10:00:00Z", steps: [] },
    { started_at: null, completed_at: null, steps: [{ name: "Checkout", started_at: null, completed_at: null }] },
  ];
  assert.deepEqual(jobTime(jobs, names), { total: 600, setup: 35 });
  // Without a workflow file's step names (a reusable workflow, a dynamic CodeQL run) setup is unknown, not zero.
  assert.deepEqual(jobTime(jobs, null), { total: 600, setup: null });
});

test("the sample is spread evenly and the call budget split by run count", () => {
  assert.deepEqual(sampleEvenly([1, 2, 3], 5), [1, 2, 3]);
  assert.deepEqual(sampleEvenly([1, 2, 3, 4, 5, 6, 7, 8, 9], 3), [1, 5, 9]);
  assert.deepEqual(sampleEvenly([1, 2, 3], 1), [1]);
  assert.deepEqual(sampleEvenly([1, 2, 3], 0), []);

  const counts = new Map([
    ["Merge Gate", 900],
    ["Client", 90],
    ["Lighthouse Weekly", 1],
  ]);
  assert.deepEqual([...allocateSample(counts, 1000)], [...counts]);
  assert.deepEqual([...allocateSample(counts, 100)], [
    ["Merge Gate", 90],
    ["Client", 9],
    ["Lighthouse Weekly", 1],
  ]);
});

test("runner minutes are measured when every run was read and estimated from a sample otherwise", () => {
  const time = runnerTime([
    { name: "Client", runs: 2, timings: [{ total: 600, setup: 60 }, { total: 1200, setup: 60 }] },
    { name: "Admin", runs: 10, timings: [{ total: 120, setup: 60 }, { total: 240, setup: 0 }] },
    { name: "CodeQL", runs: 3, timings: [] },
  ]);
  // Equal minutes sort by name.
  assert.deepEqual(time.rows, [
    { name: "Admin", runs: 10, read: 2, measured: false, minutes: 30, setupShare: 60 / 360 },
    { name: "Client", runs: 2, read: 2, measured: true, minutes: 30, setupShare: 120 / 1800 },
    { name: "CodeQL", runs: 3, read: 0, measured: false, minutes: null, setupShare: null },
  ]);
  assert.equal(time.total, 60);
  assert.equal(time.measured, false);
  assert.equal(time.totalKind, "part estimated");
  assert.equal(time.unread, 1);

  const sampled = runnerTime([
    { name: "Merge Gate", runs: 10, timings: [{ total: 60, setup: null }] },
    { name: "Docs", runs: 4, timings: [{ total: 60, setup: 30 }] },
  ]);
  assert.equal(sampled.totalKind, "estimated");
  assert.equal(sampled.rows.find((row) => row.name === "Merge Gate").setupShare, null);
  assert.equal(runnerTime([{ name: "Docs", runs: 1, timings: [{ total: 60, setup: 30 }] }]).totalKind, "measured");
});

test("a lane's streak counts failures since its last pass, passing over cancelled and non-scheduled runs", () => {
  const lane = (conclusion, created_at, event = "schedule") => run({ event, conclusion, created_at });
  const status = laneStatus([
    lane("failure", "2026-12-12T08:00:00Z"),
    lane("cancelled", "2026-12-11T08:00:00Z"),
    lane("success", "2026-12-11T07:00:00Z", "push"),
    lane("failure", "2026-12-10T08:00:00Z", "workflow_dispatch"),
    lane("success", "2026-12-09T08:00:00Z"),
    lane("failure", "2026-12-08T08:00:00Z"),
  ]);
  assert.deepEqual(status, {
    last: "failure",
    lastAt: "2026-12-12T08:00:00Z",
    streak: 2,
    lastPassAt: "2026-12-09T08:00:00Z",
    passFound: true,
    read: 4,
  });
  assert.equal(laneStatus([lane("failure", "2026-12-12T08:00:00Z")]).passFound, false);
  // A timed-out run or one that could not start is a lane failure; a skipped one is passed over.
  const stuck = laneStatus([
    lane("timed_out", "2026-12-12T08:00:00Z"),
    lane("skipped", "2026-12-11T08:00:00Z"),
    lane("startup_failure", "2026-12-10T08:00:00Z"),
    lane("success", "2026-12-09T08:00:00Z"),
  ]);
  assert.deepEqual([stuck.last, stuck.streak, stuck.read], ["timed_out", 2, 3]);
  assert.equal(laneStatus([]).last, null);
});

test("suite shape counts test and story files", () => {
  assert.deepEqual(
    suiteShape([
      "packages/client/src/__tests__/a.test.tsx",
      "packages/shared/src/b.spec.ts",
      "scripts/quality/c.test.mjs",
      "packages/contracts/test/unit/D.t.sol",
      "packages/shared/src/components/E.stories.tsx",
      "packages/client/src/F.tsx",
      "packages/contracts/src/G.sol",
    ]),
    { tests: 4, stories: 1 },
  );
});

test("baseline entries count numbers by value and names by one", () => {
  assert.equal(countEntries(["a::meta", "b::Default"]), 2);
  assert.equal(countEntries({ detector: { "src/A.sol": 2, "src/B.sol": 1 }, other: { "src/C.sol": 4 } }), 7);
  assert.equal(countEntries({ exports: { "a.ts": ["x", "y"] }, files: { "b.ts": ["b.ts"] } }), 3);
  assert.equal(countEntries([]), 0);
  assert.equal(countEntries(undefined), 0);
});

test("the churn ratio is added test lines over added source lines", () => {
  const result = (test, source) => ({ test: { added: test }, source: { added: source } });
  assert.deepEqual(churnRatio([result(10, 40), result(30, 60)]), { pulls: 2, testAdded: 40, sourceAdded: 100, ratio: 0.4 });
  assert.equal(churnRatio([result(5, 0)]).ratio, null);
});

test("API ranges halve on whole seconds and step the inclusive end back a second", () => {
  const start = Date.parse("2026-12-01T00:00:00Z");
  const end = Date.parse("2026-12-01T01:00:01Z");
  assert.deepEqual(splitRange(start, end), [
    [start, Date.parse("2026-12-01T00:30:00Z")],
    [Date.parse("2026-12-01T00:30:00Z"), end],
  ]);
  assert.equal(createdRange(start, Date.parse("2026-12-02T00:00:00Z")), "2026-12-01T00:00:00Z..2026-12-01T23:59:59Z");
});

test("API text is escaped before it reaches a Markdown table", () => {
  assert.equal(md("a|b"), "a\\|b");
  assert.equal(md("[x](https://evil)"), "\\[x\\]\\(https://evil\\)");
  assert.equal(md("<img src=x>\n# heading"), "\\<img src=x\\> \\# heading");
  assert.equal(md("`code` *b* _i_"), "\\`code\\` \\*b\\* \\_i\\_");
  assert.equal(md(null), "");
  // Escapes do not work inside a code span, so only the table pipe and a stray backtick change.
  assert.equal(code("37 * * * *"), "`37 * * * *`");
  assert.equal(code("feat/a_b|`x`"), "`feat/a_b\\|'x'`");
  assert.equal(code("a\\|b"), "`a\\\\\\|b`", "a backslash is doubled before the pipe is escaped");
});

test("needs a look lists only what crosses a threshold", () => {
  const lanes = [
    { name: "Coverage Nightly", status: { streak: 12, passFound: true, lastPassAt: "2026-11-29T08:00:00Z", read: 14 } },
    { name: "WebKit Nightly", status: { streak: 1, passFound: true, lastPassAt: "2026-12-11T06:00:00Z", read: 5 } },
    { name: "New|Lane", status: { streak: 3, passFound: false, lastPassAt: null, read: 3 } },
  ];
  const feedback = [
    { name: "CI Gate", p90: 10.1, previousP90: 8 },
    { name: "Client", p90: 10, previousP90: 8 },
    { name: "Docs", p90: 3, previousP90: null },
  ];
  const baselines = [
    { path: "scripts/data/knip-baseline.json", unit: "findings", current: 500, previous: 499 },
    { path: "scripts/data/slither-baseline.json", unit: "findings", current: 510, previous: 514 },
    { path: "scripts/data/storybook-a11y-todo-baseline.json", unit: "stories", current: 168, previous: null },
  ];
  assert.deepEqual(needsALook({ feedback, flake: { share: 0.021, greenReruns: 21, completed: 1000 }, lanes, baselines }), [
    "Coverage Nightly: 12 failed runs in a row, last passed 2026-11-29.",
    "New\\|Lane: 3 or more failed runs in a row, no pass in the 3 runs read.",
    "CI Gate: pull request p90 10.1 min against 8.0 min the week before (+26%).",
    "Green reruns: 2.1% of completed runs (21 of 1000).",
    "scripts/data/knip-baseline.json grew from 499 to 500 findings.",
  ]);
  assert.deepEqual(needsALook({ feedback: [], flake: { share: 0.02 }, lanes: [], baselines: [] }), []);
});

test("the report renders every section and lists what it leaves out", () => {
  const flake = { completed: 10, greenReruns: 0, share: 0, byWorkflow: [] };
  const markdown = renderReport({
    window: { start: "2026-12-06T00:00:00.000Z", end: "2026-12-13T00:00:00.000Z", defaultBranch: "develop", repo: "owner/repo", head: "0123456789abcdef" },
    gate: { name: "CI Gate", n: 3, p50: 5, p90: 8, previousP90: 7, previousN: 2 },
    feedback: [{ name: "Client", n: 2, p50: 4, p90: 6, previousP90: null, previousN: 0 }],
    flake,
    previousFlake: flake,
    lanes: [
      { name: "Slither Weekly", crons: ["41 5 * * 2"], registered: true, status: { last: "success", lastAt: "2026-12-09T05:41:00Z", streak: 0, lastPassAt: "2026-12-09T05:41:00Z", passFound: true, read: 1 } },
      { name: "New Weekly", crons: ["29 4 * * 1"], registered: false, status: { last: null, lastAt: null, streak: 0, lastPassAt: null, passFound: false, read: 0 } },
    ],
    runner: runnerTime([{ name: "Client", runs: 2, timings: [{ total: 600, setup: 60 }, { total: 600, setup: 60 }] }]),
    suite: { current: { tests: 10, stories: 2 }, previous: null, previousRef: null },
    baselines: [{ path: "scripts/data/knip-baseline.json", unit: "findings", current: 5, previous: 5 }],
    churn: { pulls: 30, testAdded: 38, sourceAdded: 100, ratio: 0.38 },
    notes: [],
    leftOut: ["Local push-gate budget drift: receipts live on developer machines."],
    calls: 12,
    seconds: 3.2,
  });
  for (const heading of ["## Needs a look", "## Feedback time", "## Flake signal", "## Scheduled lanes", "## Runner time and setup share", "## Suite shape", "## Left out"]) {
    assert.ok(markdown.includes(`\n${heading}\n`), heading);
  }
  assert.match(markdown, /Nothing crossed a threshold this week\./);
  assert.match(markdown, /\| CI Gate \| 3 \| 5\.0 min \| 8\.0 min \| 7\.0 min \(2\) \| \+14% \|/);
  assert.match(markdown, /\| Client \| 2 \| 2 \| 20 \| 10\.0% \|/);
  assert.match(markdown, /0\.38 \(38 test \/ 100 source\)/);
  assert.match(markdown, /\| New Weekly \| `29 4 \* \* 1` \| not on GitHub yet \| 0 \| n\/a \|/);
  assert.match(markdown, /_12 API calls, 3 s\._/);
  assert.doesNotMatch(markdown, /\u2014/, "no em dash in the report");
});

const reply = (status, remaining, body = {}, extra = {}) => ({
  ok: status < 400,
  status,
  headers: new Headers({ "x-ratelimit-remaining": String(remaining), ...extra }),
  json: async () => body,
  text: async () => JSON.stringify(body),
});

test("the API client keeps its reserve and retries a 5xx or a short secondary limit", async () => {
  const responses = [reply(502, 900), reply(403, 899, {}, { "retry-after": "3" }), reply(200, 898, { ok: 1 }), reply(503, 897, {}, { "retry-after": "3600" }), reply(200, 499, { ok: 2 })];
  const waits = [];
  const github = createGitHub({ token: "t", repo: "owner/repo", reserve: 500, fetchImpl: async () => responses.shift(), sleep: async (ms) => waits.push(ms) });
  assert.deepEqual(await github.get("/a"), { ok: 1 });
  assert.deepEqual(waits, [2000, 3000]);
  assert.deepEqual(await github.get("/b"), { ok: 2 });
  assert.deepEqual(waits, [2000, 3000, 60000], "a long Retry-After is capped at a minute");
  await assert.rejects(github.get("/c"), { status: "reserve", message: /499 API requests left, under the 500 kept/ });
  assert.equal(github.state.calls, 5);
  assert.match(renderSkipped("Only 600 API requests are left this hour."), /^# Test infrastructure health\n\nSkipped this run: Only 600 API requests/);

  // The rate_limit read is retried like any other and is not counted as a call.
  const limits = [reply(502, 0), reply(200, 0, { resources: { core: { remaining: 980 } } })];
  const probe = createGitHub({ token: "t", repo: "owner/repo", fetchImpl: async () => limits.shift(), sleep: async () => {} });
  assert.equal(await probe.rateLimitRemaining(), 980);
  assert.equal(probe.state.calls, 0);

  const blocked = createGitHub({ token: "t", repo: "owner/repo", fetchImpl: async () => reply(403, 0, { message: "API rate limit exceeded" }), sleep: async () => {} });
  await assert.rejects(blocked.get("/d"), { status: 403 });
  assert.equal(blocked.state.calls, 1, "a primary limit without a short wait is not retried");
});

test("the API client counts calls, tracks the rate limit and fails on an error status", async () => {
  const responses = [
    { ok: true, status: 200, headers: new Headers({ "x-ratelimit-remaining": "42" }), json: async () => ({ ok: 1 }) },
    { ok: false, status: 403, headers: new Headers({ "x-ratelimit-remaining": "0" }), text: async () => "rate limited" },
  ];
  const requests = [];
  const github = createGitHub({
    token: "t",
    repo: "owner/repo",
    fetchImpl: async (url, init) => {
      requests.push({ url, auth: init.headers.Authorization });
      return responses.shift();
    },
  });
  assert.deepEqual(await github.get("/repos/owner/repo"), { ok: 1 });
  await assert.rejects(github.get("/repos/owner/repo/actions/runs"), { status: 403, message: /GitHub API 403 .*rate limited/ });
  assert.deepEqual(requests.map((request) => request.url), ["https://api.github.com/repos/owner/repo", "https://api.github.com/repos/owner/repo/actions/runs"]);
  assert.equal(requests[0].auth, "Bearer t");
  assert.equal(github.state.calls, 2);
  assert.equal(github.state.remaining, 0);
});
