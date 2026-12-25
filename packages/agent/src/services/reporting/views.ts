import type {
  OperationView,
  ResourceView,
  SummaryAnswer,
  SummaryField,
} from "@green-goods/shared/modules/agent-reporting";
import { SAFE_SIGNERS } from "./attempt-reasons";
import { latestAttempt } from "./attempts";
import { currentConfirmation } from "./confirmations";
import { formatMinutes, gardenLabel } from "./coordinator/prompting";
import { lifecycleState } from "./coordinator/draft-commit";
import { DraftContentUnavailableError, loadDraft } from "./drafts";
import { type OperationRecord, operationForSubject } from "./operations";
import { loadReview, reviewState } from "./reviews";
import type { ReportingCore } from "./runtime";
import type { BrowserSession } from "./sessions";

// The English text of each summary line's label and fixed answer. The page translates both from the
// codes sent with them, and shows this text only when it doesn't know the code. The agent's copy
// test reads them here.
const VIEW_COPY = {
  activity: "Activity",
  timeSpent: "Time spent",
  description: "Description",
  work: "Work",
  gardener: "Gardener",
  decision: "Decision",
  confidence: "Confidence",
  feedback: "Feedback",
  method: "Method",
  approve: "Approve",
  reject: "Reject",
  confidenceNone: "None",
  confidenceLow: "Low",
  confidenceMedium: "Medium",
  confidenceHigh: "High",
  humanReview: "Human review",
} as const satisfies Record<SummaryField | SummaryAnswer, string>;

const CONFIDENCE_ANSWERS = [
  "confidenceNone",
  "confidenceLow",
  "confidenceMedium",
  "confidenceHigh",
] as const satisfies readonly SummaryAnswer[];

const textLine = (field: SummaryField, value: string) => ({
  field,
  label: VIEW_COPY[field],
  value,
});

const answerLine = (field: SummaryField, answer: SummaryAnswer) => ({
  ...textLine(field, VIEW_COPY[answer]),
  answer,
});

/**
 * Read models for the browser ceremony, built from validated state rather than model wording.
 * A draft view names exactly what the confirmation covered; private provenance and raw source
 * messages never leave the Agent.
 */
export function operationView(core: ReportingCore, operation: OperationRecord): OperationView {
  const attempt = latestAttempt(core, operation.id);
  const exposeEnvelope = ["prepared", "sending", "reconciling", "published"].includes(
    operation.state
  );
  return {
    operationId: operation.id,
    kind: operation.kind,
    state: operation.state,
    authorizationMode: operation.authorizationMode,
    attemptVersion: operation.attemptVersion,
    envelope: exposeEnvelope ? operation.envelope : null,
    attempt: attempt
      ? {
          attemptId: attempt.id,
          attemptNumber: attempt.attemptNumber,
          state: attempt.state,
          awaitingSigners: attempt.reasonCode === SAFE_SIGNERS,
        }
      : null,
    transactionHash: operation.transactionHash as `0x${string}` | null,
    attestationUid: operation.attestationUid as `0x${string}` | null,
    failureCode: operation.failureCode,
  };
}

export function draftView(core: ReportingCore, draftId: string): ResourceView | null {
  let draft;
  try {
    draft = loadDraft(core, draftId);
  } catch (error) {
    if (error instanceof DraftContentUnavailableError) return null;
    throw error;
  }
  if (!draft) return null;
  const { content, snapshot } = draft;
  const lines = [
    textLine("activity", snapshot?.definition.title ?? ""),
    textLine(
      "timeSpent",
      content.timeSpentMinutes === null ? "" : formatMinutes(content.timeSpentMinutes)
    ),
    textLine("description", content.feedback ?? ""),
    ...(snapshot?.definition.inputs ?? [])
      .filter((input) => content.details[input.key] !== undefined)
      .map((input) => {
        const value = content.details[input.key];
        const labels = input.type === "band" ? input.bandLabels : input.optionLabels;
        const text = Array.isArray(value)
          ? value.map((key) => labels?.[key] ?? key).join(", ")
          : typeof value === "number"
            ? `${value}${input.unit ? ` ${input.unit}` : ""}`
            : (labels?.[String(value)] ?? String(value));
        return { label: input.title, value: text };
      }),
  ];
  const confirmation = currentConfirmation(core, { draftId });
  const operation = operationForSubject(core, { draftId });
  return {
    ok: true,
    kind: "draft",
    resourceId: draft.id,
    revision: draft.revision,
    state: lifecycleState(draft),
    gardenLabel: gardenLabel(core.gardens, content.garden?.address),
    title: content.title ?? "",
    lines,
    evidence: content.evidence.map((item) => ({
      assetId: item.assetId,
      mime: item.mime,
      digest: item.sanitizedDigest,
    })),
    summaryDigest: (confirmation?.summaryDigest as `0x${string}` | undefined) ?? null,
    operation: operation && operation.state !== "cancelled" ? operationView(core, operation) : null,
  };
}

/**
 * A steward's decision as the signing page shows it: the published work it concerns and the exact
 * decision fields that become public. The gardener's private draft material is never included.
 */
export function reviewView(core: ReportingCore, reviewId: string): ResourceView | null {
  const review = loadReview(core, reviewId);
  if (!review) return null;
  const { content } = review;
  const confidence =
    content.decision === "approve" && content.confidence
      ? CONFIDENCE_ANSWERS[content.confidence]
      : "confidenceNone";
  const confirmation = currentConfirmation(core, { reviewIntentId: review.id });
  const operation = operationForSubject(core, { reviewIntentId: review.id });
  return {
    ok: true,
    kind: "review",
    resourceId: review.id,
    revision: review.revision,
    state: reviewState(review),
    gardenLabel: gardenLabel(core.gardens, content.gardenAddress),
    title: review.workTitle,
    lines: [
      textLine("work", content.workUID),
      textLine("gardener", content.gardenerAddress),
      answerLine("decision", content.decision === "reject" ? "reject" : "approve"),
      answerLine("confidence", confidence),
      textLine("feedback", content.feedback ?? ""),
      answerLine("method", "humanReview"),
    ],
    evidence: [],
    summaryDigest: (confirmation?.summaryDigest as `0x${string}` | undefined) ?? null,
    operation: operation && operation.state !== "cancelled" ? operationView(core, operation) : null,
  };
}

/** True when the operation belongs to the session's own draft or decision and account. */
export function sessionOwnsOperation(session: BrowserSession, operation: OperationRecord): boolean {
  const { resourceKind, resourceId } = session.request;
  const resource =
    resourceKind === "draft"
      ? operation.draftId
      : resourceKind === "review"
        ? operation.reviewIntentId
        : null;
  return (
    resource !== null &&
    resource === resourceId &&
    operation.authorAccountId === session.accountBindingId
  );
}
