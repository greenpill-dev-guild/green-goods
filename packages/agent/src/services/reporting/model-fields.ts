import {
  MAX_TIME_SPENT_MINUTES,
  parseDurationAnswer,
  type ReportField,
  validateDetailValue,
} from "@green-goods/shared/modules/agent-reporting";
import type { WorkInput } from "@green-goods/shared/types/domain";
import type { InterpretationRequest, ProposedFact } from "./interpretation";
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
  /\b(\d+(?:[.,]\d+)?)\s*(kg|kilos?|kilograms?|kilogramos?|quilos?|quilogramas?|km|kwh|kw|mbps|litres?|liters?|litros?|hectares?|ha|m2|cm|metros?|meters?|metres?|%)(?!\p{L})/gu;

function unitKey(unit: string) {
  const word = fold(unit.trim()).replace(/s$/u, "");
  if (/^(?:kilo|kilogram|kilogramo|quilo|quilograma)$/u.test(word)) return "kg";
  if (/^(?:plantula|muda)$/u.test(word)) return "seedling";
  return word;
}

/** Check the message too: a model can quote one endpoint or leave out a conflicting unit. */
export function validModelQuantity(text: string, value: number, unit?: string, stated?: string) {
  const words = fold(text);
  const spoken = spokenAmount(text);
  if (spoken === "approximate-dozen" || spoken === "approximate-seedlings") return false;
  if (unit) {
    // A plot number cannot replace an explicitly named count, even one written in words.
    const explicit = numberMentions(words).filter(({ end }) => {
      const terms = /^\s+(\p{L}+)(?:\s+(\p{L}+))?/u.exec(words.slice(end));
      return terms?.slice(1).some((term) => term && unitKey(term) === unitKey(unit));
    });
    if (explicit.length && !explicit.some((item) => item.amount === value)) return false;
  }
  if (!unit) return true;
  if (stated && unitKey(stated) !== unitKey(unit)) return false;
  for (const [, amount, measure] of words.matchAll(MEASURE)) {
    if (Number(amount!.replace(",", ".")) === value && unitKey(measure!) !== unitKey(unit))
      return false;
  }
  return true;
}

function statedDuration(text: string, minutes: number) {
  const direct = parseDurationAnswer(text);
  if (direct.ok) return direct.minutes === minutes;
  const tokens = tokenize(text);
  if (tokens.some((_, index) => durationIn(tokens, index)?.minutes === minutes)) return true;
  const named = (amount: number, unit: RegExp) =>
    numberMentions(text, amount).some(({ end }) => unit.test(text.slice(end)));
  return (
    named(minutes, /^\s*(?:minutes?|minutos?|mins?)\b/iu) ||
    named(minutes / 60, /^\s*(?:hours?|horas?|hrs?|h)\b/iu)
  );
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
      if (text !== null && !(value === 12 && spokenAmount(text) === 12)) {
        // Neither an endpoint of a range nor a duration is an exact item count.
        const exact = exactAmounts(text);
        const mentions = numberMentions(exact, value);
        if (
          !mentions.some(
            ({ end }) =>
              !/^\s*(?:minutes?|minutos?|mins?|hours?|horas?|hrs?|h)\b/u.test(exact.slice(end))
          )
        )
          return false;
      }
      return validModelQuantity(text ?? fact.original ?? "", value, input.unit, fact.unit);
    }
    return (input.type !== "text" && input.type !== "textarea") || !claimsOutcome(String(value));
  });
}
