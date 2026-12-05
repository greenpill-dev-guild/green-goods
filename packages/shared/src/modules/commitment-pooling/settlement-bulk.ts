/**
 * Bulk settlement payouts
 *
 * Which of a garden's kept promises still wait for their G$ payout, so a
 * steward can tick some or all of them, review the recipients and the total,
 * and send them together (PRD-1647). Each `payCommitments` call carries a
 * bounded number of promises; a call is atomic and resumable, so an
 * interrupted run is finished by paying the rest again, and a payout already
 * sent is never sent twice.
 *
 * Pure: everything derives from the pool's commitments and the paying Safe's
 * indexed transfers.
 *
 * @module modules/commitment-pooling/settlement-bulk
 */

import type { Address } from "../../types/domain";
import type { PoolFundingDisbursement } from "./pool-funding";
import type { RecognitionEntryInput } from "./settlement";
import { selectSettlementPayoutKind, type SettlementPayoutKind } from "./settlement-eligibility";
import type { CommitmentReadModel } from "./types-core";
import type { CommitmentDetail } from "./types-relations";

export interface BulkPayoutCandidate {
  commitmentId: bigint;
  metadataCID: string | null;
  kind: SettlementPayoutKind;
  amount: bigint;
}

/**
 * The garden's kept, G$-priced promises it pays itself and hasn't sent yet. A promise with any
 * transfer past the queue (sent, paid, failed or canceled) is left to its own page, where its
 * state and recovery are; one the index hasn't caught up on is held back by `sent` until it has.
 * Nothing is offered while the paying Safe's transfers are unread: what was sent can't be told.
 */
export function selectBulkPayoutCandidates(input: {
  garden: Address;
  commitments: readonly CommitmentReadModel[];
  /** The paying Safe's indexed transfers; null when unread. */
  disbursements: readonly PoolFundingDisbursement[] | null;
  /** Commitments this visit already paid, by id. */
  sent?: ReadonlySet<string>;
}): BulkPayoutCandidate[] {
  if (!input.disbursements) return [];
  const garden = input.garden.toLowerCase();
  const touched = new Set(
    input.disbursements
      .filter(
        (row) =>
          row.commitmentId !== null &&
          (row.state !== "QUEUED" || (row.batchId !== null && row.batchId !== undefined))
      )
      .map((row) => String(row.commitmentId))
  );
  return input.commitments.flatMap((commitment) => {
    const id = commitment.commitmentId.toString();
    const amount = commitment.considerationAmount ?? 0n;
    if (
      commitment.onchainState !== "FULFILLED" ||
      commitment.considerationRail !== "CELO_SETTLEMENT" ||
      commitment.payerGarden?.toLowerCase() !== garden ||
      amount <= 0n ||
      touched.has(id) ||
      input.sent?.has(id)
    ) {
      return [];
    }
    return [
      {
        commitmentId: commitment.commitmentId,
        metadataCID: commitment.metadataCID ?? null,
        kind: selectSettlementPayoutKind(commitment),
        amount,
      },
    ];
  });
}

/**
 * The active roster with its indexed recognition weights, in ascending contributor order: the
 * order the module persists and validates.
 */
export function selectRecognitionEntries(
  detail: Pick<CommitmentDetail, "contributors"> | null
): RecognitionEntryInput[] {
  return (detail?.contributors ?? [])
    .filter((row) => row.active && row.recognitionWeightBps !== null)
    .map((row) => ({
      contributor: row.contributor.toLowerCase() as Address,
      recognitionWeightBps: row.recognitionWeightBps as number,
    }))
    .sort((left, right) => (left.contributor < right.contributor ? -1 : 1));
}

/** Split `items` into calls of at most `size`, in order. */
export function chunkPayments<T>(items: readonly T[], size: number): T[][] {
  const step = Math.max(1, Math.floor(size));
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += step) {
    chunks.push(items.slice(index, index + step));
  }
  return chunks;
}
