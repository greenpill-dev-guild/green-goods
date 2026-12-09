import {
  type ActionDefinitionSnapshot,
  type FieldChange,
  type FieldProvenance,
  parseDurationAnswer,
  type ReportContent,
} from "@green-goods/shared/modules/agent-reporting";
import type { DraftRecord } from "../drafts";
import type { InterpretationResult } from "../interpretation";
import { profiledInput } from "../questions";
import { questionProfileOf } from "./draft-commit";
import { pendingAmountClarifications } from "./prompting";
import { isCountInput, spokenAmount } from "./story-words";
import type { TurnWriter } from "./writer";

export const modelFact = (
  result: InterpretationResult,
  sources: FieldProvenance["sources"],
  kind: FieldProvenance["kind"],
  original?: string,
  unit?: string
): FieldProvenance => ({
  kind,
  origin: "model",
  sources,
  ...(original ? { original } : {}),
  ...(unit ? { originalUnit: unit } : {}),
  model: result.models.join(","),
  gardenerStated: false,
});

const sameUnit = (one: string, other: string) =>
  one.trim().toLowerCase().replace(/s$/u, "") === other.trim().toLowerCase().replace(/s$/u, "");

/**
 * Prepares the changes a model proposed. An amount stated in a unit other than its field's is left out:
 * the core does not convert, and the field is asked instead. `only` keeps a reading to the fields
 * the report does not have yet.
 */
export function modelChanges(
  writer: TurnWriter,
  draft: DraftRecord,
  work: { snapshot: ActionDefinitionSnapshot | null; content: ReportContent },
  result: InterpretationResult,
  sources: FieldProvenance["sources"],
  text: string | null,
  only: "empty" | "any" = "any"
): FieldChange[] {
  // What a model reads is a proposal: one that disagrees with what the gardener stated becomes a
  // question, never the value.
  const profile = questionProfileOf(writer.core, draft, work.snapshot);
  const spoken = spokenAmount(text ?? "");
  const prompt = writer.ctx.prompt;
  const pending = pendingAmountClarifications(writer.core, draft);
  const facts = result.facts.filter((fact) => {
    if (pending.has(fact.field)) return false;
    const key = fact.field.startsWith("details.") ? fact.field.slice("details.".length) : null;
    const definition = key
      ? work.snapshot?.definition.inputs.find((input) => input.key === key)
      : null;
    const input = definition ? profiledInput(profile, definition, work.content.details) : null;
    if (input?.unit && fact.unit && !sameUnit(input.unit, fact.unit)) return false;
    const original = fact.original?.trim() ?? "";
    const amount = spokenAmount(original);
    if (input?.type === "number") {
      const count = isCountInput(input, profile, work.content.details);
      if (
        [amount, spoken].some(
          (read) => read === "approximate-dozen" || read === "approximate-seedlings"
        )
      )
        return false;
      if ((amount === 12 || spoken === 12) && (!count || fact.value !== 12)) return false;
      if (prompt?.kind === "clarify_count" && prompt.fieldKey === key) return false;
    }
    if (fact.field === "timeSpentMinutes") {
      // While time needs clarification, only the gardener can supply the new duration.
      if (prompt?.kind === "clarify_time") return false;
      if (amount === "half-day" || spoken === "half-day") return false;
      const duration = parseDurationAnswer(original);
      if (duration.ok && duration.minutes !== fact.value) return false;
    }
    if (only === "any") return true;
    return key
      ? work.content.details[key] === undefined
      : fact.field === "timeSpentMinutes" && work.content.timeSpentMinutes === null;
  });
  return facts.map((fact) => ({
    field: fact.field,
    value: fact.value,
    provenance: modelFact(result, sources, fact.kind, fact.original, fact.unit),
  }));
}
