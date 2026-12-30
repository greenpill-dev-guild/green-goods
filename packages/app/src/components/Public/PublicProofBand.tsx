import { useInViewReveal } from "@green-goods/shared/hooks/ui/useInViewReveal";
import { useIntl } from "react-intl";
import {
  EditorialHeading,
  EditorialLede,
  EditorialLinkArrow,
  EditorialSkeleton,
  EditorialStatSkeleton,
} from "./atoms";

/** A `null` count could not be read: it renders as an em dash, never as zero. */
export interface PublicProofBandProps {
  gardens: number | null;
  contributors: number | null;
  works: number | null;
  assessments: number | null;
  /** Exact count from the Agent snapshot, formatted without narrowing to `number`. */
  commitmentsKept: bigint | null;
  /** The record counts (Gardens through Assessments) are still loading. */
  isLoading?: boolean;
  /** The commitment count comes from a separate read and settles on its own. */
  isCommitmentsLoading?: boolean;
}

interface ProofMarkerProps {
  value: number | bigint | null;
  isLoading: boolean;
  labelId: string;
  defaultLabel: string;
  noteId: string;
  defaultNote: string;
}

function ProofMarker({
  value,
  isLoading,
  labelId,
  defaultLabel,
  noteId,
  defaultNote,
}: ProofMarkerProps) {
  const { formatMessage, formatNumber } = useIntl();
  return (
    <div className="flex min-w-0 flex-col">
      {/* The label names the figure for a reader; the numeral leads for the eye. */}
      <dt className="mt-3 text-base font-semibold leading-snug text-text-strong-950">
        {formatMessage({ id: labelId, defaultMessage: defaultLabel })}
      </dt>
      <dd className="order-first font-serif text-6xl font-normal leading-none tracking-[-0.025em] text-text-strong-950 md:text-7xl">
        {isLoading ? (
          <EditorialStatSkeleton className="h-[1lh] w-24 md:w-28" />
        ) : value === null ? (
          <>
            <span aria-hidden="true">—</span>
            <span className="sr-only">
              {formatMessage({
                id: "public.impact.proof.unavailable",
                defaultMessage: "Not available right now",
              })}
            </span>
          </>
        ) : (
          formatNumber(value)
        )}
      </dd>
      <dd className="mt-2 max-w-[16rem] text-sm leading-[1.55] text-text-sub-600">
        {formatMessage({ id: noteId, defaultMessage: defaultNote })}
      </dd>
    </div>
  );
}

/**
 * PublicProofBand — confirmed counts only. Editorial "Living Public Record"
 * band on the warm linen surface. Three figures lead: the garden members, the
 * submissions their stewards approved, and the promises members have kept
 * across Green Goods (in the `/impact` band's words; the Agent's snapshot spans
 * every pool, not only listed Gardens). The garden and Assessment counts close
 * the record as one sentence, since each is small beside the three.
 * Treats numerals as public proof, not KPI tiles — no card chrome, no shadows,
 * no domain coloring. Link arrows out to `/impact` for the evidence view.
 */
export function PublicProofBand({
  gardens,
  contributors,
  works,
  assessments,
  commitmentsKept,
  isLoading = false,
  isCommitmentsLoading = false,
}: PublicProofBandProps) {
  const { formatMessage } = useIntl();
  const { ref: sectionRef, revealed } = useInViewReveal<HTMLElement>();
  const allEmpty =
    !isLoading &&
    !isCommitmentsLoading &&
    [gardens, contributors, works, assessments, commitmentsKept].every(
      (count) => count === 0 || count === 0n
    );

  return (
    <section
      ref={sectionRef}
      data-revealed={revealed}
      className="editorial-section-reveal @container bg-editorial-warm px-6 py-20 sm:px-10 md:py-28"
      aria-labelledby="public-proof-title"
    >
      <div className="editorial-cascade mx-auto grid max-w-7xl gap-12 sm:gap-8 @min-[70rem]:grid-cols-[1fr_1.6fr] @min-[70rem]:gap-24">
        <div>
          <EditorialHeading id="public-proof-title">
            {formatMessage({
              id: "public.home.proof.title",
              defaultMessage: "The public record so far.",
            })}
          </EditorialHeading>
          <div className="mt-4 max-w-md">
            <EditorialLede>
              {formatMessage({
                id: "public.home.proof.body",
                defaultMessage:
                  "Documented activity across the gardens listed here, and the promises members have kept across Green Goods. A steward's approval confirms a submission was reviewed; environmental outcomes need their own measurements and assessments.",
              })}
            </EditorialLede>
          </div>
          <div className="mt-7">
            <EditorialLinkArrow to="/impact">
              {formatMessage({
                id: "public.home.proof.cta",
                defaultMessage: "View Public Evidence",
              })}
            </EditorialLinkArrow>
          </div>
        </div>

        {allEmpty ? (
          <div className="flex flex-col justify-center border-l border-stroke-soft-200 pl-12 sm:border-l-0 sm:border-t sm:pl-0 sm:pt-8 @min-[70rem]:border-t-0 @min-[70rem]:border-l @min-[70rem]:pl-16 @min-[70rem]:pt-0">
            <p className="font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-text-soft-400">
              {formatMessage({
                id: "public.home.proof.emptyKicker",
                defaultMessage: "Reading the record",
              })}
            </p>
            <p className="mt-3 max-w-md font-serif text-xl italic leading-snug text-text-sub-600 md:text-2xl">
              {formatMessage({
                id: "public.home.proof.empty",
                defaultMessage:
                  "The first records will appear here as gardens publish their work, season by season.",
              })}
            </p>
          </div>
        ) : (
          // Three figures lead: the people, the work a steward approved, and the promises kept.
          // The garden and assessment counts are small beside them, so they close the record
          // as one sentence instead of standing as figures of their own.
          <div className="flex flex-col gap-10 border-l border-stroke-soft-200 pl-12 sm:border-l-0 sm:border-t sm:pl-0 sm:pt-8 @min-[70rem]:border-t-0 @min-[70rem]:border-l @min-[70rem]:pl-16 @min-[70rem]:pt-0">
            <dl className="grid grid-cols-1 gap-x-8 gap-y-10 sm:grid-cols-3 @min-[70rem]:gap-x-12">
              <ProofMarker
                value={contributors}
                isLoading={isLoading}
                labelId="public.home.proof.contributors"
                defaultLabel="Garden members"
                noteId="public.home.proof.contributorsNote"
                defaultNote="Gardeners and stewards, each counted once."
              />
              <ProofMarker
                value={works}
                isLoading={isLoading}
                labelId="public.home.proof.works"
                defaultLabel="Approved submissions"
                noteId="public.home.proof.worksNote"
                defaultNote="Work reviewed by a garden's stewards."
              />
              <ProofMarker
                value={commitmentsKept}
                isLoading={isCommitmentsLoading}
                labelId="public.pool.impact.kept.label"
                defaultLabel="Promises kept"
                noteId="public.pool.impact.kept.note"
                defaultNote="Work carried out and confirmed by the people involved."
              />
            </dl>
            {/* A count that could not be read, or no garden yet, leaves the sentence out rather
                than read as zero. */}
            {isLoading ? (
              <div className="border-t border-stroke-soft-200 pt-6">
                <EditorialSkeleton className="h-[1lh] w-4/5 text-base leading-[1.55] md:text-lg" />
              </div>
            ) : gardens ? (
              <p className="border-t border-stroke-soft-200 pt-6 font-serif text-base italic leading-[1.55] text-text-sub-600 md:text-lg">
                {assessments !== null
                  ? formatMessage(
                      {
                        id: "public.home.proof.across",
                        defaultMessage:
                          "Across {gardens, plural, one {# garden} other {# gardens}} with approved work, and {assessments, plural, =0 {no published assessments yet} one {# published assessment} other {# published assessments}}.",
                      },
                      { gardens, assessments }
                    )
                  : formatMessage(
                      {
                        id: "public.home.proof.acrossGardens",
                        defaultMessage:
                          "Across {gardens, plural, one {# garden} other {# gardens}} with approved work.",
                      },
                      { gardens }
                    )}
              </p>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}
