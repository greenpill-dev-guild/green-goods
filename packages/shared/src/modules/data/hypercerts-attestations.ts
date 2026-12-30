import { DEFAULT_CHAIN_ID } from "../../config/default-chain";
import type { EASWork } from "../../types/eas-responses";
import type { ActionDomain, HypercertAttestation } from "../../types/hypercerts";
import { logger } from "../app/logger";
import { getWorkApprovalsByUIDs, getWorksByUIDs } from "./eas";
import { getActionDomains } from "./greengoods";
import { domainToActionDomain } from "./hypercerts-filters";
import { extractWorkMetadata } from "./hypercerts-metadata";

/**
 * The domain of each work's action, keyed by action UID. A work attestation names its action but
 * no domain, and an action's domain is fixed when it is registered, so it is the work's domain.
 * When the indexer cannot be read, every domain stays unknown and the work is still listed.
 */
export async function getWorkActionDomains(
  works: readonly Pick<EASWork, "actionUID">[],
  chainId: number
): Promise<Map<number, ActionDomain>> {
  const workDomains = new Map<number, ActionDomain>();
  try {
    const actionDomains = await getActionDomains(
      works.map((work) => work.actionUID),
      chainId
    );
    for (const [actionUID, domain] of actionDomains) {
      const workDomain = domainToActionDomain(domain);
      if (workDomain) workDomains.set(actionUID, workDomain);
    }
  } catch (error) {
    logger.warn(
      "[getWorkActionDomains] Action domains could not be read; work domains stay unknown",
      {
        chainId,
        error: error instanceof Error ? error.message : String(error),
      }
    );
  }
  return workDomains;
}

/**
 * Fetches specific attestations by their UIDs.
 *
 * @param uids - Array of attestation UIDs (work approval UIDs) to fetch
 * @returns Array of approved work attestations matching the UIDs
 */
export async function getAttestationsByUIDs(uids: string[]): Promise<HypercertAttestation[]> {
  if (uids.length === 0) return [];

  try {
    // Fetch only the specific approvals by UID
    const approvals = await getWorkApprovalsByUIDs(uids);
    if (approvals.length === 0) return [];

    // Filter to only approved ones
    const approvedApprovals = approvals.filter((approval) => approval.approved);
    if (approvedApprovals.length === 0) return [];

    // Get the work UIDs we need
    const workUIDs = approvedApprovals.map((a) => a.workUID);
    const works = await getWorksByUIDs(workUIDs);

    const worksByUID = new Map(works.map((w) => [w.id, w]));
    const workDomains = await getWorkActionDomains(works, DEFAULT_CHAIN_ID);

    const attestations: HypercertAttestation[] = [];
    for (const approval of approvedApprovals) {
      const work = worksByUID.get(approval.workUID);
      if (!work) continue;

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
        gardenerAddress: work.gardenerAddress,
        gardenerName: null, // ENS lookup would need separate query
        mediaUrls: work.media ?? [],
        metrics: metadata.metrics ?? null,
        createdAt: work.createdAt,
        approvedAt: approval.createdAt,
        approvedBy: approval.stewardAddress,
        feedback: approval.feedback || null,
      });
    }

    // Sort by approvedAt descending (most recent first)
    attestations.sort((a, b) => b.approvedAt - a.approvedAt);

    return attestations;
  } catch (error) {
    logger.error("Failed to fetch attestations by UIDs from EAS", {
      source: "getAttestationsByUIDs",
      uidCount: uids.length,
      error: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
}
