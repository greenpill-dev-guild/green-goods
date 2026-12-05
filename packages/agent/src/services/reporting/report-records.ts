/**
 * What the Agent records about reports in PostHog, without their content (PRD-1508): each stage a
 * report's publication or decision moves through, and a regular count of the ones stuck in a stage
 * that should pass. A stalled report used to show only in the Agent's own database.
 *
 * @module services/reporting/report-records
 */

import { trackReportStageChanged, trackReportsStuckCounted } from "../analytics";
import { type ClaimedJob, enqueueJob } from "./jobs";
import type { ReportingCore } from "./runtime";
import type { JobOutcome } from "./worker";

/**
 * A stage a report should leave on its own; one that stays longer is stuck. A prepared report
 * waits on its owner's signature unless the Agent signs it (delegated), so only then is it stuck.
 */
const PASSING_STAGES = ["created", "preparing", "sending", "reconciling"] as const;

/** How long a report may sit in a passing stage before it counts as stuck. */
export const REPORT_STUCK_AFTER_MS = 30 * 60 * 1000;

type StageSubject = { id: string; kind: string; gardenAddress?: string | null };

/** Records a report entering a stage, if it was not already in it. Never throws. */
export function recordReportStage(
  subject: StageSubject,
  stage: string,
  previous: string | null,
  failureCode?: string | null
): void {
  if (stage === previous) return;
  void trackReportStageChanged(
    {
      operation_id: subject.id,
      report_kind: subject.kind,
      stage,
      previous_stage: previous,
      ...(failureCode ? { failure_code: failureCode } : {}),
    },
    subject.gardenAddress ?? undefined
  );
}

/** Counts reports stuck in a passing stage, by kind and stage, and records the count. */
export async function countStuckReports(
  core: ReportingCore,
  _job: ClaimedJob
): Promise<JobOutcome> {
  const before = core.clock.now() - REPORT_STUCK_AFTER_MS;
  const rows = core.db
    .query(
      `SELECT kind || ':' || state AS key, count(*) AS n FROM execution_operations
       WHERE (state IN (${PASSING_STAGES.map((stage) => `'${stage}'`).join(",")})
              OR (state = 'prepared' AND authorization_mode = 'delegated'))
         AND updated_at <= $before
       GROUP BY kind, state`
    )
    .all({ before }) as Array<{ key: string; n: number }>;
  const total = rows.reduce((sum, row) => sum + row.n, 0);
  // Recorded every time, so a count of zero shows the check ran.
  await trackReportsStuckCounted({
    stuck_total: total,
    stuck_after_ms: REPORT_STUCK_AFTER_MS,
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
  });
}
