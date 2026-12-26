/**
 * What the Agent records about reports in PostHog, without their content (PRD-1508): each stage a
 * report's publication or decision moves through, and a regular count of the ones stuck in a stage
 * that should pass. Without them a stalled report shows only in the Agent's own database.
 *
 * @module services/reporting/report-records
 */

import { trackReportStageChanged, trackReportsStuckCounted } from "../analytics";
import { SAFE_SIGNERS } from "./attempt-reasons";
import { afterTransaction } from "./database";
import { type ClaimedJob, enqueueJob } from "./jobs";
import type { ReportingCore } from "./runtime";
import type { JobOutcome } from "./worker";

/**
 * A stage a report should leave on its own; one that stays longer is stuck. A prepared report
 * waits on its owner's signature unless the Agent signs it (delegated), so only then is it stuck,
 * and a Safe proposal waits in reconciling for its co-signers.
 */
const PASSING_STAGES = ["created", "preparing", "sending", "reconciling"] as const;

/** How long a report may sit in a passing stage before it counts as stuck. */
export const REPORT_STUCK_AFTER_MS = 30 * 60 * 1000;

type StageSubject = { id: string; kind: string; gardenAddress?: string | null };

/**
 * The id a report's records carry: keyed, so it cannot be joined to the work's public metadata,
 * where the operation id is published as its client work id.
 */
function telemetryId(core: ReportingCore, operationId: string): string {
  const { keyring } = core;
  return keyring
    .lookup(keyring.currentLookupVersion, "telemetry-operation", operationId)
    .slice(0, 32);
}

/** Records a report entering a stage, once its write commits, if it was not already in it. */
export function recordReportStage(
  core: ReportingCore,
  subject: StageSubject,
  stage: string,
  previous: string | null,
  failureCode?: string | null
): void {
  if (stage === previous) return;
  const properties = {
    operation_id: telemetryId(core, subject.id),
    report_kind: subject.kind,
    stage,
    previous_stage: previous,
    ...(failureCode ? { failure_code: failureCode } : {}),
  };
  afterTransaction(core.db, () => {
    void trackReportStageChanged(properties, subject.gardenAddress ?? undefined);
  });
}

/** Counts reports stuck in a passing stage, by kind and stage, and records the count. */
export async function countStuckReports(core: ReportingCore, job: ClaimedJob): Promise<JobOutcome> {
  const before = core.clock.now() - REPORT_STUCK_AFTER_MS;
  // A report whose draft or review was cancelled or expired is abandoned, not stuck.
  const rows = core.db
    .query(
      `SELECT o.kind || ':' || o.state AS key, count(*) AS n
       FROM execution_operations o
       LEFT JOIN work_drafts d ON d.id = o.draft_id
       LEFT JOIN review_intents r ON r.id = o.review_intent_id
       WHERE (o.state IN (${PASSING_STAGES.map((stage) => `'${stage}'`).join(",")})
              OR (o.state = 'prepared' AND o.authorization_mode = 'delegated'))
         AND o.updated_at <= $before
         AND coalesce(d.lifecycle, r.lifecycle, 'open') NOT IN ('cancelled', 'expired')
         AND NOT (o.state = 'reconciling' AND coalesce((
           SELECT a.reason_code FROM execution_attempts a WHERE a.operation_id = o.id
           ORDER BY a.attempt_number DESC LIMIT 1), '') = $safeSigners)
       GROUP BY o.kind, o.state`
    )
    .all({ before, safeSigners: SAFE_SIGNERS }) as Array<{ key: string; n: number }>;
  const total = rows.reduce((sum, row) => sum + row.n, 0);
  // Recorded every time, so a count of zero shows the check ran. The slot lets a question drop a
  // count a rerun repeated.
  const slot = typeof job.payload?.slot === "number" ? job.payload.slot : -1;
  await trackReportsStuckCounted({
    stuck_total: total,
    stuck_after_ms: REPORT_STUCK_AFTER_MS,
    count_slot: slot,
    ...Object.fromEntries(rows.map((row) => [`stuck_${row.key.replace(":", "_")}`, row.n])),
  });
  return { status: "done" };
}

/** Enqueues the next count; the dedupe key makes it one count per interval across restarts. */
export function scheduleStuckReportCount(core: ReportingCore, intervalMs: number): void {
  const slot = Math.floor(core.clock.now() / intervalMs);
  enqueueJob(core, {
    kind: "report_stuck_count",
    subjectId: "reports",
    dedupeKey: `stuck:${slot}`,
    payload: { slot },
  });
}
