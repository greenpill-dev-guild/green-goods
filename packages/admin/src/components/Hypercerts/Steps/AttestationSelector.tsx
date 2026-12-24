import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import { EmptyState } from "@green-goods/shared/components/ListPrimitives";
import { filterAttestationsByAssessment } from "@green-goods/shared/modules/data/hypercerts-filters";
import type { GardenAssessment } from "@green-goods/shared/types/domain";
import type { EASGardenAssessment } from "@green-goods/shared/types/eas-responses";
import {
  ACTION_DOMAINS,
  type ActionDomain,
  type HypercertAttestation,
} from "@green-goods/shared/types/hypercerts";
import { cn } from "@green-goods/shared/utils/styles/cn";
import { formatDateTime } from "@green-goods/shared/utils/time";
import { toWorkDisplayTitle } from "@green-goods/shared/utils/work/workTitles";
import {
  RiCheckboxCircleLine,
  RiCheckboxMultipleLine,
  RiCloseCircleLine,
  RiFileList3Line,
} from "@remixicon/react";
import { useCallback, useMemo, useState } from "react";
import { useIntl } from "react-intl";
import { AdminSelectableCard } from "@/components/AdminSelectableCard";
import { AdminSelect, AdminTextField } from "@/components/AdminTextField";
import { EnsAddressText } from "@/components/EnsAddressText";

interface AttestationSelectorProps {
  attestations: HypercertAttestation[];
  selectedIds: string[];
  onToggle: (uid: string) => void;
  onSelectAll?: (ids: string[]) => void;
  onDeselectAll?: () => void;
  isLoading?: boolean;
  hasError?: boolean;
  bundledInfo?: Record<string, { hypercertId: string; title?: string | null }>;
  /** Available assessments for filtering attestations */
  assessments?: (GardenAssessment | EASGardenAssessment)[];
  /** Currently selected assessment ID */
  selectedAssessmentId?: string | null;
  /** Callback when assessment selection changes */
  onAssessmentChange?: (assessmentId: string | null) => void;
}

/** Domain options derived from the canonical ActionDomain constant */
const DOMAIN_OPTIONS = ACTION_DOMAINS;

type DomainOption = ActionDomain;

export function AttestationSelector({
  attestations,
  selectedIds,
  onToggle,
  onSelectAll,
  onDeselectAll,
  isLoading,
  hasError,
  bundledInfo,
  assessments,
  selectedAssessmentId,
  onAssessmentChange,
}: AttestationSelectorProps) {
  const { formatMessage, locale } = useIntl();
  const [searchQuery, setSearchQuery] = useState("");
  const [domainFilter, setDomainFilter] = useState<DomainOption | "">("");
  const untitledWorkLabel = formatMessage({ id: "app.admin.work.untitledWork" });

  const selectedAssessment = useMemo(
    () => assessments?.find((a) => a.id === selectedAssessmentId) ?? null,
    [assessments, selectedAssessmentId]
  );

  const filtered = useMemo(() => {
    // Apply assessment filter first (reportingPeriod + domain)
    const base = selectedAssessment
      ? filterAttestationsByAssessment(attestations, selectedAssessment)
      : attestations;

    const query = searchQuery.trim().toLowerCase();
    return base.filter((attestation) => {
      // Manual domain filter takes precedence only when no assessment is selected
      if (!selectedAssessment && domainFilter && attestation.domain !== domainFilter) return false;
      if (!query) return true;
      const haystack = [
        attestation.title,
        attestation.gardenerName ?? "",
        attestation.gardenerAddress ?? "",
        attestation.domain ?? "",
        attestation.actionType ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [attestations, domainFilter, searchQuery, selectedAssessment]);

  // The work a steward can choose now: shown under the filters in force and
  // not already in a hypercert. The header counts these as available.
  const selectable = useMemo(
    () => filtered.filter((attestation) => !bundledInfo?.[attestation.id]),
    [bundledInfo, filtered]
  );

  const handleSelectAll = useCallback(() => {
    if (onSelectAll) {
      const filteredIds = selectable.map((a) => a.id);
      onSelectAll(filteredIds);
    } else {
      // Fallback: toggle each filtered attestation that's not selected
      selectable.forEach((attestation) => {
        if (!selectedIds.includes(attestation.id)) {
          onToggle(attestation.id);
        }
      });
    }
  }, [onSelectAll, onToggle, selectable, selectedIds]);

  const handleDeselectAll = useCallback(() => {
    if (onDeselectAll) {
      onDeselectAll();
    } else {
      // Fallback: toggle each selected attestation
      selectedIds.forEach((id) => onToggle(id));
    }
  }, [onDeselectAll, onToggle, selectedIds]);

  const allFilteredSelected =
    selectable.length > 0 && selectable.every((a) => selectedIds.includes(a.id));
  const someSelected = selectedIds.length > 0;

  return (
    <div className="space-y-4">
      <header className="space-y-1">
        <h2 className="type-title-md font-semibold text-text-strong">
          {formatMessage({ id: "app.hypercerts.attestations.title" })}
        </h2>
        <p className="type-body text-text-sub">
          {formatMessage({ id: "app.hypercerts.attestations.count" }, { count: selectable.length })}
          {selectedIds.length > 0
            ? ` · ${formatMessage(
                { id: "app.hypercerts.attestations.selected" },
                { count: selectedIds.length }
              )}`
            : ""}
        </p>
      </header>

      {/* Assessment filter (only shown when assessments are available) */}
      {assessments && assessments.length > 0 && onAssessmentChange && (
        <AdminSelect
          id="assessment-filter"
          label={formatMessage({ id: "app.hypercerts.attestations.filter.assessment" })}
          value={selectedAssessmentId ?? ""}
          onChange={(event) => onAssessmentChange(event.target.value || null)}
        >
          <option value="">
            {formatMessage({ id: "app.hypercerts.attestations.filter.assessment.none" })}
          </option>
          {assessments.map((assessment) => (
            <option key={assessment.id} value={assessment.id}>
              {assessment.title}
            </option>
          ))}
        </AdminSelect>
      )}

      <div className="grid gap-3 md:grid-cols-[2fr_1fr]">
        <AdminTextField
          id="attestation-search"
          label={formatMessage({ id: "app.hypercerts.attestations.search.label" })}
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          placeholder={formatMessage({
            id: "app.hypercerts.attestations.search.placeholder",
          })}
        />
        <AdminSelect
          id="domain-filter"
          label={formatMessage({ id: "app.hypercerts.attestations.filter.domain" })}
          value={selectedAssessment ? "" : domainFilter}
          disabled={Boolean(selectedAssessment)}
          onChange={(event) => setDomainFilter(event.target.value as DomainOption | "")}
        >
          <option value="">{formatMessage({ id: "app.hypercerts.filters.all" })}</option>
          {DOMAIN_OPTIONS.map((domain) => (
            <option key={domain} value={domain}>
              {formatMessage({ id: `app.hypercerts.domain.${domain}` })}
            </option>
          ))}
        </AdminSelect>
      </div>

      {/* Bulk selection buttons */}
      {!isLoading && !hasError && filtered.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            emphasis="secondary"
            size="compact"
            onClick={handleSelectAll}
            disabled={allFilteredSelected || selectable.length === 0}
            leadingIcon={<RiCheckboxMultipleLine className="h-4 w-4" aria-hidden="true" />}
          >
            {formatMessage({ id: "app.hypercerts.attestations.selectAll" })}
          </Button>
          <Button
            type="button"
            emphasis="secondary"
            size="compact"
            onClick={handleDeselectAll}
            disabled={!someSelected}
            leadingIcon={<RiCloseCircleLine className="h-4 w-4" aria-hidden="true" />}
          >
            {formatMessage({ id: "app.hypercerts.attestations.deselectAll" })}
          </Button>
        </div>
      )}

      {isLoading && (
        <div
          className="grid gap-3"
          role="status"
          aria-busy="true"
          aria-label={formatMessage({ id: "app.hypercerts.attestations.loading" })}
        >
          {[1, 2, 3, 4].map((index) => (
            <div
              key={index}
              className="animate-pulse rounded-lg border border-stroke-soft bg-bg-white p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex-1 space-y-2">
                  <div className="h-4 w-3/5 rounded bg-bg-soft" />
                  <div className="h-3 w-2/5 rounded bg-bg-soft" />
                </div>
                <div className="h-6 w-16 rounded-full bg-bg-soft" />
              </div>
              <div className="mt-3 flex gap-2">
                <div className="h-5 w-20 rounded-full bg-bg-soft" />
                <div className="h-5 w-16 rounded-full bg-bg-soft" />
                <div className="h-5 w-28 rounded-full bg-bg-soft" />
              </div>
            </div>
          ))}
        </div>
      )}

      {hasError && !isLoading && (
        <Alert variant="error">{formatMessage({ id: "app.hypercerts.attestations.error" })}</Alert>
      )}

      {!isLoading && !hasError && filtered.length === 0 && (
        <EmptyState
          icon={<RiFileList3Line />}
          title={formatMessage({
            id:
              attestations.length === 0
                ? "app.hypercerts.attestations.emptyUnavailable"
                : "app.hypercerts.attestations.empty",
          })}
        />
      )}

      <div className="grid gap-3">
        {filtered.map((attestation) => {
          const isSelected = selectedIds.includes(attestation.id);
          const bundled = bundledInfo?.[attestation.id];
          const isBundled = Boolean(bundled);
          // The card and its tooltip read the title without its generated stamps.
          const displayTitle = toWorkDisplayTitle(attestation.title, untitledWorkLabel);
          const approvedAt = attestation.approvedAt || attestation.createdAt;
          const formattedDate = approvedAt
            ? formatDateTime(approvedAt * 1000, { locale, dateStyle: "medium" })
            : "";
          const bundledLabel = bundled?.title?.trim()
            ? bundled.title.trim()
            : bundled
              ? formatMessage(
                  { id: "app.hypercerts.attestations.bundledInFallback" },
                  { id: bundled.hypercertId }
                )
              : "";

          return (
            <AdminSelectableCard
              key={attestation.id}
              selected={isSelected}
              disabled={isBundled}
              aria-disabled={isBundled}
              onClick={() => {
                if (isBundled) return;
                onToggle(attestation.id);
              }}
              title={<span title={displayTitle}>{displayTitle}</span>}
              description={
                <EnsAddressText
                  address={attestation.gardenerAddress}
                  fallbackName={attestation.gardenerName}
                />
              }
              meta={
                <>
                  {/* Only a state earns a badge; an unselected card is just a card
                      (a "Select" badge read as a second button). */}
                  {isBundled || isSelected ? (
                    <span
                      className={cn(
                        "inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 type-body",
                        isBundled
                          ? "border-warning-light bg-warning-lighter text-warning-dark"
                          : "border-transparent bg-bg-sub text-text-strong"
                      )}
                    >
                      {!isBundled && <RiCheckboxCircleLine className="h-3.5 w-3.5" />}
                      {isBundled
                        ? formatMessage({ id: "app.hypercerts.attestations.bundledBadge" })
                        : formatMessage({ id: "app.hypercerts.attestations.selectedBadge" })}
                    </span>
                  ) : null}
                  {attestation.domain && (
                    <span className="rounded-full bg-bg-weak px-2 py-0.5 type-body text-text-sub">
                      {formatMessage({ id: `app.hypercerts.domain.${attestation.domain}` })}
                    </span>
                  )}
                  {attestation.actionType && (
                    <span className="rounded-full bg-bg-weak px-2 py-0.5 type-body text-text-sub">
                      {formatMessage({ id: `app.hypercerts.action.${attestation.actionType}` })}
                    </span>
                  )}
                  {formattedDate && (
                    <span className="type-body text-text-sub">
                      {formatMessage(
                        { id: "app.hypercerts.attestations.approvedOn" },
                        { date: formattedDate }
                      )}
                    </span>
                  )}
                  {isBundled && bundledLabel && (
                    <span className="type-body text-text-sub">
                      {formatMessage(
                        { id: "app.hypercerts.attestations.bundledIn" },
                        { title: bundledLabel }
                      )}
                    </span>
                  )}
                </>
              }
            />
          );
        })}
      </div>
    </div>
  );
}
