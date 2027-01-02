import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { buildReportModel, parseArgs, parseWindow, renderReport, resultsNotes, runReport, successorMap } from "./qa-report";
import { mergeShards, type Shard } from "./qa-state";
import { runSummary, writePrivateArtifactSetAtomically } from "./qa-state-pull";
import type { Catalog, CatalogCase } from "./qa-workbook-build";

function makeCase(overrides: Partial<CatalogCase> = {}): CatalogCase {
  return {
    id: "PUB-001",
    tab: "Green Goods Website",
    platform: "Desktop Browser",
    priority: "P0",
    area: "Home",
    scenario: "Open the public home page",
    preconditions: [],
    steps: ["Open /"],
    expected: "The page is usable",
    evidence: "Screenshot",
    role: "none",
    kind: "journey",
    status: "active",
    source: "qa-report-test",
    ...overrides,
  };
}

function shard(
  person: string,
  entries: Record<string, { s: string; n: string; at: string }>,
): Shard {
  return { person, entries };
}

const SLUG = "2026-09-02";
const WINDOW = parseWindow("2026-09-02T17:45:00Z..2026-09-02T19:30:00Z", SLUG);
const IN_WINDOW = "2026-09-02T18:00:00.000Z";
// The snapshot must postdate the window, or the report clamps the window to the pull time.
const PULLED_AT = "2026-09-02T19:40:00.000Z";
const BEFORE_WINDOW = "2026-09-01T18:00:00.000Z";

function bucketSum(bucket: { pass: number; fail: number; blocked: number; na: number; noted: number }) {
  return bucket.pass + bucket.fail + bucket.blocked + bucket.na + bucket.noted;
}

describe("QA report session window", () => {
  it("defaults to the slug's UTC calendar day", () => {
    expect(parseWindow(undefined, "2026-09-02")).toEqual({
      start: "2026-09-02T00:00:00.000Z",
      end: "2026-09-02T23:59:59.999Z",
      source: "slug-day",
    });
    // A second same-day call keeps the date's day: the counter is the call's identity, not a date.
    expect(parseWindow(undefined, "2026-09-02-2").start).toBe("2026-09-02T00:00:00.000Z");
  });

  it("normalizes an explicit window and rejects a malformed or inverted one", () => {
    expect(WINDOW).toEqual({
      start: "2026-09-02T17:45:00.000Z",
      end: "2026-09-02T19:30:00.000Z",
      source: "flag",
    });
    expect(() => parseWindow("yesterday..today", SLUG)).toThrow(/--window/);
    expect(() => parseWindow("2026-09-02T19:30:00Z..2026-09-02T17:45:00Z", SLUG)).toThrow(/--window/);
  });

  it("counts only entries inside the window, inclusive at both ends", () => {
    const cases = [makeCase(), makeCase({ id: "PUB-002" }), makeCase({ id: "PUB-003" })];
    const merged = mergeShards([
      shard("Afo", {
        "PUB-001": { s: "pass", n: "", at: WINDOW.start },
        "PUB-002": { s: "pass", n: "", at: WINDOW.end },
        "PUB-003": { s: "fail", n: "", at: "2026-09-02T19:30:01.000Z" },
      }),
    ]);

    const model = buildReportModel(cases, merged, { slug: SLUG, window: WINDOW, pulledAt: PULLED_AT });

    expect(model.byPriority.P0.walked).toBe(2);
    expect(model.byPriority.P0.pass).toBe(2);
    expect(model.byPriority.P0.fail).toBe(0);
  });
});

describe("QA report buckets", () => {
  it("reconciles walked against verdicts per priority, kind, and tab", () => {
    const cases = [
      makeCase(),
      makeCase({ id: "PUB-002", kind: "transaction" }),
      makeCase({ id: "PUB-003", priority: "P1", kind: "content" }),
      makeCase({ id: "ADM-001", tab: "Green Goods Hub", priority: "P1", kind: "journey" }),
      makeCase({ id: "ADM-002", tab: "Green Goods Hub", priority: "P2", kind: "resilience" }),
    ];
    const merged = mergeShards([
      shard("Afo", {
        "PUB-001": { s: "pass", n: "", at: IN_WINDOW },
        "PUB-002": { s: "blocked", n: "", at: IN_WINDOW },
        "PUB-003": { s: "", n: "looked odd but no verdict yet", at: IN_WINDOW },
        "ADM-001": { s: "na", n: "", at: IN_WINDOW },
      }),
      shard("Gui", {
        "PUB-001": { s: "fail", n: "", at: IN_WINDOW },
      }),
    ]);

    const model = buildReportModel(cases, merged, { slug: SLUG, window: WINDOW, pulledAt: PULLED_AT });

    expect(model.byPriority.P0).toEqual({ total: 2, walked: 2, pass: 0, fail: 1, blocked: 1, na: 0, noted: 0 });
    expect(model.byPriority.P1).toEqual({ total: 2, walked: 2, pass: 0, fail: 0, blocked: 0, na: 1, noted: 1 });
    expect(model.byPriority.P2).toEqual({ total: 1, walked: 0, pass: 0, fail: 0, blocked: 0, na: 0, noted: 0 });
    for (const bucket of [...Object.values(model.byPriority), ...Object.values(model.byKind), ...Object.values(model.byTab)]) {
      expect(bucket.walked).toBe(bucketSum(bucket));
    }
    const kindWalked = Object.values(model.byKind).reduce((sum, bucket) => sum + bucket.walked, 0);
    const priorityWalked = Object.values(model.byPriority).reduce((sum, bucket) => sum + bucket.walked, 0);
    expect(kindWalked).toBe(priorityWalked);
    expect(model.byKind.transaction).toMatchObject({ total: 1, walked: 1, blocked: 1 });
    expect(model.byTab["Green Goods Hub"]).toMatchObject({ total: 2, walked: 1, na: 1 });
  });

  it("keeps a case touched only before the window out of the session and in standing state", () => {
    const cases = [makeCase(), makeCase({ id: "PUB-002" }), makeCase({ id: "PUB-003" })];
    const merged = mergeShards([
      shard("Afo", {
        "PUB-001": { s: "fail", n: "", at: BEFORE_WINDOW },
        "PUB-002": { s: "blocked", n: "", at: BEFORE_WINDOW },
        "PUB-003": { s: "pass", n: "", at: BEFORE_WINDOW },
      }),
    ]);

    const model = buildReportModel(cases, merged, { slug: SLUG, window: WINDOW, pulledAt: PULLED_AT });

    expect(model.byPriority.P0.walked).toBe(0);
    expect(model.standing).toEqual({ failing: ["PUB-001"], blocked: ["PUB-002"] });
    expect(model.delta).toBeNull();
  });
});

describe("QA report issues and testers", () => {
  it("lists fail and blocked cases with the session's attributed notes only", () => {
    const cases = [makeCase({ area: "Garden Discovery" }), makeCase({ id: "PUB-002", priority: "P1", kind: "transaction", area: "Funding" })];
    const merged = mergeShards([
      shard("Afo", {
        "PUB-001": { s: "fail", n: "blank page on Safari", at: IN_WINDOW },
        "PUB-002": { s: "blocked", n: "no WETH in the QA wallet", at: IN_WINDOW },
      }),
      shard("Gui", {
        "PUB-001": { s: "pass", n: "worked for me last week", at: BEFORE_WINDOW },
      }),
    ]);

    const model = buildReportModel(cases, merged, { slug: SLUG, window: WINDOW, pulledAt: PULLED_AT });

    expect(model.issues).toEqual([
      { id: "PUB-001", priority: "P0", kind: "journey", area: "Garden Discovery", verdict: "Fail", notes: "Afo: blank page on Safari" },
      { id: "PUB-002", priority: "P1", kind: "transaction", area: "Funding", verdict: "Blocked", notes: "Afo: no WETH in the QA wallet" },
    ]);
  });

  it("counts each tester's touched and decided cases inside the window", () => {
    const cases = [makeCase(), makeCase({ id: "PUB-002" }), makeCase({ id: "PUB-003" })];
    const merged = mergeShards([
      shard("Afo", {
        "PUB-001": { s: "pass", n: "", at: IN_WINDOW },
        "PUB-002": { s: "", n: "note only", at: IN_WINDOW },
      }),
      shard("Gui", {
        "PUB-003": { s: "fail", n: "", at: IN_WINDOW },
      }),
      shard("Nansel", {
        "PUB-001": { s: "pass", n: "", at: BEFORE_WINDOW },
      }),
    ]);

    const model = buildReportModel(cases, merged, { slug: SLUG, window: WINDOW, pulledAt: PULLED_AT });

    expect(model.testers).toEqual({
      count: 2,
      perPerson: { Afo: { touched: 2, decided: 1 }, Gui: { touched: 1, decided: 1 } },
    });
  });
});

const KINDS = [
  { id: "journey", label: "Journey", verifies: "A person completes a flow" },
  { id: "transaction", label: "Transaction", verifies: "Real wallet writes" },
  { id: "content", label: "Content & vocabulary", verifies: "Copy holds" },
];

function model(cases: CatalogCase[], shards: Shard[], extra: Partial<Parameters<typeof buildReportModel>[2]> = {}) {
  return buildReportModel(cases, mergeShards(shards), { slug: SLUG, window: WINDOW, pulledAt: PULLED_AT, ...extra });
}

describe("QA report rendering", () => {
  it("QA-004 keeps the run pins private and separates rollout checks from regression results", () => {
    const run = runSummary({
      run: {
        id: "run-2",
        n: 2,
        label: "Fixture",
        environment: "beta",
        openedAt: WINDOW.start,
        openedBy: "0x" + "1".repeat(40),
        window: null,
        catalog: { revision: "abc012def345", activeCases: 2 },
        builds: { client: "a123456", admin: "b123456", website: "c123456" },
      },
      legacy: false,
      shards: [],
    });
    const cases = [
      makeCase(),
      makeCase({ id: "ROLL-001", tab: "Rollout Readiness", scenario: "In progress: fixture" }),
    ];
    const built = model(cases, [shard("Tester", {
      "PUB-001": { s: "blocked", n: "", at: IN_WINDOW },
      "ROLL-001": { s: "pass", n: "", at: IN_WINDOW },
    })], { run });
    const report = renderReport(built, { kinds: KINDS }, { variant: "private" });
    const redacted = renderReport(built, { kinds: KINDS }, { variant: "public" });
    for (const pin of ["abc012def345", "a123456", "b123456", "c123456"]) {
      expect(report).toContain(pin);
      expect(redacted).not.toContain(pin);
    }
    expect(report).toContain("Green Goods Website: 1/1 (1 blocked)");
    expect(report).toContain("Rollout Readiness: 1/1 (1 pass)");
    expect(report).toContain("Rollout checks do not establish shipped behavior.");
    expect(redacted).not.toContain("## Results by surface");
  });

  it("renders the parent template's results line shape and drops zero segments", () => {
    const p0 = ["pass", "pass", "pass", "fail", "blocked", "", ""];
    const p1 = ["pass", "fail", "blocked", "na", "note", "", "", "", ""];
    const cases = [
      ...p0.map((_, index) => makeCase({ id: `PUB-00${index + 1}`, priority: "P0" })),
      ...p1.map((_, index) => makeCase({ id: `PUB-10${index + 1}`, priority: "P1" })),
      makeCase({ id: "PUB-201", priority: "P2" }),
      makeCase({ id: "PUB-202", priority: "P2" }),
    ];
    const entries: Record<string, { s: string; n: string; at: string }> = {};
    p0.forEach((status, index) => {
      if (status) entries[`PUB-00${index + 1}`] = { s: status, n: "", at: IN_WINDOW };
    });
    p1.forEach((status, index) => {
      if (status === "note") entries[`PUB-10${index + 1}`] = { s: "", n: "seen", at: IN_WINDOW };
      else if (status) entries[`PUB-10${index + 1}`] = { s: status, n: "", at: IN_WINDOW };
    });

    const report = renderReport(model(cases, [shard("Afo", entries)]), { kinds: KINDS }, { variant: "private" });

    expect(report).toContain(
      "## Results by priority\n- P0: 5/7 (3 pass · 1 fail · 1 blocked)\n- P1: 5/9 (1 pass · 1 fail · 1 blocked · 1 n/a · 1 noted only)\n- P2: 0/2\n",
    );
  });

  it("labels kinds from the catalog, in catalog order", () => {
    const cases = [
      makeCase({ id: "PUB-001", kind: "content" }),
      makeCase({ id: "PUB-002", kind: "journey", priority: "P1" }),
      makeCase({ id: "PUB-003", kind: "transaction", priority: "P2" }),
    ];
    const report = renderReport(
      model(cases, [shard("Afo", { "PUB-001": { s: "pass", n: "", at: IN_WINDOW }, "PUB-002": { s: "fail", n: "", at: IN_WINDOW } })]),
      { kinds: KINDS },
      { variant: "public" },
    );

    expect(report).toContain("## Results by kind\n- Journey: 1/1 (1 fail)\n- Transaction: 0/1\n- Content & vocabulary: 1/1 (1 pass)\n");
  });

  it("keeps notes and testers private, and lets no label, note, or address into the public variant", () => {
    const cases = [makeCase({ area: "Garden Discovery" }), makeCase({ id: "PUB-002" })];
    const shards: Shard[] = [
      shard("Afo", { "PUB-001": { s: "fail", n: "wallet 0xdeadbeef prompted twice", at: IN_WINDOW } }),
      { address: "0x1234567890abcdef1234567890abcdef12345678", entries: { "PUB-002": { s: "pass", n: "", at: IN_WINDOW } } },
    ];

    const privateReport = renderReport(model(cases, shards), { kinds: KINDS }, { variant: "private" });
    const publicReport = renderReport(model(cases, shards), { kinds: KINDS }, { variant: "public" });

    expect(privateReport).toContain("- `PUB-001` · P0 · Journey · Garden Discovery · Fail · Afo: wallet 0xdeadbeef prompted twice");
    expect(privateReport).toContain("- Afo: 1 touched · 1 decided");
    expect(privateReport).toContain("- 0x1234…5678: 1 touched · 1 decided");
    expect(publicReport).toContain("- `PUB-001` · P0 · Journey · Garden Discovery · Fail\n");
    expect(publicReport).toContain("## Testers\n- 2 testers\n");
    for (const secret of ["Afo", "0x", "prompted twice"]) expect(publicReport).not.toContain(secret);
  });
});

const RUN_1 = {
  id: "run-1",
  n: 1,
  label: "Baseline",
  environment: "beta",
  openedAt: "2026-08-29T09:00:00.000Z",
  closedAt: "2026-09-08T14:00:00.000Z",
  legacy: true,
  window: { from: "2026-08-29T09:00:00.000Z", to: "2026-09-08T14:00:00.000Z" },
};
const RUN_2 = {
  id: "run-2",
  n: 2,
  label: "Re-QA 2026-09-08",
  environment: "beta",
  openedAt: "2026-09-08T14:00:00.000Z",
  closedAt: null,
  legacy: false,
  window: null,
};

describe("QA report runs", () => {
  it("names both runs in the header and the delta heading", () => {
    const cases = [makeCase()];
    const previous = mergeShards([shard("Afo", { "PUB-001": { s: "fail", n: "", at: BEFORE_WINDOW } })]);
    const built = model(cases, [shard("Afo", { "PUB-001": { s: "pass", n: "", at: IN_WINDOW } })], {
      run: RUN_2,
      previous: { path: "tmp/qa-session/2026-09-08/previous/qa-state.json", entries: previous, run: RUN_1 },
    });
    expect(built.delta?.baseline).toBe("Run 1 · Baseline (closed 2026-09-08T14:00:00.000Z)");
    for (const variant of ["private", "public"] as const) {
      const report = renderReport(built, { kinds: KINDS }, { variant });
      // The label is free text a tester typed; only the private variant carries it.
      expect(report).toContain(
        variant === "public"
          ? "QA session 2026-09-02\nRun: Run 2 · beta · open\n"
          : "QA session 2026-09-02\nRun: Run 2 · Re-QA 2026-09-08 · beta · open\n",
      );
      expect(report).toContain(
        variant === "public"
          ? "## Delta vs previous run\n"
          : "## Delta vs Run 1 · Baseline (closed 2026-09-08T14:00:00.000Z)\n",
      );
      expect(report).toContain("- Fixed (1): `PUB-001`\n");
    }
  });

  it("maps a retired baseline id onto each replacedBy successor as inherited, and never counts an unwalked successor as cleared", () => {
    const cases = [makeCase({ id: "PWA-051" }), makeCase({ id: "PWA-052" }), makeCase({ id: "PWA-053" })];
    const previous = mergeShards([
      shard("Afo", {
        "PWA-021": { s: "fail", n: "request to join not visible", at: BEFORE_WINDOW },
        "PWA-053": { s: "pass", n: "", at: BEFORE_WINDOW },
      }),
    ]);
    const built = model(cases, [shard("Afo", { "PWA-051": { s: "pass", n: "", at: IN_WINDOW } })], {
      previous: { path: "previous/qa-state.json", entries: previous, run: RUN_1 },
      replacedBy: { "PWA-021": ["PWA-051", "PWA-052", "PWA-053"] },
    });
    expect(built.delta).toMatchObject({
      fixed: ["PWA-051"],
      cleared: [],
      stillFailing: [],
      newlyWalked: [],
      // PWA-053 had its own baseline verdict, so it inherits nothing.
      inherited: [
        { id: "PWA-051", from: "PWA-021" },
        { id: "PWA-052", from: "PWA-021" },
      ],
      unknown: [],
    });
    const report = renderReport(built, { kinds: KINDS }, { variant: "public" });
    expect(report).toContain("- Inherited from retired cases (2): `PWA-051` ← `PWA-021`, `PWA-052` ← `PWA-021`\n");
    expect(report).not.toContain("Unknown or retired");
  });

  it("merges every retired predecessor of one successor before judging it", () => {
    // PUB-004 and PUB-005 both lead to PUB-014: a fail on either must still read
    // as a continuing failure, whatever order the catalog lists them in.
    const cases = [makeCase({ id: "PUB-014" })];
    const previous = mergeShards([
      shard("Afo", {
        "PUB-004": { s: "pass", n: "", at: BEFORE_WINDOW },
        "PUB-005": { s: "fail", n: "dialog crashed", at: BEFORE_WINDOW },
      }),
    ]);
    for (const order of [["PUB-004", "PUB-005"], ["PUB-005", "PUB-004"]]) {
      const replacedBy = Object.fromEntries(order.map((id) => [id, ["PUB-014"]]));
      const built = model(cases, [shard("Afo", { "PUB-014": { s: "fail", n: "", at: IN_WINDOW } })], {
        previous: { path: "previous/qa-state.json", entries: previous, run: RUN_1 },
        replacedBy,
      });
      expect(built.delta).toMatchObject({ stillFailing: ["PUB-014"], newlyFailing: [], unknown: [] });
      expect(built.delta?.inherited).toEqual([
        { id: "PUB-014", from: "PUB-004" },
        { id: "PUB-014", from: "PUB-005" },
      ]);
    }
  });

  it("counts a case first touched with only a note as newly walked", () => {
    const cases = [makeCase(), makeCase({ id: "PUB-002" })];
    const previous = mergeShards([shard("Afo", { "PUB-002": { s: "pass", n: "", at: BEFORE_WINDOW } })]);
    const built = model(
      cases,
      [shard("Afo", { "PUB-001": { s: "", n: "looked, undecided", at: IN_WINDOW }, "PUB-002": { s: "pass", n: "", at: IN_WINDOW } })],
      { previous: { path: "previous/qa-state.json", entries: previous, run: RUN_1 } },
    );
    expect(built.delta?.newlyWalked).toEqual(["PUB-001"]);
  });

  it("follows replacedBy chains to active ids and ignores cycles", () => {
    expect(
      successorMap([
        { id: "A", status: "retired", replacedBy: ["B"] },
        { id: "B", status: "retired", replacedBy: ["C", "D"] },
        { id: "C", status: "active" },
        { id: "D", status: "retired", replacedBy: ["D"] },
        { id: "E", status: "retired" },
      ]),
    ).toEqual({ A: ["C"], B: ["C"] });
  });
});

describe("QA report delta and gaps", () => {
  it("compares standing verdicts against a previous snapshot and reports unknown ids", () => {
    const cases = ["PUB-001", "PUB-002", "PUB-003", "PUB-004", "PUB-005"].map((id) => makeCase({ id }));
    const previous = mergeShards([
      shard("Afo", {
        "PUB-001": { s: "fail", n: "", at: BEFORE_WINDOW },
        "PUB-002": { s: "pass", n: "", at: BEFORE_WINDOW },
        "PUB-003": { s: "blocked", n: "", at: BEFORE_WINDOW },
        "PUB-004": { s: "fail", n: "", at: BEFORE_WINDOW },
        "XPLAT-001": { s: "fail", n: "", at: BEFORE_WINDOW },
      }),
    ]);
    const current = [
      shard("Afo", {
        "PUB-001": { s: "pass", n: "", at: IN_WINDOW },
        "PUB-002": { s: "fail", n: "", at: IN_WINDOW },
        "PUB-003": { s: "blocked", n: "", at: BEFORE_WINDOW },
        "PUB-004": { s: "fail", n: "", at: IN_WINDOW },
        "PUB-005": { s: "blocked", n: "", at: IN_WINDOW },
      }),
    ];
    const baseline = "tmp/qa-session/2026-08-31/qa-state.json";

    const built = model(cases, current, { previous: { path: baseline, entries: previous } });

    expect(built.delta).toEqual({
      baseline,
      newlyFailing: ["PUB-002"],
      newlyBlocked: ["PUB-005"],
      fixed: ["PUB-001"],
      stillFailing: ["PUB-004"],
      stillBlocked: ["PUB-003"],
      cleared: [],
      skipped: [],
      newlyWalked: ["PUB-005"],
      inherited: [],
      unknown: ["XPLAT-001"],
    });
    // The path and unknown ids are private detail; the public variant withholds them.
    const report = renderReport(built, { kinds: KINDS }, { variant: "private" });
    expect(report).toContain(`## Delta vs ${baseline}\n`);
    expect(report).toContain("- Fixed (1): `PUB-001`\n");
    expect(report).toContain("- Unknown or retired on one side (1): `XPLAT-001`\n");
  });

  it("names the missing baseline instead of faking a delta", () => {
    const report = renderReport(model([makeCase()], []), { kinds: KINDS }, { variant: "public" });
    expect(report).toContain("## Delta\n- No baseline supplied. Pass --previous <earlier qa-state.json> to compare.\n");
  });

  it("groups never-walked cases by priority and measures staleness from the window end", () => {
    const cases = [makeCase(), makeCase({ id: "PUB-002" }), makeCase({ id: "PUB-003", priority: "P1" })];
    const built = model(
      cases,
      [shard("Afo", { "PUB-001": { s: "pass", n: "", at: IN_WINDOW }, "PUB-002": { s: "pass", n: "", at: "2026-07-01T12:00:00.000Z" } })],
      { staleDays: 30 },
    );

    expect(built.gaps).toEqual({
      neverWalked: { P0: ["PUB-002"], P1: ["PUB-003"] },
      stale: [{ id: "PUB-002", lastEntryAt: "2026-07-01T12:00:00.000Z" }],
    });
    const report = renderReport(built, { kinds: KINDS }, { variant: "public" });
    expect(report).toContain("## Coverage gaps\n- Never walked this session: P0 (1) · P1 (1)\n- P0 not walked: `PUB-002`\n");
    expect(report).toContain("- Stale (>30 days by entry timestamp) (1): `PUB-002` (last entry 2026-07-01T12:00:00.000Z)\n");
  });
});

describe("QA report skipped cases", () => {
  it("sets a --skipped case's in-window N/A aside as not walked and keeps every other verdict", () => {
    const cases = [makeCase(), makeCase({ id: "PUB-002" }), makeCase({ id: "PUB-003" })];
    const merged = mergeShards([
      shard("Afo", {
        "PUB-001": { s: "na", n: "skipped for time", at: IN_WINDOW },
        "PUB-002": { s: "na", n: "", at: IN_WINDOW },
        "PUB-003": { s: "fail", n: "a real verdict", at: IN_WINDOW },
      }),
    ]);
    const options = { slug: SLUG, window: WINDOW, pulledAt: PULLED_AT };
    const model = buildReportModel(cases, merged, { ...options, skipped: ["PUB-001", "PUB-003"] });
    // PUB-001's N/A is set aside; PUB-002's N/A stands as judged; PUB-003's Fail is a verdict, never a skip.
    expect(model.byPriority.P0).toMatchObject({ walked: 2, na: 1, fail: 1 });
    expect(model.gaps.neverWalked.P0).toEqual(["PUB-001"]);
    expect(model.issues.map((issue) => issue.id)).toEqual(["PUB-003"]);
    expect(model.skipped).toEqual({ ids: ["PUB-001", "PUB-003"], excluded: 1 });
    const report = renderReport(model, { kinds: KINDS }, { variant: "private" });
    expect(report).toContain("Skipped (recorded N/A during the walk): `PUB-001`, `PUB-003`; 1 in-window entry set aside");
    expect(buildReportModel(cases, merged, options).skipped).toEqual({ ids: [], excluded: 0 });
    expect(() => buildReportModel(cases, merged, { ...options, skipped: ["PUB-999"] })).toThrow(/--skipped.*PUB-999/);
  });

  it("keeps the delta and the standing lists consistent with a skipped case", () => {
    const cases = [makeCase(), makeCase({ id: "PUB-002" }), makeCase({ id: "PUB-003" })];
    const previous = mergeShards([
      shard("Afo", {
        "PUB-001": { s: "fail", n: "", at: BEFORE_WINDOW },
        "PUB-002": { s: "fail", n: "", at: BEFORE_WINDOW },
        "PUB-003": { s: "pass", n: "", at: BEFORE_WINDOW },
      }),
    ]);
    const current = mergeShards([
      shard("Afo", {
        "PUB-001": { s: "na", n: "skipped for time", at: IN_WINDOW },
        "PUB-002": { s: "na", n: "out of scope now", at: IN_WINDOW },
        "PUB-003": { s: "fail", n: "", at: IN_WINDOW },
      }),
    ]);
    const model = buildReportModel(cases, current, {
      slug: SLUG,
      window: WINDOW,
      pulledAt: PULLED_AT,
      previous: { path: "tmp/qa-session/2026-08-31/qa-state.json", entries: previous },
      skipped: ["PUB-001", "PUB-003"],
    });
    // PUB-001 was not walked, so it is neither fixed nor cleared; PUB-002's N/A stands as cleared;
    // PUB-003's Fail is a real verdict whatever --skipped says.
    expect(model.delta).toMatchObject({ skipped: ["PUB-001"], cleared: ["PUB-002"], newlyFailing: ["PUB-003"], fixed: [] });
    expect(model.standing).toEqual({ failing: [], blocked: [] });
    expect(model.gaps.neverWalked.P0).toEqual(["PUB-001"]);
    const report = renderReport(model, { kinds: KINDS }, { variant: "private" });
    expect(report).toContain("- Cleared without a pass (1): `PUB-002`\n- Skipped (baseline fail or blocked, not walked) (1): `PUB-001`\n");
  });
});

describe("QA report CLI", () => {
  it("parses the full flag set", () => {
    expect(
      parseArgs([
        "--slug", "2026-09-02",
        "--window", "2026-09-02T17:45:00Z..2026-09-02T19:30:00Z",
        "--previous", "tmp/qa-session/2026-08-31/qa-state.json",
        "--build", "client=abc1234,admin=def5678",
        "--public",
        "--stale-days", "14",
        "--out", "tmp/qa-session/2026-09-02-call",
        "--skipped", "PWA-032, PWA-IOS-002,PWA-032",
      ]),
    ).toEqual({
      slug: "2026-09-02",
      window: "2026-09-02T17:45:00Z..2026-09-02T19:30:00Z",
      previous: "tmp/qa-session/2026-08-31/qa-state.json",
      build: { client: "abc1234", admin: "def5678" },
      public: true,
      staleDays: 14,
      out: "tmp/qa-session/2026-09-02-call",
      skipped: ["PWA-032", "PWA-IOS-002"],
    });
    expect(parseArgs(["--slug", "2026-09-02"])).toEqual({ slug: "2026-09-02", public: false, staleDays: 30 });
  });

  it("rejects unknown flags, missing values, and malformed values before any file is touched", () => {
    expect(() => parseArgs([])).toThrow(/--slug/);
    expect(() => parseArgs(["--slug"])).toThrow(/missing value/);
    expect(() => parseArgs(["--slug", "2026-09-02", "--bogus"])).toThrow(/unknown argument/);
    expect(() => parseArgs(["--slug", "2026-09-02", "--stale-days", "0"])).toThrow(/--stale-days/);
    expect(() => parseArgs(["--slug", "2026-09-02", "--build", "web=abc"])).toThrow(/--build/);
    expect(() => parseArgs(["--slug", "2026-09-02", "--skipped", "pwa032"])).toThrow(/--skipped/);
    expect(() => parseArgs(["--slug", "2026-09-02", "--skipped", " , "])).toThrow(/--skipped/);
  });

  it("writes report.md and, with --public, report.public.md beside the pulled session", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "qa-report-"));
    const sessionDir = path.join(root, "tmp", "qa-session", SLUG);
    mkdirSync(sessionDir, { recursive: true });
    writeFileSync(
      path.join(sessionDir, "qa-state.json"),
      JSON.stringify({
        slug: SLUG,
        pulledAt: PULLED_AT,
        summary: {},
        entries: { "PUB-001": { Afo: { s: "fail", n: "PRIVATE NOTE CANARY", at: IN_WINDOW } } },
      }),
    );
    const catalog: Catalog = {
      version: 2,
      tabs: ["Green Goods Website"],
      kinds: KINDS,
      statuses: [],
      cases: [makeCase(), makeCase({ id: "XPLAT-001", status: "retired" })],
    };

    const written = await runReport(parseArgs(["--slug", SLUG, "--window", "2026-09-02T17:45:00Z..2026-09-02T19:30:00Z", "--public"]), { catalog, repoRoot: root });

    expect(written).toEqual({ report: path.join(sessionDir, "report.md"), publicReport: path.join(sessionDir, "report.public.md") });
    const privateReport = readFileSync(written.report, "utf8");
    const publicReport = readFileSync(written.publicReport as string, "utf8");
    expect(privateReport).toContain("QA session 2026-09-02");
    expect(privateReport).toContain("PRIVATE NOTE CANARY");
    expect(privateReport).toContain("- P0: 1/1 (1 fail)");
    expect(publicReport).not.toContain("PRIVATE NOTE CANARY");
    expect(publicReport).not.toContain("Afo");
  });

  it("names qa pull when the session has not been pulled, and never echoes a malformed state file", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "qa-report-"));
    const catalog: Catalog = { version: 2, tabs: ["Green Goods Website"], kinds: KINDS, statuses: [], cases: [makeCase()] };

    await expect(runReport(parseArgs(["--slug", "2026-09-03"]), { catalog, repoRoot: root })).rejects.toThrow(/qa pull --slug 2026-09-03/);

    const sessionDir = path.join(root, "tmp", "qa-session", "2026-09-03");
    mkdirSync(sessionDir, { recursive: true });
    writeFileSync(path.join(sessionDir, "qa-state.json"), "{ PRIVATE_CANARY: ");
    let message = "";
    try {
      await runReport(parseArgs(["--slug", "2026-09-03"]), { catalog, repoRoot: root });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toBe("qa-state.json is not valid JSON");
  });
});

describe("QA report review hardening", () => {
  it("rejects a window whose values carry no time zone", () => {
    expect(() => parseWindow("2026-09-02T17:45:00..2026-09-02T19:30:00", SLUG)).toThrow(/time zone/);
    expect(parseWindow("2026-09-02T17:45:00+02:00..2026-09-02T19:30:00+02:00", SLUG).start).toBe("2026-09-02T15:45:00.000Z");
  });

  it("clamps a window that outlives the snapshot and says so in both variants", () => {
    const built = buildReportModel([makeCase()], mergeShards([]), {
      slug: SLUG,
      window: WINDOW,
      pulledAt: "2026-09-02T18:30:00.000Z",
    });
    expect(built.window).toMatchObject({ end: "2026-09-02T18:30:00.000Z", clampedTo: "2026-09-02T18:30:00.000Z" });
    expect(built.windowNote).toMatch(/clamped to the pull time/);
    expect(renderReport(built, { kinds: KINDS }, { variant: "public" })).toContain("Caveat: Window end clamped");
  });

  it("rejects an invalid snapshot pull time or one before the window starts", () => {
    expect(() =>
      buildReportModel([makeCase()], mergeShards([]), {
        slug: SLUG,
        window: WINDOW,
        pulledAt: "unknown",
      }),
    ).toThrow(/valid timestamp with a time zone/);
    expect(() =>
      buildReportModel([makeCase()], mergeShards([]), {
        slug: SLUG,
        window: WINDOW,
        pulledAt: "2026-09-02T16:00:00.000Z",
      }),
    ).toThrow(/precedes the report window/);
  });

  it("reports a baseline failure that was cleared without a pass instead of dropping it", () => {
    const cases = [makeCase(), makeCase({ id: "PUB-002" })];
    const previous = mergeShards([
      shard("Afo", { "PUB-001": { s: "fail", n: "", at: BEFORE_WINDOW }, "PUB-002": { s: "blocked", n: "", at: BEFORE_WINDOW } }),
    ]);
    const current = [shard("Afo", { "PUB-001": { s: "", n: "looked at it", at: IN_WINDOW }, "PUB-002": { s: "na", n: "", at: IN_WINDOW } })];

    const built = model(cases, current, { previous: { path: "tmp/qa-session/2026-08-31/qa-state.json", entries: previous } });

    expect(built.delta).toMatchObject({ fixed: [], cleared: ["PUB-001", "PUB-002"], stillFailing: [], stillBlocked: [] });
    expect(renderReport(built, { kinds: KINDS }, { variant: "public" })).toContain("- Cleared without a pass (2): `PUB-001`, `PUB-002`\n");
  });

  it("flattens multiline notes and tester names so a note cannot forge a heading", () => {
    const report = renderReport(
      model([makeCase()], [shard("Afo\nGui", { "PUB-001": { s: "fail", n: "first line\n## Forged heading\n- forged item", at: IN_WINDOW } })]),
      { kinds: KINDS },
      { variant: "private" },
    );
    expect(report).toContain("· Fail · Afo / Gui: first line / ## Forged heading / - forged item");
    expect(report).not.toMatch(/^## Forged heading$/m);
    expect(report).not.toMatch(/^- forged item$/m);
    expect(report).toContain("- Afo / Gui: 1 touched · 1 decided");
  });

  it("tallies a tester named __proto__ without touching Object.prototype", () => {
    const built = model([makeCase()], [shard("__proto__", { "PUB-001": { s: "pass", n: "", at: IN_WINDOW } })]);
    expect(built.testers.count).toBe(1);
    expect(Object.hasOwn(built.testers.perPerson, "__proto__")).toBe(true);
    expect(built.testers.perPerson.__proto__).toEqual({ touched: 1, decided: 1 });
    expect(Object.hasOwn(Object.prototype, "touched")).toBe(false);
  });

  it("withholds unknown ids and the baseline path from the public variant", () => {
    const previous = mergeShards([shard("Afo", { "0xdeadbeefcafe": { s: "fail", n: "", at: BEFORE_WINDOW } })]);
    const baseline = "/home/afo/tmp/qa-session/2026-08-31/qa-state.json";
    const built = model([makeCase()], [], { previous: { path: baseline, entries: previous } });

    const privateReport = renderReport(built, { kinds: KINDS }, { variant: "private" });
    const publicReport = renderReport(built, { kinds: KINDS }, { variant: "public" });

    expect(privateReport).toContain(`## Delta vs ${baseline}`);
    expect(privateReport).toContain("`0xdeadbeefcafe`");
    expect(publicReport).toContain("## Delta vs previous run\n");
    expect(publicReport).toContain("- Unknown or retired on one side (1): withheld in the public variant\n");
    for (const secret of ["0xdeadbeef", "/home/afo"]) expect(publicReport).not.toContain(secret);
  });

  it("refuses a later run as the baseline", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "qa-report-"));
    const sessionDir = path.join(root, "tmp", "qa-session", SLUG);
    mkdirSync(path.join(sessionDir, "previous"), { recursive: true });
    writeFileSync(
      path.join(sessionDir, "qa-state.json"),
      JSON.stringify({ slug: SLUG, pulledAt: PULLED_AT, run: RUN_1, entries: {} }),
    );
    writeFileSync(
      path.join(sessionDir, "previous", "qa-state.json"),
      JSON.stringify({ slug: "2026-09-08", pulledAt: PULLED_AT, run: RUN_2, entries: {} }),
    );
    const catalog: Catalog = { version: 2, tabs: ["Green Goods Website"], kinds: KINDS, statuses: [], cases: [makeCase()] };
    await expect(
      runReport(parseArgs(["--slug", SLUG, "--previous", `tmp/qa-session/${SLUG}/previous/qa-state.json`]), { catalog, repoRoot: root }),
    ).rejects.toThrow(/earlier run/);
    expect(existsSync(path.join(sessionDir, "report.md"))).toBe(false);
  });

  it.each([
    [{ ...RUN_1, closedAt: null }, /still open/],
    [{ ...RUN_1, environment: "production" }, /same environment/],
  ])("refuses an invalid comparison baseline (%j)", async (baseline, error) => {
    const root = mkdtempSync(path.join(tmpdir(), "qa-report-"));
    const sessionDir = path.join(root, "tmp", "qa-session", SLUG);
    mkdirSync(path.join(sessionDir, "previous"), { recursive: true });
    writeFileSync(
      path.join(sessionDir, "qa-state.json"),
      JSON.stringify({ slug: SLUG, pulledAt: PULLED_AT, run: RUN_2, entries: {} }),
    );
    writeFileSync(
      path.join(sessionDir, "previous", "qa-state.json"),
      JSON.stringify({ slug: "2026-09-04", pulledAt: PULLED_AT, run: baseline, entries: {} }),
    );
    const catalog: Catalog = { version: 2, tabs: ["Green Goods Website"], kinds: KINDS, statuses: [], cases: [makeCase()] };
    await expect(
      runReport(parseArgs(["--slug", SLUG, "--previous", `tmp/qa-session/${SLUG}/previous/qa-state.json`]), { catalog, repoRoot: root }),
    ).rejects.toThrow(error);
    expect(existsSync(path.join(sessionDir, "report.md"))).toBe(false);
  });

  it("refuses an output directory outside the gitignored tmp/ root", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "qa-report-"));
    const catalog: Catalog = { version: 2, tabs: ["Green Goods Website"], kinds: KINDS, statuses: [], cases: [makeCase()] };
    await expect(runReport(parseArgs(["--slug", SLUG, "--out", "/elsewhere"]), { catalog, repoRoot: root })).rejects.toThrow(/tmp\//);
    await expect(runReport(parseArgs(["--slug", SLUG, "--out", "../outside"]), { catalog, repoRoot: root })).rejects.toThrow(/tmp\//);
  });

  it("refuses an output directory whose physical path escapes tmp through a symlink", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "qa-report-"));
    const privateParent = path.join(root, "tmp", "qa-session");
    const outside = path.join(root, "public-output");
    mkdirSync(privateParent, { recursive: true });
    mkdirSync(outside);
    symlinkSync(outside, path.join(privateParent, SLUG), "dir");
    writeFileSync(
      path.join(outside, "qa-state.json"),
      JSON.stringify({ slug: SLUG, pulledAt: PULLED_AT, entries: {} }),
    );
    const catalog: Catalog = { version: 2, tabs: ["Green Goods Website"], kinds: KINDS, statuses: [], cases: [makeCase()] };

    await expect(runReport(parseArgs(["--slug", SLUG]), { catalog, repoRoot: root })).rejects.toThrow(/must resolve under/);
    expect(existsSync(path.join(outside, "report.md"))).toBe(false);
  });

  it("atomically replaces a report symlink without overwriting its target", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "qa-report-"));
    const sessionDir = path.join(root, "tmp", "qa-session", SLUG);
    const outside = path.join(root, "public-report.md");
    mkdirSync(sessionDir, { recursive: true });
    writeFileSync(
      path.join(sessionDir, "qa-state.json"),
      JSON.stringify({ slug: SLUG, pulledAt: PULLED_AT, entries: {} }),
    );
    writeFileSync(outside, "do not overwrite");
    symlinkSync(outside, path.join(sessionDir, "report.md"));
    const catalog: Catalog = { version: 2, tabs: ["Green Goods Website"], kinds: KINDS, statuses: [], cases: [makeCase()] };

    const written = await runReport(parseArgs(["--slug", SLUG]), { catalog, repoRoot: root });

    expect(readFileSync(outside, "utf8")).toBe("do not overwrite");
    expect(lstatSync(written.report).isSymbolicLink()).toBe(false);
    expect(readFileSync(written.report, "utf8")).toContain(`QA session ${SLUG}`);
  });

  it("rejects a pulled state from another session before writing", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "qa-report-"));
    const sessionDir = path.join(root, "tmp", "qa-session", SLUG);
    mkdirSync(sessionDir, { recursive: true });
    writeFileSync(
      path.join(sessionDir, "qa-state.json"),
      JSON.stringify({ slug: "2026-09-01", pulledAt: PULLED_AT, entries: {} }),
    );
    const catalog: Catalog = { version: 2, tabs: ["Green Goods Website"], kinds: KINDS, statuses: [], cases: [makeCase()] };

    await expect(runReport(parseArgs(["--slug", SLUG]), { catalog, repoRoot: root })).rejects.toThrow(/different session slug/);
    expect(existsSync(path.join(sessionDir, "report.md"))).toBe(false);
  });

  it("refuses to report while qa:pull is replacing the session artifacts", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "qa-report-"));
    const sessionDir = path.join(root, "tmp", "qa-session", SLUG);
    mkdirSync(sessionDir, { recursive: true });
    writeFileSync(
      path.join(sessionDir, "qa-state.json"),
      JSON.stringify({ slug: SLUG, pulledAt: PULLED_AT, entries: {} }),
    );
    writeFileSync(path.join(sessionDir, "results.csv"), "Test ID,Result,Severity,Notes\n");
    writeFileSync(path.join(sessionDir, ".qa-pull-in-progress"), "generation\n");
    const catalog: Catalog = {
      version: 2,
      tabs: ["Green Goods Website"],
      kinds: KINDS,
      statuses: [],
      cases: [makeCase()],
    };

    await expect(runReport(parseArgs(["--slug", SLUG]), { catalog, repoRoot: root })).rejects.toThrow(
      /already locked/i,
    );
    expect(existsSync(path.join(sessionDir, "report.md"))).toBe(false);
  });

  it("holds the session lock from snapshot verification through report publication", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "qa-report-"));
    const sessionDir = path.join(root, "tmp", "qa-session", SLUG);
    mkdirSync(sessionDir, { recursive: true });
    const oldState = JSON.stringify({
      slug: SLUG,
      pulledAt: PULLED_AT,
      entries: { "PUB-001": { Afo: { s: "fail", n: "old generation", at: IN_WINDOW } } },
    });
    const oldResults = 'Test ID,Result,Severity,Notes\nPUB-001,Fail,,"Afo: old generation"\n';
    writeFileSync(path.join(sessionDir, "qa-state.json"), oldState);
    writeFileSync(path.join(sessionDir, "results.csv"), oldResults);
    const catalog: Catalog = {
      version: 2,
      tabs: ["Green Goods Website"],
      kinds: KINDS,
      statuses: [],
      cases: [makeCase()],
    };
    let replacementAttempted = false;
    let replacementError: unknown;

    const written = await runReport(parseArgs(["--slug", SLUG, "--window", "2026-09-02T17:45:00Z..2026-09-02T19:30:00Z"]), {
      catalog,
      repoRoot: root,
      afterSnapshotVerified() {
        replacementAttempted = true;
        try {
          writePrivateArtifactSetAtomically(
            sessionDir,
            {
              "results.csv": "Test ID,Result,Severity,Notes\nPUB-001,Pass,,new generation\n",
              "qa-state.json": JSON.stringify({
                slug: SLUG,
                pulledAt: PULLED_AT,
                entries: { "PUB-001": { Afo: { s: "pass", n: "new generation", at: IN_WINDOW } } },
              }),
            },
            undefined,
            true,
          );
        } catch (error) {
          replacementError = error;
        }
      },
    });

    expect(replacementAttempted).toBe(true);
    expect(replacementError).toBeInstanceOf(Error);
    expect((replacementError as Error).message).toMatch(/already in progress|locked/i);
    expect(readFileSync(path.join(sessionDir, "qa-state.json"), "utf8")).toBe(oldState);
    expect(readFileSync(path.join(sessionDir, "results.csv"), "utf8")).toBe(oldResults);
    expect(readFileSync(written.report, "utf8")).toContain("old generation");
    expect(readFileSync(written.report, "utf8")).not.toContain("new generation");
    expect(existsSync(path.join(sessionDir, ".qa-pull-in-progress"))).toBe(false);
  });

  it("prefers results.csv notes over the raw state, so redactions hold", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "qa-report-"));
    const sessionDir = path.join(root, "tmp", "qa-session", SLUG);
    mkdirSync(sessionDir, { recursive: true });
    writeFileSync(
      path.join(sessionDir, "qa-state.json"),
      JSON.stringify({
        slug: SLUG,
        pulledAt: "2026-09-02T19:40:00.000Z",
        summary: {},
        entries: {
          "PUB-001": { Afo: { s: "fail", n: "PRIVATE NOTE CANARY", at: IN_WINDOW } },
          "PUB-002": { Afo: { s: "fail", n: "keep me", at: IN_WINDOW } },
          "PUB-003": { Afo: { s: "blocked", n: "erase me", at: IN_WINDOW } },
        },
      }),
    );
    writeFileSync(
      path.join(sessionDir, "results.csv"),
      'Test ID,Result,Severity,Notes\nPUB-001,Fail,,"Afo: redacted, wallet removed"\nPUB-003,Blocked,,\n',
    );
    const catalog: Catalog = {
      version: 2,
      tabs: ["Green Goods Website"],
      kinds: KINDS,
      statuses: [],
      cases: [makeCase(), makeCase({ id: "PUB-002" }), makeCase({ id: "PUB-003" })],
    };

    const written = await runReport(parseArgs(["--slug", SLUG, "--window", "2026-09-02T17:45:00Z..2026-09-02T19:30:00Z"]), { catalog, repoRoot: root });
    const report = readFileSync(written.report, "utf8");

    expect(report).toContain("Notes: results.csv for 2 case(s)");
    expect(report).toContain("`PUB-001` · P0 · Journey · Home · Fail · Afo: redacted, wallet removed");
    expect(report).toContain("`PUB-002` · P0 · Journey · Home · Fail · Afo: keep me");
    expect(report).toContain("`PUB-003` · P0 · Journey · Home · Blocked\n");
    for (const erased of ["PRIVATE NOTE CANARY", "erase me"]) expect(report).not.toContain(erased);
  });

  it("reads our own csv shape back, including quoted newlines and formula escapes", () => {
    const notes = resultsNotes('Test ID,Result,Severity,Notes\n"PUB-001",Fail,,"line one\nline ""two"""\n\'=1+1,Pass,,\'@note\n');
    expect(notes.get("PUB-001")).toBe('line one\nline "two"');
    expect(notes.get("=1+1")).toBe("@note");
    expect(() => resultsNotes("Result,Severity\nFail,")).toThrow(/Test ID and Notes/);
  });
});

describe("QA report second-round hardening", () => {
  it("rejects an impossible slug date instead of normalizing it", () => {
    expect(() => parseWindow(undefined, "2026-02-30")).toThrow(/real YYYY-MM-DD/);
    expect(parseWindow(undefined, "2026-02-28").end).toBe("2026-02-28T23:59:59.999Z");
  });

  it("keeps an untouched results.csv cell from attributing an old note to the session", () => {
    const cases = [makeCase()];
    const entries = mergeShards([
      shard("Afo", { "PUB-001": { s: "fail", n: "in the window", at: IN_WINDOW } }),
      shard("Gui", { "PUB-001": { s: "fail", n: "from last month", at: BEFORE_WINDOW } }),
    ]);
    // What qa:pull writes into results.csv for that row: every tester, no window.
    const untouched = new Map([["PUB-001", "Afo: in the window | Gui: from last month"]]);
    const edited = new Map([["PUB-001", "Afo: redacted"]]);

    const asPulled = buildReportModel(cases, entries, { slug: SLUG, window: WINDOW, pulledAt: PULLED_AT, noteOverrides: untouched });
    const redacted = buildReportModel(cases, entries, { slug: SLUG, window: WINDOW, pulledAt: PULLED_AT, noteOverrides: edited });

    expect(asPulled.issues[0].notes).toBe("Afo: in the window");
    expect(asPulled.notesFromResults).toBe(0);
    expect(redacted.issues[0].notes).toBe("Afo: redacted");
    expect(redacted.notesFromResults).toBe(1);
  });

  it("rejects a slug or build sha that is not an identifier before it can reach a header", () => {
    expect(() => parseArgs(["--slug", "Afo's call\n## Forged"])).toThrow(/--slug must be an identifier/);
    expect(() => parseArgs(["--slug", "2026-09-02", "--build", "client=0xdeadbeef wallet"])).toThrow(/hex commit shas/);
    expect(parseArgs(["--slug", "2026-09-02-2", "--build", "client=abc1234"]).build).toEqual({ client: "abc1234" });
  });
});

describe("QA report third-round hardening", () => {
  it("keeps build shas out of the public variant", () => {
    const built = model([makeCase()], [], { build: { client: "abc1234", admin: "def5678" } });
    expect(renderReport(built, { kinds: KINDS }, { variant: "private" })).toContain("Build under test: client `abc1234` · admin `def5678`");
    const publicReport = renderReport(built, { kinds: KINDS }, { variant: "public" });
    for (const sha of ["abc1234", "def5678", "Build under test"]) expect(publicReport).not.toContain(sha);
  });

  it("never turns a prototype-named kind with no cases into a results bucket", () => {
    const kinds = [...KINDS, { id: "constructor", label: "Constructor", verifies: "nothing" }];
    const report = renderReport(model([makeCase()], []), { kinds }, { variant: "public" });
    expect(report).toContain("## Results by kind\n- Journey: 0/1\n\n");
    expect(report).not.toContain("Constructor");
  });
});
