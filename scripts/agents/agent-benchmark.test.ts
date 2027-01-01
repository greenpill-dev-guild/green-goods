import { describe, expect, it } from "vitest";
import { resolveQa } from "./qa.mjs";
import { benchmark, brief, suite, tasks } from "./agent-benchmark";

const run = {
  task: "investigation",
  base: "654c0566311684aa116109435fc91a6b79b116e0",
  candidate: "fixture",
  paths: [] as string[],
  correct: true,
  regressions: 0,
  proof: true,
  review: true,
  seconds: 60,
  corrections: 0,
  attentionMinutes: 2,
  costUsd: 0.5,
  tokens: 100,
};

const score = (...runs: unknown[]) => benchmark({ suite, runs });

describe("Green Goods coding benchmark", () => {
  it("routes an on-demand report and gives the candidate only the starting task", () => {
    expect(resolveQa(["benchmark", "--score"])[0].args).toEqual([
      "scripts/agents/agent-benchmark.ts",
      "--score",
    ]);
    expect(new Set(tasks.map((task) => task.id)).size).toBe(8);
    expect(brief(run.task)).toEqual({
      suite,
      task: run.task,
      base: run.base,
      prompt: expect.any(String),
      scope: [],
    });
    expect(() => brief("unknown")).toThrow();
  });

  it("grades all eight positive controls and catches a no-op repair without penalizing investigation", () => {
    const controls = tasks.map(({ id, base, scope }) => ({ ...run, task: id, base, paths: scope }));
    expect(score(...controls).byCandidate.fixture).toMatchObject({
      accepted: 8,
      missing: [],
      scopeViolations: 0,
    });
    expect(score(...controls.map((r) => ({ ...r, paths: [] }))).overall).toMatchObject({
      accepted: 1,
      scopeViolations: 7,
    });
    expect(score({ ...run, corrections: 1 }).overall).toMatchObject({ accepted: 1, autonomous: 0 });
    const incomplete = {
      ...run,
      candidate: "stopped",
      proof: false,
      regressions: null,
      corrections: 2,
    };
    expect(score(run, incomplete).overall).toMatchObject({
      regressions: null,
      regressionChecks: 1,
      acceptanceRate: 0.5,
      correctionsPerAccepted: 2,
    });
    expect(() => score({ ...incomplete, proof: true })).toThrow();
  });

  it("keeps pilot retries, invalid infrastructure, disqualification and pending review distinct", () => {
    const set = "green-goods-pilot";
    const row = {
      kind: "dev-surfaces/evals/outcome@1",
      source: "replay",
      attempts: 1,
      accepted: true,
      task: { repo: "greenpill-dev-guild/green-goods", number: 851 },
      tokens: { total: 10 },
      replay: {
        set,
        candidate: "ok",
        valid: true,
        seconds: 30,
        costUsd: null,
        disqualified: null,
        pass: { tests: { ok: true }, gate: { ok: true } },
      },
    };
    const historical = (...records: unknown[]) =>
      benchmark({ schema: "dev-surfaces/evals/replay-results@1", set, records });
    const pending = { ...row, accepted: null, replay: { ...row.replay, candidate: "waiting" } };
    const invalid = {
      ...pending,
      attempts: 2,
      replay: { ...row.replay, candidate: "invalid", valid: false, pass: null },
    };
    const dq = {
      ...row,
      accepted: false,
      replay: { ...row.replay, candidate: "dq", disqualified: ["private detail"], pass: null },
    };
    const report = historical(row, pending, invalid, dq);
    expect(report.overall).toMatchObject({
      attempts: 5,
      latest: 4,
      valid: 3,
      invalid: 1,
      disqualified: 1,
      decided: 2,
      accepted: 1,
      pending: 1,
      testsPassed: 2,
      gatePassed: 2,
      regressions: null,
      correct: null,
      autonomous: null,
      corrections: { known: 0, total: null },
      tokens: { known: 3, total: 30 },
      costPerAcceptedUsd: null,
    });
    expect(JSON.stringify(report)).not.toContain("private detail");
    expect(() => historical(row, row)).toThrow();
    expect(() => historical({ ...row, task: { ...row.task, repo: "other" } })).toThrow();
    expect(() => historical({ ...dq, accepted: true })).toThrow();
  });

  it("distinguishes a wrong answer, a regression, missing proof and out-of-scope work", () => {
    const result = score(
      run,
      { ...run, candidate: "wrong", correct: false },
      { ...run, candidate: "broken", regressions: 2 },
      { ...run, candidate: "unchecked", proof: false },
      { ...run, candidate: "edited", paths: ["README.md"] }
    );
    expect(result.overall).toMatchObject({
      accepted: 1,
      decided: 5,
      correct: 4,
      regressions: 2,
      scopeViolations: 1,
      proofFailures: 1,
      autonomous: 1,
      costPerAcceptedUsd: 2.5,
    });
    expect(result.byCandidate.fixture.missing).toHaveLength(7);
    expect(result.byCandidate.fixture.missing).not.toContain(run.task);
  });

  it("counts effort on failed attempts and keeps unknown intervention and spend distinct from zero", () => {
    const result = score(run, {
      ...run,
      candidate: "unknown",
      corrections: null,
      costUsd: null,
      seconds: 120,
    });
    expect(result.overall).toMatchObject({
      accepted: 2,
      autonomous: 1,
      corrections: { known: 1, total: 0 },
      costUsd: { known: 1, total: 0.5 },
      costPerAcceptedUsd: null,
      medianSeconds: 90,
    });
    expect(result.byCandidate.unknown.corrections.total).toBeNull();
    expect(score({ ...run, review: false }).overall.costPerAcceptedUsd).toBeNull();
  });

  it("rejects mixed revisions, duplicated tasks, missing outcomes and impossible measurements", () => {
    for (const change of [
      { base: "main" },
      { task: "new" },
      { correct: "yes" },
      { corrections: -1 },
      { costUsd: Infinity },
      { seconds: -1 },
      { regressions: 0.5 },
      { paths: ["../escape"] },
      { review: undefined },
    ]) {
      expect(() => score({ ...run, ...change })).toThrow();
    }
    expect(() => score(run, run)).toThrow();
    expect(() => score()).toThrow();
    expect(() => benchmark({ suite: "v0", runs: [run] })).toThrow();
  });
});
