/**
 * The records of each item an Upload all or Upload now tap tried (PRD-1508): its start before
 * anything is signed, then one ending, under the tap's attempt (PRD-1601). An item gets one ending
 * whichever path settles it first, and a record that fails never reaches the send.
 *
 * @module modules/work/upload-item-records
 */

import type { Job } from "../../types/job-queue";
import { logger } from "../app/logger";
import type { QueuedUploadItemEnding } from "../job-queue/job-analytics";

type RecordItem = (
  job: Job,
  record: { attemptId?: string; ending?: QueuedUploadItemEnding }
) => void;

export function createUploadItemRecords(record: RecordItem | undefined, attemptId?: string) {
  const ended = new Set<string>();
  const write = (job: Job, ending?: QueuedUploadItemEnding) => {
    if (ending) {
      if (ended.has(job.id)) return;
      ended.add(job.id);
    }
    try {
      record?.(job, { attemptId, ending });
    } catch (error) {
      logger.warn("[UploadAll] An item record could not be made", { error: String(error) });
    }
  };
  return {
    started: (items: readonly { job: Job }[]) => {
      for (const { job } of items) write(job);
    },
    ended: (items: readonly { job: Job }[], ending: QueuedUploadItemEnding) => {
      for (const { job } of items) write(job, ending);
    },
    /** An item settled before it went into a call: its start and its ending together. */
    tried: (items: readonly { job: Job }[], ending: QueuedUploadItemEnding) => {
      for (const { job } of items) {
        write(job);
        write(job, ending);
      }
    },
  };
}
