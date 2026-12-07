import { useQuery } from "@tanstack/react-query";
import { simulateContract } from "@wagmi/core";
import { BaseError, ContractFunctionRevertedError } from "viem";
import { getWagmiConfig } from "../../config/appkit";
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

/** The index exposes credit changes, while the module can apply a decision without changing credit. */
export function useMarkReadyHistoryIncomplete(input: {
  chainId: number;
  commitmentId: bigint;
  account?: Address;
  enabled: boolean;
}): boolean {
  const { chainId, commitmentId, account } = input;
  const enabled = input.enabled && Boolean(account) && !isDemoPoolingActive();
  const query = useQuery({
    queryKey: commitmentPoolingKeys.markReadyDecisionHistory(chainId, commitmentId, account),
    queryFn: async () => {
      if (!account) return null;
      try {
        await simulateContract(getWagmiConfig(), {
          address: getNetworkContracts(chainId).commitmentPoolingModule,
          abi: CommitmentPoolingModuleABI,
          functionName: "markReadyForConfirmation",
          args: [commitmentId, "Readiness check"],
          chainId,
          account,
        });
        return false;
      } catch (error) {
        const revert =
          error instanceof BaseError
            ? error.walk((cause) => cause instanceof ContractFunctionRevertedError)
            : null;
        return revert instanceof ContractFunctionRevertedError &&
          revert.data?.errorName === "IncompleteDecisionHistory"
          ? true
          : null;
      }
    },
    enabled,
    ...reviewRefreshOptions(enabled),
  });
  return enabled && query.data === true;
}
