import { useCallback } from "react";
import { useIntl } from "react-intl";
import { type createQueueToasts, toastService } from "../../components/toast";
import { logger } from "../../modules/app/logger";
import type { JobQueueHandle } from "../../modules/job-queue/ports";
import { isTakeUpOf } from "../../modules/job-queue/take-up-hold";
import type { Address } from "../../types/domain";
import type { Job } from "../../types/job-queue";
import { compareAddresses } from "../../utils/blockchain/address";

const SOURCE_WORK_TERMINAL = "identity_conflict:source-work-terminal";

interface StoppedActToastOptions {
  account: Address | null | undefined;
  /** Whether the queue sends commitment acts on its own, with no tap to answer for them. */
  autoSends: boolean;
  queue: JobQueueHandle;
  queueToasts: ReturnType<typeof createQueueToasts>;
}

/**
 * Raises the toast for a commitment act the queue gave up on, naming its stage (decision 18). A
 * link stopped because its work went away is no failure of its own, and a take-up says so only
 * while a work waits on it. A new promise says so where the queue was sending it on its own: it
 * stops with nobody watching and is on this phone alone, while a person's own tap already says how
 * it ended (PRD-1478). Only the account that made the promise is told: the queue holds every
 * account's on this phone.
 */
export function useStoppedActToast({
  account,
  autoSends,
  queue,
  queueToasts,
}: StoppedActToastOptions): (job: Job, error: string | undefined) => Promise<void> {
  const { formatMessage } = useIntl();
  return useCallback(
    async (job, error) => {
      if (job.kind === "workLink" && error !== SOURCE_WORK_TERMINAL) queueToasts.linkFailed();
      if (job.kind === "commitment" && autoSends && compareAddresses(job.userAddress, account)) {
        // Try Again's own toast takes this one's place, so one failure never says so twice.
        toastService.error({
          id: "job-queue-flush",
          title: formatMessage({ id: "app.toast.queue.jobFailed.title" }),
          message: formatMessage({ id: "app.toast.queue.jobFailed.promiseMessage" }),
          context: "job queue",
        });
      }
      if (job.kind !== "claim" || !account) return;
      try {
        const works = await queue.getJobs(account, { kind: "work", synced: false });
        if (works.some((work) => isTakeUpOf(job, work))) queueToasts.takeUpFailed();
      } catch (readError) {
        logger.warn("[useStoppedActToast] Could not read the work behind a failed take-up", {
          error: readError,
        });
      }
    },
    [account, autoSends, formatMessage, queue, queueToasts]
  );
}
