/**
 * useReviewConfirmQueueController Hook
 *
 * Review's Confirm stage (W13, uiux-spec §6.9) as rows and acts: the
 * ordinary rows (what the reader's gardens must confirm), the own rows (what
 * waits on the reader's own confirmation in those gardens' pools) and the
 * fallback rows (what only a steward's reasoned step-in can still confirm),
 * each with its title, its garden and its eligibility, plus the disputed rows
 * of the reader's own pools, which carry Resolve rather than a confirmation.
 * Confirm on an ordinary or own row enqueues the same confirmation, sent from
 * the reader's account, and several such rows can go together in as few
 * signatures as the sender allows (`confirm-send`); Not yet raises a reasoned
 * dispute. A fallback row's
 * confirmation lives in the commitment dialog, which names the garden whose
 * authority it uses.
 *
 * Each row states the garden that owns its pool beside the garden whose
 * authority confirms. They are different questions: a garden confirms as a
 * party wherever its commitment lives, while a dispute is admitted only from
 * the pool garden's own steward, so `canDispute` answers that separately.
 *
 * The rows hold steady for the visit (PRD-1045): a row confirmed here turns
 * into its outcome in place and stays until the steward leaves the stage, and
 * a copy from a group is its own row, named by the size of its group.
 *
 * @module hooks/hub-ui/pool/useReviewConfirmQueueController
 */

import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { STALE_TIME_MEDIUM } from "../../../config/query-keys/constants";
import { commitmentPoolingKeys } from "../../../config/query-keys/commitment-pooling";
import {
  type ConfirmDecision,
  type ConfirmQueueProjectionRow,
  type ConfirmVisitEntry,
  confirmRowKey,
  confirmRowState,
  confirmsTogether,
  matchesConfirmSearch,
  reconcileConfirmVisit,
  selectConfirmQueueRows,
} from "../../../modules/commitment-pooling/confirm-queue";
import {
  bundleWentWrong,
  CONFIRMATION_BUNDLE_SIZE,
  type ConfirmationProgress,
  confirmationSignatures,
} from "../../../modules/commitment-pooling/confirm-progress";
import {
  confirmationSendMode,
  sendConfirmations,
} from "../../../modules/commitment-pooling/confirm-send";
import type { CreationSendMode } from "../../../modules/commitment-pooling/creation-send";
import { getCommitments } from "../../../modules/commitment-pooling/data";
import { groupCommitmentsForDisplay } from "../../../modules/commitment-pooling/display-groups";
import { jobQueue } from "../../../modules/job-queue/default-instance";
import { useOnlineStatus } from "../../app/useOnlineStatus";
import { useTransactionSender } from "../../blockchain/useTransactionSender";
import { useCommitmentJobs } from "../../commitment-pooling/useCommitmentJobs";
import {
  type CommitmentMetadataMap,
  useCommitmentMetadata,
} from "../../commitment-pooling/useCommitmentMetadata";
import { useCommitmentMutation } from "../../commitment-pooling/useCommitmentMutations";
import type { CommitmentsToConfirm } from "../../commitment-pooling/useCommitmentsToConfirm";
import { useAsyncEffect } from "../../utils/useAsyncEffect";
import type { ConfirmQueueRow, ReviewConfirmQueueController } from "./controller.types";

/**
 * The row's outcome for one promise's confirmation, as a single Confirm Kept reads its reports:
 * one left queued after it went out is still confirming, or waits for a Safe's signers. One that
 * didn't go has none, so its row stays waiting.
 */
function decisionOf(progress: ConfirmationProgress | undefined): ConfirmDecision["kind"] | null {
  if (progress?.status === "confirmed") return "confirmed";
  if (progress?.status !== "later") return null;
  if (progress.awaiting === "safe-signers") return "safe-signers";
  return progress.txHash || progress.wentOut ? "still-confirming" : "queued";
}

/**
 * How many published promises each grouped row's group holds, read from its
 * pool's copies. Only pools with a grouped row are read; the rest cost nothing.
 */
function useConfirmGroupSizes(
  chainId: number,
  rows: readonly ConfirmQueueProjectionRow[],
  byCID: CommitmentMetadataMap["byCID"]
): ReadonlyMap<string, number> {
  const poolIds = useMemo(() => {
    const ids = new Set<bigint>();
    for (const row of rows) {
      const cid = row.commitment.metadataCID?.trim();
      if (cid && byCID.get(cid)?.displayGroup && typeof row.commitment.poolId === "bigint") {
        ids.add(row.commitment.poolId);
      }
    }
    return [...ids].sort((left, right) => (left < right ? -1 : 1));
  }, [rows, byCID]);
  const pools = useQueries({
    queries: poolIds.map((poolId) => ({
      queryKey: commitmentPoolingKeys.commitments(chainId, { chainId, poolId }),
      queryFn: () => getCommitments({ chainId, poolId }),
      staleTime: STALE_TIME_MEDIUM,
    })),
  });
  const copies = useMemo(() => pools.flatMap((pool) => pool.data ?? []), [pools]);
  const { byCID: copiesByCID } = useCommitmentMetadata(copies);
  return useMemo(() => {
    const sizes = new Map<string, number>();
    for (const entry of groupCommitmentsForDisplay({
      commitments: copies,
      metadataByCID: copiesByCID,
    })) {
      if (entry.kind !== "group") continue;
      for (const copy of entry.children) sizes.set(copy.id, entry.counts.published);
    }
    return sizes;
  }, [copies, copiesByCID]);
}

export function useReviewConfirmQueueController(input: {
  garden?: string;
  chainId: number;
  toConfirm: CommitmentsToConfirm;
  /** Review's search term, already normalized. */
  search: string;
}): ReviewConfirmQueueController {
  const { chainId, toConfirm, search } = input;
  const isOnline = useOnlineStatus();
  const jobs = useCommitmentJobs({ chainId, execution: "foreground" });
  const mutation = useCommitmentMutation({ chainId });
  const sender = useTransactionSender();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<CreationSendMode | null>(null);
  // A bundle refused, or past a passkey's ceilings, confirmed nothing: from then on this visit
  // asks once per promise, so one the chain refuses no longer holds back the rest.
  const [oneByOne, setOneByOne] = useState(false);
  const [severalProgress, setSeveralProgress] = useState<{ step: number; total: number } | null>(
    null
  );

  useAsyncEffect(
    async ({ isMounted }) => {
      const next = await confirmationSendMode(sender, chainId);
      if (isMounted()) setMode(next);
    },
    [sender, chainId]
  );

  const commitments = useMemo(
    () => [
      ...toConfirm.groups.flatMap((group) => group.rows.map((row) => row.commitment)),
      ...(toConfirm.own ?? []).map((row) => row.commitment),
      ...toConfirm.fallback.map((row) => row.commitment),
      ...(toConfirm.disputed ?? []).map((row) => row.commitment),
    ],
    [toConfirm.groups, toConfirm.own, toConfirm.fallback, toConfirm.disputed]
  );
  const metadata = useCommitmentMetadata(commitments);
  const live = useMemo(
    () => selectConfirmQueueRows({ toConfirm, byCID: metadata.byCID, search: "" }),
    [toConfirm, metadata.byCID]
  );
  const groupSizes = useConfirmGroupSizes(chainId, live, metadata.byCID);

  // Only a settled read moves the visit: rows keep their place, and new ones
  // join the end. Taken while rendering, so a row never flashes in late. A
  // failed read moves nothing for good: states are read from the queue anew.
  const [visit, setVisit] = useState<{
    garden?: string;
    read: string;
    entries: ConfirmVisitEntry<ConfirmQueueProjectionRow>[];
  }>({ garden: input.garden, read: "", entries: [] });
  const read = live.map(confirmRowKey).join("|");
  if (visit.garden !== input.garden) {
    setVisit({ garden: input.garden, read: "", entries: [] });
  } else if (!toConfirm.isLoading && visit.read !== read) {
    setVisit({ garden: input.garden, read, entries: reconcileConfirmVisit(visit.entries, live) });
  }
  const [decisions, setDecisions] = useState<Record<string, ConfirmDecision>>({});

  const rows = useMemo<ConfirmQueueRow[]>(() => {
    const byKey = new Map(live.map((row) => [confirmRowKey(row), row]));
    const liveKeys = new Set(byKey.keys());
    return visit.entries
      .map(({ key, row: seen }) => {
        const row = byKey.get(key) ?? seen;
        return {
          ...row,
          state: confirmRowState(key, { live: liveKeys, decisions }),
          groupSize: groupSizes.get(row.commitment.id) ?? null,
        };
      })
      .filter((row) => matchesConfirmSearch(row, search));
  }, [visit.entries, live, decisions, groupSizes, search]);

  const acts = useMemo(
    () => ({
      confirm: async (row: ConfirmQueueRow) => {
        let kind: ConfirmDecision["kind"] = "queued";
        let wentOut = false;
        const jobId = await jobs.enqueue({
          act: "confirm",
          commitmentId: row.commitment.commitmentId,
          gardenAddress: row.garden,
          // The reader's own confirmation is authorized by their account, not by a
          // hat in this garden, so a role lost before the queue sends it must not
          // hold it (CreditLib.isOrdinaryConfirmer).
          ...(row.eligibility === "OWN" ? { membershipNotRequired: true } : {}),
          // Read as the Hub's act line reads the same reports (`actPhaseReducer`): the queue's
          // later "queued" does not make a send that went out, or a Safe's proposal, one waiting
          // here to be sent.
          report: (event) => {
            if (event.stage === "landed") kind = "confirmed";
            else if (event.stage === "safe-signers") kind = "safe-signers";
            else if (event.stage === "confirming") wentOut = true;
          },
        });
        if (kind === "queued" && wentOut) kind = "still-confirming";
        const decision: ConfirmDecision = { kind, at: Date.now() };
        setDecisions((current) => ({ ...current, [confirmRowKey(row)]: decision }));
        return jobId;
      },
      confirmMany: async (picked: readonly ConfirmQueueRow[]) => {
        const owner = jobs.viewer;
        if (!owner) throw new Error("Sign in before confirming");
        const together = picked.filter(confirmsTogether);
        if (together.length === 0) return [];
        const promises = new Set(together.map((row) => row.commitment.commitmentId)).size;
        const bundling = mode === "bundle" && !oneByOne;
        const total = confirmationSignatures(promises, mode, oneByOne);
        // Each row takes its outcome as its promise lands, not once the last one has.
        const settledIds = new Set<bigint>();
        const settle = (entry: ConfirmationProgress, at: number) => {
          const kind = decisionOf(entry);
          if (!kind || settledIds.has(entry.commitmentId)) return;
          settledIds.add(entry.commitmentId);
          // A promise listed under two gardens went once; both its rows take the outcome.
          const settled: Record<string, ConfirmDecision> = {};
          for (const row of together) {
            if (row.commitment.commitmentId === entry.commitmentId) {
              settled[confirmRowKey(row)] = { kind, at };
            }
          }
          setDecisions((current) => ({ ...current, ...settled }));
        };
        let prepared = 0;
        setSeveralProgress({ step: 1, total });
        try {
          const progress = await sendConfirmations({
            commitments: together.map((row) => ({
              commitmentId: row.commitment.commitmentId,
              gardenAddress: row.garden,
              // As a single confirmation: the reader's own is authorized by their account.
              ...(row.eligibility === "OWN" ? { membershipNotRequired: true } : {}),
            })),
            queue: jobQueue,
            sender,
            owner,
            chainId,
            oneByOne,
            onRow: (entry) => {
              if (entry.status === "confirmed") settle(entry, Date.now());
              if (entry.status !== "preparing") return;
              // A bundle's promises start together, so its signature counts once.
              prepared += 1;
              const step = bundling ? Math.ceil(prepared / CONFIRMATION_BUNDLE_SIZE) : prepared;
              setSeveralProgress({ step: Math.min(Math.max(step, 1), total), total });
            },
          });
          const at = Date.now();
          for (const entry of progress) settle(entry, at);
          if (bundleWentWrong(progress)) setOneByOne(true);
          return progress;
        } finally {
          setSeveralProgress(null);
          await queryClient.invalidateQueries({ queryKey: commitmentPoolingKeys.all(chainId) });
        }
      },
      notYet: (row: ConfirmQueueRow, reason: string) =>
        mutation.mutateAsync({
          action: "raiseDispute",
          commitmentId: row.commitment.commitmentId,
          reason,
          gardenAddress: row.garden,
        }),
    }),
    [jobs, mutation, sender, chainId, mode, oneByOne, queryClient]
  );

  return {
    rows,
    isOnline,
    isLoading: toConfirm.isLoading || metadata.isLoading,
    isError: toConfirm.isError,
    isConfirming: jobs.isPending,
    isConfirmingSeveral: severalProgress !== null,
    severalProgress,
    isDisputing: mutation.isPending,
    canConfirmTogether: confirmsTogether,
    signaturesFor: (count: number) => confirmationSignatures(count, mode, oneByOne),
    bundleWentWrong,
    acts,
  };
}
