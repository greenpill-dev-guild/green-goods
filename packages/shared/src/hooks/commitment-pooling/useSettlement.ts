import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useIntl } from "react-intl";
import type { Hex } from "viem";
import { useReadContract } from "wagmi";
import { recordedSendAct, type SendActContext } from "../../modules/app/sendActAnalytics";
import { SETTLEMENT_ENABLED } from "../../config/app";
import { commitmentPoolingKeys } from "../../config/query-keys/commitment-pooling";
import { INDEXER_LAG_SCHEDULE_MS } from "../../config/query-keys/constants";
import { selectCommitmentPoolingAvailability } from "../../modules/commitment-pooling/selectors";
import { selectOperationsCapabilities } from "../../modules/commitment-pooling/settlement";
import {
  type CommitmentPaymentInput,
  estimatePaymentNetworkFee,
  readSettlementPaymentsSupport,
  settlementPaymentsSendBudget,
} from "../../modules/commitment-pooling/settlement-payments";
import { isPoolSteward } from "../../modules/commitment-pooling/steward-selectors";
import { getOntologyChainMaturity } from "../../ontology/query";
import type { Address } from "../../types/domain";
import { isZeroAddress } from "../../utils/blockchain/address";
import { SettlementModuleABI } from "../../utils/blockchain/contract-abis/settlement-module";
import { getNetworkContracts } from "../../utils/blockchain/contracts";
import { parseContractError } from "../../utils/errors/contract-errors";
import { createMutationErrorHandler } from "../../utils/errors/mutation-error-handler";
import { useCurrentChain } from "../blockchain/useChainConfig";
import { useTransactionSender } from "../blockchain/useTransactionSender";
import { useGardenRoles } from "../roles/useGardenRoles";
import { useProgressiveInvalidation } from "../utils/useTimeout";

const OWNER_ABI = [
  {
    type: "function",
    name: "owner",
    stateMutability: "view",
    inputs: [],
    outputs: [{ type: "address" }],
  },
] as const;

export type SettlementMutationInput =
  | { action: "queueFunding"; garden: Address; amount: bigint }
  | { action: "recordFunding"; commitmentId: bigint; funder: Address; refundAccount: Address }
  | { action: "recordFundingDeposit"; fundingId: bigint; amount: bigint; depositReference: Hex }
  | { action: "consumeFunding" | "queueFundingRefund"; fundingId: bigint }
  | {
      action: "createCommitmentPayoutPlan";
      commitmentId: bigint;
      recognitionEntries: readonly { contributor: Address; recognitionWeightBps: number }[];
      recognitionSnapshotHash: Hex;
    }
  | {
      action: "setContributorPayouts";
      payoutPlanId: bigint;
      gardenRetainedAmount: bigint;
      payouts: readonly { contributor: Address; amount: bigint }[];
      reasonCID: string;
    }
  | {
      action: "finalizeCommitmentPayoutPlan" | "prepareGardenBeneficiaryPayout";
      payoutPlanId: bigint;
    }
  | { action: "prepareContributorPayout"; payoutPlanId: bigint; contributor: Address }
  | { action: "createBatch"; disbursementIds: readonly bigint[] }
  | { action: "payCommitments"; payments: readonly CommitmentPaymentInput[] }
  | { action: "dispatchDisbursement" | "retryCommand" | "requeue"; disbursementId: bigint }
  | { action: "dispatchBatch" | "retryBatchCommand"; batchId: bigint }
  | { action: "cancelDisbursement"; disbursementId: bigint; reasonCID: string }
  | { action: "cancelBatch"; batchId: bigint; reasonCID: string }
  | { action: "setGardenerDeliveryEnabled"; enabled: boolean }
  | { action: "setAccountActive"; garden: Address; active: boolean }
  | {
      action: "updateSettlementRecovery";
      garden: Address;
      recoveryOwners: readonly [Address, Address, Address];
    };

function settlementArgs(input: SettlementMutationInput): readonly unknown[] {
  switch (input.action) {
    case "queueFunding":
      return [input.garden, input.amount];
    case "recordFunding":
      return [input.commitmentId, input.funder, input.refundAccount];
    case "recordFundingDeposit":
      return [input.fundingId, input.amount, input.depositReference];
    case "consumeFunding":
    case "queueFundingRefund":
      return [input.fundingId];
    case "createCommitmentPayoutPlan":
      return [input.commitmentId, input.recognitionEntries, input.recognitionSnapshotHash];
    case "setContributorPayouts":
      return [input.payoutPlanId, input.gardenRetainedAmount, input.payouts, input.reasonCID];
    case "finalizeCommitmentPayoutPlan":
    case "prepareGardenBeneficiaryPayout":
      return [input.payoutPlanId];
    case "prepareContributorPayout":
      return [input.payoutPlanId, input.contributor];
    case "createBatch":
      return [input.disbursementIds];
    case "payCommitments":
      return [input.payments];
    case "dispatchDisbursement":
    case "retryCommand":
    case "requeue":
      return [input.disbursementId];
    case "dispatchBatch":
    case "retryBatchCommand":
      return [input.batchId];
    case "cancelDisbursement":
      return [input.disbursementId, input.reasonCID];
    case "cancelBatch":
      return [input.batchId, input.reasonCID];
    case "setGardenerDeliveryEnabled":
      return [input.enabled];
    case "setAccountActive":
      return [input.garden, input.active];
    case "updateSettlementRecovery":
      return [input.garden, input.recoveryOwners];
  }
}

export function useSettlementMutation(options: { chainId?: number } = {}) {
  const currentChainId = useCurrentChain();
  const chainId = options.chainId ?? currentChainId;
  const sender = useTransactionSender();
  const act = ({ action }: SettlementMutationInput): SendActContext => ({
    act: "pool_settlement",
    operation: action,
    authMode: sender?.authMode,
    chainId,
  });
  const queryClient = useQueryClient();
  const { formatMessage } = useIntl();
  const handleError = createMutationErrorHandler({
    source: "useSettlementMutation",
    toastContext: "settlement update",
    formatMessage,
  });
  const { start: scheduleReadback } = useProgressiveInvalidation(() => {
    void queryClient.invalidateQueries({ queryKey: commitmentPoolingKeys.all(chainId) });
  }, INDEXER_LAG_SCHEDULE_MS);
  return useMutation({
    mutationFn: recordedSendAct(act, async (input: SettlementMutationInput) => {
      if (!SETTLEMENT_ENABLED)
        throw new Error("Settlement actions are unavailable in this release");
      if (!sender) throw new Error("Transaction sender is unavailable");
      const availability = selectCommitmentPoolingAvailability(
        getOntologyChainMaturity("entity:commitment-pool", chainId)
      );
      if (availability.status !== "available") {
        throw new Error("Commitment Pooling is unavailable on this chain");
      }
      const settlementModule = getNetworkContracts(chainId).settlementModule;
      if (isZeroAddress(settlementModule))
        throw new Error("Settlement is not deployed on this chain");
      const call = {
        address: settlementModule,
        abi: SettlementModuleABI,
        functionName: input.action,
        args: settlementArgs(input),
        chainId,
      };
      // A payment goes out as a sponsored passkey batch under its ceilings where the enablement
      // list names it; any other sender sends the one call, which batches inside the contract.
      const batchBudget =
        input.action === "payCommitments"
          ? await settlementPaymentsSendBudget(sender, chainId)
          : null;
      const result =
        batchBudget && sender.sendAtomicBatch
          ? await sender.sendAtomicBatch([call], { batchBudget })
          : await sender.sendContractCall(call);
      // A Safe-style wallet can answer with a proposal (`confirmation: "pending"`):
      // nothing has run yet, and the caller must not read it as a confirmed step.
      return result;
    }),
    onSuccess: () => {
      // Trigger cache invalidation without blocking mutateAsync() so confirmation dialogs
      // dismiss immediately once the transaction confirms rather than waiting for broad refetches.
      void queryClient.invalidateQueries({ queryKey: commitmentPoolingKeys.all(chainId) });
      scheduleReadback();
    },
    onError: (error, input) => {
      const parsed = parseContractError(error);
      handleError(error, {
        metadata: { action: input.action, chainId, parsedErrorName: parsed.name },
      });
    },
  });
}

/**
 * Whether the deployed settlement module takes a whole payout as one call. `undefined` while it
 * is unread or the read failed: the caller keeps the step-by-step sequence until it knows.
 */
export function useSettlementPaymentsSupport(chainId: number) {
  const settlementModule = getNetworkContracts(chainId).settlementModule;
  const query = useQuery({
    queryKey: commitmentPoolingKeys.settlementPaymentsSupport(chainId),
    queryFn: () => readSettlementPaymentsSupport(chainId),
    enabled: SETTLEMENT_ENABLED && !isZeroAddress(settlementModule),
    staleTime: 5 * 60_000,
    retry: 1,
  });
  return query.data;
}

/**
 * What the steward pays in Arbitrum gas for one payment, for its review. A passkey's payment is
 * sponsored, so nothing is estimated for it. `unavailable` when the chain refused the estimate.
 */
export function useSettlementPaymentFee(input: {
  chainId: number;
  account?: Address;
  /** Null while there is nothing to pay. */
  payment: CommitmentPaymentInput | null;
}): { sponsored: boolean; wei: bigint | null; unavailable: boolean } {
  const sponsored = useTransactionSender()?.authMode === "passkey";
  const { chainId, account, payment } = input;
  const query = useQuery({
    queryKey: commitmentPoolingKeys.settlementPaymentFee(
      chainId,
      payment?.commitmentId ?? 0n,
      account ?? ""
    ),
    queryFn: () =>
      estimatePaymentNetworkFee({
        chainId,
        account: account as Address,
        payments: payment ? [payment] : [],
      }),
    enabled: Boolean(payment && account) && !sponsored,
    staleTime: 30_000,
    retry: false,
  });
  return { sponsored, wei: query.data ?? null, unavailable: !sponsored && query.isError };
}

export function useSettlementOperationsCapabilities(input: {
  chainId: number;
  account?: Address;
  protocolGarden?: Address | null;
  executorGarden?: Address | null;
  isProtocolTeam: boolean;
}) {
  const settlementModule = getNetworkContracts(input.chainId).settlementModule;
  const availability = selectCommitmentPoolingAvailability(
    getOntologyChainMaturity("entity:commitment-pool", input.chainId)
  );
  const enabled = Boolean(
    input.account && availability.status === "available" && !isZeroAddress(settlementModule)
  );
  const owner = useReadContract({
    address: settlementModule,
    abi: OWNER_ABI,
    functionName: "owner",
    chainId: input.chainId,
    query: { enabled },
  });
  const dispatcher = useReadContract({
    address: settlementModule,
    abi: SettlementModuleABI,
    functionName: "dispatcher",
    chainId: input.chainId,
    query: { enabled },
  });
  const protocolRoles = useGardenRoles(input.protocolGarden, input.account, input.chainId);
  const executorRoles = useGardenRoles(input.executorGarden, input.account, input.chainId);
  const role = isPoolSteward;
  const authorityResolved =
    SETTLEMENT_ENABLED &&
    enabled &&
    !owner.isLoading &&
    !dispatcher.isLoading &&
    !protocolRoles.isLoading &&
    !executorRoles.isLoading &&
    !owner.error &&
    !dispatcher.error &&
    !protocolRoles.error &&
    !executorRoles.error;
  const normalized = input.account?.toLowerCase();
  return {
    ...selectOperationsCapabilities({
      authorityResolved,
      isSettlementOwner: typeof owner.data === "string" && owner.data.toLowerCase() === normalized,
      isProtocolSteward: role(protocolRoles.roles),
      isExecutorSteward: role(executorRoles.roles),
      isDispatcher:
        typeof dispatcher.data === "string" && dispatcher.data.toLowerCase() === normalized,
      isProtocolTeam: input.isProtocolTeam,
    }),
    isLoading:
      owner.isLoading || dispatcher.isLoading || protocolRoles.isLoading || executorRoles.isLoading,
  };
}
