import { useCallback, useMemo, useState } from "react";
import type { CommitmentReadModel } from "../../../modules/commitment-pooling/types";
import { jobQueue } from "../../../modules/job-queue/default-instance";
import { actPhaseFor, type TxActPhase } from "../../../modules/transactions/act-phase";
import type { Address } from "../../../types/domain";
import type { createMutationErrorHandler } from "../../../utils/errors/mutation-error-handler";
import { useTransactionSender } from "../../blockchain/useTransactionSender";
import { useTxActPhase } from "../../blockchain/useTxActPhase";
import {
  retryQueuedCommitmentJob,
  toActPhaseReport,
} from "../../commitment-pooling/useCommitmentJobs";
import type {
  CommitmentQueueState,
  PendingCommitmentCreation,
} from "../../commitment-pooling/useCommitmentQueueState";

/** Queued creations the steward sends explicitly, through their handoff to the indexed list. */
export function usePoolQueuedCreations(input: {
  chainId: number;
  garden: Address;
  poolId?: bigint;
  viewer?: Address;
  queue: Pick<CommitmentQueueState, "pendingCreates" | "refresh">;
  commitments: readonly Pick<CommitmentReadModel, "commitmentId">[];
  reportError: ReturnType<typeof createMutationErrorHandler>;
}) {
  const { chainId, garden, poolId, viewer, queue, commitments, reportError } = input;
  const { pendingCreates, refresh } = queue;
  const sender = useTransactionSender();
  const { phase: sendPhase, trackReported } = useTxActPhase();
  const queuedInPool = useMemo(
    () =>
      poolId === undefined
        ? []
        : pendingCreates.filter(
            (row) => row.chainId === chainId && row.poolId === poolId.toString()
          ),
    [pendingCreates, poolId, chainId]
  );
  // The queue drops the job as soon as the chain confirms. Keep its display row
  // until the indexer can replace it with the promise itself.
  const [handoffs, setHandoffs] = useState<
    { row: PendingCommitmentCreation; owner: Address; commitmentId?: bigint }[]
  >([]);
  const handoffsInPool = handoffs.filter(
    ({ row, owner }) =>
      owner === viewer && row.chainId === chainId && row.poolId === poolId?.toString()
  );
  const indexedIds = new Set(commitments.map(({ commitmentId }) => commitmentId));
  const displayedRows = new Map(queuedInPool.map((row) => [row.jobId, row]));
  const settledJobIds = new Set<string>();
  for (const { row, commitmentId } of handoffsInPool) {
    if (commitmentId !== undefined) settledJobIds.add(row.jobId);
    if (commitmentId !== undefined && indexedIds.has(commitmentId)) displayedRows.delete(row.jobId);
    else if (!displayedRows.has(row.jobId)) displayedRows.set(row.jobId, row);
  }

  // Nothing else in the Hub sends these jobs. Re-read either way: a failed retry
  // changes what the queued row says.
  const retry = useCallback(
    async (jobId: string) => {
      const row = queuedInPool.find((candidate) => candidate.jobId === jobId);
      if (row && viewer) setHandoffs((current) => [...current, { row, owner: viewer }]);
      let commitmentId: bigint | undefined;
      try {
        commitmentId = await trackReported(jobId, (report) =>
          retryQueuedCommitmentJob(jobId, sender, toActPhaseReport(report))
        );
      } catch (error) {
        reportError(error, { gardenAddress: garden, metadata: { act: "retryQueued" } });
      } finally {
        if (row && viewer) {
          setHandoffs((current) => {
            const others = current.filter((handoff) => handoff.row.jobId !== jobId);
            return commitmentId === undefined
              ? others
              : [...others, { row, owner: viewer, commitmentId }];
          });
        }
        refresh();
      }
    },
    [queuedInPool, viewer, trackReported, sender, reportError, garden, refresh]
  );

  // The queue refuses to discard a job whose send may already be on chain.
  const discard = useCallback(
    async (jobId: string) => {
      try {
        const discarded = await jobQueue.discardJob(jobId);
        if (!discarded) throw new Error("This one may already have been sent, so it was kept.");
      } catch (error) {
        reportError(error, { gardenAddress: garden, metadata: { act: "discardQueued" } });
      } finally {
        refresh();
      }
    },
    [reportError, garden, refresh]
  );

  return {
    pendingRows: queuedInPool.filter(({ jobId }) => !settledJobIds.has(jobId)),
    rows: [...displayedRows.values()],
    retry,
    discard,
    phaseFor: (jobId: string): TxActPhase =>
      settledJobIds.has(jobId)
        ? { status: "confirmed", key: jobId, hash: null }
        : actPhaseFor(sendPhase, jobId),
  };
}
