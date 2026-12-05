/**
 * usePoolPayouts Hook
 *
 * The garden's kept promises still waiting for their G$ payout, and one act
 * that pays the ones a steward ticks (PRD-1647). Promises go out in calls of a
 * bounded size, one signature each: a passkey's calls are sponsored and smaller,
 * to fit the bundler; a wallet's are larger. Each call is atomic and resumable
 * on chain, so a run that stops part way is finished by paying the rest again,
 * and nothing already sent is sent twice. A run stops at its first failed call
 * and says which promises went out.
 *
 * @module hooks/admin-ui/pool/usePoolPayouts
 */

import { useCallback, useMemo, useState } from "react";
import type { Hex } from "viem";
import { getCommitmentDetail } from "../../../modules/commitment-pooling/data-commitments";
import {
  type PoolFundingSnapshot,
  selectPaymentTransferBlock,
} from "../../../modules/commitment-pooling/pool-funding";
import {
  type BulkPayoutCandidate,
  chunkPayments,
  selectBulkPayoutCandidates,
  selectRecognitionEntries,
} from "../../../modules/commitment-pooling/settlement-bulk";
import {
  buildCommitmentPayment,
  SETTLEMENT_PAYMENTS_PER_CALL,
  selectPaymentLines,
} from "../../../modules/commitment-pooling/settlement-payments";
import type { CommitmentReadModel } from "../../../modules/commitment-pooling/types-core";
import type { Address } from "../../../types/domain";
import { useTransactionSender } from "../../blockchain/useTransactionSender";
import {
  useSettlementMutation,
  useSettlementPaymentsSupport,
} from "../../commitment-pooling/useSettlement";

export type PoolPayoutCallStatus = "waiting" | "signing" | "sent" | "failed";

export interface PoolPayoutCall {
  commitmentIds: bigint[];
  status: PoolPayoutCallStatus;
  hash?: Hex;
  error?: unknown;
}

export interface PoolPayoutRun {
  calls: PoolPayoutCall[];
  /** Every call went out. */
  done: boolean;
}

export interface PoolPayouts {
  /** The module takes one-call payments and something waits to be paid. */
  available: boolean;
  candidates: BulkPayoutCandidate[];
  /** Promises per call, so a review can say how many signatures a selection takes. */
  perCall: number;
  sponsored: boolean;
  run: PoolPayoutRun | null;
  isPaying: boolean;
  pay: (commitmentIds: readonly bigint[]) => Promise<PoolPayoutRun>;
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
  const perCall = SETTLEMENT_PAYMENTS_PER_CALL[sponsored ? "passkey" : "wallet"];
  const mutation = useSettlementMutation({ chainId });
  const [sent, setSent] = useState<ReadonlySet<string>>(() => new Set());
  const [run, setRun] = useState<PoolPayoutRun | null>(null);

  const candidates = useMemo(
    () =>
      selectBulkPayoutCandidates({
        garden,
        commitments,
        disbursements: funding.snapshot && !funding.isError ? funding.snapshot.disbursements : null,
        sent,
      }),
    [garden, commitments, funding.snapshot, funding.isError, sent]
  );

  const pay = useCallback(
    async (commitmentIds: readonly bigint[]): Promise<PoolPayoutRun> => {
      const chosen = commitmentIds.flatMap((id) => {
        const candidate = candidates.find((entry) => entry.commitmentId === id);
        return candidate ? [candidate] : [];
      });
      const calls: PoolPayoutCall[] = chunkPayments(chosen, perCall).map((chunk) => ({
        commitmentIds: chunk.map((entry) => entry.commitmentId),
        status: "waiting",
      }));
      let current: PoolPayoutRun = { calls, done: false };
      // What this run already sent: Celo hasn't debited it yet, so the Safe's reads can't show it.
      const sentAmounts: bigint[] = [];
      const publish = (next: PoolPayoutRun) => {
        current = next;
        setRun(next);
      };
      publish(current);
      for (const [index, call] of calls.entries()) {
        const mark = (patch: Partial<PoolPayoutCall>) =>
          publish({
            ...current,
            calls: current.calls.map((entry, at) =>
              at === index ? { ...entry, ...patch } : entry
            ),
          });
        mark({ status: "signing" });
        try {
          const chunk = chosen.filter((entry) => call.commitmentIds.includes(entry.commitmentId));
          const details = await Promise.all(
            chunk.map((entry) => getCommitmentDetail(chainId, entry.commitmentId))
          );
          const payments = chunk.map((entry, at) =>
            buildCommitmentPayment({
              chainId,
              commitmentId: entry.commitmentId,
              kind: entry.kind,
              recognitionEntries: selectRecognitionEntries(details[at] ?? null),
            })
          );
          // The Safe's limits are read again first: a payment spends the CCIP fee before Celo can
          // refuse it. Earlier calls in this run count against them too, since Celo has not
          // debited them yet.
          const fresh = (await funding.refetch()) as {
            data?: PoolFundingSnapshot | null;
            isError: boolean;
          };
          const amounts = chunk.flatMap((entry, at) =>
            selectPaymentLines({
              chain: null,
              kind: entry.kind,
              declaredAmount: entry.amount,
              recognitionEntries: payments[at]?.recognitionEntries ?? [],
            }).map((line) => line.amount)
          );
          const block = selectPaymentTransferBlock(
            { snapshot: fresh.data ?? null, isError: fresh.isError, hasStaleBalance: false },
            [...sentAmounts, ...amounts]
          );
          if (block) throw new Error(`The paying Safe can't send these payouts: ${block}`);
          const result = await mutation.mutateAsync({ action: "payCommitments", payments });
          mark({ status: "sent", hash: result.hash as Hex });
          sentAmounts.push(...amounts);
          setSent((previous) => {
            const next = new Set(previous);
            for (const id of call.commitmentIds) next.add(id.toString());
            return next;
          });
        } catch (error) {
          // Nothing after this call goes out; the promises it carried are still waiting.
          mark({ status: "failed", error });
          return current;
        }
      }
      publish({ ...current, done: true });
      return current;
    },
    [candidates, chainId, funding, mutation, perCall]
  );

  return {
    available: support === "supported" && candidates.length > 0,
    candidates,
    perCall,
    sponsored,
    run,
    isPaying: run !== null && !run.done && run.calls.some((call) => call.status === "signing"),
    pay,
  };
}
