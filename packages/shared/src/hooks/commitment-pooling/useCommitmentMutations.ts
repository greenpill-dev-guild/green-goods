import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import type { Hex } from "viem";
import { logger } from "../../modules/app/logger";
import { recordedSendAct, type SendActContext } from "../../modules/app/sendActAnalytics";
import { SETTLEMENT_ENABLED } from "../../config/app";
import {
  type CancelProgress,
  cancelSendMode,
  sendCancelCommitments,
} from "../../modules/commitment-pooling/copy-edit-send";
import type { CreationSendMode } from "../../modules/commitment-pooling/creation-send";
import { CONSIDERATION_RAIL_ORDINAL } from "../../modules/commitment-pooling/job-types";
import { copiesActEnding } from "../../modules/commitment-pooling/send-act-outcome";

import { commitmentPoolingKeys } from "../../config/query-keys/commitment-pooling";
import { getOntologyChainMaturity } from "../../ontology/query";
import type { DeclaredConsiderationInput } from "../../modules/commitment-pooling/jobs";
import {
  isCommitmentReasonPinError,
  pinCommitmentReason,
} from "../../modules/commitment-pooling/reasons";
import { isDemoPoolingActive } from "../../modules/commitment-pooling/demo/demo-mode";
import { selectCommitmentPoolingAvailability } from "../../modules/commitment-pooling/selectors";
import { toastService } from "../../components/toast";
import { SEND_STAGE_WORDS } from "../../modules/transactions/send-stage";
import type { TransactionSendOptions } from "../../modules/transactions/types";
import type { Address } from "../../types/domain";
import { isZeroAddress } from "../../utils/blockchain/address";
import { CommitmentServiceOffersABI } from "../../utils/blockchain/contract-abis/commitment-service-offers";
import { CommitmentPoolingModuleABI, getNetworkContracts } from "../../utils/blockchain/contracts";
import { parseContractError } from "../../utils/errors/contract-errors";
import { createMutationErrorHandler } from "../../utils/errors/mutation-error-handler";
import { useCurrentChain } from "../blockchain/useChainConfig";
import { useTransactionSender } from "../blockchain/useTransactionSender";
import { useAsyncEffect } from "../utils/useAsyncEffect";
import { resolveCommitmentPoolingModule } from "./useCommitmentPoolMutations";

export type CommitmentOnlineAction =
  | "acceptClaim"
  | "acceptServiceClaim"
  | "declineClaim"
  | "acceptExchange"
  | "joinCommitment"
  | "leaveCommitment"
  | "addContributor"
  | "removeContributor"
  | "setContributorRequirement"
  | "attachAssessment"
  | "markReadyForConfirmation"
  | "confirmFulfillmentAsFallback"
  | "cancelCommitment"
  | "expireCommitment"
  | "raiseDispute"
  | "resolveDispute"
  | "setDeclaredConsideration"
  | "setDeclaredValue"
  | "setConfirmerRule"
  | "syncWorkDecisions"
  | "updateCommitmentSeriesMetadata"
  | "restCommitmentSeries"
  | "resumeCommitmentSeries"
  | "retireCommitmentSeries";

/**
 * The contract call, with every reason already a CID. What `argsFor` encodes.
 */
export type CommitmentMutationCall =
  | { action: "acceptClaim"; commitmentId: bigint; claimant: Address }
  /** A service offer's booking: the core refuses `acceptClaim` for it and needs the member's exact consent. */
  | { action: "acceptServiceClaim"; commitmentId: bigint; buyer: Address; expectedClaimHash: Hex }
  | { action: "declineClaim"; commitmentId: bigint; claimant: Address; reasonCID: string }
  | { action: "acceptExchange"; commitmentId: bigint }
  | { action: "joinCommitment" | "leaveCommitment" | "expireCommitment"; commitmentId: bigint }
  | { action: "addContributor" | "removeContributor"; commitmentId: bigint; contributor: Address }
  | {
      action: "setContributorRequirement";
      commitmentId: bigint;
      contributor: Address;
      requirementIndex: number;
      assigned: boolean;
    }
  | { action: "attachAssessment"; commitmentId: bigint; assessmentUID: Hex }
  | { action: "syncWorkDecisions"; commitmentId: bigint; decisionUIDs: Hex[] }
  | { action: "markReadyForConfirmation"; commitmentId: bigint; reason: string }
  | { action: "confirmFulfillmentAsFallback"; commitmentId: bigint; reason: string }
  | { action: "cancelCommitment" | "raiseDispute"; commitmentId: bigint; reasonCID: string }
  | { action: "resolveDispute"; commitmentId: bigint; resolution: number; reasonCID: string }
  | {
      action: "setDeclaredConsideration";
      commitmentId: bigint;
      consideration: DeclaredConsiderationInput;
    }
  | {
      action: "setDeclaredValue";
      commitmentId: bigint;
      declaredUnitValue: bigint;
      declaredValueBasis: string;
    }
  | {
      action: "setConfirmerRule";
      commitmentId: bigint;
      confirmers: Address[];
      threshold: number;
      protocolFallbackEnabled: boolean;
    }
  | { action: "updateCommitmentSeriesMetadata"; seriesId: bigint; metadataCID: string }
  | {
      action: "restCommitmentSeries" | "resumeCommitmentSeries" | "retireCommitmentSeries";
      seriesId: bigint;
    };

/**
 * The same acts with the reason still in the member's words. The hook pins the
 * reason and sends the CID, so no surface ever holds a CID or, worse, sends the
 * text in its place. A caller that already has a CID uses the call shape.
 */
export type CommitmentReasonedMutationInput =
  | {
      action: "declineClaim";
      commitmentId: bigint;
      claimant: Address;
      reason: string;
      gardenAddress?: Address | null;
    }
  | {
      action: "cancelCommitment" | "raiseDispute";
      commitmentId: bigint;
      reason: string;
      /** For upload tracking only; the call itself is commitment-scoped. */
      gardenAddress?: Address | null;
    }
  | {
      action: "resolveDispute";
      commitmentId: bigint;
      resolution: number;
      reason: string;
      gardenAddress?: Address | null;
    }
  | {
      action: "declineClaim";
      commitmentId: bigint;
      claimant: Address;
      reason: string;
      gardenAddress?: Address | null;
    };

export type CommitmentMutationInput = CommitmentMutationCall | CommitmentReasonedMutationInput;

/**
 * An act, plus the send callbacks of the one call that carries it, so the view
 * that started it can follow it from the wallet to the chain. Optional: an act
 * sent without them runs exactly as before.
 */
export type CommitmentMutationVariables = CommitmentMutationInput & {
  send?: Pick<
    TransactionSendOptions,
    "onBeforeBroadcast" | "onBroadcast" | "onAwaiting" | "signal"
  > & {
    /**
     * The wallet answered with no receipt to wait for and no Safe behind it (an opaque
     * identifier): the act may still land, but nothing says it has. The act stays pending.
     */
    onUnconfirmed?: () => void;
  };
};

/**
 * Only the acts whose ABI takes a `reasonCID`. `markReadyForConfirmation` and
 * `confirmFulfillmentAsFallback` take a plain `reason` string on chain and must
 * not be pinned.
 */
const CID_REASON_ACTIONS = new Set<CommitmentOnlineAction>([
  "declineClaim",
  "cancelCommitment",
  "raiseDispute",
  "resolveDispute",
  "declineClaim",
]);

function carriesRawReason(
  input: CommitmentMutationInput
): input is CommitmentReasonedMutationInput {
  return CID_REASON_ACTIONS.has(input.action) && "reason" in input && !("reasonCID" in input);
}

/**
 * Resolve a reasoned input into its call. Pinning happens before any chain
 * work so a pin failure is reported as exactly that and nothing is sent.
 */
async function resolveCall(input: CommitmentMutationInput): Promise<CommitmentMutationCall> {
  if (!carriesRawReason(input)) return input;
  const { reason, gardenAddress, ...call } = input;
  const reasonCID = await pinCommitmentReason({ reason, gardenAddress, source: call.action });
  return { ...call, reasonCID } as CommitmentMutationCall;
}

function argsFor(input: CommitmentMutationCall): readonly unknown[] {
  switch (input.action) {
    case "acceptClaim":
      return [input.commitmentId, input.claimant];
    case "acceptServiceClaim":
      return [input.commitmentId, input.buyer, input.expectedClaimHash];
    case "declineClaim":
      return [input.commitmentId, input.claimant, input.reasonCID];
    case "acceptExchange":
    case "joinCommitment":
    case "leaveCommitment":
    case "expireCommitment":
      return [input.commitmentId];
    case "addContributor":
    case "removeContributor":
      return [input.commitmentId, input.contributor];
    case "setContributorRequirement":
      return [input.commitmentId, input.contributor, input.requirementIndex, input.assigned];
    case "attachAssessment":
      return [input.commitmentId, input.assessmentUID];
    case "syncWorkDecisions":
      return [input.commitmentId, input.decisionUIDs];
    case "markReadyForConfirmation":
    case "confirmFulfillmentAsFallback":
      return [input.commitmentId, input.reason];
    case "cancelCommitment":
    case "raiseDispute":
      return [input.commitmentId, input.reasonCID];
    case "resolveDispute":
      return [input.commitmentId, input.resolution, input.reasonCID];
    case "setDeclaredConsideration":
      return [input.commitmentId, input.consideration];
    case "setDeclaredValue":
      return [input.commitmentId, input.declaredUnitValue, input.declaredValueBasis];
    case "setConfirmerRule":
      return [input.commitmentId, input.confirmers, input.threshold, input.protocolFallbackEnabled];
    case "updateCommitmentSeriesMetadata":
      return [input.seriesId, input.metadataCID];
    case "restCommitmentSeries":
    case "resumeCommitmentSeries":
    case "retireCommitmentSeries":
      return [input.seriesId];
  }
}

export function useCommitmentMutation(options: { chainId?: number } = {}) {
  const currentChainId = useCurrentChain();
  const chainId = options.chainId ?? currentChainId;
  const sender = useTransactionSender();
  const act = ({ action }: CommitmentMutationVariables): SendActContext => ({
    act: "commitment",
    operation: action,
    authMode: sender?.authMode,
    chainId,
  });
  const queryClient = useQueryClient();
  const handleError = createMutationErrorHandler({
    source: "useCommitmentMutation",
    toastContext: "commitment update",
  });

  return useMutation({
    mutationFn: recordedSendAct(act, async (variables: CommitmentMutationVariables) => {
      const { send, ...input } = variables;
      if (
        !SETTLEMENT_ENABLED &&
        input.action === "setDeclaredConsideration" &&
        input.consideration.rail === CONSIDERATION_RAIL_ORDINAL.CELO_SETTLEMENT
      ) {
        throw new Error("G$ reward promises are unavailable in this release");
      }
      if (!sender) throw new Error("Transaction sender is unavailable");
      // The reads are fixtures in demo mode but the sender is real, so an act
      // composed against a fixture id must not reach the deployed module.
      if (isDemoPoolingActive()) {
        throw new Error("Commitment Pooling is in demo mode; this act is not sent");
      }
      const availability = selectCommitmentPoolingAvailability(
        getOntologyChainMaturity("entity:commitment-pool", chainId)
      );
      if (availability.status !== "available") {
        throw new Error("Commitment Pooling is unavailable on this chain");
      }
      const moduleAddress = getNetworkContracts(chainId).commitmentPoolingModule;
      if (isZeroAddress(moduleAddress))
        throw new Error("Commitment Pooling is not deployed on this chain");
      const call = await resolveCall(input as CommitmentMutationInput);
      const contractCall = {
        address: moduleAddress,
        // The same module, through the interface that declares the function.
        abi:
          call.action === "acceptServiceClaim"
            ? CommitmentServiceOffersABI
            : CommitmentPoolingModuleABI,
        functionName: call.action,
        args: argsFor(call),
        chainId,
      };
      // Only an act that follows its own send hands the sender callbacks.
      const { onUnconfirmed, ...callbacks } = send ?? {};
      const result = send
        ? await sender.sendContractCall(contractCall, callbacks)
        : await sender.sendContractCall(contractCall);
      // A Safe proposal, or any answer with no receipt yet, has not run: it says what it waits
      // for, never that it is done (PRD-1551). It still settles, so a dialog closes rather than
      // offering a second send of the same act.
      if (result.confirmation === "pending") {
        if (result.awaiting !== "safe-signers") onUnconfirmed?.();
        const words =
          result.awaiting === "safe-signers"
            ? SEND_STAGE_WORDS["safe-signers"]
            : SEND_STAGE_WORDS["still-confirming"];
        toastService.info({
          title: words.label.defaultMessage,
          message: words.detail!.defaultMessage,
        });
      }
      return result.hash;
    }),
    onSuccess: async (_hash, input) => {
      await queryClient.invalidateQueries({ queryKey: commitmentPoolingKeys.all(chainId) });
      if ("commitmentId" in input) {
        await queryClient.invalidateQueries({
          queryKey: commitmentPoolingKeys.commitment(chainId, input.commitmentId),
        });
      }
      if ("seriesId" in input) {
        await queryClient.invalidateQueries({
          queryKey: commitmentPoolingKeys.series(chainId, input.seriesId),
        });
      }
    },
    onError: (error, input) => {
      const parsed = parseContractError(error);
      handleError(error, {
        metadata: {
          action: input.action,
          chainId,
          parsedErrorName: parsed.name,
        },
      });
    },
  });
}

export interface CancelCommitmentsController {
  /** How the wallet is asked: once for the selection, or once per promise. */
  mode: CreationSendMode | null;
  isSending: boolean;
  /** Where each promise of the latest run stands; null before one. */
  copies: readonly CancelProgress[] | null;
  /**
   * Cancel the selected promises with one shared reason.
   * `cancelled`: all selected promises landed; `left`: some missed and can be retried safely;
   * `blocked`: nothing could be sent from here.
   */
  cancelMany: (
    commitmentIds: readonly bigint[],
    reason: string,
    options?: { oneByOne?: boolean; reasonCID?: string }
  ) => Promise<{ outcome: "cancelled" | "left" | "blocked" | "pin-failed"; reasonCID?: string }>;
  /** Forget the latest run, for a dialog opened again. */
  reset: () => void;
}

/**
 * Cancel several promises together from a group or from the Promises list.
 * Pins one shared reason CID via `pinCommitmentReason`, then sends one
 * `cancelCommitment` per selected promise through `sendCancelCommitments`.
 */
export function useCancelCommitments(input: {
  chainId: number;
  garden: Address;
}): CancelCommitmentsController {
  const { chainId, garden } = input;
  const sender = useTransactionSender();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<CreationSendMode | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [copies, setCopies] = useState<readonly CancelProgress[] | null>(null);

  useAsyncEffect(
    async ({ isMounted }) => {
      const next = await cancelSendMode(sender, chainId);
      if (isMounted()) setMode(next);
    },
    [sender, chainId]
  );

  const cancelMany: CancelCommitmentsController["cancelMany"] = async (
    commitmentIds,
    reason,
    options
  ) => {
    const trimmed = reason.trim();
    if (!sender || commitmentIds.length === 0 || (!trimmed && !options?.reasonCID)) {
      return { outcome: "blocked" };
    }
    let moduleAddress: Address;
    try {
      moduleAddress = resolveCommitmentPoolingModule(chainId);
    } catch (error) {
      logger.warn("[useCancelCommitments] no module to cancel promises on", {
        chainId,
        error: error instanceof Error ? error.message : String(error),
      });
      return { outcome: "blocked" };
    }
    const latest = new Map<bigint, CancelProgress>();
    if (options?.reasonCID && copies) {
      for (const entry of copies) {
        if (
          entry.status === "changed" ||
          (entry.status === "not-changed" && entry.miss === "failed")
        ) {
          latest.set(entry.commitmentId, entry);
        }
      }
    }
    for (const commitmentId of commitmentIds) {
      latest.set(commitmentId, { commitmentId, status: "waiting", txHash: null });
    }
    setCopies([...latest.values()]);
    setIsSending(true);
    let reasonCID = options?.reasonCID;
    try {
      if (!reasonCID) {
        reasonCID = await pinCommitmentReason({
          reason: trimmed,
          gardenAddress: garden,
          source: "cancelCommitment",
        });
      }
      const act: SendActContext = {
        act: "pool_cancel_many",
        authMode: sender.authMode,
        chainId,
      };
      await recordedSendAct(
        act,
        sendCancelCommitments,
        copiesActEnding
      )({
        sender,
        chainId,
        moduleAddress,
        commitmentIds,
        reasonCID,
        oneByOne: options?.oneByOne,
        onCopy: (progress) => {
          latest.set(progress.commitmentId, progress);
          setCopies([...latest.values()]);
        },
      });
      return {
        outcome: [...latest.values()].some((copy) => copy.status !== "changed")
          ? "left"
          : "cancelled",
        reasonCID,
      };
    } catch (error) {
      logger.warn("[useCancelCommitments] failed before sending cancellations", {
        chainId,
        error: error instanceof Error ? error.message : String(error),
      });
      if (!options?.reasonCID) setCopies(null);
      return { outcome: isCommitmentReasonPinError(error) ? "pin-failed" : "blocked" };
    } finally {
      setIsSending(false);
      void queryClient.invalidateQueries({ queryKey: commitmentPoolingKeys.all(chainId) });
    }
  };

  const reset = useCallback(() => setCopies(null), []);
  return { mode, isSending, copies, cancelMany, reset };
}
