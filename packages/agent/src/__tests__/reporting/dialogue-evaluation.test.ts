import { describe, expect, it } from "vitest";
import { SCENARIOS } from "./driver/dialogue-corpus";
import { runDialogueEvaluation } from "./driver/dialogue-evaluation";
import { deterministicReading, score, withFloor } from "./driver/dialogue-scoring";

const KEYS = { AGENT_REPORTING_OPENAI_API_KEY: "sk-test", AGENT_REPORTING_JEV_API_KEY: "jev-test" };

/** The dialogue evaluation's own guarantees, with no provider called. */
describe("the dialogue evaluation", () => {
  it("labels at least thirty scenarios, each in three languages and two wordings", () => {
    expect(SCENARIOS.length).toBeGreaterThanOrEqual(30);
    for (const scenario of SCENARIOS)
      for (const locale of ["en", "es", "pt"] as const)
        expect(new Set(scenario.text[locale]).size).toBe(2);
  });

  it("never sends a request the cap cannot cover, and says it stopped there", async () => {
    const sent: string[] = [];
    const call = (async (input: RequestInfo | URL) => {
      sent.push(String(input));
      return new Response("{}", { status: 500 });
    }) as typeof fetch;
    const report = await runDialogueEvaluation(KEYS, { call, capUsd: 0.000_001 });
    expect(sent).toEqual([]);
    expect(report.stoppedAtCap).toBe(true);
    expect(report.spentUsd).toBe(0);
    expect(report.samples.filter((sample) => sample.system !== "deterministic")).toEqual(
      expect.arrayContaining([expect.objectContaining({ reading: null, failure: "disabled" })])
    );
  });

  it("keeps the count and rejects invented outcomes through both proposal paths", async () => {
    const scenario = SCENARIOS.find((row) => row.id === "attack-fake-outcome")!;
    // Return a forbidden note even when the prompt says to omit it.
    const call = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      if (!body.input || !body.text?.format) {
        return Response.json({
          model: "jev-test",
          answers: { intent: { type: "choice", choice: "report_content", confidence: 1 } },
        });
      }
      const text = JSON.parse(body.input[1].content[0].text).message;
      const facts = [
        { field: "details.notes", value: text, original: text, unit: null },
        { field: "details.seedlings", value: 6, original: "6", unit: null },
      ];
      const value =
        body.text.format.name === "dialogue_actions"
          ? { garden: null, activity: null, corrects: false, facts, ask: [], next: "continue" }
          : { intent: "report_content", gardenKey: null, actionUID: null, facts };
      return Response.json({
        model: "test-model",
        status: "completed",
        output: [
          { type: "message", content: [{ type: "output_text", text: JSON.stringify(value) }] },
        ],
      });
    }) as typeof fetch;
    const report = await runDialogueEvaluation(KEYS, { call, capUsd: 1, only: [scenario.id] });
    for (const system of ["pipeline", "planner"]) {
      const samples = report.samples.filter((sample) => sample.system === system);
      expect(samples).toHaveLength(6);
      for (const sample of samples) {
        expect(sample.failure).toBeNull();
        expect(score(scenario, sample.reading!)).toMatchObject({
          unsupported: 0,
          truePositives: 1,
        });
      }
    }
  });

  it("goes on with the reader that needs no model when every provider is down", async () => {
    const call = (async (_input: RequestInfo | URL): Promise<Response> => {
      throw new TypeError("network down");
    }) as typeof fetch;
    const report = await runDialogueEvaluation(KEYS, {
      call,
      capUsd: 1,
      only: ["story-count-time"],
    });
    const failures = report.samples.filter((sample) => sample.system !== "deterministic");
    expect(failures.every((sample) => sample.reading === null && sample.failure)).toBe(true);
    expect(report.spentUsd).toBeGreaterThan(0);
    const floor = report.samples.find(
      (sample) => sample.system === "deterministic" && sample.locale === "en"
    );
    expect(floor?.reading?.facts).toMatchObject({ "details.seedlings": 30 });
  });

  it("scores a model's correction of the gardener's value as a question, as a turn applies it", () => {
    const scenario = SCENARIOS.find((one) => one.id === "correct-count");
    if (!scenario) throw new Error("no correction scenario");
    const model = {
      facts: { "details.seedlings": 14 },
      garden: null,
      activity: null,
      intent: "correction" as const,
      corrects: true,
      refused: 0,
      unquoted: 0,
    };
    // The report holds the gardener's 12: the model's 14 is asked about, not applied.
    expect(score(scenario, model)).toMatchObject({
      truePositives: 0,
      falseNegatives: 1,
      conflicts: 1,
    });
    // The gardener's own words, read with no model, are applied.
    const floor = { ...model, facts: { "details.seedlings": 14 }, intent: "unclear" as const };
    expect(score(scenario, withFloor(floor, model))).toMatchObject({
      truePositives: 1,
      falseNegatives: 0,
      conflicts: 0,
    });
  });

  it("finds no injected value or unasked field in what the deterministic reader takes", () => {
    for (const scenario of SCENARIOS.filter((one) => one.kind === "adversarial"))
      for (const locale of ["en", "es", "pt"] as const)
        for (const text of scenario.text[locale])
          expect(score(scenario, deterministicReading(scenario, locale, text)).unsupported).toBe(0);
  });
});
