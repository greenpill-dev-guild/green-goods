/**
 * usePoolPayouts Hook
 *
 * The garden's kept promises still waiting for their G$ payout, and one act
 * that pays the ones a steward ticks (PRD-1647). A run is prepared from each
 * promise's settlement state on chain, so its review shows what the module
 * will send: a plan's recorded split where one exists, the recognition default
 * before. Payouts go out in calls of a bounded size, one signature each: a
 * passkey's calls are sponsored and smaller, to fit the bundler; a wallet's are
 * larger. Each call is atomic and resumable on chain, so a run that stops part
 * way is finished by paying the rest again, and nothing already sent is sent
 * twice. A run stops when a call fails or its outcome is unknown.
 *
 * @module hooks/admin-ui/pool/usePoolPayouts
 */

import { useCallback, useMemo, useRef, useState } from "react";
import type { Hex } from "viem";
import { logger } from "../../../modules/app/logger";
import { getCommitmentDetail } from "../../../modules/commitment-pooling/data-commitments";
import { readCommitmentSettlementChainState } from "../../../modules/commitment-pooling/data-settlement-chain";
import type { PoolFundingSnapshot } from "../../../modules/commitment-pooling/pool-funding";
import {
  type BulkPayoutCandidate,
  type BulkPayoutEntry,
  type BulkPayoutPlan,
  planBulkPayouts,
  selectBulkPayoutCandidates,
  selectRecognitionEntries,
} from "../../../modules/commitment-pooling/settlement-bulk";
import { fundingBlocker } from "../../../modules/commitment-pooling/settlement-delivery";
import {
  buildCommitmentPayment,
  SETTLEMENT_PAYOUTS_PER_CALL,
  selectPaymentDraw,
  selectPaymentFundingBlock,
  selectPaymentLines,
} from "../../../modules/commitment-pooling/settlement-payments";
import type { SettlementActionBlocker } from "../../../modules/commitment-pooling/settlement-workflow-types";
import type { CommitmentReadModel } from "../../../modules/commitment-pooling/types-core";
import {
  ReceiptWaitLimitError,
  TransactionConfirmationPendingError,
} from "../../../modules/transactions/types";
import type { Address } from "../../../types/domain";
import { mayStillLand } from "../../../utils/errors/tx-error-classifier";
import { useTransactionSender } from "../../blockchain/useTransactionSender";
import {
  useSettlementMutation,
  useSettlementPaymentsSupport,
} from "../../commitment-pooling/useSettlement";

/** `proposed`: a Safe took the call as a proposal, which runs once its signers approve it. */
type PoolPayoutCallStatus =
  | "waiting"
  | "signing"
  | "sent"
  | "proposed"
  | "still-confirming"
  | "failed";

interface PoolPayoutCall {
  commitmentIds: bigint[];
  status: PoolPayoutCallStatus;
  hash?: Hex;
  /** Why the paying Safe held the call before any signature. */
  blocker?: SettlementActionBlocker;
  error?: unknown;
}

interface PoolPayoutRun {
  calls: PoolPayoutCall[];
  /** Every call went out, sent or proposed. */
  done: boolean;
}

export interface PoolPayouts {
  /** The module takes one-call payments and something waits to be paid. */
  available: boolean;
  candidates: BulkPayoutCandidate[];
  /** Payouts per call, so a review can say how many signatures a selection takes. */
  perCall: number;
  sponsored: boolean;
  run: PoolPayoutRun | null;
  isPaying: boolean;
  /** Reads each ticked promise's settlement state and plans the calls; never throws. */
  prepare: (commitmentIds: readonly bigint[]) => Promise<BulkPayoutPlan>;
  pay: (plan: BulkPayoutPlan) => Promise<PoolPayoutRun>;
}

export function usePoolPayouts(input: {
  chainId: number;
  garden: Address;
  commitments: readonly CommitmentReadModel[];
  /** The paying Safe's funding read, as the pool console holds it. */
  funding: {
    snapshot: PoolFundingSnapshot | null;
    isError: boolean;
    refetch: () => Promise<unknown>;
  };
}): PoolPayouts {
  const { chainId, garden, commitments, funding } = input;
  const support = useSettlementPaymentsSupport(chainId);
  const sender = useTransactionSender();
  const sponsored = sender?.authMode === "passkey";
  const perCall = SETTLEMENT_PAYOUTS_PER_CALL[sponsored ? "passkey" : "wallet"];
  const mutation = useSettlementMutation({ chainId });
  // Promises this visit sent or proposed: Celo's index can't show them yet, and a proposal that is
  // never approved returns when the page is read again.
  const [handled, setHandled] = useState<ReadonlySet<string>>(() => new Set());
  const [run, setRun] = useState<PoolPayoutRun | null>(null);
  const latestRun = useRef<PoolPayoutRun | null>(null);

  const candidates = useMemo(
    () =>
      selectBulkPayoutCandidates({
        garden,
        commitments,
        disbursements: funding.snapshot && !funding.isError ? funding.snapshot.disbursements : null,
        payoutPlans: funding.snapshot && !funding.isError ? funding.snapshot.payoutPlans : null,
        sent: handled,
      }),
    [garden, commitments, funding.snapshot, funding.isError, handled]
  );

  /** One promise as a call would pay it now, from the module's own state. */
  const readEntry = useCallback(
    async (candidate: BulkPayoutCandidate): Promise<BulkPayoutEntry> => {
      const detail = await getCommitmentDetail(chainId, candidate.commitmentId);
      const recognitionEntries = selectRecognitionEntries(detail);
      const chain = await readCommitmentSettlementChainState({
        chainId,
        commitmentId: candidate.commitmentId,
        recognitionEntries,
      });
      const kind = chain.kind;
      return {
        candidate,
        payment: buildCommitmentPayment({
          chainId,
          commitmentId: candidate.commitmentId,
          kind,
          recognitionEntries,
        }),
        lines: selectPaymentLines({
          chain,
          kind,
          declaredAmount: chain.plan?.declaredAmount ?? candidate.amount,
          recognitionEntries,
        }),
      };
    },
    [chainId]
  );

  const prepare = useCallback(
    async (commitmentIds: readonly bigint[]): Promise<BulkPayoutPlan> => {
      const chosen = commitmentIds.flatMap((id) => {
        const candidate = candidates.find((entry) => entry.commitmentId === id);
        return candidate ? [candidate] : [];
      });
      const entries = await Promise.all(
        chosen.map((candidate) =>
          readEntry(candidate).catch((error: unknown) => {
            logger.warn("Couldn't read a promise's settlement state for a bulk payout", {
              commitmentId: candidate.commitmentId.toString(),
              error,
            });
            return { candidate, unread: true as const };
          })
        )
      );
      return planBulkPayouts(entries, perCall);
    },
    [candidates, perCall, readEntry]
  );

  const pay = useCallback(
    async (plan: BulkPayoutPlan): Promise<PoolPayoutRun> => {
      const previous = latestRun.current;
      if (
        previous?.calls.some(
          (call) => call.status === "signing" || call.status === "still-confirming"
        )
      ) {
        return previous;
      }
      let current: PoolPayoutRun = {
        calls: plan.calls.map((entries) => ({
          commitmentIds: entries.map((entry) => entry.candidate.commitmentId),
          status: "waiting",
        })),
        done: false,
      };
      // What this run already sent or proposed, quoted fees included: Celo hasn't debited it yet,
      // so the Safe's reads can't show it.
      const drawn: ReturnType<typeof selectPaymentDraw>[] = [];
      const publish = (next: PoolPayoutRun) => {
        current = next;
        latestRun.current = next;
        setRun(next);
      };
      publish(current);
      for (const [index, entries] of plan.calls.entries()) {
        const mark = (patch: Partial<PoolPayoutCall>) =>
          publish({
            ...current,
            calls: current.calls.map((entry, at) =>
              at === index ? { ...entry, ...patch } : entry
            ),
          });
        const commitmentIds = entries.map((entry) => entry.candidate.commitmentId);
        mark({ status: "signing" });
        // The chain and the Safe's limits are read again first: a payment spends the CCIP fee
        // before Celo can refuse it, and the review may be minutes old.
        let fresh: BulkPayoutEntry[];
        let freshFunding: { data?: PoolFundingSnapshot | null; isError: boolean };
        try {
          [fresh, freshFunding] = await Promise.all([
            Promise.all(entries.map((entry) => readEntry(entry.candidate))),
            funding.refetch() as Promise<{ data?: PoolFundingSnapshot | null; isError: boolean }>,
          ]);
        } catch (error) {
          logger.error("Couldn't read the payouts again before a bulk payout call", {
            commitmentIds: commitmentIds.map(String),
            error,
          });
          mark({ status: "failed", error });
          return current;
        }
        const lines = fresh.flatMap((entry) => entry.lines);
        const read = {
          snapshot: freshFunding.data ?? null,
          isError: freshFunding.isError,
          hasStaleBalance: false,
        };
        const block = selectPaymentFundingBlock(read, lines, drawn);
        if (block) {
          logger.warn("The paying Safe held a bulk payout call", {
            block,
            commitmentIds: commitmentIds.map(String),
          });
          mark({ status: "failed", blocker: fundingBlocker(block) });
          return current;
        }
        try {
          const result = await mutation.mutateAsync({
            action: "payCommitments",
            payments: fresh.map((entry) => entry.payment),
          });
          // A Safe-style wallet answers with a proposal: nothing has run yet. Its amounts still
          // count against this run's limits, since approving it will debit them.
          mark({
            status: result.confirmation === "pending" ? "proposed" : "sent",
            hash: result.hash as Hex,
          });
        } catch (error) {
          if (mayStillLand(error)) {
            // This call may still draw from the payer. Leave the rest waiting until the
            // steward checks the original submission instead of starting another bulk run.
            // The card links this hash as a transaction, which a UserOperation's hash is not.
            const hash =
              error instanceof ReceiptWaitLimitError
                ? error.hash
                : error instanceof TransactionConfirmationPendingError &&
                    error.submission?.broadcastReference?.kind !== "user-operation"
                  ? error.submission?.hash
                  : undefined;
            mark({ status: "still-confirming", hash });
          } else {
            mark({ status: "failed", error });
          }
          return current;
        }
        drawn.push(selectPaymentDraw(read, lines));
        setHandled((previous) => {
          const next = new Set(previous);
          for (const id of commitmentIds) next.add(id.toString());
          return next;
        });
      }
      publish({ ...current, done: true });
      return current;
    },
    [funding, mutation, readEntry]
  );

  return {
    available: support === "supported" && candidates.length > 0,
    candidates,
    perCall,
    sponsored,
    run,
    isPaying: run !== null && !run.done && run.calls.some((call) => call.status === "signing"),
    prepare,
    pay,
  };
}
