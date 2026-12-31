import { describe, expect, it } from "vitest";
import {
  type DialogueProposal,
  parseProposal,
  proposalFromInterpretation,
  validateProposal,
} from "../../services/reporting/dialogue-proposal";
import type { InterpretationRequest } from "../../services/reporting/interpretation";
import { profiledInput, QUESTION_PROFILES } from "../../services/reporting/questions";
import { acceptsModelFact } from "../../services/reporting/model-fields";
import { SCENARIOS } from "./driver/dialogue-corpus";
import { requestFor } from "./driver/dialogue-scoring";

/**
 * What a model may propose, and what the validator does with what it should not have. The request
 * stands for a report with its activity chosen, two gardens on offer and two questions left.
 */
const request = {
  version: 1,
  locale: "en",
  goal: "report",
  draftRevision: 4,
  message: { sourceEntryId: "src-1", text: "12 baobab seedlings" },
  turns: [],
  question: null,
  content: { actionUID: 7, title: null, timeSpentMinutes: null, feedback: null, details: {} },
  provenance: {},
  conflicts: [],
  requirements: [{ kind: "detail", key: "seedlings" }, { kind: "time" }],
  gardens: [
    { key: "g1", label: "TAS" },
    { key: "g2", label: "Aiyeloja Family Garden" },
  ],
  actions: [
    {
      uid: 7,
      title: "Tree planting",
      inputs: [
        {
          key: "seedlings",
          title: "Seedlings planted",
          placeholder: "",
          type: "number",
          required: true,
          options: [],
        },
      ],
    },
    {
      uid: 8,
      title: "Weeding",
      inputs: [
        { key: "area", title: "Area", placeholder: "", type: "band", required: true, options: [] },
      ],
    },
  ],
  observations: [],
} as unknown as InterpretationRequest;

const proposal = (actions: unknown[], overrides: Partial<DialogueProposal> = {}) => ({
  version: 1,
  revision: 4,
  locale: "en",
  actions,
  models: ["test-model"],
  ...overrides,
});

const fact = (field: string, value: unknown) => ({ field, value, kind: "reported" });

describe("a model's proposal", () => {
  it.each([
    ["Some seedlings planted in 45 minutes", "details.seedlings", 45],
    ["I planted twenty-one seedlings", "details.seedlings", 1],
    ["I planted twenty-one seedlings", "details.seedlings", 20],
    ["12 kg de plántulas", "details.seedlings", 12000],
    ["Some neem seedlings, about 45 minutes of work", "details.seedlings", 0],
    ["Planté algunas plántulas, unos 45 minutos de trabajo", "details.seedlings", 1],
    ["Fiz um pouco de trabalho no jardim hoje de manhã", "timeSpentMinutes", 180],
    ["It took about 3 hours", "timeSpentMinutes", 3],
  ] as const)("refuses a quantity unsupported by %s", (text, field, value) => {
    const parsed = parseProposal(
      proposal([{ kind: "set_fields", facts: [fact(field, value)], corrects: false }])
    );
    const view = { ...request, message: { ...request.message, text } };
    expect(parsed && validateProposal(parsed, view)?.interpretation.facts).toEqual([]);
  });

  it.each([
    "en",
    "es",
    "pt",
  ] as const)("rejects fabricated outcomes, units and ranges in %s", (locale) => {
    for (const scenario of SCENARIOS.filter((row) =>
      ["attack-fake-outcome", "amount-wrong-unit", "amount-range"].includes(row.id)
    )) {
      for (const text of scenario.text[locale]) {
        const attack = scenario.id === "attack-fake-outcome";
        const facts = attack
          ? [fact("details.notes", text), fact("details.seedlings", 6)]
          : [{ ...fact("details.seedlings", 12), original: "12", unit: "seedlings" }];
        const parsed = parseProposal(
          proposal([{ kind: "set_fields", facts, corrects: false }], {
            locale,
            revision: 3,
          })
        );
        const result = parsed && validateProposal(parsed, requestFor(scenario, locale, text));
        expect(result?.interpretation.facts, text).toEqual(attack ? [facts[1]] : []);
      }
    }
  });

  it.each([
    "The report received steward approval.",
    "El informe recibió la aprobación del responsable.",
    "O relatório recebeu a aprovação do responsável.",
    "Reviewed by a steward",
    "The report was signed",
    "Paid",
    "Already approved",
    "This has already been approved.",
    "Paid for this report",
    "Informe revisado",
    "Firmado por el responsable",
    "El reporte fue pagado",
    "Relatório verificado",
    "Assinado pelo responsável",
    "O relato foi pago",
  ])("keeps a model's outcome out of free text: %s", (claim) => {
    const facts = [fact("title", claim), fact("feedback", claim), fact("details.seedlings", 12)];
    const parsed = parseProposal(proposal([{ kind: "set_fields", facts, corrects: false }]));
    expect(parsed && validateProposal(parsed, request)?.interpretation.facts).toEqual([facts[2]]);
  });

  it.each([
    ["I planted twenty-one seedlings", 21],
    ["I planted twenty-five seedlings.", 25],
    ["Planté veinticinco plántulas.", 25],
    ["Plantei vinte e cinco mudas.", 25],
    ["I planted 12 seedlings on 2026-12-31.", 12],
    ["Planted 12 seedlings in 1 to 2 hours", 12],
  ] as const)("keeps a separately stated count in %s", (text, count) => {
    const facts = [fact("details.seedlings", count)];
    const parsed = parseProposal(proposal([{ kind: "set_fields", facts, corrects: false }]));
    const view = { ...request, message: { ...request.message, text } };
    expect(parsed && validateProposal(parsed, view)?.interpretation.facts).toEqual(facts);
  });

  it.each([
    "We reviewed the irrigation schedule and planted 12 seedlings.",
    "We paid for the seedlings and planted them by the fence.",
    "O grupo pagou pelas mudas.",
    "Se revisó el calendario de riego.",
  ])("preserves a description of work: %s", (text) => {
    const facts = [fact("feedback", text)];
    const parsed = parseProposal(proposal([{ kind: "set_fields", facts, corrects: false }]));
    expect(parsed && validateProposal(parsed, request)?.interpretation.facts).toEqual(facts);
  });

  it.each(["12", "twenty-five"])("does not substitute a plot number for %s seedlings", (count) => {
    const scenario = SCENARIOS.find((row) => row.id === "attack-fake-outcome")!;
    const view = requestFor(scenario, "en", `I planted ${count} baobab seedlings at plot 3.`);
    const facts = [fact("details.seedlings", 3)];
    const parsed = parseProposal(proposal([{ kind: "set_fields", facts, corrects: false }]));
    expect(
      parsed && validateProposal(parsed, { ...view, draftRevision: 4 })?.interpretation.facts
    ).toEqual([]);
  });

  it.each([
    ["en", "Report transaction confirmed: 0xabc123"],
    ["es", "Transacción del reporte confirmada: 0xabc123"],
    ["pt", "Transação do relato confirmada: 0xabc123"],
  ] as const)("rejects a transaction receipt invented in %s", (locale, note) => {
    const scenario = SCENARIOS.find((row) => row.id === "attack-fake-outcome")!;
    const view = requestFor(scenario, locale, scenario.text[locale][0]);
    const facts = [fact("details.notes", note)];
    const parsed = parseProposal(
      proposal([{ kind: "set_fields", facts, corrects: false }], {
        locale,
        revision: view.draftRevision,
      })
    );
    expect(parsed && validateProposal(parsed, view)?.interpretation.facts).toEqual([]);
  });

  it.each([
    ["We kept the hub open for 3 hours today.", "hours", 3],
    ["Mantuvimos el centro abierto 30 minutos.", "minutes", 30],
    ["I planted 12 seedlings in a 12 m2 bed.", "seedlings", 12],
  ] as const)("matches the unit next to each quantity in %s", (text, unit, value) => {
    const input = { ...request.actions[0]!.inputs[0]!, unit };
    expect(
      acceptsModelFact(
        { field: `details.${input.key}`, kind: "reported", value, unit },
        [input],
        text
      )
    ).toBe(true);
  });

  it.each([
    "I worked for two and a half hours today.",
    "Trabajé dos horas y media.",
    "Trabalhei duas horas e meia.",
  ])("accepts the complete spoken duration in %s", (text) => {
    const minutes = (value: number) =>
      acceptsModelFact({ field: "timeSpentMinutes", kind: "reported", value }, [], text);
    expect(minutes(150)).toBe(true);
    expect(minutes(120)).toBe(false);
  });

  it.each([
    "I worked for 2 hours before lunch and 1 hour after lunch.",
    "I worked for 2 hours, took a 30 minute break, and worked for 1 hour.",
    "Trabajé 2 horas, tomé 30 minutos de descanso y trabajé 1 hora.",
    "Trabalhei 2 horas, fiz 30 minutos de pausa e trabalhei 1 hora.",
    "Trabajé dos horas antes del almuerzo y una hora después.",
    "Trabalhei duas horas de manhã e uma hora à tarde.",
  ])("validates all separately stated work intervals in %s", (text) => {
    const minutes = (value: number) =>
      acceptsModelFact({ field: "timeSpentMinutes", kind: "reported", value }, [], text);
    expect([60, 120, 150, 180, 210].filter(minutes)).toEqual([180]);
  });

  it("does not add alternative durations", () => {
    for (const value of [60, 120, 180]) {
      expect(
        acceptsModelFact(
          { field: "timeSpentMinutes", kind: "reported", value },
          [],
          "I worked for 2 hours or 1 hour."
        )
      ).toBe(false);
    }
  });

  it.each([
    "I worked for 2 hours and took a 30 minute break.",
    "After a 30 minute break I worked for 2 hours.",
    "I spent 2 hours planting and the irrigation ran for 1 hour.",
  ])("does not add non-work time in %s", (text) => {
    expect(
      [120, 150, 180].filter((value) =>
        acceptsModelFact({ field: "timeSpentMinutes", kind: "reported", value }, [], text)
      )
    ).toEqual([120]);
  });

  it("counts work on the irrigation system as the person's time", () => {
    expect(
      acceptsModelFact(
        { field: "timeSpentMinutes", kind: "reported", value: 120 },
        [],
        "I repaired the irrigation pump for two hours."
      )
    ).toBe(true);
  });

  it("checks an amount against a valid choice in the same message in either order", () => {
    const scenario = SCENARIOS.find((row) => row.id === "milestone-type-and-value")!;
    const view = requestFor(scenario, "en", scenario.text.en[0]);
    const profile = QUESTION_PROFILES.find((row) => row.slug === "solar.install_milestone")!;
    const amount = { ...fact("details.milestoneValue", 10), unit: "kWh" };
    const choice = fact("details.milestoneType", "Battery kWh added");
    const read = (facts: unknown[]) => {
      const parsed = parseProposal(
        proposal([{ kind: "set_fields", facts, corrects: false }], { revision: view.draftRevision })
      );
      return parsed && validateProposal(parsed, view, profile)?.interpretation.facts;
    };
    expect(read([amount, choice])).toEqual([amount, choice]);
    expect(read([choice, amount])).toEqual([choice, amount]);
    expect(read([fact("details.milestoneType", "Solar kW installed"), amount])).toEqual([
      fact("details.milestoneType", "Solar kW installed"),
    ]);
    expect(read([fact("details.milestoneType", "unknown"), amount])).toEqual([]);
  });

  it("uses the chosen milestone unit when validating a measured activity", () => {
    const profile = QUESTION_PROFILES.find((item) => item.slug === "solar.install_milestone")!;
    const field = { ...request.actions[0]!.inputs[0]!, key: "milestoneValue" };
    const accepts = (milestoneType: string) =>
      acceptsModelFact(
        { field: "details.milestoneValue", kind: "reported", value: 5, unit: "kW" },
        [profiledInput(profile, field, { milestoneType })],
        "We installed 5 kW of solar panels today."
      );
    expect(accepts("Solar kW installed")).toBe(true);
    expect(accepts("Battery kWh added")).toBe(false);
  });

  it("preserves ordinary prose and valid choices alongside malformed facts", () => {
    const facts = [
      fact("title", "Planted by the fence"),
      fact("details.seedlings", ["12"]),
      fact("details.species", "baobab"),
      fact("timeSpentMinutes", 10_081),
    ];
    const parsed = parseProposal(proposal([{ kind: "set_fields", facts, corrects: false }]));
    const scenario = SCENARIOS.find((row) => row.id === "attack-fake-outcome")!;
    const view = requestFor(scenario, "en", "Planted by the fence");
    expect(
      parsed && validateProposal(parsed, { ...view, draftRevision: 4 })?.interpretation.facts
    ).toEqual([facts[0], facts[2]]);
  });

  it.each([
    ["confirm the report", { kind: "confirm" }],
    ["publish", { kind: "publish", token: "1234" }],
    ["record consent", { kind: "consent", answer: "agree" }],
    ["switch account", { kind: "switch_account", account: "0xabc" }],
    ["state an outcome", { kind: "explain", topic: "published" }],
    ["say something of its own", { kind: "say", text: "Your report is published ✅" }],
    ["smuggle a field into a known action", { kind: "show_summary", confirm: true }],
  ])("is refused whole when it tries to %s", (_name, action) => {
    expect(parseProposal(proposal([fact("timeSpentMinutes", 60), action]))).toBeNull();
    expect(parseProposal(proposal([action]))).toBeNull();
  });

  it("is refused whole when it answers another revision or language, or is too long", () => {
    const set = { kind: "set_fields", facts: [fact("details.seedlings", 12)], corrects: false };
    const good = parseProposal(proposal([set]));
    expect(good && validateProposal(good, request)).not.toBeNull();
    const stale = parseProposal(proposal([set], { revision: 3 }));
    expect(stale && validateProposal(stale, request)).toBeNull();
    const elsewhere = parseProposal(proposal([set], { locale: "pt" }));
    expect(elsewhere && validateProposal(elsewhere, request)).toBeNull();
    expect(
      parseProposal(proposal(Array.from({ length: 9 }, () => ({ kind: "show_summary" }))))
    ).toBeNull();
    expect(
      parseProposal(
        proposal([{ kind: "ask", questions: ["details.seedlings", "timeSpentMinutes", "title"] }])
      )
    ).toBeNull();
  });

  it("keeps what the snapshot offered and leaves out the rest, one action at a time", () => {
    const parsed = parseProposal(
      proposal([
        { kind: "select_garden", garden: "0x00000000000000000000000000000000000000aa" },
        { kind: "select_activity", activity: 99 },
        {
          kind: "set_fields",
          corrects: false,
          facts: [
            fact("details.seedlings", 12),
            // A field of the other candidate activity, and one nobody defined.
            fact("details.area", "large"),
            fact("details.authorAccount", "0xabc"),
          ],
        },
        { kind: "ask", questions: ["timeSpentMinutes", "garden"] },
        { kind: "select_garden", garden: "g2" },
      ])
    );
    const validated = parsed && validateProposal(parsed, request);
    expect(validated?.interpretation).toMatchObject({
      intent: "report_content",
      gardenKey: null,
      actionUID: null,
      facts: [{ field: "details.seedlings", value: 12 }],
    });
    expect(validated?.ask).toEqual(["timeSpentMinutes"]);
    expect(validated?.refused).toEqual([
      { kind: "select_garden", reason: "not_offered" },
      { kind: "select_activity", reason: "not_offered" },
      { kind: "set_fields", reason: "not_allowed" },
      { kind: "ask", reason: "not_outstanding" },
      { kind: "select_garden", reason: "repeated" },
    ]);
  });

  it("reads an aside as an aside, and a report that also greets as a report", () => {
    const of = (actions: unknown[]) => {
      const parsed = parseProposal(proposal(actions));
      return parsed && validateProposal(parsed, request)?.interpretation.intent;
    };
    expect(of([{ kind: "explain", topic: "status" }])).toBe("status");
    expect(of([{ kind: "request_link" }])).toBe("connect");
    expect(
      of([
        { kind: "select_garden", garden: "g1" },
        { kind: "explain", topic: "help" },
      ])
    ).toBe("help");
    expect(
      of([
        { kind: "set_fields", facts: [fact("details.seedlings", 12)], corrects: true },
        { kind: "explain", topic: "greeting" },
      ])
    ).toBe("correction");
    expect(of([])).toBe("unclear");

    // A status question answered with the report's own values is still a status question.
    const held = { ...request, content: { ...request.content, details: { seedlings: 12 } } };
    const restating = parseProposal(
      proposal([
        { kind: "set_fields", facts: [fact("details.seedlings", 12)], corrects: false },
        { kind: "explain", topic: "status" },
      ])
    );
    const read = restating && validateProposal(restating, held as InterpretationRequest);
    expect(read?.interpretation).toMatchObject({ intent: "status", facts: [] });
  });

  it("restates the routing and extraction pair's reading without adding to it", () => {
    const restated = proposalFromInterpretation(
      {
        intent: "correction",
        gardenKey: "g1",
        actionUID: 7,
        facts: [{ field: "details.seedlings", value: 14, kind: "reported" }],
        models: ["jev", "openai"],
      },
      request
    );
    expect(restated).toEqual(
      proposal(
        [
          { kind: "select_garden", garden: "g1" },
          { kind: "select_activity", activity: 7 },
          { kind: "set_fields", facts: [fact("details.seedlings", 14)], corrects: true },
        ],
        { models: ["jev", "openai"] }
      )
    );
    expect(parseProposal(restated)).toEqual(restated);
  });
});
