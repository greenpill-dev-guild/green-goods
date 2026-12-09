import { isWorkVisible } from "../../modules/work/work-visibility";
import { useWorkVisibility } from "../work/useWorkVisibility";
import { useQuery } from "@tanstack/react-query";

import type { Address } from "viem";
import { DEFAULT_CHAIN_ID } from "../../config/default-chain";
import { logger } from "../../modules/app/logger";
import { getWorkApprovals, getWorks } from "../../modules/data/eas";
import { cancellableReader, createEasClient } from "../../modules/data/graphql-client";
import {
  applyAttestationFilters,
  extractWorkMetadata,
  getWorkActionDomains,
} from "../../modules/data/hypercerts";
import type { AttestationFilters, HypercertAttestation } from "../../types/hypercerts";
import { STALE_TIME_MEDIUM } from "../../config/query-keys/constants";
import { hypercertsKeys } from "../../config/query-keys/hypercert";

export interface UseAttestationsResult {
  attestations: HypercertAttestation[];
  isLoading: boolean;
  error: Error | null;
  hasError: boolean;
  /** Triggers a refetch and returns a promise that resolves when complete */
  refetch: () => Promise<HypercertAttestation[]>;
}

export type { AttestationFilters };

/**
 * Fetches approved work attestations for a garden.
 *
 * Uses the same data fetching approach as useWorks - fetches works and approvals
 * from EAS, joins them, and filters for approved status.
 */
export function useAttestations(
  gardenId?: string,
  filters?: AttestationFilters
): UseAttestationsResult {
  const chainId = DEFAULT_CHAIN_ID;
  const visibility = useWorkVisibility(chainId);

  const query = useQuery({
    queryKey: hypercertsKeys.attestations(gardenId, filters),
    queryFn: async ({ signal }): Promise<HypercertAttestation[]> => {
      if (!gardenId) return [];

      // Fetch works and approvals in parallel - same as useWorks
      const [works, approvals] = await Promise.all([
        getWorks(gardenId, chainId, cancellableReader(createEasClient(chainId), signal)),
        getWorkApprovals(undefined, chainId),
      ]);

      // Build approval map by workUID - same join logic as useWorks
      const approvalMap = new Map(approvals.map((approval) => [approval.workUID, approval]));
      const workDomains = await getWorkActionDomains(works, chainId);

      // Join works with approvals and filter for approved
      const attestations: HypercertAttestation[] = [];

      for (const work of works) {
        const approval = approvalMap.get(work.id);

        // Skip works without approval or not approved
        if (!approval || !approval.approved) {
          continue;
        }

        const metadata = extractWorkMetadata(work.metadata);

        attestations.push({
          id: approval.id,
          uid: approval.id,
          workUid: work.id,
          gardenId: work.gardenAddress,
          title: work.title || "Untitled work",
          actionType: metadata.actionType,
          domain: workDomains.get(work.actionUID),
          workScope: metadata.workScope ?? [],
          gardenerAddress: work.gardenerAddress as Address,
          gardenerName: null,
          mediaUrls: work.media ?? [],
          metrics: metadata.metrics ?? null,
          createdAt: work.createdAt,
          approvedAt: approval.createdAt,
          approvedBy: approval.stewardAddress as Address,
          feedback: approval.feedback || null,
        });
      }

      // Sort by approvedAt descending (most recent first)
      attestations.sort((a, b) => b.approvedAt - a.approvedAt);

      return applyAttestationFilters(attestations, filters);
    },
    enabled: Boolean(gardenId),
    staleTime: STALE_TIME_MEDIUM,
  });

  return {
    attestations: (query.data ?? []).filter((attestation) =>
      visibility.isVisible(attestation.workUid)
    ),
    isLoading: query.isLoading || (!visibility.isReady && visibility.isLoading),
    error: visibility.error ?? (query.error as Error) ?? null,
    hasError: Boolean(query.error) || (!visibility.isReady && !visibility.isLoading),
    refetch: async () => {
      try {
        const refreshed = await visibility.refetch();
        const snapshot = refreshed.data ?? visibility.snapshot;
        if (!snapshot) throw refreshed.error ?? new Error("Work visibility could not be read");
        const result = await query.refetch();
        return (result.data ?? []).filter((attestation) =>
          isWorkVisible(attestation.workUid, snapshot)
        );
      } catch (error) {
        logger.error("[useAttestations] Refetch failed", {
          gardenId,
          filters,
          error: error instanceof Error ? error.stack || error.message : String(error),
        });
        throw error;
      }
    },
  };
}
