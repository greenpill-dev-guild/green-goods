import { getDomainStyle } from "@green-goods/shared/config/domain";
import { DEFAULT_CHAIN_ID } from "@green-goods/shared/config/default-chain";
import { getEASExplorerUrl } from "@green-goods/shared/utils/eas/explorers";
import { Button } from "@green-goods/shared/components/Button";
import { cn } from "@green-goods/shared/utils/styles/cn";
import type { PublicGardenSummary } from "@green-goods/shared/hooks/public/usePublicGardens";
import type { PublicImpactEvidenceRecord } from "@green-goods/shared/public-contracts/public-impact";
import { useCopyToClipboard } from "@green-goods/shared/hooks/utils/useCopyToClipboard";
import { useId, useState } from "react";
import { type IntlShape, useIntl } from "react-intl";
import { EVIDENCE_KIND_LABELS } from "./evidenceKinds";
import { evidenceRecordTitle } from "./evidenceTitle";
import { PublicRecordDrawer } from "./PublicRecordDrawer";

/**
 * Attested seconds are untrusted input: a value past what `Date` can hold
 * would make `Intl` throw and take the dialog down, so an unrepresentable
 * instant is treated as an absent one. Formatting goes through react-intl
 * so the window follows the visitor's locale, not the runtime default.
 */
function formatTimeWindow(
  intl: IntlShape,
  window: PublicImpactEvidenceRecord["timeWindow"]
): string | null {
  if (!window) return null;
  const toDate = (seconds: number | null | undefined): Date | null => {
    if (!seconds) return null;
    const date = new Date(seconds * 1000);
    return Number.isFinite(date.getTime()) ? date : null;
  };
  const start = toDate(window.start);
  const end = toDate(window.end);
  const fmt = (date: Date) =>
    intl.formatDate(date, { day: "numeric", month: "short", year: "numeric" });
  if (start && end) return `${fmt(start)} → ${fmt(end)}`;
  if (start) return fmt(start);
  if (end) return fmt(end);
  return null;
}

function shortHex(value: string | undefined): string | null {
  if (!value) return null;
  const stripped = value.startsWith("0x") ? value.slice(2) : value;
  if (stripped.length <= 12) return value;
  return `0x${stripped.slice(0, 6)}…${stripped.slice(-4)}`;
}

interface SourceRef {
  label: string;
  path?: string;
  href?: string;
  /** Renders "Pending" instead of "Open ↗" when href is absent. */
  pending?: boolean;
}

export interface PublicEvidenceDialogProps {
  open: boolean;
  onClose: () => void;
  record: PublicImpactEvidenceRecord;
  /** Optional Garden summary used for richer location context. */
  garden?: PublicGardenSummary;
}

/**
 * PublicEvidenceDialog — editorial source-anchored sheet for the Impact ledger.
 *
 * Right-side sheet on desktop (`max-w-[42rem]`), bottom-sheet on mobile. The
 * body composes the editorial dialect's record anatomy: domain tag → serif
 * title → summary → meta grid (Garden / Location / Time window / Pipeline
 * stage) → "Source records" panel → source badge + cite.
 *
 * The source-records panel only renders rows for refs we actually have on the
 * record (EAS attestation, Hypercert id, media count). It never invents
 * additional rows just to look full — honest > impressive.
 */
export function PublicEvidenceDialog({ open, onClose, record, garden }: PublicEvidenceDialogProps) {
  const intl = useIntl();
  const { formatMessage } = intl;
  const titleId = useId();
  // Cite This Record says whether the citation reached the clipboard (PUB-048).
  const [citeFailed, setCiteFailed] = useState(false);
  const { copied, copy } = useCopyToClipboard({ onError: () => setCiteFailed(true) });

  if (!open) return null;

  const domainStyle = getDomainStyle(record.domain);
  const kindLabel = formatMessage(EVIDENCE_KIND_LABELS[record.kind]);
  const recordIdShort = record.easUid
    ? shortHex(record.easUid)
    : (shortHex(record.id.split(":")[1]) ?? "—");
  const timeWindowLabel = formatTimeWindow(intl, record.timeWindow);

  const citationHref = record.easUid ? getEASExplorerUrl(DEFAULT_CHAIN_ID, record.easUid) : null;

  const sourceRefs: SourceRef[] = [];
  if (record.easUid && citationHref) {
    sourceRefs.push({
      label: kindLabel,
      path: citationHref
        .replace("https://", "")
        .replace(record.easUid, shortHex(record.easUid) ?? record.easUid),
      href: citationHref,
    });
  }
  if (record.hypercertId) {
    sourceRefs.push({
      label: formatMessage({
        id: "public.impact.dialog.refs.certificate",
        defaultMessage: "Impact Certificate",
      }),
      path: shortHex(record.hypercertId) ?? record.hypercertId,
    });
  }
  if (record.media && record.media.length > 0) {
    sourceRefs.push({
      label: formatMessage(
        {
          id: "public.impact.dialog.refs.media",
          defaultMessage: "{count, plural, one {# media item} other {# media items}}",
        },
        { count: record.media.length }
      ),
    });
  }
  if (sourceRefs.length === 0 && !record.sourceAvailable) {
    sourceRefs.push({
      label: formatMessage({
        id: "public.impact.dialog.refs.awaiting",
        defaultMessage: "Awaiting steward review",
      }),
      pending: true,
    });
  }

  const handleCite = () => {
    if (!citationHref) return;
    setCiteFailed(false);
    void copy(citationHref);
  };

  return (
    <PublicRecordDrawer
      open={open}
      onClose={onClose}
      titleId={titleId}
      eyebrow={formatMessage(
        {
          id: "public.impact.dialog.recordHeader",
          defaultMessage: "Evidence record",
        },
        { id: recordIdShort }
      )}
    >
      {domainStyle ? (
        <p
          className={cn(
            "mb-5 inline-flex items-center gap-2 font-mono text-[10.5px] font-medium uppercase tracking-[0.16em]",
            domainStyle.colors.text
          )}
        >
          <span
            aria-hidden="true"
            className={cn("h-1.5 w-1.5 rounded-full", domainStyle.colors.fill)}
          />
          {domainStyle.defaultLabel}
        </p>
      ) : null}

      <h2
        id={titleId}
        className="font-serif text-2xl font-normal leading-[1.1] tracking-[-0.018em] text-text-strong-950 md:text-3xl"
      >
        {evidenceRecordTitle(record, formatMessage)}
      </h2>

      {record.summary ? (
        <p className="mt-4 max-w-prose text-sm leading-[1.65] text-text-sub-600 md:text-base">
          {record.summary}
        </p>
      ) : null}

      <dl className="mt-8 grid grid-cols-1 gap-x-8 gap-y-6 border-y border-stroke-soft-200 py-6 sm:grid-cols-2">
        {(
          [
            [
              formatMessage({
                id: "public.impact.dialog.meta.garden",
                defaultMessage: "Garden",
              }),
              record.gardenName,
            ],
            [
              formatMessage({
                id: "public.impact.dialog.meta.location",
                defaultMessage: "Location",
              }),
              garden?.location || null,
            ],
            [
              formatMessage({
                id: "public.impact.dialog.meta.timeWindow",
                defaultMessage: "Time window",
              }),
              timeWindowLabel,
            ],
            [
              formatMessage({
                id: "public.impact.dialog.meta.stage",
                defaultMessage: "Record type",
              }),
              kindLabel,
            ],
          ] as const
        ).map(([label, value]) => (
          <div key={label}>
            <dt className="font-mono text-[10.5px] font-medium uppercase tracking-[0.18em] text-text-soft-400">
              {label}
            </dt>
            <dd className="mt-2 font-serif text-base font-normal tracking-[-0.005em] text-text-strong-950 md:text-lg">
              {value || <span className="font-serif italic text-text-soft-400">—</span>}
            </dd>
          </div>
        ))}
      </dl>

      {sourceRefs.length > 0 ? (
        <details className="mt-8">
          <summary className="min-h-11 cursor-pointer text-sm font-medium text-primary-on-surface focus-visible:outline-2 focus-visible:outline-offset-2">
            {formatMessage({
              id: "public.impact.dialog.sourceRecords",
              defaultMessage: "Record Details",
            })}
          </summary>
          <ul className="border border-stroke-soft-200 bg-bg-weak-50">
            {sourceRefs.map((ref, index) => (
              <li
                key={`${ref.label}-${index}`}
                className={cn(
                  "flex flex-wrap items-center justify-between gap-3 px-5 py-4",
                  index > 0 && "border-t border-stroke-soft-200"
                )}
              >
                <div className="min-w-0 flex-1">
                  <p className="font-serif text-base font-normal tracking-[-0.005em] text-text-strong-950">
                    {ref.label}
                  </p>
                  {ref.path ? (
                    <p className="mt-1 truncate font-mono text-[11px] text-text-soft-400">
                      {ref.path}
                    </p>
                  ) : null}
                </div>
                {ref.href ? (
                  <a
                    href={ref.href}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="inline-flex items-center gap-1 border-b border-domain-agro/40 pb-0.5 text-sm font-medium text-domain-agro transition-colors hover:border-domain-agro"
                  >
                    {formatMessage({
                      id: "public.impact.dialog.openSource",
                      defaultMessage: "Open ↗",
                    })}
                  </a>
                ) : ref.pending ? (
                  <span className="font-mono text-[10.5px] font-medium uppercase tracking-[0.16em] text-domain-solar">
                    {formatMessage({
                      id: "public.impact.dialog.pending",
                      defaultMessage: "Pending",
                    })}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-stroke-soft-200 pt-6">
        {/* View Source opens the record it names; without one, its source is still to come (PUB-048). */}
        {citationHref ? (
          <a
            href={citationHref}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex items-center gap-2 border-b border-domain-agro/40 pb-0.5 font-mono text-[11px] font-medium tracking-[0.04em] text-domain-agro hover:border-domain-agro focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-action focus-visible:ring-offset-2"
          >
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-domain-agro" />
            {formatMessage({
              id: "public.impact.evidence.viewSource",
              defaultMessage: "View Source",
            })}
            <span aria-hidden="true">↗</span>
          </a>
        ) : record.sourceAvailable ? (
          // A source exists but has no page to open, as with a minted certificate.
          <span className="inline-flex items-center gap-2 font-mono text-[11px] font-medium tracking-[0.04em] text-domain-agro">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-domain-agro" />
            {formatMessage({
              id: "public.impact.evidence.sourceRecorded",
              defaultMessage: "Source recorded",
            })}
          </span>
        ) : (
          <span className="inline-flex items-center gap-2 border-b border-domain-solar/40 pb-0.5 font-mono text-[11px] font-medium tracking-[0.04em] text-domain-solar">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-domain-solar" />
            {formatMessage({
              id: "public.impact.evidence.noSource",
              defaultMessage: "Source pending",
            })}
          </span>
        )}
        {citationHref ? (
          <Button
            type="button"
            emphasis="tertiary"
            onClick={handleCite}
            trailingIcon={<span aria-hidden="true">→</span>}
            className="text-domain-agro hover:text-domain-agro"
          >
            {copied
              ? formatMessage({
                  id: "public.impact.dialog.citeCopied",
                  defaultMessage: "Citation copied",
                })
              : citeFailed
                ? formatMessage({
                    id: "public.impact.dialog.citeFailed",
                    defaultMessage: "Couldn’t copy. Try again",
                  })
                : formatMessage({
                    id: "public.impact.dialog.cite",
                    defaultMessage: "Cite this record",
                  })}
          </Button>
        ) : null}
      </div>
    </PublicRecordDrawer>
  );
}
