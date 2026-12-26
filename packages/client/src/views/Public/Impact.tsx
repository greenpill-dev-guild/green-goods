import { DOMAIN_TOKEN_SLUG } from "@green-goods/shared/types/domain";
import { ALL_DOMAINS, DOMAIN_LABELS } from "@green-goods/shared/utils/domain";
import { Button } from "@green-goods/shared/components/Button";
import { NativeSelect } from "@green-goods/shared/components/Form/ControlPrimitives";
import { useGardens } from "@green-goods/shared/hooks/blockchain/useBaseLists";
import {
  isGardenPubliclyVisible,
  type PublicGardenSummary,
  usePublicGardens,
} from "@green-goods/shared/hooks/public/usePublicGardens";
import { usePublicImpactEvidence } from "@green-goods/shared/hooks/public/usePublicImpactEvidence";
import { usePublicStats } from "@green-goods/shared/hooks/public/usePublicStats";
import { useInViewReveal } from "@green-goods/shared/hooks/ui/useInViewReveal";
import { selectPublicSurfaceState } from "@green-goods/shared/public";
import {
  PUBLIC_IMPACT_RECORD_FETCH_CAP,
  type PublicImpactEvidenceKind,
  type PublicImpactEvidenceRecord,
} from "@green-goods/shared/public-contracts/public-impact";
import { useEffect, useMemo, useRef, useState } from "react";
import { useIntl } from "react-intl";
import {
  type EditorialDomain,
  EditorialDomainChip,
  EditorialHeading,
  EditorialMediaCardSkeleton,
  EditorialSelect,
  type EditorialSelectOption,
  editorialTitleTags,
} from "@/components/Public/atoms";
import { PublicCommitmentsBand } from "@/components/Public/PublicCommitmentsBand";
import { PublicEditorialHero } from "@/components/Public/PublicEditorialHero";
import { PublicEvidenceCard } from "@/components/Public/PublicEvidenceCard";
import { PublicEvidenceDialog } from "@/components/Public/PublicEvidenceDialog";
import { PublicEvidencePipeline } from "@/components/Public/PublicEvidencePipeline";
import { PublicFooter } from "@/components/Public/PublicFooter";
import { type PublicProofMarker, PublicProofMarkers } from "@/components/Public/PublicProofMarkers";
import { PublicSurfaceState } from "@/components/Public/PublicSurfaceState";
import { getPublicHeroImage, publicCuration } from "@/content/publicCuration";

type KindFilter = "all" | PublicImpactEvidenceKind;
interface KindEntry {
  id: KindFilter;
  domain: EditorialDomain;
  labelId: string;
  defaultLabel: string;
}

const KIND_FILTERS: readonly KindEntry[] = [
  { id: "all", domain: "all", labelId: "public.impact.kind.all", defaultLabel: "All" },
  {
    id: "assessment",
    domain: "education",
    labelId: "public.impact.kind.assessment",
    defaultLabel: "Assessment",
  },
  {
    id: "work",
    domain: "agro",
    labelId: "public.impact.kind.work",
    defaultLabel: "Submission",
  },
  {
    id: "certificate",
    domain: "solar",
    labelId: "public.impact.kind.certificate",
    defaultLabel: "Impact Certificate",
  },
] as const;

interface DomainEntry {
  id: EditorialDomain;
  filterId: string;
  labelId: string;
  defaultLabel: string;
}

const DOMAIN_FILTERS: readonly DomainEntry[] = [
  { id: "all", filterId: "all", labelId: "public.actions.domain.all", defaultLabel: "All" },
  ...ALL_DOMAINS.map((domain) => ({
    id: DOMAIN_TOKEN_SLUG[domain],
    filterId: String(domain),
    labelId: DOMAIN_LABELS[domain].id,
    defaultLabel: DOMAIN_LABELS[domain].defaultMessage,
  })),
];

function recordMatchesDomain(record: PublicImpactEvidenceRecord, filterId: string): boolean {
  if (filterId === "all") return true;
  if (record.domain === undefined || record.domain === null) return false;
  return String(record.domain) === filterId;
}

/**
 * Visible cards per page in the evidence grid. 12 fills 4×3 desktop /
 * 6×2 tablet / 12×1 mobile uniformly.
 */
const LEDGER_PAGE_SIZE = 12;

export default function ImpactPage() {
  const { formatMessage, formatNumber } = useIntl();
  const stats = usePublicStats();
  // Pull the full fetched window in one query so kind/domain filtering and
  // pagination are pure client-side concerns over a stable dataset.
  const evidence = usePublicImpactEvidence({ pageSize: PUBLIC_IMPACT_RECORD_FETCH_CAP });
  const { data: gardens = [] } = usePublicGardens();
  const { data: indexedGardens } = useGardens();
  const [activeRecord, setActiveRecord] = useState<PublicImpactEvidenceRecord | null>(null);
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [domainFilter, setDomainFilter] = useState<EditorialDomain>("all");
  const [gardenFilter, setGardenFilter] = useState<string>("all");
  const [page, setPage] = useState(1);
  const { ref: proofRef, revealed: proofRevealed } = useInViewReveal<HTMLElement>();
  const { ref: ledgerRef, revealed: ledgerRevealed } = useInViewReveal<HTMLElement>();
  const ledgerHeadingRef = useRef<HTMLHeadingElement>(null);

  const gardensById = useMemo(() => {
    const map = new Map<string, PublicGardenSummary>();
    for (const garden of gardens) {
      map.set(garden.id, garden);
      map.set(garden.id.toLowerCase(), garden);
    }
    return map;
  }, [gardens]);

  // A read that settled without data is unknown, never zero: its markers
  // render as unavailable, and "Not public yet" stays for a confirmed 0.
  const statsUnavailable = !stats.isLoading && stats.data === undefined;
  const counts = stats.data ?? {
    gardenCount: 0,
    contributorCount: 0,
    fieldNoteCount: 0,
    attestationCount: 0,
  };

  const slice = evidence.data;

  // Combine derived stats into one useMemo so the upstream `records` array
  // doesn't trigger redundant recomputation across separate hooks (Rule 9 in
  // .claude/rules/react-patterns.md: never chain useMemos on the same source).
  const { counted, filteredRecords, pageRecords, totalPages } = useMemo(() => {
    const records = slice?.records ?? [];
    const domainEntry = DOMAIN_FILTERS.find((d) => d.id === domainFilter);
    const gardenFilterLower = gardenFilter === "all" ? null : gardenFilter.toLowerCase();
    // The records the domain and garden filters leave. Each kind chip counts these, so it says
    // how many choosing it would show (PUB-047); the kind filter then narrows them.
    const inScope = records.filter((record) => {
      if (domainEntry && domainEntry.filterId !== "all") {
        if (!recordMatchesDomain(record, domainEntry.filterId)) return false;
      }
      return !gardenFilterLower || record.gardenId.toLowerCase() === gardenFilterLower;
    });
    const byKind: Record<KindFilter, number> = {
      all: inScope.length,
      assessment: 0,
      work: 0,
      certificate: 0,
    };
    for (const record of inScope) {
      byKind[record.kind] += 1;
    }
    const filtered =
      kindFilter === "all" ? inScope : inScope.filter((record) => record.kind === kindFilter);
    const pages = Math.max(1, Math.ceil(filtered.length / LEDGER_PAGE_SIZE));
    const safePage = Math.min(Math.max(1, page), pages);
    const start = (safePage - 1) * LEDGER_PAGE_SIZE;
    return {
      counted: byKind,
      filteredRecords: filtered,
      pageRecords: filtered.slice(start, start + LEDGER_PAGE_SIZE),
      totalPages: pages,
    };
  }, [slice?.records, kindFilter, domainFilter, gardenFilter, page]);
  const evidenceState = selectPublicSurfaceState({
    isLoading: evidence.isLoading,
    // A read that rejected has no slice to carry a status, and is still a failed read.
    isError: evidence.isError || slice?.status === "error",
    itemCount: filteredRecords.length,
  });

  // If filters drop the result set below the current page, clamp page back
  // into range. Pure UI concern — don't reset to 1 on every filter change so
  // the user keeps their place when results don't shrink.
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const handleKindFilter = (next: KindFilter) => {
    setKindFilter(next);
    setPage(1);
  };
  const handleDomainFilter = (next: EditorialDomain) => {
    setDomainFilter(next);
    setPage(1);
  };
  const handleGardenFilter = (next: string) => {
    setGardenFilter(next);
    setPage(1);
  };
  const resetFilters = () => {
    setKindFilter("all");
    setDomainFilter("all");
    setGardenFilter("all");
    setPage(1);
  };

  // The picker uses indexed gardens so visitors can find them before their first approved work.
  const gardenSelectOptions = useMemo<EditorialSelectOption[]>(
    () => [
      {
        value: "all",
        label: formatMessage({
          id: "public.impact.filters.gardenAll",
          defaultMessage: "All gardens",
        }),
      },
      ...(indexedGardens ?? [])
        .filter(isGardenPubliclyVisible)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((garden) => ({ value: garden.id, label: garden.name })),
    ],
    [indexedGardens, formatMessage]
  );

  const canPrev = page > 1;
  const canNext = page < totalPages;

  // Prev/Next sit under the cards: a new page starts at the ledger's top, focus on its heading.
  const goToPage = (next: number) => {
    setPage(next);
    ledgerHeadingRef.current?.closest("header")?.scrollIntoView?.({
      block: "start",
      behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
    ledgerHeadingRef.current?.focus({ preventScroll: true });
  };

  // § 01 proof markers: a confirmed zero reads "Not public yet", never a numeral. Impact
  // Certificates join once one is public and every certificate read succeeded (an exact total).
  const notPublicYet = formatMessage({
    id: "public.impact.proof.notPublicYet",
    defaultMessage: "Not public yet",
  });
  const proofMarker = (
    key: string,
    label: string,
    note: string,
    value: number | null
  ): PublicProofMarker => ({
    key,
    label,
    note,
    loading: stats.isLoading,
    unavailable: statsUnavailable || value === null,
    ...(value !== null && value > 0 ? { value: formatNumber(value) } : { phrase: notPublicYet }),
  });
  // The people and the work lead. The garden count is small beside them, so it closes the
  // strip as a sentence instead of standing as a figure of its own.
  const proofMarkers: PublicProofMarker[] = [
    proofMarker(
      "members",
      formatMessage({ id: "public.home.proof.contributors", defaultMessage: "Garden members" }),
      formatMessage({
        id: "public.home.proof.contributorsNote",
        defaultMessage: "Gardeners and stewards, each counted once.",
      }),
      counts.contributorCount
    ),
    proofMarker(
      "work",
      formatMessage({ id: "public.home.proof.works", defaultMessage: "Approved submissions" }),
      formatMessage({
        id: "public.home.proof.worksNote",
        defaultMessage: "Work reviewed by a garden's stewards.",
      }),
      counts.fieldNoteCount
    ),
    proofMarker(
      "assessments",
      formatMessage({ id: "public.impact.totalAssessments", defaultMessage: "Assessments" }),
      formatMessage({
        id: "public.home.proof.assessmentsNote",
        defaultMessage: "Starting conditions, evidence standards, or progress.",
      }),
      counts.attestationCount
    ),
  ];
  if (slice?.certificateCount) {
    proofMarkers.push({
      key: "certificates",
      label: formatMessage({ id: "public.impact.totalCertificates" }),
      note: formatMessage({ id: "public.impact.proof.certificatesNote" }),
      value: formatNumber(slice.certificateCount),
    });
  }

  return (
    <>
      <PublicEditorialHero
        variant="banner"
        imageSrc={getPublicHeroImage("impact")}
        imageFallbackSrc={publicCuration.fallbackImagePaths[0]}
        imageAlt=""
        titleId="public-impact-hero-title"
        title={formatMessage(
          {
            id: "public.impact.heroTitle",
            defaultMessage:
              "<line>See how garden</line> <line>work becomes</line> <line><accent>evidence</accent></line>",
          },
          editorialTitleTags
        )}
        lede={formatMessage({
          id: "public.impact.heroLede",
          defaultMessage:
            "See the work communities have documented and the evidence behind it. Local stewards review submissions; assessments record starting conditions and evidence standards.",
        })}
      />

      <section
        ref={proofRef}
        data-revealed={proofRevealed}
        className="editorial-section-reveal bg-bg-weak-50 px-6 pt-32 pb-16 sm:px-10 sm:pt-36 md:pt-40 md:pb-20"
        aria-labelledby="public-impact-proof-title"
      >
        <div className="editorial-cascade mx-auto max-w-7xl">
          <header className="mb-10 border-b border-stroke-soft-200 pb-6">
            <EditorialHeading id="public-impact-proof-title">
              {formatMessage({
                id: "public.impact.proof.title",
                defaultMessage: "What the public record holds today.",
              })}
            </EditorialHeading>
          </header>
          <PublicProofMarkers markers={proofMarkers} />
          {!stats.isLoading && !statsUnavailable && counts.gardenCount ? (
            <p className="mt-10 border-t border-stroke-soft-200 pt-6 font-serif text-base italic leading-[1.55] text-text-sub-600 md:text-lg">
              {formatMessage(
                {
                  id: "public.home.proof.acrossGardens",
                  defaultMessage:
                    "Across {gardens, plural, one {# garden} other {# gardens}} with approved work.",
                },
                { gardens: counts.gardenCount }
              )}
            </p>
          ) : null}
        </div>
      </section>

      <PublicCommitmentsBand />

      <PublicEvidencePipeline
        title={formatMessage({
          id: "public.impact.pipeline.title",
          defaultMessage: "From need to learning, season after season.",
        })}
        titleId="public-impact-pipeline-title"
        intro={formatMessage({
          id: "public.impact.pipeline.intro",
          defaultMessage:
            "A garden identifies local needs, agrees on the work, documents what happens, and learns from the evidence. Measured outcomes depend on the methods and assessments each project publishes.",
        })}
      />

      <section
        ref={ledgerRef}
        data-revealed={ledgerRevealed}
        className="editorial-section-reveal bg-editorial-warm px-6 py-20 sm:px-10 md:py-28"
        aria-labelledby="public-impact-ledger-title"
      >
        <div className="editorial-cascade mx-auto max-w-7xl">
          <header className="scroll-mt-8 border-b border-stroke-soft-200 pb-6">
            <EditorialHeading ref={ledgerHeadingRef} id="public-impact-ledger-title" tabIndex={-1}>
              {formatMessage({
                id: "public.impact.ledger.title",
                defaultMessage: "Recent submissions and assessments.",
              })}
            </EditorialHeading>
            <p className="mt-4 max-w-2xl text-base leading-[1.6] text-text-sub-600 md:text-lg">
              {formatMessage({
                id: "public.impact.ledger.intro",
                defaultMessage:
                  "Filter by record kind or domain. Each row links to the source: the full assessment, submission, or certificate behind the line.",
              })}
            </p>
          </header>

          <nav
            className="mt-8 flex flex-wrap items-center gap-x-2 gap-y-4"
            aria-label={formatMessage({
              id: "public.impact.filters.label",
              defaultMessage: "Filter evidence by record kind, domain, and garden",
            })}
          >
            {KIND_FILTERS.map((entry) => (
              <EditorialDomainChip
                key={`kind-${entry.id}`}
                domain={entry.domain}
                active={kindFilter === entry.id}
                count={counted[entry.id]}
                onClick={() => handleKindFilter(entry.id)}
              >
                {formatMessage({ id: entry.labelId, defaultMessage: entry.defaultLabel })}
              </EditorialDomainChip>
            ))}
            <span aria-hidden="true" className="mx-2 h-4 w-px bg-text-strong-950" />
            {DOMAIN_FILTERS.map((entry) => (
              <EditorialDomainChip
                key={`domain-${entry.id}`}
                domain={entry.id}
                active={domainFilter === entry.id}
                onClick={() => handleDomainFilter(entry.id)}
              >
                {formatMessage({ id: entry.labelId, defaultMessage: entry.defaultLabel })}
              </EditorialDomainChip>
            ))}
            <span aria-hidden="true" className="mx-2 h-4 w-px bg-text-strong-950" />
            <span className="inline-flex items-center gap-2">
              <span className="font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-text-soft-400">
                {formatMessage({
                  id: "public.impact.filters.garden",
                  defaultMessage: "Garden",
                })}
              </span>
              {/* Mobile: native picker for OS-level usability + bigger tap
                  targets. Desktop: editorial-styled dropdown matching the
                  rest of the dialect. Both wired to the same state. */}
              <label className="md:hidden">
                <span className="sr-only">
                  {formatMessage({
                    id: "public.impact.filters.garden",
                    defaultMessage: "Garden",
                  })}
                </span>
                <NativeSelect
                  surface="editorial"
                  value={gardenFilter}
                  onChange={(event) => handleGardenFilter(event.target.value)}
                  className="w-auto cursor-pointer text-sm"
                >
                  {gardenSelectOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </NativeSelect>
              </label>
              <span className="hidden md:inline-flex">
                <EditorialSelect
                  value={gardenFilter}
                  onValueChange={handleGardenFilter}
                  options={gardenSelectOptions}
                  ariaLabel={formatMessage({
                    id: "public.impact.filters.garden",
                    defaultMessage: "Garden",
                  })}
                />
              </span>
            </span>
          </nav>

          <PublicSurfaceState
            state={evidenceState}
            loading={
              <div
                className="mt-12 grid grid-cols-1 gap-12 sm:grid-cols-2 lg:grid-cols-3"
                aria-hidden="true"
              >
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <EditorialMediaCardSkeleton key={i} />
                ))}
              </div>
            }
            onRetry={() => void evidence.refetch()}
            errorMessage={formatMessage({
              id: "public.impact.evidence.error",
              defaultMessage:
                "Evidence is temporarily unavailable. Please try again in a few minutes.",
            })}
            empty={
              <div className="mt-12 min-h-40 max-w-2xl border-t border-stroke-soft-200 pt-6">
                <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.18em] text-text-soft-400">
                  {formatMessage({
                    id: "public.impact.evidence.emptyKicker",
                    defaultMessage: "Reading the ledger",
                  })}
                </p>
                <p className="mt-2 font-serif text-xl italic text-text-sub-600 md:text-2xl">
                  {kindFilter !== "all" || domainFilter !== "all"
                    ? formatMessage({
                        id: "public.impact.evidence.emptyFiltered",
                        defaultMessage: "No evidence matches this filter combination yet.",
                      })
                    : formatMessage({
                        id: "public.impact.evidence.empty",
                        defaultMessage:
                          "Assessment evidence will appear here as gardens publish it.",
                      })}
                </p>
                {kindFilter !== "all" || domainFilter !== "all" ? (
                  <div className="mt-5">
                    <Button
                      type="button"
                      emphasis="tertiary"
                      onClick={resetFilters}
                      trailingIcon={<span aria-hidden="true">→</span>}
                      className="-ml-4"
                    >
                      {formatMessage({
                        id: "public.impact.evidence.resetFilters",
                        defaultMessage: "Reset Filters",
                      })}
                    </Button>
                  </div>
                ) : null}
              </div>
            }
          >
            <>
              <div className="mt-12 grid grid-cols-1 gap-12 sm:grid-cols-2 lg:grid-cols-3">
                {pageRecords.map((record) => {
                  const garden = gardensById.get(record.gardenId.toLowerCase());
                  return (
                    <PublicEvidenceCard
                      key={record.id}
                      record={record}
                      gardenImage={garden?.bannerImage}
                      gardenLocation={garden?.location}
                      onOpen={setActiveRecord}
                    />
                  );
                })}
              </div>

              {totalPages > 1 ? (
                <nav
                  className="mt-12 flex items-center justify-between gap-4 border-t border-stroke-soft-200 pt-6"
                  aria-label={formatMessage({
                    id: "public.impact.pagination.label",
                    defaultMessage: "Evidence ledger pagination",
                  })}
                >
                  <Button
                    type="button"
                    emphasis="tertiary"
                    onClick={() => goToPage(Math.max(1, page - 1))}
                    disabled={!canPrev}
                    leadingIcon={<span aria-hidden="true">←</span>}
                    className="-ml-4"
                  >
                    {formatMessage({ id: "public.impact.pagination.prev", defaultMessage: "Prev" })}
                  </Button>
                  <p className="font-mono text-[11px] font-medium uppercase tracking-[0.16em] text-text-soft-400">
                    {formatMessage(
                      {
                        id: "public.impact.pagination.pageOf",
                        defaultMessage: "Page {page} of {total}",
                      },
                      { page, total: totalPages }
                    )}
                  </p>
                  <Button
                    type="button"
                    emphasis="tertiary"
                    onClick={() => goToPage(Math.min(totalPages, page + 1))}
                    disabled={!canNext}
                    trailingIcon={<span aria-hidden="true">→</span>}
                    className="-mr-4"
                  >
                    {formatMessage({ id: "public.impact.pagination.next", defaultMessage: "Next" })}
                  </Button>
                </nav>
              ) : null}
            </>
          </PublicSurfaceState>

          {slice?.partialData ? (
            <div className="mt-8 max-w-2xl border-t border-stroke-soft-200 pt-6">
              <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.18em] text-text-soft-400">
                {formatMessage({
                  id: "public.impact.evidence.partialDataKicker",
                  defaultMessage: "Reading the source",
                })}
              </p>
              <p className="mt-2 font-serif text-base italic leading-[1.55] text-text-sub-600 md:text-lg">
                {formatMessage({
                  id: "public.impact.evidence.partialData",
                  defaultMessage:
                    "Showing the most recent evidence we could load. More may be available across gardens.",
                })}
              </p>
            </div>
          ) : null}
          {slice?.sourceLimitReached ? (
            <div className="mt-6 max-w-2xl border-t border-stroke-soft-200 pt-6">
              <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.18em] text-text-soft-400">
                {formatMessage({
                  id: "public.impact.evidence.sourceLimitKicker",
                  defaultMessage: "Source limit reached",
                })}
              </p>
              <p className="mt-2 font-serif text-base italic leading-[1.55] text-text-sub-600 md:text-lg">
                {formatMessage({
                  id: "public.impact.evidence.sourceLimitReached",
                  defaultMessage:
                    "We show the most recent records for now. Deeper history will open up as the ledger grows.",
                })}
              </p>
            </div>
          ) : null}
        </div>
      </section>

      <PublicFooter variant="soil" />

      {activeRecord ? (
        <PublicEvidenceDialog
          open
          onClose={() => setActiveRecord(null)}
          record={activeRecord}
          garden={gardensById.get(activeRecord.gardenId.toLowerCase())}
        />
      ) : null}
    </>
  );
}
