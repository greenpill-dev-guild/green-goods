/**
 * usePublicImpactEvidence - visitor-safe evidence slice for `/impact`.
 *
 * Aggregates three record kinds into a single ledger:
 *   - **Assessment** — EAS attestations against the Assessment schema
 *   - **Work** — EAS attestations against the Work schema (carries media),
 *     approved work only; pending and rejected work is not public
 *   - **Certificate** — Impact Certificates (Hypercerts indexed via Envio)
 *
 * Cycle order on the Impact page is Assessment → Work → Certificate, but the
 * ledger is sorted by `createdAt desc` so the most recent activity surfaces
 * first regardless of kind. The `kind` discriminator lets the UI filter the
 * list per stage without reshaping the data.
 *
 * V1 keeps deterministic local caps (50 candidate Gardens, 100 records per
 * kind during the slice step) so a single Garden with many records doesn't
 * starve the rest. Each source is fetched in parallel with `allSettled`, and
 * failures degrade to `partialData: true` rather than failing the whole page.
 *
 * Two failures are the query's own: no work read at all, which would otherwise
 * publish an empty ledger, and a refresh that lost a source, which would
 * otherwise take records off the page. The ledger already held stays.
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
import { getPublicGardenAssessments, getPublicGardenHypercerts } from "./publicReportingRecords";
import { getActions, getGardens } from "../../modules/data/greengoods";
import { cancellableReader, greenGoodsIndexer } from "../../modules/data/graphql-client";
import { fetchListedApprovedWorks } from "./listedApprovedWorks";
import {
  createPublicImpactSlice,
  PUBLIC_IMPACT_CERTIFICATE_FETCH_CAP,
  PUBLIC_IMPACT_DEFAULT_PAGE_SIZE,
  PUBLIC_IMPACT_GARDEN_FETCH_CAP,
  type PublicImpactEvidenceRecord,
  type PublicImpactSlice,
} from "../../public-contracts/public-impact";
import type { Domain } from "../../types/domain";

export interface UsePublicImpactEvidenceOptions {
  page?: number;
  pageSize?: number;
  chainId?: number;
}

export function usePublicImpactEvidence(options: UsePublicImpactEvidenceOptions = {}) {
  const chainId = options.chainId ?? DEFAULT_CHAIN_ID;
  const page = Math.max(1, options.page ?? 1);
  const pageSize = Math.max(1, options.pageSize ?? PUBLIC_IMPACT_DEFAULT_PAGE_SIZE);
  const queryClient = useQueryClient();
  const queryKey = publicKeys.impactEvidence(chainId, page, pageSize);

  return useQuery({
    queryKey,
    queryFn: async ({ signal }): Promise<PublicImpactSlice> => {
      const reporting = createPublicReportingRead(chainId);
      const gardens = await getGardens(cancellableReader(greenGoodsIndexer, signal));
      // Same predicate the archive and the proof counters use. A garden hidden
      // from the website must not leak back in through its work records.
      const visibleGardens = gardens.filter(isGardenPubliclyVisible);

      // First pass: pull all approved Work, through the read the page's other
      // aggregates share, to determine recency-ordered Garden caps. Work that
      // cannot be read, or whose decision cannot, is missing evidence, so the
      // ledger says it is partial.
      const {
        works,
        partial: worksPartial,
        error: worksError,
      } = await fetchListedApprovedWorks(
        queryClient,
        visibleGardens.map((garden) => garden.id),
        chainId,
        reporting
      );
      const held = queryClient.getQueryData<PublicImpactSlice>(queryKey);
      const holdsRecords = held !== undefined && held.status !== "error" && held.records.length > 0;
      if (worksPartial && (works.length === 0 || holdsRecords)) {
        throw new Error("Public garden work could not be fully loaded", { cause: worksError });
      }

      const latestWorkByGarden = new Map<string, number>();
      for (const work of works) {
        const key = work.gardenAddress.toLowerCase();
        latestWorkByGarden.set(key, Math.max(latestWorkByGarden.get(key) ?? 0, work.createdAt));
      }

      const gardenSources = filterGardensWithApprovedWork(visibleGardens, works).map((garden) => ({
        id: garden.id,
        address: garden.id,
        name: garden.name,
        location: garden.location,
        latestActivityAt:
          latestWorkByGarden.get(garden.id.toLowerCase()) ??
          Math.floor((garden.createdAt ?? Date.now()) / 1000),
      }));

      const cappedGardenSources = [...gardenSources]
        .sort((left, right) => {
          const activityDelta = (right.latestActivityAt ?? 0) - (left.latestActivityAt ?? 0);
          if (activityDelta !== 0) return activityDelta;
          return left.id.localeCompare(right.id);
        })
        .slice(0, PUBLIC_IMPACT_GARDEN_FETCH_CAP);

      // Second pass: fetch assessments + certificates per capped Garden in
      // parallel, plus the Action catalogue once. The Actions fetch lets us
      // tag each Work record with its true domain — Work attestations carry
      // `actionUID` but no `domain` field of their own.
      const [assessmentResults, hypercertResults, actions] = await Promise.all([
        Promise.allSettled(
          cappedGardenSources.map((garden) =>
            getPublicGardenAssessments(garden.id, chainId, reporting)
          )
        ),
        Promise.allSettled(
          // One past the cap tells a Garden at the cap from one beyond it.
          cappedGardenSources.map((garden) =>
            getPublicGardenHypercerts(
              garden.id,
              chainId,
              PUBLIC_IMPACT_CERTIFICATE_FETCH_CAP + 1,
              reporting
            )
          )
        ),
        getActions().catch((error) => {
          logger.warn("[usePublicImpactEvidence] action catalogue fetch failed", { error });
          return [] as Awaited<ReturnType<typeof getActions>>;
        }),
      ]);

      // Action ids in the indexer are chainId-prefixed (`${chainId}-${actionUID}`)
      // so we can't match Work.actionUID directly — the lookup key has to be
      // assembled the same way the indexer keys its rows.
      const actionDomainByCompositeId = new Map<string, Domain | null>(
        actions.map((action) => [action.id, action.domain])
      );

      const easFailed = assessmentResults.some((result) => result.status === "rejected");
      const certFailed = hypercertResults.some((result) => result.status === "rejected");
      const certCapped = hypercertResults.some(
        (result) =>
          result.status === "fulfilled" && result.value.length > PUBLIC_IMPACT_CERTIFICATE_FETCH_CAP
      );
      if (easFailed) {
        logger.warn("[usePublicImpactEvidence] one or more EAS assessment reads failed");
      }
      if (certFailed) {
        logger.warn("[usePublicImpactEvidence] one or more Hypercert reads failed");
      }
      if (holdsRecords) {
        const lost = [...assessmentResults, ...hypercertResults].find(
          (result) => result.status === "rejected"
        );
        if (lost) throw lost.reason;
      }

      const records: PublicImpactEvidenceRecord[] = [];
      const gardenById = new Map(
        cappedGardenSources.map((garden) => [garden.id.toLowerCase(), garden])
      );

      // Assessments — title + description; no media (CID-only).
      assessmentResults.forEach((result, index) => {
        if (result.status !== "fulfilled") return;
        const garden = cappedGardenSources[index];
        if (!garden) return;
        for (const assessment of result.value) {
          records.push({
            id: `assessment:${assessment.id}`,
            kind: "assessment",
            gardenId: garden.id,
            gardenName: garden.name,
            title: assessment.title,
            domain: assessment.domain,
            summary: assessment.description,
            timeWindow: { start: assessment.startDate, end: assessment.endDate },
            easUid: assessment.id,
            sourceAvailable: Boolean(assessment.assessmentConfigCID),
            createdAt: assessment.createdAt,
          });
        }
      });

      // Work — first-class evidence, carries `media[]` from the EAS Work schema.
      const cappedGardenIds = new Set(cappedGardenSources.map((garden) => garden.id.toLowerCase()));
      for (const work of works) {
        const gardenKey = work.gardenAddress.toLowerCase();
        if (!cappedGardenIds.has(gardenKey)) continue;
        const gardenContext = gardenById.get(gardenKey);
        if (!gardenContext) continue;
        records.push({
          id: `work:${work.id}`,
          kind: "work",
          gardenId: gardenContext.id,
          gardenName: gardenContext.name,
          title: work.title,
          // Unknown domains surface as undefined here — the /impact domain filters
          // then exclude the record from named-domain tabs while "All" keeps it.
          domain: actionDomainByCompositeId.get(`${chainId}-${work.actionUID}`) ?? undefined,
          summary: work.feedback,
          media: work.media,
          easUid: work.id,
          sourceAvailable: work.media.length > 0 || Boolean(work.metadata),
          createdAt: work.createdAt,
        });
      }

      // Certificates — Hypercert mints. `imageUri` is optional but common.
      hypercertResults.forEach((result, index) => {
        if (result.status !== "fulfilled") return;
        const garden = cappedGardenSources[index];
        if (!garden) return;
        for (const cert of result.value.slice(0, PUBLIC_IMPACT_CERTIFICATE_FETCH_CAP)) {
          records.push({
            id: `certificate:${cert.id}`,
            kind: "certificate",
            gardenId: garden.id,
            gardenName: garden.name,
            title: cert.title ?? `Impact Certificate · ${cert.tokenId.toString()}`,
            summary: cert.description ?? undefined,
            media: cert.imageUri ? [cert.imageUri] : undefined,
            hypercertId: cert.id,
            sourceAvailable: Boolean(cert.metadataUri),
            createdAt: cert.mintedAt,
          });
        }
      });

      records.sort((left, right) => right.createdAt - left.createdAt);

      return createPublicImpactSlice({
        gardens: gardenSources,
        records,
        page,
        pageSize,
        easFailed,
        certificatesFailed: certFailed,
        certificatesCapped: certCapped,
        partialData: easFailed || certFailed || worksPartial,
      });
    },
    staleTime: STALE_TIME_RARE,
    placeholderData: (previousData) => previousData ?? undefined,
  });
}
