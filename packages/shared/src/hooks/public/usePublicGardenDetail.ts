/**
 * usePublicGardenDetail — single-garden read for the public `/gardens/:id` page.
 *
 * Composes:
 *   - **Envio indexer** (`getGardens`): garden record + role addresses.
 *   - **EAS** (`getWorks`, then `readApprovedWorks`): the garden's approved
 *     field notes. Tests and records held for review stay out, as do pending
 *     and rejected approval decisions. The caller owns
 *     the visible window (see `fieldNotes`).
 *   - **EAS** (`getGardenAssessments`): evaluator-attestation count, used by
 *     the "Verified Site" badge on the public detail page.
 *
 * Both EAS reads are best-effort, and a failed read returns an empty list. That
 * is indistinguishable from a genuinely empty garden, so failures are reported
 * on `partialData` / `unavailableSources` rather than only logged. A decision
 * that cannot be read counts as a failed works read: its work stays off the
 * page, and the page cannot claim the notes it shows are all there are.
 *
 * A first read that lost a source is shown as it is and read once more a second
 * later, the wait the query client gives a timed-out read. A refresh that lost a
 * source this garden's record already has fails instead, and `isError` says the
 * record is not current. Of that source it keeps what is still public
 * (`publicRefresh`): notes still approved and not excluded, assessments not
 * excluded. When that cannot be checked the source is unavailable, and when the
 * garden list cannot be read nothing held is shown.
 *
 * No auth path. The slug parameter accepts either a derived slug ("pacific-
 * northwest-conservatory") or a raw garden address (fallback when the slug
 * collides or hasn't been registered yet).
 *
 * ### Indexer-scope gaps surfaced here
 *
 * - **No on-chain `slug`** — we resolve via `deriveSlug(name)` then fall
 *   back to address match. The Seasons primitive (when it lands) should
 *   move slug onto the contract.
 * - **No assessment detail in indexer** — `GardenAssessment` lives entirely
 *   in EAS; this hook returns an aggregate count only. Detail pages can
 *   call `useGardenAssessments` (auth-gated) for the full attestation list.
 * - **Hypercert linkage** is in the indexer (`Hypercert.garden`) but display
 *   metadata (image, description) is intentionally out-of-scope per the
 *   indexer boundary, so this hook does not surface hypercerts. Use
 *   `useHypercerts({ gardenId })` for that path.
 */

import { workToFieldNote } from "./fieldNote";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getEASConfig } from "../../config/blockchain";
import { DEFAULT_CHAIN_ID } from "../../config/default-chain";
import { isGardenPubliclyReachable, isGardenUnlisted } from "../../config/garden-visibility";
import { publicKeys } from "../../config/query-keys/public";
import { STALE_TIME_RARE } from "../../config/query-keys/constants";
import { getAssessmentSchemas } from "../../modules/assessment/schemas";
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
import type { Address, Garden } from "../../types/domain";
import { isZeroBytes32 } from "../../utils/blockchain/bytes";
import { lostRefresh, PublicRefreshError, rejectRefresh } from "./publicRefresh";
import { publicGardenHelpers } from "./usePublicGardens";

export { PublicRefreshError };

export interface PublicFieldNote {
  id: string;
  title: string;
  feedback: string;
  metadata: string;
  media: string[];
  gardenerAddress: Address;
  gardenAddress: Address;
  actionUID: number;
  /** Seconds since epoch (EAS native unit). */
  createdAt: number;
}

/**
 * Which best-effort EAS reads failed. A failed read yields an empty list, which
 * is indistinguishable from a genuinely empty garden — so callers that publish
 * counts need to know the difference before claiming zero.
 */
export interface PublicGardenUnavailableSources {
  works: boolean;
  assessments: boolean;
}

export interface PublicGardenDetail {
  garden: Garden | null;
  /**
   * Every public field note for the garden, newest first. Callers own the
   * visible window: the query key does not carry a page size, so a caller that
   * asked the hook to slice could never widen the slice without a refetch.
   */
  fieldNotes: PublicFieldNote[];
  /**
   * People with the gardener or steward role in this garden, each address
   * once: the count the garden's card shows (`PublicGardenSummary.gardenerCount`),
   * read from the role lists and not from approved work.
   */
  gardenerCount: number;
  /** Count of evaluator attestations published for this garden (EAS). */
  assessmentCount: number;
  /** The assessments behind `assessmentCount`, so a later read can check them again. */
  assessmentUIDs?: readonly string[];
  /** Total field-note count. Equal to `fieldNotes.length`; kept for callers that render "N of M". */
  totalFieldNotes: number;
  /** True when either EAS read failed. Same name and meaning as `usePublicImpactEvidence`. */
  partialData: boolean;
  unavailableSources: PublicGardenUnavailableSources;
  /**
   * The garden is kept out of the public lists but opens by its own link. The
   * page says so and asks crawlers not to index it.
   */
  unlisted: boolean;
}

/**
 * `publicData` for this page's record alone. Its garden's address becomes the share link the
 * browser stores, and code scanning reads a selector shared with the certificate query as
 * certificates stored in clear text. Only the failures go through the shared rule.
 */
function detailToShow(query: {
  data: PublicGardenDetail | undefined;
  error: unknown;
  failureReason: unknown;
}): PublicGardenDetail | undefined {
  const lost = lostRefresh<PublicGardenDetail>(query);
  if (lost) return lost.confirmed;
  return query.error ? undefined : query.data;
}

/** How soon a first read that lost a source is read again: the query client's first retry delay. */
const PARTIAL_REREAD_MS = 1_000;

export interface UsePublicGardenDetailOptions {
  chainId?: number;
}

export function usePublicGardenDetail(
  slugOrAddress: string | undefined,
  options: UsePublicGardenDetailOptions = {}
) {
  const chainId = options.chainId ?? DEFAULT_CHAIN_ID;
  const lookup = slugOrAddress?.trim().toLowerCase() ?? "";
  const queryClient = useQueryClient();
  const queryKey = publicKeys.gardenDetail(lookup || "none", chainId);

  const query = useQuery({
    queryKey,
    enabled: lookup.length > 0,
    queryFn: async ({ signal }): Promise<PublicGardenDetail> => {
      // Resolve against the reachable set. A garden hidden everywhere has no
      // page at all; one kept off the lists still opens by its own link, and
      // says it is unlisted (decision § 1 row 36 of the pooling QA plan).
      const gardens = (
        await getGardens(cancellableReader(greenGoodsIndexer, signal)).catch(
          rejectRefresh(queryClient, queryKey)
        )
      ).filter(isGardenPubliclyReachable);
      // Names are steward-editable, so a slug can collide. A listed garden
      // keeps its slug; an unlisted one answers to it only when no listed
      // garden does and no other unlisted one shares it.
      const bySlug = gardens.filter(
        (g) => publicGardenHelpers.deriveSlug(g.name ?? "", g.id).toLowerCase() === lookup
      );
      const unlistedBySlug = bySlug.filter(isGardenUnlisted);

      const matched =
        gardens.find((g) => g.id.toLowerCase() === lookup) ??
        bySlug.find((g) => !isGardenUnlisted(g)) ??
        (unlistedBySlug.length === 1 ? unlistedBySlug[0] : null);

      if (!matched) {
        return {
          garden: null,
          fieldNotes: [],
          gardenerCount: 0,
          assessmentCount: 0,
          totalFieldNotes: 0,
          partialData: false,
          unavailableSources: { works: false, assessments: false },
          unlisted: false,
        };
      }

      // EAS reads: works for this garden + assessment summary. Both are
      // best-effort so a single source outage doesn't blank the page. Each
      // failure is reported on `unavailableSources` — an empty list from a
      // failed read means "we don't know", and a public page that renders it
      // as 0 states something it cannot support.
      const reporting = createPublicReportingRead(chainId);
      const [worksResult, assessmentsResult] = await Promise.allSettled([
        getWorks(matched.id, chainId, cancellableReader(createEasClient(chainId), signal)).then(
          (works) => readPublicApprovedWorks(works, chainId, reporting)
        ),
        getPublicGardenAssessments(matched.id, chainId, reporting),
      ]);

      let publicWorks = worksResult.status === "fulfilled" ? worksResult.value.works : [];
      let assessmentUIDs =
        assessmentsResult.status === "fulfilled"
          ? assessmentsResult.value.map((assessment) => assessment.id)
          : [];

      // A rejected read is not the only way to not-know. A work whose decision
      // could not be read is left out (`partial`), and both readers return a
      // fulfilled `[]` when their schema UID is unset on this chain, which
      // `allSettled` cannot distinguish from a genuinely empty garden — and a
      // page that renders that as 0 states something it cannot support, which
      // is the whole point of these flags.
      const easConfig = getEASConfig(chainId);
      const unavailableSources: PublicGardenUnavailableSources = {
        works:
          worksResult.status === "rejected" ||
          worksResult.value.partial ||
          isZeroBytes32(easConfig.WORK.uid),
        assessments:
          assessmentsResult.status === "rejected" || getAssessmentSchemas(easConfig).length === 0,
      };

      if (worksResult.status === "rejected") {
        logger.warn("[usePublicGardenDetail] EAS works fetch failed", {
          error: worksResult.reason,
          garden: matched.id,
        });
      }
      if (assessmentsResult.status === "rejected") {
        logger.warn("[usePublicGardenDetail] EAS assessments fetch failed", {
          error: assessmentsResult.reason,
          garden: matched.id,
        });
      }

      // A name can move to another garden between reads, and the record held under
      // it then belongs to the old one.
      const previous = queryClient.getQueryData<PublicGardenDetail>(queryKey);
      const held = previous?.garden?.id === matched.id ? previous : undefined;
      let lost: unknown;
      if (held && assessmentsResult.status === "rejected" && !held.unavailableSources.assessments) {
        lost = assessmentsResult.reason;
        const excluded = await reporting.links().then(
          (links) => links.assessmentUIDs,
          () => undefined
        );
        const kept =
          excluded && held.assessmentUIDs?.filter((id) => !excluded.has(id.toLowerCase()));
        assessmentUIDs = kept ?? [];
        unavailableSources.assessments = kept === undefined;
      }
      if (held && unavailableSources.works && !held.unavailableSources.works) {
        if (worksResult.status === "rejected") {
          lost = worksResult.reason;
          // The contracts never let a work be revoked, so only its approval and exclusion can change.
          const kept = await readPublicApprovedWorks(held.fieldNotes, chainId, reporting).catch(
            () => undefined
          );
          publicWorks = kept?.works ?? [];
          unavailableSources.works = kept?.partial ?? true;
        } else {
          lost = new Error("Some of the garden's approval decisions could not be read");
        }
      }

      // Sort newest first. No cap: the query key carries no page size, so a
      // caller that wanted more than a hook-side slice could never get it
      // without a second fetch. The full set is already in memory here.
      const sortedWorks = [...publicWorks].sort((a, b) => b.createdAt - a.createdAt);
      const fieldNotes = sortedWorks.map(workToFieldNote);

      const detail: PublicGardenDetail = {
        garden: matched,
        fieldNotes,
        gardenerCount: publicGardenHelpers.gardenerAddresses(matched).length,
        assessmentCount: assessmentUIDs.length,
        assessmentUIDs,
        totalFieldNotes: fieldNotes.length,
        partialData: unavailableSources.works || unavailableSources.assessments,
        unavailableSources,
        unlisted: isGardenUnlisted(matched),
      };
      if (lost) throw new PublicRefreshError(detail, lost);
      return detail;
    },
    staleTime: STALE_TIME_RARE,
    // Once: after this read answers the count is two, and after it fails the status is an error.
    refetchInterval: ({ state }) =>
      state.data?.partialData && state.dataUpdateCount === 1 && state.status === "success"
        ? PARTIAL_REREAD_MS
        : false,
  });
  return { ...query, data: detailToShow(query) };
}
