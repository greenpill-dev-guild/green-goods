/**
 * useCommitmentSettlementController Hook
 *
 * The G$ payout for one fulfilled, priced commitment. Once the deployed
 * module takes it, the payout is one call (`payCommitments`): it creates the
 * plan, finalizes it, prepares every payout and dispatches them (PRD-1647).
 * Before then it runs the module's own sequence: create the payout plan,
 * finalize it, prepare the child disbursement, dispatch it. Either way the
 * controller reads the chain before and after every send, so a steward who
 * refreshes mid-way resumes from what the module holds, and a plan or a send
 * the module already recorded is never made twice.
 *
 * Authority follows the contract: the payer garden's stewards and owners run
 * the plan (PlanLib `_requireSteward`); the executor garden's stewards and
 * the exact dispatcher move disbursements (LifecycleLib). Module ownership
 * alone never grants dispatch, retry, requeue, or cancellation here.
 *
 * @module hooks/admin-ui/pool/useCommitmentSettlementController
 */

import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import type {
  CommitmentSettlementActs,
  CommitmentSettlementController,
  SettlementActKind,
  SettlementActStatus,
} from "./controller.types";

import { STALE_TIME_MEDIUM } from "../../../config/query-keys/constants";
import { commitmentPoolingKeys } from "../../../config/query-keys/commitment-pooling";
import {
  readCommitmentSettlementChainState,
  readSettlementBatchMembers,
} from "../../../modules/commitment-pooling/data-settlement-chain";
import {
  selectBatchTransferBlock,
  selectQueuedTransferBlock,
} from "../../../modules/commitment-pooling/pool-funding";
import { pinCommitmentReason } from "../../../modules/commitment-pooling/reasons";
import { hashRecognitionSnapshot } from "../../../modules/commitment-pooling/settlement";
import { selectRecognitionEntries } from "../../../modules/commitment-pooling/settlement-bulk";
import {
  buildCommitmentPayment,
  readSettlementMessageTxs,
  SETTLEMENT_PAYOUTS_PER_CALL,
  selectPaymentFundingBlock,
  selectPaymentLines,
} from "../../../modules/commitment-pooling/settlement-payments";
import {
  selectSettlementEligibility,
  selectSettlementWorkflow,
  type SettlementCeloExecution,
  type SettlementChainDisbursement,
  settlementProgressKey,
} from "../../../modules/commitment-pooling/settlement-workflow";
import { isPoolSteward } from "../../../modules/commitment-pooling/steward-selectors";
import type {
  CommitmentReadModel,
  HexString,
} from "../../../modules/commitment-pooling/types-core";
import type { CommitmentDetail } from "../../../modules/commitment-pooling/types-relations";
import type { Address } from "../../../types/domain";
import { isZeroAddress } from "../../../utils/blockchain/address";
import { mayStillLand } from "../../../utils/errors/tx-error-classifier";
import { useOnlineStatus } from "../../app/useOnlineStatus";
import { usePrimaryAddress } from "../../auth/usePrimaryAddress";
import { useTransactionSender } from "../../blockchain/useTransactionSender";
import { useCommitmentPoolingAvailability } from "../../commitment-pooling/useCommitmentPoolingAvailability";
import { usePoolFunding } from "../../commitment-pooling/usePoolFunding";
import { useProtocolPool } from "../../commitment-pooling/useProtocolPool";
import {
  type SettlementMutationInput,
  useSettlementMutation,
  useSettlementOperationsCapabilities,
  useSettlementPaymentFee,
  useSettlementPaymentsSupport,
} from "../../commitment-pooling/useSettlement";
import { useGardenRoles } from "../../roles/useGardenRoles";

const ZERO_HASH = `0x${"0".repeat(64)}` as HexString;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as Address;

export function useCommitmentSettlementController(input: {
  chainId: number;
  commitment: CommitmentReadModel | null;
  detail: CommitmentDetail | null;
}): CommitmentSettlementController {
  const { chainId, commitment, detail } = input;
  const commitmentId = commitment?.commitmentId ?? 0n;
  const viewer = usePrimaryAddress() ?? undefined;
  const isOnline = useOnlineStatus();
  const availability = useCommitmentPoolingAvailability({ chainId });
  const eligibility = selectSettlementEligibility({ commitment, availability });
  const payerGarden =
    commitment?.payerGarden && !isZeroAddress(commitment.payerGarden)
      ? commitment.payerGarden
      : null;

  const recognitionEntries = useMemo(() => selectRecognitionEntries(detail), [detail]);
  const chainQuery = useQuery({
    queryKey: commitmentPoolingKeys.settlementChain(chainId, commitmentId),
    queryFn: () =>
      readCommitmentSettlementChainState({ chainId, commitmentId, recognitionEntries }),
    enabled: eligibility.eligible && commitmentId !== 0n,
    staleTime: STALE_TIME_MEDIUM,
  });
  const chain = chainQuery.data ?? null;

  const payerRoles = useGardenRoles(payerGarden, viewer, chainId);
  const protocolPool = useProtocolPool({ chainId });
  const capabilities = useSettlementOperationsCapabilities({
    chainId,
    account: viewer,
    protocolGarden: protocolPool.rootGarden,
    executorGarden: payerGarden,
    isProtocolTeam: false,
  });
  const fundingQuery = usePoolFunding(
    { chainId, garden: payerGarden ?? ZERO_ADDRESS },
    { enabled: eligibility.eligible && payerGarden !== null }
  );
  const mutation = useSettlementMutation({ chainId });
  const support = useSettlementPaymentsSupport(chainId);
  const sender = useTransactionSender();
  const payoutsPerCall =
    SETTLEMENT_PAYOUTS_PER_CALL[sender?.authMode === "passkey" ? "passkey" : "wallet"];
  const messageIds = useMemo(
    () =>
      (chain?.disbursements ?? []).flatMap((row) =>
        row.commandMessageId ? [row.commandMessageId] : []
      ),
    [chain]
  );
  const messageTxQuery = useQuery({
    queryKey: commitmentPoolingKeys.settlementMessageTxs(chainId, messageIds.join(",")),
    queryFn: () => readSettlementMessageTxs(chainId, messageIds),
    enabled: messageIds.length > 0,
    staleTime: STALE_TIME_MEDIUM,
  });
  const [lastAct, setLastAct] = useState<SettlementActStatus | null>(null);
  // Where the chain stood when a Safe took a step as a proposal. The step stays
  // closed while the chain still reads the same, so it can't be proposed twice.
  // This lasts as long as the panel: reopening it is how a rejected proposal is sent again.
  const [proposedAt, setProposedAt] = useState<string | null>(null);
  const proposalPending =
    proposedAt !== null && chain !== null && settlementProgressKey(chain) === proposedAt;
  // From the first tap: a dispatch reads the Safe again before the wallet is asked.
  const isActing = mutation.isPending || lastAct?.phase === "signing";

  const refetch = useCallback(
    () => Promise.all([chainQuery.refetch(), fundingQuery.refetch()]),
    [chainQuery, fundingQuery]
  );

  const run = useCallback(
    async (
      kind: SettlementActKind,
      call: SettlementMutationInput,
      /** The disbursement this sends, when the send can spend the CCIP fee. */
      sends?: bigint
    ): Promise<HexString> => {
      setLastAct({ kind, phase: "signing" });
      let before = chainQuery.data ? settlementProgressKey(chainQuery.data) : null;
      try {
        if (sends !== undefined) {
          // Both of the panel's reads can be 30 seconds old, and the funding index can lag the
          // chain. The send reads both again: the transfer's state and attempt come from the chain
          // as it stands, so the check can hold a send the index hasn't caught up on.
          const [freshChain, fresh] = await Promise.all([
            chainQuery.refetch(),
            fundingQuery.refetch(),
          ]);
          if (freshChain.data) before = settlementProgressKey(freshChain.data);
          const transfer = freshChain.isError
            ? undefined
            : freshChain.data?.disbursements.find((row) => row.disbursementId === sends);
          const freshFunding = {
            snapshot: fresh.data ?? null,
            isError: fresh.isError,
            hasStaleBalance: false,
          };
          // A batch's command resends every member, which can belong to other promises: the
          // module's own member list is read, and they are checked together.
          const block = !transfer
            ? "limits_unread"
            : transfer.batchId
              ? selectBatchTransferBlock(
                  freshFunding,
                  await readSettlementBatchMembers({ chainId, batchId: transfer.batchId })
                )
              : selectQueuedTransferBlock(freshFunding, transfer);
          if (block) throw new Error(`The paying Safe can't send this transfer: ${block}`);
        }
        const result = await mutation.mutateAsync(call);
        const hash = result.hash as HexString;
        if (result.confirmation === "pending") {
          setProposedAt(before);
          setLastAct({ kind, phase: "proposed", hash });
        } else {
          setLastAct({ kind, phase: "confirmed", hash });
        }
        // Refresh chain and funding reads in the background so the confirm dialog closes
        // immediately once the transaction lands instead of lingering on RPC round-trips.
        void refetch().catch(() => undefined);
        return hash;
      } catch (error) {
        // A send past its receipt limit went out and may still land: the step stays closed, as
        // for a proposal, until the chain moves, and it never reads as failed (PRD-1551).
        if (mayStillLand(error)) {
          setProposedAt(before);
          setLastAct({ kind, phase: "still-confirming" });
        } else setLastAct({ kind, phase: "failed", error });
        // A rejected or reverted call changes nothing on chain; the read that
        // follows is what the panel renders from, never the attempt itself.
        void refetch().catch(() => undefined);
        throw error;
      }
    },
    [chainId, chainQuery, fundingQuery, mutation, refetch]
  );

  const acts = useMemo<CommitmentSettlementActs>(
    () => ({
      pay: async () => {
        // The chain and the Safe's limits are read again first: the panel's reads can be 30
        // seconds old, and a payment spends the CCIP fee before Celo can refuse it.
        setLastAct({ kind: "pay", phase: "signing" });
        const [freshChain, fresh] = await Promise.all([
          chainQuery.refetch(),
          fundingQuery.refetch(),
        ]);
        const latest = freshChain.isError ? null : (freshChain.data ?? null);
        const kindNow = latest?.kind ?? eligibility.kind;
        const lines = selectPaymentLines({
          chain: latest,
          kind: kindNow,
          declaredAmount: latest?.plan?.declaredAmount ?? commitment?.considerationAmount ?? null,
          recognitionEntries,
        });
        const block = latest
          ? selectPaymentFundingBlock(
              { snapshot: fresh.data ?? null, isError: fresh.isError, hasStaleBalance: false },
              lines
            )
          : "limits_unread";
        if (block) {
          const error = new Error(`The paying Safe can't send this payout: ${block}`);
          setLastAct({ kind: "pay", phase: "failed", error });
          throw error;
        }
        return run("pay", {
          action: "payCommitments",
          payments: [
            buildCommitmentPayment({
              chainId,
              commitmentId,
              kind: kindNow ?? "CONTRIBUTOR_CONSIDERATION",
              recognitionEntries,
            }),
          ],
        });
      },
      createPlan: async () => {
        // The parent pointer is read fresh right before the call: a plan the
        // module already holds is resumed, never recreated.
        const { data: latest } = await chainQuery.refetch();
        if (latest?.payoutPlanId) {
          throw new Error(`A payout plan already exists (#${latest.payoutPlanId.toString()})`);
        }
        const beneficiaryShape = (latest?.kind ?? eligibility.kind) === "GARDEN_BENEFICIARY";
        const entries = beneficiaryShape ? [] : recognitionEntries;
        return run("create-plan", {
          action: "createCommitmentPayoutPlan",
          commitmentId,
          recognitionEntries: entries,
          recognitionSnapshotHash: beneficiaryShape
            ? ZERO_HASH
            : hashRecognitionSnapshot({ chainId, commitmentId, entries }),
        });
      },
      finalizePlan: () => {
        if (!chain?.payoutPlanId) throw new Error("No payout plan to finalize");
        return run("finalize-plan", {
          action: "finalizeCommitmentPayoutPlan",
          payoutPlanId: chain.payoutPlanId,
        });
      },
      prepareBeneficiary: () => {
        if (!chain?.payoutPlanId) throw new Error("No payout plan to prepare");
        return run("prepare-beneficiary", {
          action: "prepareGardenBeneficiaryPayout",
          payoutPlanId: chain.payoutPlanId,
        });
      },
      prepareContributor: (contributor: Address) => {
        if (!chain?.payoutPlanId) throw new Error("No payout plan to prepare");
        return run("prepare-contributor", {
          action: "prepareContributorPayout",
          payoutPlanId: chain.payoutPlanId,
          contributor,
        });
      },
      dispatch: (disbursementId: bigint) =>
        run("dispatch", { action: "dispatchDisbursement", disbursementId }, disbursementId),
      retry: (disbursementId: bigint) => {
        // A batched payout's command is the batch's: the module resends the whole batch.
        const batchId = chain?.disbursements.find(
          (row) => row.disbursementId === disbursementId
        )?.batchId;
        return batchId
          ? run("retry", { action: "retryBatchCommand", batchId }, disbursementId)
          : run("retry", { action: "retryCommand", disbursementId }, disbursementId);
      },
      requeue: (disbursementId: bigint) => run("requeue", { action: "requeue", disbursementId }),
      cancel: async (disbursementId: bigint, reason: string) => {
        const reasonCID = await pinCommitmentReason({
          reason,
          gardenAddress: payerGarden,
          source: "cancelDisbursement",
        });
        return run("cancel", { action: "cancelDisbursement", disbursementId, reasonCID });
      },
    }),
    [
      chain,
      chainId,
      chainQuery,
      commitment?.considerationAmount,
      commitmentId,
      eligibility.kind,
      fundingQuery,
      payerGarden,
      recognitionEntries,
      run,
    ]
  );

  const kind = chain?.kind ?? eligibility.kind;
  const isPayerSteward = isPoolSteward(payerRoles.roles);
  const paymentLines = selectPaymentLines({
    chain,
    kind: kind ?? null,
    declaredAmount: chain?.plan?.declaredAmount ?? commitment?.considerationAmount ?? null,
    recognitionEntries,
  });
  // Gas grows with the payouts a call prepares and sends, so a promise with more payouts than one
  // call carries goes step by step, through the module's own sequence.
  const payInOneCall =
    support === undefined ? null : support === "supported" && paymentLines.length <= payoutsPerCall;
  /** A batched transfer resends with its whole batch, as far as the funding index lists it. */
  const batchMembers = (disbursement: SettlementChainDisbursement) => [
    disbursement,
    ...(fundingQuery.snapshot?.disbursements ?? []).filter(
      (row) =>
        row.batchId === disbursement.batchId && row.disbursementId !== disbursement.disbursementId
    ),
  ];
  // Celo's index, through the paying Safe's funding read: undefined when that read can't say.
  const celoExecution = (executionKey: HexString): SettlementCeloExecution | null | undefined => {
    if (!fundingQuery.snapshot || fundingQuery.isError) return undefined;
    const key = executionKey.toLowerCase();
    const row = fundingQuery.snapshot.executions.find(
      (entry) => entry.executionKey.toLowerCase() === key
    );
    return row
      ? {
          status: row.status,
          executedAt: row.createdAt,
          txHash: row.txHash ?? null,
          acknowledgmentSent: row.acknowledgmentSent,
        }
      : null;
  };
  const chainRead: CommitmentSettlementController["chainRead"] = !eligibility.eligible
    ? "ready"
    : chainQuery.isError
      ? "failed"
      : chain
        ? "ready"
        : "pending";
  const workflow = selectSettlementWorkflow({
    kind: kind ?? "CONTRIBUTOR_CONSIDERATION",
    plan: chain?.plan ?? null,
    rows: chain?.rows ?? [],
    disbursements: chain?.disbursements ?? [],
    gardenerDeliveryEnabled: chain ? chain.gardenerDeliveryEnabled : null,
    sourcePaused: chain ? chain.sourcePaused : null,
    payerAccountActive: chain ? chain.payerAccount?.active === true : null,
    beneficiaryAccountActive:
      chain && kind === "GARDEN_BENEFICIARY" ? chain.beneficiaryAccount?.active === true : null,
    recognitionReady: chain?.recognitionReady ?? null,
    authority: {
      viewer,
      isPayerSteward,
      canDispatchOrRetry: capabilities.canDispatchOrRetry,
      canRequeueOrCancel: capabilities.canRequeueOrCancel,
    },
    isOnline,
    chainRead,
    isActing,
    proposalPending,
    transferBlock: (disbursement) =>
      disbursement.batchId
        ? selectBatchTransferBlock(fundingQuery, batchMembers(disbursement))
        : selectQueuedTransferBlock(fundingQuery, disbursement),
    celoExecution,
    payInOneCall: payInOneCall === true,
    paymentBlock:
      payInOneCall && paymentLines.length > 0
        ? selectPaymentFundingBlock(fundingQuery, paymentLines)
        : null,
  });

  // The steward's own Arbitrum gas for the payment, shown before they confirm it.
  const paymentFee = useSettlementPaymentFee({
    chainId,
    account: viewer,
    payment:
      workflow.nextAction?.kind === "pay"
        ? buildCommitmentPayment({
            chainId,
            commitmentId,
            kind: kind ?? "CONTRIBUTOR_CONSIDERATION",
            recognitionEntries,
          })
        : null,
  });

  const funding = useMemo(
    () => ({
      snapshot: fundingQuery.snapshot,
      isLoading: fundingQuery.isLoading,
      isFetching: fundingQuery.isFetching,
      isRefetching: fundingQuery.isRefetching,
      isError: fundingQuery.isError,
      hasStaleBalance: fundingQuery.hasStaleBalance,
      lastReadAt: fundingQuery.lastReadAt,
      ledgerReadAt: fundingQuery.ledgerReadAt,
      refetch: fundingQuery.refetch,
    }),
    [
      fundingQuery.snapshot,
      fundingQuery.isLoading,
      fundingQuery.isFetching,
      fundingQuery.isRefetching,
      fundingQuery.isError,
      fundingQuery.hasStaleBalance,
      fundingQuery.lastReadAt,
      fundingQuery.ledgerReadAt,
      fundingQuery.refetch,
    ]
  );

  return {
    chainId,
    commitmentId,
    viewer,
    isOnline,
    availability,
    eligibility,
    kind,
    payerGarden,
    payerAccount: chain?.payerAccount ?? null,
    beneficiaryGarden:
      chain?.plan?.beneficiaryGarden ??
      (kind === "GARDEN_BENEFICIARY" ? (commitment?.providerGarden ?? null) : null),
    beneficiaryAccount: chain?.beneficiaryAccount ?? null,
    declaredAmount: chain?.plan?.declaredAmount ?? commitment?.considerationAmount ?? null,
    token: chain?.plan?.token ?? fundingQuery.snapshot?.token ?? null,
    chain,
    chainRead,
    plan: chain?.plan ?? null,
    rows: chain?.rows ?? [],
    workflow,
    funding,
    authority: {
      isPayerSteward,
      canDispatchOrRetry: capabilities.canDispatchOrRetry,
      canRequeueOrCancel: capabilities.canRequeueOrCancel,
      resolved: !payerRoles.isLoading && !capabilities.isLoading,
    },
    acts,
    payInOneCall,
    paymentLines,
    paymentFee,
    messageTx: (messageId: HexString) =>
      messageTxQuery.data?.find((row) => row.messageId === messageId.toLowerCase())?.txHash ?? null,
    // Once the chain moves, the proposal or the send ran: the read says so, never the wallet.
    lastAct:
      (lastAct?.phase === "proposed" || lastAct?.phase === "still-confirming") && !proposalPending
        ? { ...lastAct, phase: "confirmed" }
        : lastAct,
    isActing,
    refetch,
  };
}
