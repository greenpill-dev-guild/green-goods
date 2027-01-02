import { publicWorkReviewStatus } from "../../config/public-record-visibility";
import {
  createPublicReportingRead,
  publicRehearsalRecordLinks,
  type PublicReportingRead,
} from "../../modules/commitment-pooling/public-record-exclusions";
import { getGardenAssessments } from "../../modules/data/eas";
import { getGardenHypercerts } from "../../modules/data/hypercerts-fetch";
import { readApprovedWorks } from "../../modules/work/work-list";
import type { EASWork } from "../../types/eas-responses";
import type { HypercertRecord } from "../../types/hypercerts";

/** Public eligibility follows explicit review and indexed rehearsal relationships. */
export async function readPublicApprovedWorks(
  works: EASWork[],
  chainId: number,
  reporting: PublicReportingRead = createPublicReportingRead(chainId)
) {
  const eligible = works.filter((work) => publicWorkReviewStatus(work, chainId) === undefined);
  if (eligible.length === 0) return { works: [], partial: false };
  const links = await reporting.links();
  return readApprovedWorks(
    eligible.filter((work) => !links.workUIDs.has(work.id.toLowerCase())),
    chainId
  );
}

export async function getPublicGardenAssessments(
  gardenId: string | undefined,
  chainId: number,
  reporting: PublicReportingRead = createPublicReportingRead(chainId)
) {
  const [assessments, rows] = await Promise.all([
    getGardenAssessments(gardenId, chainId),
    reporting.commitments(),
  ]);
  const { assessmentUIDs } = publicRehearsalRecordLinks(chainId, rows);
  return assessments.filter((assessment) => !assessmentUIDs.has(assessment.id.toLowerCase()));
}

export async function getPublicGardenHypercerts(
  gardenId: string,
  chainId: number,
  limit = 50,
  reporting: PublicReportingRead = createPublicReportingRead(chainId)
) {
  const links = await reporting.links();
  return getGardenHypercerts(gardenId, chainId, undefined, limit, undefined, {
    ...links,
    requireReconciled: true,
  });
}

/** The attestations and commitments a certificate bundles, when its read says. */
export function certificateBundle({
  attestationUIDs,
  commitmentEntityIds,
}: Pick<HypercertRecord, "attestationUIDs" | "commitmentEntityIds">): string[] | undefined {
  return attestationUIDs && commitmentEntityIds
    ? [...attestationUIDs, ...commitmentEntityIds]
    : undefined;
}

/**
 * Whether a certificate read earlier is still public: nothing it bundles has been excluded, the
 * rule `getPublicGardenHypercerts` asks the indexer for. One that does not say what it bundles
 * cannot be checked, so it is not.
 */
export function isBundlePublic(
  bundle: readonly string[] | undefined,
  links: Awaited<ReturnType<PublicReportingRead["links"]>>
): boolean {
  if (!bundle) return false;
  const excluded = new Set([...links.attestationUIDs, ...links.commitmentEntityIds]);
  return !bundle.some((id) => excluded.has(id.toLowerCase()));
}
