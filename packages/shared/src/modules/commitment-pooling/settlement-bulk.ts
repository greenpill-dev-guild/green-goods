/**
 * Bulk settlement payouts
 *
 * Which of a garden's kept promises still wait for their G$ payout, so a
 * steward can tick some or all of them, review the recipients and the total,
 * and send them together (PRD-1647). Each `payCommitments` call carries a
 * bounded number of payouts; a call is atomic and resumable, so an
 * interrupted run is finished by paying the rest again, and a payout already
 * sent is never sent twice.
 *
 * Pure: everything derives from the pool's commitments, the paying Safe's
 * indexed transfers and, for a run, each promise's settlement state on chain.
 *
 * @module modules/commitment-pooling/settlement-bulk
 */

import type { Address } from "../../types/domain";
import type { PoolFundingDisbursement, PoolFundingPayoutPlan } from "./pool-funding";
import type { RecognitionEntryInput } from "./settlement";
import { selectSettlementPayoutKind, type SettlementPayoutKind } from "./settlement-eligibility";
import type { CommitmentPaymentInput, PaymentLine } from "./settlement-payments";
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
 * A contributor plan finalized with no payable row has nothing to send and is left out too.
 * Nothing is offered while the paying Safe's transfers are unread: what was sent can't be told.
 */
export function selectBulkPayoutCandidates(input: {
  garden: Address;
  commitments: readonly CommitmentReadModel[];
  /** The paying Safe's indexed transfers; null when unread. */
  disbursements: readonly PoolFundingDisbursement[] | null;
  /** The paying Safe's indexed payout plans. */
  payoutPlans?:
    | readonly Pick<PoolFundingPayoutPlan, "commitmentId" | "finalized" | "rows">[]
    | null;
  /** Commitments this visit already paid, by id. */
  sent?: ReadonlySet<string>;
}): BulkPayoutCandidate[] {
  if (!input.disbursements) return [];
  const garden = input.garden.toLowerCase();
  // A beneficiary plan pays through no contributor row, so only a contributor plan is judged here.
  const nothingPayable = new Set(
    (input.payoutPlans ?? [])
      .filter((plan) => plan.finalized && !plan.rows.some((row) => row.amount > 0n))
      .map((plan) => String(plan.commitmentId))
  );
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
    const kind = selectSettlementPayoutKind(commitment);
    if (
      commitment.onchainState !== "FULFILLED" ||
      commitment.considerationRail !== "CELO_SETTLEMENT" ||
      commitment.payerGarden?.toLowerCase() !== garden ||
      amount <= 0n ||
      touched.has(id) ||
      input.sent?.has(id) ||
      (kind === "CONTRIBUTOR_CONSIDERATION" && nothingPayable.has(id))
    ) {
      return [];
    }
    return [
      {
        commitmentId: commitment.commitmentId,
        metadataCID: commitment.metadataCID ?? null,
        kind,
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

/** One ticked promise as a run would pay it, from its settlement state on chain. */
export interface BulkPayoutEntry {
  candidate: BulkPayoutCandidate;
  payment: CommitmentPaymentInput;
  /** What paying it sends now: the plan's recorded rows, or the default split before a plan. */
  lines: PaymentLine[];
}

/** Why a ticked promise is left out of a run, to be paid from its own page or not at all. */
type BulkPayoutSkipReason = "too-many-payouts" | "nothing-to-pay" | "unread";

export interface BulkPayoutPlan {
  /** The calls in order, one signature each; a promise is never split across calls. */
  calls: BulkPayoutEntry[][];
  skipped: { candidate: BulkPayoutCandidate; reason: BulkPayoutSkipReason; payouts: number }[];
}

/**
 * The calls a run makes, filled in order up to `payoutsPerCall` payouts each. A promise with more
 * payouts than one call carries goes step by step from its own page; one with nothing left to send
 * (a finalized plan with no payable row, or every payout already sent) is left out, as is one whose
 * state couldn't be read.
 */
export function planBulkPayouts(
  entries: readonly (BulkPayoutEntry | { candidate: BulkPayoutCandidate; unread: true })[],
  payoutsPerCall: number
): BulkPayoutPlan {
  const limit = Math.max(1, Math.floor(payoutsPerCall));
  const plan: BulkPayoutPlan = { calls: [], skipped: [] };
  let call: BulkPayoutEntry[] = [];
  let payouts = 0;
  for (const entry of entries) {
    if ("unread" in entry) {
      plan.skipped.push({ candidate: entry.candidate, reason: "unread", payouts: 0 });
      continue;
    }
    const count = entry.lines.length;
    if (count === 0 || count > limit) {
      plan.skipped.push({
        candidate: entry.candidate,
        reason: count === 0 ? "nothing-to-pay" : "too-many-payouts",
        payouts: count,
      });
      continue;
    }
    if (payouts + count > limit) {
      plan.calls.push(call);
      call = [];
      payouts = 0;
    }
    call.push(entry);
    payouts += count;
  }
  if (call.length > 0) plan.calls.push(call);
  return plan;
}
