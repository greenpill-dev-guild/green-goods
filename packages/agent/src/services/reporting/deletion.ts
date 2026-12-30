import { type AttemptRecord, latestAttempt, updateAttempt } from "./attempts";
import { invalidateConfirmation } from "./confirmations";
import { commitLifecycle } from "./coordinator/draft-commit";
import { type DraftRecord, loadReadableDraft } from "./drafts";
import { releaseGrantBudget } from "./grants-store";
import { enqueueJob } from "./jobs";
import { setOperationState } from "./operations";
import type { ReportingCore } from "./runtime";

/**
 * DELETE erases everything private; only what is already public stays (PRD-1089). A report that
 * was never submitted ends at once: its send is cancelled and any permission budget it held is
 * given back. One already submitted cannot be called back, so its send runs to its outcome, and
 * the request recorded on the draft makes every ending purge the private copy instead of
 * reopening the report. Every function expects the caller's transaction.
 */

export function deletionRequested(core: ReportingCore, draftId: string): boolean {
  return (
    core.db
      .query("SELECT 1 FROM work_drafts WHERE id = $id AND deletion_requested_at IS NOT NULL")
      .get({ id: draftId }) !== null
  );
}

/**
 * Ends a report from any open state. A send in progress has to leave its frozen state before it
 * can be cancelled, and the lifecycle refuses whichever of these events its state does not take.
 */
function closeReport(core: ReportingCore, draft: DraftRecord, participantAction: boolean): void {
  commitLifecycle(
    core,
    draft,
    [{ type: "REJECTED_BEFORE_SEND" }, { type: "DEFINITIVE_FAILURE" }, { type: "CANCEL" }],
    { participantAction }
  );
  invalidateConfirmation(core, { draftId: draft.id });
}

/** Prepared reports and their signed bytes, for closed reports whose sends published nothing. */
export function eraseUnpublishedEnvelopes(
  core: ReportingCore,
  scope: "d.id" | "d.participant_id",
  id: string
): void {
  const ended = `SELECT o.id FROM execution_operations o JOIN work_drafts d ON d.id = o.draft_id
    WHERE ${scope} = $id AND d.lifecycle <> 'open' AND o.state NOT IN ('sending','reconciling','published')`;
  core.db
    .query(
      `UPDATE execution_attempts SET signed_operation_ciphertext = NULL WHERE operation_id IN (${ended})`
    )
    .run({ id });
  core.db
    .query(
      `UPDATE execution_operations SET prepared_envelope_ciphertext = NULL WHERE id IN (${ended})`
    )
    .run({ id });
}

export function enqueueDeletedPurge(core: ReportingCore, draftId: string): void {
  enqueueJob(core, {
    kind: "purge_private_content",
    subjectId: draftId,
    dedupeKey: `purge:deleted:${draftId}`,
    payload: { scope: "draft" },
  });
}

/**
 * A send its person asked to delete has failed, or its check has stopped: the report closes and
 * its private copy goes. Does nothing to a report nobody asked to delete.
 */
export function endDeletedReport(core: ReportingCore, draftId: string | null): void {
  if (!draftId || !deletionRequested(core, draftId)) return;
  const draft = loadReadableDraft(core, draftId);
  if (!draft) {
    // A replay can prove a revert after the original purge ran. Only now
    // can we remove the envelope reserved for reconciliation.
    eraseUnpublishedEnvelopes(core, "d.id", draftId);
    return;
  }
  closeReport(core, draft, false);
  enqueueDeletedPurge(core, draftId);
}

/**
 * Whether it is certain that nothing was submitted. The Agent signs and submits a delegated send
 * itself and stamps `submitted_at` before the bytes leave; a first report's send needs the Agent's
 * signature, which moves the attempt out of `wallet_pending`. A wallet that was asked to send on
 * its own may already have done so without the page saying so.
 */
function neverSubmitted(core: ReportingCore, attempt: AttemptRecord): boolean {
  if (attempt.mode === "activation") {
    // The owner watch also runs before the Agent adds its signature. A
    // missing callback alone cannot have sent this dual-signature operation.
    return (
      attempt.state === "wallet_pending" ||
      (attempt.state === "uncertain" &&
        attempt.reasonCode === "callback_missing" &&
        !attempt.userOperationHash &&
        !attempt.transactionHash &&
        core.db
          .query(
            "SELECT 1 FROM execution_attempts WHERE id = $id AND signed_operation_ciphertext IS NULL"
          )
          .get({ id: attempt.id }) !== null)
    );
  }
  if (attempt.mode !== "delegated") return false;
  if (attempt.state === "reserved") return true;
  return (
    attempt.state === "signed" &&
    attempt.reasonCode !== "handoff_unknown" &&
    !handedOff(core, attempt.id)
  );
}

function handedOff(core: ReportingCore, attemptId: string): boolean {
  return (
    core.db
      .query("SELECT 1 FROM execution_attempts WHERE id = $id AND submitted_at IS NOT NULL")
      .get({ id: attemptId }) !== null
  );
}

/** Whether a job is still going to settle this send: the wallet's watch or the chain check. */
function beingSettled(core: ReportingCore, attempt: AttemptRecord): boolean {
  return (
    core.db
      .query(
        `SELECT 1 FROM processing_jobs WHERE state IN ('pending','leased')
           AND ((kind = 'watch_owner_attempt' AND subject_id = $attempt)
             OR (kind = 'reconcile_operation' AND subject_id = $operation)) LIMIT 1`
      )
      .get({ attempt: attempt.id, operation: attempt.operationId }) !== null
  );
}

function cancelAttempt(core: ReportingCore, attempt: AttemptRecord): void {
  updateAttempt(core, attempt.id, { state: "released", reasonCode: "deletion_requested" });
  // Without its bytes, a signed operation can never be submitted by a later pass.
  core.db
    .query("UPDATE execution_attempts SET signed_operation_ciphertext = NULL WHERE id = $id")
    .run({ id: attempt.id });
  releaseGrantBudget(core, attempt);
}

/** A crash cut the hand-off short after the bytes may have left: the chain decides, as for any send. */
function reconcileHandedOff(core: ReportingCore, draft: DraftRecord, attempt: AttemptRecord): void {
  updateAttempt(core, attempt.id, { state: "uncertain", reasonCode: "submit_unknown" });
  setOperationState(core, attempt.operationId, "reconciling");
  commitLifecycle(core, draft, [{ type: "OUTCOME_UNCERTAIN" }], { participantAction: false });
  enqueueJob(core, {
    kind: "reconcile_operation",
    subjectId: attempt.operationId,
    dedupeKey: `reconcile:${attempt.id}:deletion`,
    maxAttempts: 40,
  });
}

/**
 * DELETE, for each open report of this person in any chat. Reports closed here are purged by the
 * participant's own cleanup job; one still being sent is purged when its outcome is known.
 */
export function deleteOpenReports(core: ReportingCore, participantId: string): void {
  // Paused delivery can leave summaries and prompts queued beyond the purge.
  // Only public receipts and consent acknowledgements should still go out.
  core.db
    .query(
      `UPDATE delivery_outbox SET state = 'suppressed', payload_ciphertext = NULL,
       updated_at = $now, last_error_code = 'deletion_requested'
     WHERE participant_id = $participant AND state IN ('pending', 'retry_wait')
       AND reply_kind NOT IN ('publish.published', 'review.recorded', 'consent.deletedPublished',
         'consent.deleted', 'consent.stopped', 'consent.declined')`
    )
    .run({ participant: participantId, now: core.clock.now() });
  const open = core.db
    .query("SELECT id FROM work_drafts WHERE participant_id = $participant AND lifecycle = 'open'")
    .all({ participant: participantId }) as Array<{ id: string }>;
  for (const { id } of open) {
    core.db
      .query(
        "UPDATE work_drafts SET deletion_requested_at = COALESCE(deletion_requested_at, $now) WHERE id = $id"
      )
      .run({ id, now: core.clock.now() });
    const draft = loadReadableDraft(core, id);
    if (draft) deleteOpenReport(core, draft);
  }
}

const UNRESOLVED = new Set(["reserved", "wallet_pending", "signed", "broadcast", "uncertain"]);

function deleteOpenReport(core: ReportingCore, draft: DraftRecord): void {
  const operations = core.db
    .query("SELECT id, state FROM execution_operations WHERE draft_id = $draft")
    .all({ draft: draft.id }) as Array<{ id: string; state: string }>;
  for (const { id, state } of operations) {
    const attempt = latestAttempt(core, id);
    const unresolved = attempt !== null && UNRESOLVED.has(attempt.state);
    if (unresolved && !neverSubmitted(core, attempt)) {
      if (attempt.state === "signed") return reconcileHandedOff(core, draft, attempt);
      if (beingSettled(core, attempt)) return;
      // Its check has already stopped, so no outcome is coming: the private copy goes now. The
      // operation keeps its reservation, so a replayed check can still find a late publication.
      continue;
    }
    if (unresolved) cancelAttempt(core, attempt);
    if (
      (unresolved && state === "reconciling") ||
      ["created", "preparing", "preparation_failed", "prepared", "sending"].includes(state)
    )
      setOperationState(core, id, "cancelled", { failureCode: "deletion_requested" });
  }
  closeReport(core, draft, true);
}
