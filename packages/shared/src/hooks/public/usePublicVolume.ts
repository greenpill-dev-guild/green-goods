/**
 * usePublicVolume — Season-scoped wrapper for the Living Archive's
 * `Vol. <N>` editorial framing.
 *
 * Composes:
 *   - **Envio indexer** (`getGardens`): garden roster used to find which
 *     gardens were active in the volume window.
 *   - **EAS** (`getWorks`, then `readApprovedWorks`; `getGardenAssessments`):
 *     activity within the volume's time window, from approved work and the
 *     assessments of listed gardens only.
 *
 * No auth path. v1 implements **Season One: Onboarding & Cultivation**, a
 * network-wide program period, with a hardcoded start/open-end window keyed
 * off the pilot launch date. A program period spans gardens, so it is not the
 * ontology's Season (`entity:season`), which is one garden pool's Season-type
 * commitment cycle. When a network program-period record exists, this hook
 * should derive the window from it rather than the constants below.
 *
 * ### Indexer-scope gaps surfaced here
 *
 * - **No program-period record yet.** The start/end window below is a
 *   hardcode. Pages can still render `Vol. I — Onboarding & Cultivation`
 *   as the volume label.
 * - Gardens active in the window are derived by the presence of any
 *   `Work` attestation in EAS that falls inside the window. There is no
 *   cheap "first-seen" index.
 */

import { useQuery } from "@tanstack/react-query";

import { DEFAULT_CHAIN_ID } from "../../config/default-chain";
import { isGardenPubliclyVisible } from "../../config/garden-visibility";
import { publicKeys } from "../../config/query-keys/public";
import { STALE_TIME_RARE } from "../../config/query-keys/constants";
import { logger } from "../../modules/app/logger";
import { createPublicReportingRead } from "../../modules/commitment-pooling/public-record-exclusions";
import { getPublicGardenAssessments, readPublicApprovedWorks } from "./publicReportingRecords";
import { getWorks } from "../../modules/data/eas";
import { getGardens } from "../../modules/data/greengoods";
import {
  cancellableReader,
  createEasClient,
  greenGoodsIndexer,
} from "../../modules/data/graphql-client";
import type { Address } from "../../types/domain";

export const SEASON_ONE_VOLUME_ID = 1 as const;

/**
 * Season One window: start = 2025-04-01 UTC (pilot launch); end = `null`
 * meaning "still open". Update once a network program-period record holds the
 * canonical timestamps.
 */
export const SEASON_ONE_WINDOW = {
  label: "Season One: Onboarding & Cultivation",
  /** Pilot launch — 2025-04-01T00:00:00Z. */
  startSeconds: 1_743_465_600,
  /** Open-ended; `null` = no upper bound. */
  endSeconds: null as number | null,
} as const;

interface VolumeMetadata {
  id: number;
  label: string;
  startSeconds: number;
  endSeconds: number | null;
}

const VOLUMES: ReadonlyMap<number, VolumeMetadata> = new Map([
  [
    SEASON_ONE_VOLUME_ID,
    {
      id: SEASON_ONE_VOLUME_ID,
      label: SEASON_ONE_WINDOW.label,
      startSeconds: SEASON_ONE_WINDOW.startSeconds,
      endSeconds: SEASON_ONE_WINDOW.endSeconds,
    },
  ],
]);

export interface PublicVolumeActiveGarden {
  id: string;
  address: Address;
  name: string;
  location: string;
  bannerImage: string;
}

export interface PublicVolume {
  id: number;
  label: string;
  startSeconds: number;
  endSeconds: number | null;
  activeGardens: PublicVolumeActiveGarden[];
  /** Distinct gardener addresses with at least one approved work in the window. */
  contributorCount: number;
  /** Approved `Work` attestations within the window. */
  actionCount: number;
  /** Listed gardens' `GardenAssessment` attestations within the window. */
  attestationCount: number;
  /**
   * A read failed or a decision could not be read, so the counts above may be
   * missing records; a caller that publishes them must not claim they are complete.
   */
  partialData: boolean;
}

export function usePublicVolume(volumeId: number, chainId: number = DEFAULT_CHAIN_ID) {
  return useQuery({
    queryKey: publicKeys.volume(chainId, volumeId),
    queryFn: async ({ signal }): Promise<PublicVolume | null> => {
      const meta = VOLUMES.get(volumeId);
      if (!meta) return null;

      const inWindow = (timeSeconds: number): boolean => {
        if (timeSeconds < meta.startSeconds) return false;
        if (meta.endSeconds !== null && timeSeconds > meta.endSeconds) return false;
        return true;
      };

      const gardens = await getGardens(cancellableReader(greenGoodsIndexer, signal));
      const initializedGardens = gardens.filter(isGardenPubliclyVisible);

      if (initializedGardens.length === 0) {
        return {
          id: meta.id,
          label: meta.label,
          startSeconds: meta.startSeconds,
          endSeconds: meta.endSeconds,
          activeGardens: [],
          contributorCount: 0,
          actionCount: 0,
          attestationCount: 0,
          partialData: false,
        };
      }

      const ids = initializedGardens.map((g) => g.id);
      const listed = new Set(ids.map((id) => id.toLowerCase()));

      // Both EAS reads are best-effort — surface zero counts if either fails,
      // and say so on `partialData`.
      const reporting = createPublicReportingRead(chainId);
      const [worksResult, assessmentsResult] = await Promise.allSettled([
        getWorks(ids, chainId, cancellableReader(createEasClient(chainId), signal)).then((all) =>
          readPublicApprovedWorks(all, chainId, reporting)
        ),
        getPublicGardenAssessments(undefined, chainId, reporting),
      ]);

      const works =
        worksResult.status === "fulfilled"
          ? worksResult.value.works.filter((w) => inWindow(w.createdAt))
          : [];
      const assessments =
        assessmentsResult.status === "fulfilled"
          ? assessmentsResult.value.filter(
              (a) => listed.has(a.gardenAddress.toLowerCase()) && inWindow(a.createdAt)
            )
          : [];

      if (worksResult.status === "rejected") {
        logger.warn("[usePublicVolume] EAS works fetch failed", { error: worksResult.reason });
      }
      if (assessmentsResult.status === "rejected") {
        logger.warn("[usePublicVolume] EAS assessments fetch failed", {
          error: assessmentsResult.reason,
        });
      }

      const activeGardenIds = new Set(works.map((w) => w.gardenAddress.toLowerCase()));
      const activeGardens = initializedGardens
        .filter((g) => activeGardenIds.has(g.id.toLowerCase()))
        .map<PublicVolumeActiveGarden>((g) => ({
          id: g.id,
          address: g.id as Address,
          name: g.name,
          location: g.location,
          bannerImage: g.bannerImage,
        }));

      const contributorAddresses = new Set(works.map((w) => w.gardenerAddress.toLowerCase()));

      return {
        id: meta.id,
        label: meta.label,
        startSeconds: meta.startSeconds,
        endSeconds: meta.endSeconds,
        activeGardens,
        contributorCount: contributorAddresses.size,
        actionCount: works.length,
        attestationCount: assessments.length,
        partialData:
          worksResult.status === "rejected" ||
          worksResult.value.partial ||
          assessmentsResult.status === "rejected",
      };
    },
    staleTime: STALE_TIME_RARE,
    placeholderData: (previousData) => previousData ?? undefined,
  });
}
