import {
  type ActionDefinitionSnapshot,
  outstandingRequirements,
  type ReportContent,
} from "@green-goods/shared/modules/agent-reporting";
import {
  advanceLifecycle,
  agentReportLifecycle,
  type ReportLifecycleContext,
  type ReportLifecycleEvent,
} from "@green-goods/shared/workflows/agent-reporting";
import { invalidateConfirmation } from "../confirmations";
import {
  commitDraft,
  type DraftRecord,
  isOpenLifecycle,
  pinnedQuestionProfile,
  pinQuestionProfile,
  REPORT_LIFECYCLE_VERSION,
  type ReportLifecycle,
} from "../drafts";
import { closeSubjectPrompt } from "../prompts";
import {
  profileRef,
  QUESTION_PROFILES,
  type QuestionProfile,
  questionProfileFor,
} from "../questions";
import { recordReportStage } from "../report-records";
import type { ReportingCore } from "../runtime";

/** Thrown inside a commit transaction to roll it back when another writer changed the draft. */
export class StaleDraftError extends Error {
  constructor() {
    super("Draft revision changed during the turn");
  }
}

function applyLifecycle(
  lifecycle: ReportLifecycle,
  events: readonly ReportLifecycleEvent[]
): { lifecycle: ReportLifecycle; refused: ReportLifecycleEvent[] } {
  let current = lifecycle;
  const refused: ReportLifecycleEvent[] = [];
  for (const event of events) {
    const result = advanceLifecycle<ReportLifecycleContext, ReportLifecycleEvent>(
      agentReportLifecycle,
      REPORT_LIFECYCLE_VERSION,
      current,
      event
    );
    if (result.handled) current = result.next;
    else refused.push(event);
  }
  return { lifecycle: current, refused };
}

export function lifecycleState(draft: Pick<DraftRecord, "lifecycle">): string {
  return typeof draft.lifecycle.value === "string"
    ? draft.lifecycle.value
    : (Object.keys(draft.lifecycle.value)[0] ?? "");
}

/** States in which a material edit is still allowed to replace the confirmed revision. */
export const EDITABLE_STATES = new Set([
  "collecting",
  "review",
  "authority",
  "grantChoice",
  "preparing",
  "preparationFailed",
  "awaitingWallet",
  "delegatedPreflight",
]);

/**
 * Commits a content change as the next revision and moves the lifecycle to review when nothing
 * is missing. Throws StaleDraftError so the whole turn transaction rolls back and is replanned.
 */
export function commitContentChange(
  core: Parameters<typeof commitDraft>[0],
  draft: DraftRecord,
  change: {
    content: ReportContent;
    snapshot?: ActionDefinitionSnapshot | null;
    cause: string;
    sourceEventId: string;
  }
): DraftRecord {
  const snapshot = change.snapshot === undefined ? draft.snapshot : change.snapshot;
  const nextRevision = draft.revision + 1;
  const events: ReportLifecycleEvent[] = [{ type: "REVISED", revision: nextRevision }];
  if (outstandingRequirements(change.content, snapshot).length === 0) {
    events.push({ type: "READY_FOR_REVIEW", revision: nextRevision });
  }
  const { lifecycle, refused } = applyLifecycle(draft.lifecycle, events);
  if (refused.some((event) => event.type === "REVISED")) {
    // Callers check editability first; reaching here would split content from lifecycle.
    throw new Error(`Draft ${draft.id} is frozen in ${lifecycleState(draft)}`);
  }
  const committed = commitDraft(core, {
    draftId: draft.id,
    expectedRevision: draft.revision,
    lifecycle,
    content: change.content,
    snapshot,
    cause: change.cause,
    sourceEventId: change.sourceEventId,
    participantAction: true,
  });
  if (committed === "stale") throw new StaleDraftError();
  // A report that takes an activity takes the newest way of asking its fields, and keeps it.
  if (snapshot?.digest !== draft.snapshot?.digest) {
    const profile = questionProfileFor(snapshot, core.questions ?? QUESTION_PROFILES);
    pinQuestionProfile(core, draft.id, profile ? profileRef(profile) : null);
  }
  if (!["collecting", "review"].includes(lifecycleState(draft)))
    supersedeConfirmedWork(core, draft.id);
  return committed;
}

/**
 * A material edit after confirmation invalidates that confirmation, cancels an operation that never
 * reached an unresolved attempt and retires open browser links for the old revision.
 */
function supersedeConfirmedWork(core: Parameters<typeof commitDraft>[0], draftId: string): void {
  invalidateConfirmation(core, { draftId });
  const superseded = core.db
    .query(
      `UPDATE execution_operations SET state = 'cancelled', failure_code = 'superseded', version = version + 1, updated_at = $now
       WHERE draft_id = $draft AND state IN ('created','preparing','preparation_failed','prepared')
         AND NOT EXISTS (SELECT 1 FROM execution_attempts a WHERE a.operation_id = execution_operations.id
           AND a.state IN ('reserved','wallet_pending','signed','broadcast','uncertain'))
       RETURNING id, kind, garden_address AS gardenAddress`
    )
    .all({ draft: draftId, now: core.clock.now() }) as Array<{
    id: string;
    kind: string;
    gardenAddress: string;
  }>;
  // A newer revision replaced it; the stage it left is not read, so it is recorded as unknown.
  for (const operation of superseded)
    recordReportStage(core, operation, "cancelled", null, "superseded");
  core.db
    .query(
      "UPDATE continuation_requests SET state = 'revoked' WHERE resource_id = $draft AND state = 'open'"
    )
    .run({ draft: draftId });
}

/**
 * Commits lifecycle-only events at the current revision. A report that ends (published,
 * cancelled or expired) closes its open question too: left open, it would take the gardener's next
 * message for an answer to a report that can no longer change.
 */
export function commitLifecycle(
  core: Parameters<typeof commitDraft>[0],
  draft: DraftRecord,
  events: readonly ReportLifecycleEvent[],
  options: { participantAction: boolean; authorAccountId?: string | null }
): { draft: DraftRecord; refused: ReportLifecycleEvent[] } {
  const { lifecycle, refused } = applyLifecycle(draft.lifecycle, events);
  if (refused.length === events.length) return { draft, refused };
  const committed = commitDraft(core, {
    draftId: draft.id,
    expectedRevision: draft.revision,
    lifecycle,
    participantAction: options.participantAction,
    authorAccountId: options.authorAccountId,
  });
  if (committed === "stale") throw new StaleDraftError();
  if (!isOpenLifecycle(committed.lifecycle))
    closeSubjectPrompt(core, draft.conversationId, "draft", draft.id);
  return { draft: committed, refused };
}

/**
 * The profile a report's fields are asked and read with. `snapshot` is the activity as the turn
 * holds it: the report's own keeps the profile it was pinned to, and one the turn has just taken
 * gets the newest, which the commit then pins.
 */
export function questionProfileOf(
  core: ReportingCore,
  draft: Pick<DraftRecord, "id" | "snapshot">,
  snapshot: ActionDefinitionSnapshot | null = draft.snapshot
): QuestionProfile | null {
  const profiles = core.questions ?? QUESTION_PROFILES;
  return snapshot?.digest === draft.snapshot?.digest
    ? questionProfileFor(snapshot, profiles, pinnedQuestionProfile(core, draft.id))
    : questionProfileFor(snapshot, profiles);
}
