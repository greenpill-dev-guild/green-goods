import { useQuery } from "@tanstack/react-query";
import { simulateContract } from "@wagmi/core";
import { BaseError, ContractFunctionRevertedError } from "viem";
import { getWagmiConfig } from "../../config/wallet-config";
import { isDemoPoolingActive } from "../../modules/commitment-pooling/demo/demo-mode";
import { CommitmentPoolingModuleABI, getNetworkContracts } from "../../utils/blockchain/contracts";
import { reviewRefreshOptions } from "./review-refresh";
import { STALE_TIME_MEDIUM } from "../../config/query-keys/constants";
import { commitmentPoolingKeys } from "../../config/query-keys/commitment-pooling";
import {
  selectCommitmentWorkDecisions,
  type CommitmentWorkDecision,
} from "../../modules/commitment-pooling/work-decisions";
import type { CommitmentWorkAttributionRecord } from "../../modules/commitment-pooling/types-relations";
import type { Address } from "../../types/domain";

export function useCommitmentWorkDecisions(input: {
  chainId: number;
  garden?: Address | null;
  commitmentId?: bigint | null;
  attributions: readonly CommitmentWorkAttributionRecord[];
  enabled?: boolean;
}) {
  const workUIDs = input.attributions
    .filter((row) => row.linked)
    .map((row) => row.workUID.toLowerCase())
    .sort();
  const query = useQuery({
    queryKey: commitmentPoolingKeys.workDecisions(
      input.chainId,
      input.commitmentId ?? null,
      workUIDs
    ),
    queryFn: () =>
      selectCommitmentWorkDecisions({
        chainId: input.chainId,
        garden: input.garden as Address,
        attributions: input.attributions,
      }),
    enabled: input.enabled !== false && Boolean(input.garden) && workUIDs.length > 0,
    staleTime: STALE_TIME_MEDIUM,
  });
  const decisions = query.data ?? [];
  return {
    ...query,
    decisions,
    byWorkUID: new Map<string, CommitmentWorkDecision>(
      decisions.map((row) => [row.workUID.toLowerCase(), row])
    ),
    reconciliationCandidates: decisions.filter((row) => row.state === "readyToReconcile"),
    readAvailable: !query.isError && (workUIDs.length === 0 || query.isSuccess),
  };
}

export type MarkReadyStatus =
  | "notApplicable"
  | "checking"
  | "unavailable"
  | "incomplete"
  | "eligible";

/** The index exposes credit changes, while the module can apply a decision without changing credit. */
export function useMarkReadyCheck(input: {
  chainId: number;
  commitmentId: bigint;
  account?: Address;
  enabled: boolean;
}): { status: MarkReadyStatus; refetch?: () => Promise<unknown> } {
  const { chainId, commitmentId, account } = input;
  const enabled = input.enabled && Boolean(account) && !isDemoPoolingActive();
  const query = useQuery({
    queryKey: commitmentPoolingKeys.markReadyDecisionHistory(chainId, commitmentId, account),
    // The RPC may finish after this inspector leaves the scope. Consuming the signal
    // tells TanStack Query to cancel the read when its last observer leaves.
    queryFn: async ({ signal }) => {
      try {
        await simulateContract(getWagmiConfig(), {
          address: getNetworkContracts(chainId).commitmentPoolingModule,
          abi: CommitmentPoolingModuleABI,
          functionName: "markReadyForConfirmation",
          args: [commitmentId, "Readiness check"],
          chainId,
          account,
        });
      } catch (error) {
        signal.throwIfAborted();
        const revert =
          error instanceof BaseError
            ? error.walk((cause) => cause instanceof ContractFunctionRevertedError)
            : null;
        if (
          revert instanceof ContractFunctionRevertedError &&
          revert.data?.errorName === "IncompleteDecisionHistory"
        ) {
          return "incomplete";
        }
        // Retain the last confirmed chain result when the check cannot complete.
        throw error;
      }
      signal.throwIfAborted();
      return "eligible";
    },
    enabled,
    staleTime: 0,
    retry: false,
    refetchOnMount: "always",
    ...reviewRefreshOptions(enabled),
  });
  if (!enabled) return { status: "notApplicable" };
  const refetch = () => query.refetch({ cancelRefetch: false });
  if (query.data === "incomplete") return { status: "incomplete", refetch };
  if (query.fetchStatus === "paused") return { status: "unavailable", refetch };
  // Cached success cannot clear a new inspector or a newly selected query key.
  if (query.isFetching || !query.isFetchedAfterMount) return { status: "checking", refetch };
  return {
    status: query.isSuccess && query.data === "eligible" ? "eligible" : "unavailable",
    refetch,
  };
}
