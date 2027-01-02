import {
  MAX_TIME_SPENT_MINUTES,
  parseDurationAnswer,
  type ReportField,
  validateDetailValue,
} from "@green-goods/shared/modules/agent-reporting";
import type { WorkInput } from "@green-goods/shared/types/domain";
import type { InterpretationRequest, ProposedFact } from "./interpretation";
import { profiledInput, type QuestionProfile } from "./questions";
import { spokenAmount } from "./coordinator/story-words";
import { numberMentions } from "./coordinator/description";
import { durationIn, tokenize } from "./coordinator/story-tokens";

const MAX_SCHEMA_CANDIDATES = 12;

/** Before activity selection a key may have different meanings in two activities. */
export function offeredInputs(request: InterpretationRequest, proposed?: number | null) {
  const chosen = request.content.actionUID ?? proposed ?? null;
  const actions =
    chosen !== null
      ? request.actions.filter((action) => action.uid === chosen)
      : request.actions.length <= MAX_SCHEMA_CANDIDATES
        ? request.actions
        : [];
  return actions.flatMap((action) => action.inputs.filter((input) => input.type !== "repeater"));
}

/** Resolve dependent units only from a valid, unambiguous choice. A proposal
 * cannot override a choice the gardener already made. Never mutate the draft. */
export function proposedInputs(
  inputs: readonly WorkInput[],
  facts: readonly ProposedFact[],
  profile: QuestionProfile | null,
  held: Readonly<Record<string, unknown>>
): readonly WorkInput[] {
  if (!profile) return inputs;
  const details = { ...held };
  for (const input of inputs) {
    const current = details[input.key];
    if (input.type !== "select" || (current !== undefined && current !== null)) continue;
    const choices = facts.filter((fact) => fact.field === `details.${input.key}`);
    const [choice] = choices;
    if (choices.length === 1 && choice && validateDetailValue(input, choice.value).ok)
      details[input.key] = choice.value;
  }
  return inputs.map((input) => profiledInput(profile, input, details));
}

type ValueShape = "number" | "string" | "array";

export function modelFields(request: InterpretationRequest) {
  const fields = new Map<ReportField, Set<ValueShape>>([
    ["title", new Set(["string"])],
    ["timeSpentMinutes", new Set(["number"])],
    ["feedback", new Set(["string"])],
  ]);
  for (const input of offeredInputs(request)) {
    const key: ReportField = `details.${input.key}`;
    const types = fields.get(key) ?? new Set<ValueShape>();
    types.add(
      input.type === "number" ? "number" : input.type === "multi-select" ? "array" : "string"
    );
    fields.set(key, types);
  }
  return fields;
}

const fold = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .toLowerCase();

// Applies only to proposed prose. A direct answer belongs to the gardener.
const OUTCOME = [
  /\b(?:approved|reviewed|verified|published|signed|paid|approval|review|verification|publication|signature|payment)\b/u,
  /\b(?:aprob|revis|verific|public|firm|pag)(?:ad[oa]s?|o|aron)\b/u,
  /\b(?:aprov|revis|verific|public|assin|pag)(?:ad[oa]s?|ou|aram)\b/u,
  /\b(?:pag[oa]s?|revis[ao]s?|aprobacion|aprovacao|revision|revisao|verificacion|verificacao|publicacion|publicacao|firma|assinatura|pagamento|pago realizado)\b/u,
];

export function claimsOutcome(value: string): boolean {
  return fold(value)
    .split(/[.!?;\n]+/u)
    .some((clause) => {
      if (
        /\b(?:transaction|transacao|transaccion|tx)\b/u.test(clause) &&
        /\b(?:confirm(?:ed|ada|ado|acion|acao)|receipt|recibo|comprovante|0x[a-f0-9]+)\b/u.test(
          clause
        )
      )
        return true;
      if (!OUTCOME.some((pattern) => pattern.test(clause))) return false;
      // Keep ordinary actions with a concrete object ("paid for seeds", "reviewed the schedule").
      // For report references or ambiguous status fragments, ask the gardener instead.
      if (
        /\b(?:report|submission|steward|transaction|reporte|informe|relato|relatorio|responsavel|responsable|transacao|transaccion)\b/u.test(
          clause
        )
      )
        return true;
      const rest = clause.replace(
        /\b(?:paid for|pag(?:o|amos|aron|ou|aram) (?:por|pel[oa]s?)|(?:reviewed|verified|signed|published) (?:the|a|our)|(?:revis|verific|firm|assin|public)(?:o|ou|amos|aron|aram) (?:el|la|los|las|o|a|as|os))\s+(?=\p{L})/gu,
        ""
      );
      return OUTCOME.some((pattern) => pattern.test(rest));
    });
}

const RANGE =
  /(?:\b(?:between|entre)\s+\d+(?:[.,]\d+)?\s+(?:and|y|e)|\b\d+(?:[.,]\d+)?\s*(?:[-‐-―]|to|a|ate|hasta|or|ou|o))\s*\d+(?:[.,]\d+)?/gu;
// Remove complete date and range spans, leaving independently stated values intact.
function exactAmounts(text: string) {
  return fold(text)
    .replace(/\b\d{1,4}[/-]\d{1,2}[/-]\d{1,4}\b/gu, " ")
    .replace(RANGE, " ");
}
const MEASURE =
  /^\s*(minutes?|minutos?|mins?|hours?|horas?|hrs?|h|kg|kilos?|kilograms?|kilogramos?|quilos?|quilogramas?|km|kwh|kw|mbps|litres?|liters?|litros?|hectares?|ha|m2|cm|metros?|meters?|metres?|%)(?![\p{L}\p{N}])/u;

function unitKey(unit: string) {
  const word = fold(unit.trim()).replace(/s$/u, "");
  if (/^(?:kilo|kilogram|kilogramo|quilo|quilograma)$/u.test(word)) return "kg";
  if (/^(?:h|hr|hora)$/u.test(word)) return "hour";
  if (/^(?:min|minuto)$/u.test(word)) return "minute";
  if (/^(?:plantula|muda)$/u.test(word)) return "seedling";
  return word;
}

/** Check the message too: a model can quote one endpoint or leave out a conflicting unit. */
export function validModelQuantity(
  text: string,
  value: number,
  unit?: string,
  stated?: string,
  requireMention = false
) {
  const expected = unit && unitKey(unit);
  if (expected && stated && unitKey(stated) !== expected) return false;
  const spoken = spokenAmount(text);
  if (spoken === "approximate-dozen" || spoken === "approximate-seedlings") return false;
  const exact = exactAmounts(text);
  let unqualified = false;
  let named = false;
  const mentions = numberMentions(exact);
  for (const { end, amount } of mentions) {
    const suffix = exact.slice(end);
    const measure = MEASURE.exec(suffix)?.[1];
    const terms = /^\s+(\p{L}+)(?:\s+(\p{L}+))?/u.exec(suffix);
    // Match the unit beside this occurrence, including "12 baobab seedlings".
    // A second 12 in "a 12 m2 bed" describes a different field.
    if (
      expected &&
      (measure
        ? unitKey(measure) === expected
        : terms?.slice(1).some((term) => term && unitKey(term) === expected))
    ) {
      if (amount === value) return true;
      named = true;
    } else if (amount === value && !measure) unqualified = true;
  }
  if (named) return false;
  if (!requireMention && !mentions.some((item) => item.amount === value)) return true;
  return unqualified || (value === 12 && spoken === 12);
}

function statedDuration(text: string, minutes: number) {
  const direct = parseDurationAnswer(text);
  if (direct.ok) return direct.minutes === minutes;
  // Reuse the duration parser for spoken numbers and half hours. Keep the
  // entire expression together so "dos horas y media" cannot become 120.
  let normalized = text;
  for (const { start, end, amount } of numberMentions(text).reverse()) {
    normalized = normalized.slice(0, start) + String(amount) + normalized.slice(end);
  }
  const tokens = tokenize(
    normalized.replace(/\b(\d+) and a half hours?\b/gu, "$1 hours and a half")
  );
  let total = 0;
  let previousEnd = 0;
  for (let i = 0; i < tokens.length; i++) {
    const duration = durationIn(tokens, i);
    if (!duration) continue;
    // Never accept one segment as the whole shift. Leave ambiguous alternatives
    // and breaks for the gardener instead of inferring time worked.
    const rest = /^(?:break|rest|pausa|descanso|intervalo)$/u;
    const connector = ["de", "of"].includes(tokens[duration.end]?.word ?? "") ? 1 : 0;
    const after = tokens[duration.end + connector]?.word ?? "";
    const separator = tokens.slice(previousEnd, i).map((token) => token.word);
    const equipment =
      /\b(?:irrigation|riego|irrigacao|machine|maquina|pump|bomba) (?:ran|worked|was on|funciono|funcionou)\b/u;
    if (
      rest.test(after) ||
      equipment.test(separator.join(" ")) ||
      rest.test(separator.at(-1) ?? "")
    ) {
      // Consume both the interval and its label. A later shift starts after
      // the break, but the time already worked still counts.
      previousEnd = duration.end + (rest.test(after) ? 1 + connector : 0);
      i = previousEnd - 1;
      continue;
    }
    if (
      total > 0 &&
      (!separator.some((word) =>
        ["and", "plus", "then", "y", "mas", "e", "mais", "+"].includes(word)
      ) ||
        separator.some(
          (word) => ["or", "o", "ou", "not", "no", "nao"].includes(word) || rest.test(word)
        ))
    )
      return false;
    total += duration.minutes;
    previousEnd = duration.end;
    i = duration.end - 1;
  }
  return total === minutes;
}

export function acceptsModelFact(
  fact: ProposedFact,
  inputs: readonly WorkInput[],
  text: string | null
) {
  const { value, field } = fact;
  if (field === "title" || field === "feedback")
    return typeof value === "string" && !claimsOutcome(value);
  if (field === "timeSpentMinutes") {
    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value <= 0 ||
      value > MAX_TIME_SPENT_MINUTES
    )
      return false;
    const duration = parseDurationAnswer(fact.original ?? "");
    return (
      text !== null &&
      statedDuration(exactAmounts(text), value) &&
      (!duration.ok || duration.minutes === value) &&
      spokenAmount(text) !== "half-day"
    );
  }
  return inputs.some((input) => {
    if (field !== `details.${input.key}` || !validateDetailValue(input, value).ok) return false;
    if (input.type === "number" && typeof value === "number") {
      // A file can supply a measured value directly. In dialogue the message must name it.
      return validModelQuantity(
        text ?? fact.original ?? "",
        value,
        input.unit,
        fact.unit,
        text !== null
      );
    }
    return (input.type !== "text" && input.type !== "textarea") || !claimsOutcome(String(value));
  });
}
