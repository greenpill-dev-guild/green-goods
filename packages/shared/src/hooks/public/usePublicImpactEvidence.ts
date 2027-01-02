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
 * otherwise take records off the page. Of the ledger already held, the records
 * still public stay (`publicRefresh`): a garden hidden since, a record excluded
 * since and a work turned down since leave it. When the garden list, the
 * approvals or the exclusions cannot be read, no held record is shown.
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
import {
  createPublicReportingRead,
  type PublicReportingRead,
} from "../../modules/commitment-pooling/public-record-exclusions";
import {
  certificateBundle,
  getPublicGardenAssessments,
  getPublicGardenHypercerts,
  isBundlePublic,
} from "./publicReportingRecords";
import { getActions, getGardens } from "../../modules/data/greengoods";
import { cancellableReader, greenGoodsIndexer } from "../../modules/data/graphql-client";
import { confirmLastApprovedWorks, fetchListedApprovedWorks } from "./listedApprovedWorks";
import { PublicRefreshError, publicData, publicPlaceholder, publicRead } from "./publicRefresh";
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

/**
 * The held ledger without the records that are no longer public. `listed` and `works` are the
 * gardens and the approved work of this refresh, and `reread` the ids it read, by kind and garden.
 * A record this refresh could not read again stays only while nothing has excluded it.
 */
function keepPublicRecords(
  held: PublicImpactSlice,
  listed: readonly { id: string }[],
  works: readonly { id: string }[],
  links: Awaited<ReturnType<PublicReportingRead["links"]>>,
  reread: ReadonlyMap<string, ReadonlySet<string>> = new Map()
): PublicImpactSlice {
  const gardenIds = new Set(listed.map((garden) => garden.id.toLowerCase()));
  const workIds = new Set(works.map((work) => `work:${work.id}`));

  const records = held.records.filter((record) => {
    const garden = record.gardenId.toLowerCase();
    if (!gardenIds.has(garden)) return false;
    if (record.kind === "work") return workIds.has(record.id);
    const read = reread.get(`${record.kind}:${garden}`);
    if (read) return read.has(record.id);
    return record.kind === "certificate"
      ? isBundlePublic(record.bundle, links)
      : !links.assessmentUIDs.has((record.easUid ?? "").toLowerCase());
  });
  const certificates = (list: readonly PublicImpactEvidenceRecord[]) =>
    list.filter((record) => record.kind === "certificate").length;
  const removed = held.records.length - records.length;

  return {
    ...held,
    records,
    totalFetchedRecords: held.totalFetchedRecords - removed,
    // Certificates past the record cap are counted but not held, so they cannot be checked.
    certificateCount:
      held.certificateCount === certificates(held.records) ? certificates(records) : null,
    partialData: held.partialData || removed > 0,
    status: records.length === 0 ? "error" : removed > 0 ? "partial" : held.status,
  };
}

export function usePublicImpactEvidence(options: UsePublicImpactEvidenceOptions = {}) {
  const chainId = options.chainId ?? DEFAULT_CHAIN_ID;
  const page = Math.max(1, options.page ?? 1);
  const pageSize = Math.max(1, options.pageSize ?? PUBLIC_IMPACT_DEFAULT_PAGE_SIZE);
  const queryClient = useQueryClient();
  const queryKey = publicKeys.impactEvidence(chainId, page, pageSize);

  const query = useQuery({
    queryKey,
    queryFn: publicRead<PublicImpactSlice>(queryClient, queryKey, async ({ signal }) => {
      const reporting = createPublicReportingRead(chainId);
      const gardens = await getGardens(cancellableReader(greenGoodsIndexer, signal));
      // Same predicate the archive and the proof counters use. A garden hidden
      // from the website must not leak back in through its work records.
      const visibleGardens = gardens.filter(isGardenPubliclyVisible);

      // First pass: pull all approved Work, through the read the page's other
      // aggregates share, to determine recency-ordered Garden caps. Work that
      // cannot be read, or whose decision cannot, is missing evidence, so the
      // ledger says it is partial.
      const gardenIds = visibleGardens.map((garden) => garden.id);
      const read = await fetchListedApprovedWorks(queryClient, gardenIds, chainId, reporting);
      const held = queryClient.getQueryData<PublicImpactSlice>(queryKey);
      const holdsRecords = held !== undefined && held.status !== "error" && held.records.length > 0;
      const { works } =
        holdsRecords && read.error
          ? await confirmLastApprovedWorks(queryClient, gardenIds, chainId, reporting)
          : read;
      if (read.partial && works.length === 0) {
        throw new Error("Public garden work could not be fully loaded", { cause: read.error });
      }
      const listedGardens = filterGardensWithApprovedWork(visibleGardens, works);
      if (read.partial && holdsRecords) {
        throw new PublicRefreshError(
          keepPublicRecords(held, listedGardens, works, await reporting.links()),
          read.error ?? new Error("Some approval decisions could not be read")
        );
      }

      const latestWorkByGarden = new Map<string, number>();
      for (const work of works) {
        const key = work.gardenAddress.toLowerCase();
        latestWorkByGarden.set(key, Math.max(latestWorkByGarden.get(key) ?? 0, work.createdAt));
      }

      const gardenSources = listedGardens.map((garden) => ({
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
        if (lost) {
          const reread = new Map<string, Set<string>>();
          cappedGardenSources.forEach((garden, index) => {
            const reads = {
              assessment: assessmentResults[index],
              certificate: hypercertResults[index],
            };
            for (const [kind, result] of Object.entries(reads)) {
              if (result?.status !== "fulfilled") continue;
              const ids = result.value.map(({ id }) => `${kind}:${id}`);
              reread.set(`${kind}:${garden.id.toLowerCase()}`, new Set(ids));
            }
          });
          throw new PublicRefreshError(
            keepPublicRecords(held, listedGardens, works, await reporting.links(), reread),
            lost.reason
          );
        }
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
            bundle: certificateBundle(cert),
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
        partialData: easFailed || certFailed || read.partial,
      });
    }),
    staleTime: STALE_TIME_RARE,
    placeholderData: publicPlaceholder,
  });
  return { ...query, data: publicData(query) };
}
