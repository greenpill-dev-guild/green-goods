/**
 * usePublicStats — network-wide aggregate stats for the Living Archive's
 * "Quantifiable Restoration" panel and the landing-page Network Total tile.
 *
 * Composes:
 *   - **Envio indexer** (`getGardens`): the gardens and their gardeners.
 *   - **EAS** (`fetchListedApprovedWorks`, shared with the other public
 *     aggregates on a page; `getGardenAssessments`).
 *
 * Every count covers the gardens the website lists, the same set the archive
 * shows, and entries count approved work only. Hands at work are the
 * gardeners and stewards of those gardens, each address once.
 *
 * No auth path. Gardens and assessments settle side by side, then the listed
 * gardens' approved work is read. Every count depends on which gardens have
 * approved work, so without the garden list or that work a first read fails and
 * the page shows each count as unknown. Assessments are best-effort: a first
 * read without them leaves that one count `null`, never zero.
 *
 * A refresh that cannot read the works or the assessments fails too, and counts
 * the last ones read as far as they are still public (`publicRefresh`): a garden
 * hidden since, a record excluded since and a work turned down since leave every
 * count. When the garden list, the approvals or the exclusions cannot be read,
 * no held count is shown.
 *
 * ### Indexer-scope gaps surfaced here
 *
 * The external visual handoff surfaces several quantifiable metrics that **are not**
 * derivable from the current Envio + EAS sources. They appear in the return
 * type as `undefined` so consuming pages can render placeholder copy until
 * upstream data arrives:
 *
 * - **`carbonSequesteredTons`** — needs IoT/oracle integration (e.g. Silvi,
 *   Pachama). Out of scope for the indexer per CLAUDE.md "Indexer Boundary".
 * - **`waterRetentionPercent`** — same constraint as carbon; sensor-derived.
 * - **`speciesPlanted`** — would need either a structured field on Work
 *   submissions or a curated species registry. Neither exists today.
 * - **`areaRegeneratingSqFt`** — relies on garden geometry data we don't
 *   index. Could later be added to `Garden` metadata via ENS text records.
 *
 * The hook reports counts that **are** derivable (gardens, contributors,
 * field notes, attestations) so the page can render at least one credible
 * tile.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { DEFAULT_CHAIN_ID } from "../../config/default-chain";
import {
  filterGardensWithApprovedWork,
  isGardenPubliclyVisible,
} from "../../config/garden-visibility";
import { publicKeys } from "../../config/query-keys/public";
import { STALE_TIME_RARE } from "../../config/query-keys/constants";
import { logger } from "../../modules/app/logger";
import { createPublicReportingRead } from "../../modules/commitment-pooling/public-record-exclusions";
import { getPublicGardenAssessments } from "./publicReportingRecords";
import { getGardens } from "../../modules/data/greengoods";
import { cancellableReader, greenGoodsIndexer } from "../../modules/data/graphql-client";
import { confirmLastApprovedWorks, fetchListedApprovedWorks } from "./listedApprovedWorks";
import { PublicRefreshError, publicData, publicPlaceholder, publicRead } from "./publicRefresh";
import type { Address } from "../../types/domain";
import { publicGardenHelpers } from "./usePublicGardens";

/** `attestationCount` is `null` when it could not be established; see the file header. */
export interface PublicStats {
  gardenCount: number;
  contributorCount: number;
  fieldNoteCount: number;
  attestationCount: number | null;
  /** The assessments behind `attestationCount`, so a later read can check them again. */
  assessments?: readonly { id: string; gardenAddress: Address }[];

  // These remain `undefined` in v1; see file header for the data-source
  // requirements that would unlock each metric.
  carbonSequesteredTons?: number;
  waterRetentionPercent?: number;
  speciesPlanted?: number;
  areaRegeneratingSqFt?: number;
}

export function usePublicStats(chainId: number = DEFAULT_CHAIN_ID) {
  const queryClient = useQueryClient();
  const queryKey = publicKeys.stats(chainId);
  const query = useQuery({
    queryKey,
    queryFn: publicRead<PublicStats>(queryClient, queryKey, async ({ signal }) => {
      const reporting = createPublicReportingRead(chainId);
      const [gardensResult, assessmentsResult] = await Promise.allSettled([
        getGardens(cancellableReader(greenGoodsIndexer, signal)),
        getPublicGardenAssessments(undefined, chainId, reporting),
      ]);

      if (gardensResult.status === "rejected") {
        logger.warn("[usePublicStats] gardens fetch failed", { error: gardensResult.reason });
        throw gardensResult.reason;
      }
      if (assessmentsResult.status === "rejected") {
        logger.warn("[usePublicStats] assessments fetch failed", {
          error: assessmentsResult.reason,
        });
      }
      const held = queryClient.getQueryData<PublicStats>(queryKey);

      // Same predicate the archive and the evidence ledger use, so no headline
      // count can include a garden a visitor cannot browse, or its people and records.
      const visibleGardens = gardensResult.value.filter(isGardenPubliclyVisible);
      // The listed gardens' approved work, through the read the page's other
      // aggregates share.
      const gardenIds = visibleGardens.map((garden) => garden.id);
      const read = await fetchListedApprovedWorks(queryClient, gardenIds, chainId, reporting);
      const approved =
        held && read.error
          ? await confirmLastApprovedWorks(queryClient, gardenIds, chainId, reporting)
          : read;
      // Every count depends on establishing which gardens have approved work.
      if (approved.partial) {
        throw new Error("Public garden work could not be fully loaded", { cause: read.error });
      }
      const listedGardens = filterGardensWithApprovedWork(visibleGardens, approved.works);
      const listed = new Set(listedGardens.map((garden) => garden.id.toLowerCase()));
      const inListedGarden = (gardenAddress: string) => listed.has(gardenAddress.toLowerCase());
      const gardeners = new Set(listedGardens.flatMap(publicGardenHelpers.gardenerAddresses));

      const lostAssessments =
        assessmentsResult.status === "rejected" && held && held.attestationCount !== null;
      let assessments: PublicStats["assessments"];
      if (assessmentsResult.status === "fulfilled") {
        assessments = assessmentsResult.value;
      } else if (lostAssessments) {
        const { assessmentUIDs } = await reporting.links();
        assessments = held.assessments?.filter(({ id }) => !assessmentUIDs.has(id.toLowerCase()));
      }
      const counted = assessments
        ?.filter((assessment) => inListedGarden(assessment.gardenAddress))
        .map(({ id, gardenAddress }) => ({ id, gardenAddress }));

      const stats: PublicStats = {
        gardenCount: listedGardens.length,
        contributorCount: gardeners.size,
        fieldNoteCount: approved.works.filter((work) => inListedGarden(work.gardenAddress)).length,
        attestationCount: counted?.length ?? null,
        assessments: counted,
        // Oracle-derived metrics intentionally left undefined — see header.
      };
      const lost = read.error ?? (lostAssessments ? assessmentsResult.reason : undefined);
      if (lost) throw new PublicRefreshError(stats, lost);
      return stats;
    }),
    staleTime: STALE_TIME_RARE,
    placeholderData: publicPlaceholder,
  });
  return { ...query, data: publicData(query) };
}
