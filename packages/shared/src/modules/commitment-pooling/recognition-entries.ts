import type { RecognitionEntryInput } from "./settlement";
import type { CommitmentContributorRecord } from "./types-core";

/**
 * The recognition vector a fulfilled request's reward is split by: every active contributor with
 * credited work and an indexed weight, in address order. The voucher and the USDC reward both
 * read it here, so the two always name the same split. The contracts recompute and check it
 * before they pay.
 */
export function recognitionEntries(
  contributors: readonly Pick<
    CommitmentContributorRecord,
    "active" | "approvedWorkCredits" | "evidenceCredits" | "recognitionWeightBps" | "contributor"
  >[]
): RecognitionEntryInput[] {
  return contributors
    .flatMap((row) =>
      row.active &&
      row.approvedWorkCredits + row.evidenceCredits > 0 &&
      row.recognitionWeightBps !== null
        ? [{ contributor: row.contributor, recognitionWeightBps: row.recognitionWeightBps }]
        : []
    )
    .sort((a, b) => a.contributor.toLowerCase().localeCompare(b.contributor.toLowerCase()));
}
