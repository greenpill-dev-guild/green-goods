/**
 * A hub-day report's place in the job queue (PRD-1668): its proof and the send that follows it.
 * Report Visit names its proof by the promise (`visitReportEvidenceId`), so a second press meets
 * the first one's proof. These find that pair, clear an attempt that never went, and say when a
 * report was added but not sent.
 *
 * @module modules/commitment-pooling/visit-report-jobs
 */

import type { Address } from "../../types/domain";
import type { Job } from "../../types/job-queue";
import type { ConfirmationJobPayload, EvidenceJobPayload } from "./job-types";

/** The one identity a visit's report proof takes, so its retries meet in the queue. */
export function visitReportEvidenceId(chainId: number, commitmentId: bigint): string {
  return `visit-report-${chainId}-${commitmentId}`;
}

interface VisitReportQueue {
  getJobs(userAddress: Address, filter?: { kind?: string; synced?: boolean }): Promise<Job[]>;
  discardJob(jobId: string): Promise<boolean>;
}

/** The visit report's unsent proof and its queued send for confirmation, as the queue has them. */
export async function queuedVisitReport(
  queue: VisitReportQueue,
  owner: Address,
  chainId: number,
  commitmentId: bigint
): Promise<{ proof: Job | null; send: Job | null }> {
  const onChain = (job: Job) => job.chainId === undefined || job.chainId === chainId;
  const [proofs, sends] = await Promise.all([
    queue.getJobs(owner, { kind: "evidence", synced: false }),
    queue.getJobs(owner, { kind: "confirmation", synced: false }),
  ]);
  const evidenceId = visitReportEvidenceId(chainId, commitmentId);
  const proof =
    proofs.find(
      (job) => onChain(job) && (job.payload as EvidenceJobPayload).clientEvidenceId === evidenceId
    ) ?? null;
  const send =
    sends.find((job) => {
      const payload = job.payload as ConfirmationJobPayload;
      return onChain(job) && payload.action === "submit" && payload.commitmentId === commitmentId;
    }) ?? null;
  return { proof, send };
}

/**
 * Drops an attempt that never went: its send first, then its proof. The queue refuses one whose
 * send is on record (`discardJob`), so false means some of it may still land.
 */
export async function clearVisitReport(
  queue: VisitReportQueue,
  jobs: { proof: Job | null; send: Job | null }
): Promise<boolean> {
  const sendCleared = jobs.send ? await queue.discardJob(jobs.send.id) : true;
  const proofCleared = jobs.proof ? await queue.discardJob(jobs.proof.id) : true;
  return sendCleared && proofCleared;
}

/**
 * The report is on the promise but its send for confirmation didn't go: not queued at all, left
 * queued for a later send, or failed. The dialog says why and offers Send for Confirmation.
 */
export class ReportAddedNotSent extends Error {
  constructor(
    readonly reason: "not-queued" | "queued" | "failed",
    options?: { cause?: unknown }
  ) {
    super("The report was added, but not sent for confirmation", options);
    this.name = "ReportAddedNotSent";
  }
}
