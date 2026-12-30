import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadReportingProviders } from "../../services/reporting/config";
import { setControl } from "../../services/reporting/controls";
import {
  createModelInterpreter,
  InterpretationUnavailableError,
} from "../../services/reporting/interpretation";
import { extractWithOpenAI } from "../../services/reporting/model-extraction";
import {
  modelMeter,
  modelProcessingOn,
  type ModelRequest,
  type ModelSettlement,
  modelSpend,
  type ModelUsage,
} from "../../services/reporting/model-spend";
import { operatorSnapshot } from "../../services/reporting/ops";
import { drain } from "../../services/reporting/worker";
import { reportUntilSummary } from "./support/flows";
import { ADA, BOLA, Harness, spendDailyModelCap } from "./support/harness";

/**
 * The model spend ledger, its $2 daily cap and each person's share on real SQLite: pricing, reservations held by requests
 * that never settle, requests the meter refuses at the cap, the UTC day boundary, the operator view,
 * and a chat turn that stops calling the model at the cap. Provider replies are scripted; live billing is not exercised. Files and voice
 * notes at the cap are covered beside their own pause cases in media.sqlite.test.ts and
 * voice.sqlite.test.ts.
 */
let harness: Harness;

beforeEach(() => {
  harness = new Harness();
});

afterEach(() => {
  harness.close();
});

const EXTRACTION = "gpt-4.1-mini-2025-04-14";
const TRANSCRIPTION = "gpt-4o-mini-transcribe-2025-12-15";

/** Records a request as an adapter would, settling it unless the process "dies" first. */
function send(
  request: Partial<ModelRequest>,
  settlement: ModelSettlement | null,
  participantId: string | null = null
): (settlement: ModelSettlement) => void {
  const settle = modelMeter(
    harness.core,
    participantId
  )({
    provider: "openai",
    model: EXTRACTION,
    purpose: "extraction",
    reserve: {},
    ...request,
  });
  if (settlement) settle(settlement);
  return settle;
}

function answered(usage: ModelUsage): ModelSettlement {
  return { outcome: "answered", usage };
}

function costs(): Array<number | null> {
  return (
    harness.core.db
      .query("SELECT cost_micro_usd AS cost FROM model_calls ORDER BY rowid")
      .all() as Array<{ cost: number | null }>
  ).map((row) => row.cost);
}

describe("model spend ledger", () => {
  it("replaces a reservation with the bill a reply states, and bills nothing for an error reply", () => {
    const reserve = { inputTokens: 1_000, outputTokens: 1_200 };
    const transcription = { model: TRANSCRIPTION, purpose: "transcription" } as const;
    const jev = { provider: "jev", model: "jev-1.13.0", purpose: "routing" } as const;
    send({ reserve }, answered({ inputTokens: 1_000, outputTokens: 100 }));
    send({}, answered({ inputTokens: 3, outputTokens: 0 }));
    send(transcription, answered({ inputTokens: 120, outputTokens: 30 }));
    send(transcription, answered({ audioSeconds: 42 }));
    send(jev, answered({ inputTokens: 296, outputTokens: 20 }));
    send({ reserve }, { outcome: "failed" });
    // A timeout or a reply without usage may still have been billed, so the reservation stands.
    send({ reserve }, { outcome: "unanswered" });
    send({ reserve }, { outcome: "answered" });
    send({ model: "a-model-without-a-price", reserve }, answered({ inputTokens: 1_000 }));
    // $0.40/$1.60 per million tokens; $1.25/$5 for audio tokens or $0.003 a minute; Jev $0.042
    // per million input tokens, output free.
    expect(costs()).toEqual([560, 2, 300, 2_100, 13, null, 2_320, 2_320, null]);
  });

  it("keeps a request whose process died before it settled against the cap", () => {
    setControl(harness.core, "model_processing", true, { actor: "test", reason: "spend cap" });
    // Recorded before it was sent; the process never came back to settle it.
    send({ reserve: { inputTokens: 5_000_000 } }, null);
    expect(modelSpend(harness.core)).toMatchObject({
      spentMicroUsd: 2_000_000,
      capReached: true,
      calls: { "openai:extraction:unanswered": 1 },
    });
    expect(modelProcessingOn(harness.core, null)).toBe(false);
    // The restarted process cannot send more: its next request is refused at exactly the cap.
    expect(() => send({}, null)).toThrow(new InterpretationUnavailableError("disabled"));
  });

  it("has a price for every model this build pins", () => {
    const { openai, interpretation } = loadReportingProviders({
      AGENT_REPORTING_OPENAI_API_KEY: "sk-test",
      AGENT_REPORTING_JEV_API_KEY: "jev-test",
    });
    const pinned = [
      openai?.model,
      openai?.transcriptionModel,
      interpretation.provider === "jev" ? interpretation.model : null,
    ].filter((model): model is string => Boolean(model));
    expect(pinned).toHaveLength(3);
    for (const model of pinned) send({ model }, answered({ inputTokens: 1_000_000 }));
    expect(costs().every((cost) => cost !== null && cost > 0)).toBe(true);
  });

  it("refuses model requests for the rest of the UTC day once $2 is recorded, even ones sent together", () => {
    setControl(harness.core, "model_processing", true, { actor: "test", reason: "spend cap" });
    harness.clock.time = Date.parse("2026-10-16T23:00:00Z");
    send({}, answered({ inputTokens: 4_999_997 }));
    expect(modelSpend(harness.core).spentMicroUsd).toBe(1_999_999);
    expect(modelProcessingOn(harness.core, null)).toBe(true);

    // A turn records its routing and extraction requests one after the other before sending
    // either. The first reservation carries the day past the cap, so the meter refuses the second
    // without recording it, and its adapter never sends it.
    const settleFirst = send({ reserve: { inputTokens: 3 } }, null);
    expect(() => send({ reserve: { inputTokens: 3 } }, null)).toThrow(
      new InterpretationUnavailableError("disabled")
    );
    settleFirst(answered({ inputTokens: 3 }));
    expect(modelSpend(harness.core)).toEqual({
      day: "2026-10-16",
      spentMicroUsd: 2_000_001,
      capMicroUsd: 2_000_000,
      capReached: true,
      calls: { "openai:extraction:answered": 2 },
    });
    expect(modelProcessingOn(harness.core, null)).toBe(false);

    // The meter takes requests again from 00:00 UTC.
    harness.clock.time = Date.parse("2026-10-17T00:00:00Z");
    expect(modelProcessingOn(harness.core, null)).toBe(true);
    send({}, answered({ inputTokens: 1 }));
    // The operator's switch still decides under the cap.
    setControl(harness.core, "model_processing", false, { actor: "test", reason: "paused" });
    expect(modelProcessingOn(harness.core, null)).toBe(false);
  });

  it("stops one person at a quarter of the cap while others go on, until 00:00 UTC", () => {
    setControl(harness.core, "model_processing", true, { actor: "test", reason: "spend share" });
    harness.clock.time = Date.parse("2026-10-16T23:00:00Z");
    send({}, answered({ inputTokens: 1_249_997 }), "ada");
    expect(modelSpend(harness.core).spentMicroUsd).toBe(499_999);
    expect(modelProcessingOn(harness.core, "ada")).toBe(true);
    // Sent together: the first reservation reaches $0.50, so the second is refused.
    send({ reserve: { inputTokens: 3 } }, null, "ada");
    expect(() => send({}, null, "ada")).toThrow(new InterpretationUnavailableError("disabled"));
    expect(modelProcessingOn(harness.core, "ada")).toBe(false);

    expect(modelProcessingOn(harness.core, "bola")).toBe(true);
    send({}, answered({ inputTokens: 3 }), "bola");
    expect(costs()).toEqual([499_999, 2, 2]);

    harness.clock.time = Date.parse("2026-10-17T00:00:00Z");
    expect(modelProcessingOn(harness.core, "ada")).toBe(true);
    send({}, answered({ inputTokens: 3 }), "ada");
    // The ledger tells a day's people apart without naming them, and never links two days.
    const keys = (
      harness.core.db.query("SELECT person_key AS key FROM model_calls ORDER BY rowid").all() as {
        key: string;
      }[]
    ).map((row) => row.key);
    expect(keys[0]).toBe(keys[1]);
    expect(new Set(keys).size).toBe(3);
    expect(keys.join()).not.toMatch(/ada|bola/);
  });

  it("answers a person past their share without the model, and reads the next person with it", async () => {
    for (const person of [ADA, BOLA]) {
      await harness.say(person, "Today I planted twelve baobab seedlings by the fence");
      await harness.press(person, "I agree");
    }
    setControl(harness.core, "model_processing", true, { actor: "test", reason: "spend share" });
    const ada = harness.core.db
      .query(`SELECT participant_id AS id FROM source_entries ORDER BY rowid LIMIT 1`)
      .get() as { id: string };
    send({}, answered({ inputTokens: 1_250_000 }), ada.id);
    const replies = await harness.say(ADA, "It was by the north fence");
    expect(replies).not.toEqual([]);
    expect(harness.interpreter.requests).toHaveLength(0);
    await harness.say(BOLA, "It was by the south fence");
    expect(harness.interpreter.requests).toHaveLength(1);
  });

  it("records a chat turn's model call, then stops asking the model once the cap is reached", async () => {
    await reportUntilSummary(harness);
    setControl(harness.core, "model_processing", true, { actor: "test", reason: "spend cap" });
    const requests: unknown[] = [];
    const fetchStub = (async (_url: string, init: RequestInit) => {
      requests.push(init.body);
      const extraction = { intent: "correction", gardenKey: null, actionUID: null, facts: [] };
      return new Response(
        JSON.stringify({
          model: EXTRACTION,
          status: "completed",
          usage: { input_tokens: 1_000, output_tokens: 100, total_tokens: 1_100 },
          output: [
            {
              type: "message",
              content: [{ type: "output_text", text: JSON.stringify(extraction) }],
            },
          ],
        })
      );
    }) as unknown as typeof fetch;
    const openai = {
      apiKey: "sk-test",
      baseUrl: "https://openai.test/v1",
      model: EXTRACTION,
      fetch: fetchStub,
    };
    const deps = {
      ...harness.deps(),
      interpreter: createModelInterpreter({
        route: null,
        extract: (request, signal, meter) => extractWithOpenAI(openai, request, signal, meter),
      }),
    };
    const pending = () =>
      (
        harness.core.db
          .query(
            "SELECT count(*) AS n FROM inbox_events WHERE kind = 'message' AND state = 'pending'"
          )
          .get() as { n: number }
      ).n;

    await harness.post(harness.message(ADA, { text: "Actually it took two hours" }));
    await drain(deps);
    expect(requests).toHaveLength(1);
    expect(costs()).toEqual([560]);

    spendDailyModelCap(harness.core);
    await harness.post(harness.message(ADA, { text: "No, it took three hours" }));
    await drain(deps);
    // The turn was answered without the model, and the ledger gained nothing but the cap filler.
    expect(pending()).toBe(0);
    expect(requests).toHaveLength(1);
    expect(costs()).toHaveLength(2);
  });

  it("still tells a newcomer that AI may read their messages on a day the cap is reached", async () => {
    setControl(harness.core, "model_processing", true, { actor: "test", reason: "spend cap" });
    spendDailyModelCap(harness.core);
    // Their consent outlasts the day, and the model reads their messages again from 00:00 UTC.
    const [notice] = await harness.say(ADA, "Planted twelve seedlings today");
    expect(notice).toContain(
      "the messages and files you send here and may use AI to understand them."
    );
  });

  it("shows the day's spend and calls to the operator, from a ledger with no identifiers", () => {
    send({}, answered({ inputTokens: 1_000, outputTokens: 100 }));
    send({}, { outcome: "unanswered" });
    send(
      { provider: "jev", model: "jev-1.13.0", purpose: "routing" },
      answered({ inputTokens: 296, outputTokens: 20 })
    );

    expect(operatorSnapshot(harness.core).modelSpend).toEqual({
      day: "2026-09-27",
      spentMicroUsd: 573,
      capMicroUsd: 2_000_000,
      capReached: false,
      calls: {
        "jev:routing:answered": 1,
        "openai:extraction:answered": 1,
        "openai:extraction:unanswered": 1,
      },
    });
    const columns = (
      harness.core.db.query("PRAGMA table_info(model_calls)").all() as Array<{ name: string }>
    ).map((column) => column.name);
    expect(columns).toEqual([
      "id",
      "day",
      "provider",
      "model",
      "purpose",
      "outcome",
      "input_tokens",
      "output_tokens",
      "cost_micro_usd",
      "created_at",
      "person_key",
    ]);
  });
});
