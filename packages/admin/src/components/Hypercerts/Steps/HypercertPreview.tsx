import { Button } from "@green-goods/shared/components/Button";
import { ImageWithFallback } from "@green-goods/shared/components/Display/ImageWithFallback";
import { EmptyState } from "@green-goods/shared/components/ListPrimitives";
import { getSDGLabel } from "@green-goods/shared/config/sdg";
import type { MintingState } from "@green-goods/shared/stores/useHypercertWizardStore";
import type { Address, GardenAssessment } from "@green-goods/shared/types/domain";
import type { EASGardenAssessment } from "@green-goods/shared/types/eas-responses";
import type { AllowlistEntry, HypercertMetadata } from "@green-goods/shared/types/hypercerts";
import { adminRoutes } from "@green-goods/shared/utils/navigation/admin-routes";
import { cn } from "@green-goods/shared/utils/styles/cn";
import { RiFileTextLine, RiMedalLine } from "@remixicon/react";
import { useIntl } from "react-intl";
import { Link } from "react-router-dom";
import { EnsAddressWithCopy } from "@/components/EnsAddressText";
import { DistributionChart } from "../DistributionChart";

interface HypercertPreviewProps {
  metadata: HypercertMetadata | null;
  gardenName: string;
  gardenId?: Address;
  attestationCount: number;
  totalUnits: bigint;
  allowlist?: AllowlistEntry[];
  mintingState?: MintingState;
  chainId?: number;
  /** Assessment linked to this hypercert (for summary display) */
  selectedAssessment?: GardenAssessment | EASGardenAssessment | null;
  /** Called when user clicks "Edit" to navigate back to metadata step */
  onEditMetadata?: () => void;
  /** Called when user clicks "Edit" to navigate back to distribution step */
  onEditDistribution?: () => void;
}

/** Reusable section header with optional edit button */
function SectionHeader({ labelId, onEdit }: { labelId: string; onEdit?: () => void }) {
  const { formatMessage } = useIntl();
  return (
    <div className="flex items-center justify-between">
      <p className="type-label-sm text-text-soft">{formatMessage({ id: labelId })}</p>
      {onEdit && (
        <Button type="button" emphasis="tertiary" size="compact" onClick={onEdit}>
          {formatMessage({ id: "app.hypercerts.preview.edit" })}
        </Button>
      )}
    </div>
  );
}

export function HypercertPreview({
  metadata,
  gardenName,
  gardenId,
  attestationCount,
  totalUnits,
  allowlist = [],
  mintingState,
  chainId: _chainId,
  selectedAssessment,
  onEditMetadata,
  onEditDistribution,
}: HypercertPreviewProps) {
  const { formatMessage } = useIntl();

  // The Review's status row above says how the mint is going; the preview
  // holds still and waits while it works.
  const isMinting =
    mintingState &&
    mintingState.status !== "idle" &&
    mintingState.status !== "confirmed" &&
    mintingState.status !== "failed";

  if (!metadata) {
    return (
      <EmptyState
        icon={<RiMedalLine />}
        title={formatMessage({ id: "app.hypercerts.preview.empty" })}
      />
    );
  }

  const workTimeframe = metadata.hypercert.work_timeframe.display_value ?? "";
  const impactTimeframe = metadata.hypercert.impact_timeframe.display_value ?? "";
  const assessmentDescription = selectedAssessment
    ? "diagnosis" in selectedAssessment
      ? selectedAssessment.diagnosis
      : selectedAssessment.description
    : "";
  const assessmentSdgTargets =
    selectedAssessment && "sdgTargets" in selectedAssessment ? selectedAssessment.sdgTargets : [];
  const assessmentSmartOutcomes =
    selectedAssessment && "smartOutcomes" in selectedAssessment
      ? selectedAssessment.smartOutcomes
      : [];

  return (
    <div className={cn("space-y-6", isMinting && "pointer-events-none opacity-60")}>
      {/* Hypercert Card Preview and Details */}
      <div className="grid gap-4 md:grid-cols-[1.2fr_1fr]">
        <div className="surface-inset overflow-hidden p-0">
          <div className="relative aspect-square bg-bg-weak">
            <ImageWithFallback
              src={metadata.image}
              alt={
                metadata.name ||
                formatMessage({
                  id: "app.hypercerts.preview.imageAlt",
                  defaultMessage: "Hypercert image",
                })
              }
              className="h-full w-full object-cover"
              fallbackClassName="h-full w-full"
            />
          </div>
          <div className="space-y-2 p-4">
            <h3 className="type-title-md font-semibold text-text-strong">{metadata.name}</h3>
            <p className="type-body text-text-sub">{metadata.description}</p>
            <div className="type-meta text-text-sub">
              {formatMessage(
                { id: "app.hypercerts.preview.attestationCount" },
                { count: attestationCount }
              )}
            </div>
          </div>
        </div>

        <div className="surface-inset space-y-4">
          <div>
            <p className="type-label-sm text-text-soft">
              {formatMessage({ id: "app.hypercerts.preview.garden" })}
            </p>
            <p className="type-body font-medium text-text-strong">{gardenName}</p>
          </div>
          <div>
            <SectionHeader labelId="app.hypercerts.preview.workScope" onEdit={onEditMetadata} />
            <p className="type-body text-text-strong">
              {metadata.hypercert.work_scope.value.join(", ")}
            </p>
          </div>
          <div>
            <SectionHeader labelId="app.hypercerts.preview.impactScope" onEdit={onEditMetadata} />
            <p className="type-body text-text-strong">
              {metadata.hypercert.impact_scope.value.join(", ")}
            </p>
          </div>
          <div className="grid gap-3">
            <div>
              <p className="type-label-sm text-text-soft">
                {formatMessage({ id: "app.hypercerts.preview.workTimeframe" })}
              </p>
              <p className="type-body text-text-strong">{workTimeframe}</p>
            </div>
            <div>
              <p className="type-label-sm text-text-soft">
                {formatMessage({ id: "app.hypercerts.preview.impactTimeframe" })}
              </p>
              <p className={cn("type-body text-text-strong", !impactTimeframe && "text-text-sub")}>
                {impactTimeframe || formatMessage({ id: "app.hypercerts.preview.indefinite" })}
              </p>
            </div>
          </div>
          <div>
            <p className="type-label-sm text-text-soft">
              {formatMessage({ id: "app.hypercerts.preview.totalUnits" })}
            </p>
            <p className="type-body text-text-strong">{totalUnits.toLocaleString()}</p>
          </div>
        </div>
      </div>

      {/* Distribution Section */}
      {allowlist.length > 0 && (
        <div className="surface-inset">
          <SectionHeader
            labelId="app.hypercerts.preview.distribution"
            onEdit={onEditDistribution}
          />
          <div className="mt-4 grid gap-4 md:grid-cols-[auto_1fr]">
            {/* Pie Chart */}
            <div className="flex justify-center">
              <DistributionChart allowlist={allowlist} totalUnits={totalUnits} size={160} />
            </div>

            {/* Allowlist Table */}
            <div className="overflow-x-auto">
              <div className="grid min-w-[300px] gap-2 border-b border-stroke-soft bg-bg-weak px-3 py-2 type-label-sm text-text-sub grid-cols-[minmax(100px,2fr)_minmax(70px,1fr)_minmax(50px,1fr)]">
                <span>{formatMessage({ id: "app.hypercerts.distribution.table.recipient" })}</span>
                <span>{formatMessage({ id: "app.hypercerts.distribution.table.units" })}</span>
                <span>{formatMessage({ id: "app.hypercerts.distribution.table.percent" })}</span>
              </div>
              <div className="max-h-48 divide-y divide-stroke-soft overflow-y-auto">
                {allowlist.map((entry, index) => {
                  const percent =
                    totalUnits > 0n ? Number((entry.units * 10000n) / totalUnits) / 100 : 0;
                  return (
                    <div
                      key={`${entry.address}-${index}`}
                      className="grid min-w-[300px] items-center gap-2 px-3 py-2 type-body grid-cols-[minmax(100px,2fr)_minmax(70px,1fr)_minmax(50px,1fr)]"
                    >
                      <div>
                        <EnsAddressWithCopy address={entry.address} labelClassName="type-meta" />
                        {entry.label && <p className="type-meta text-text-sub">{entry.label}</p>}
                      </div>
                      <span className="type-meta">{entry.units.toLocaleString()}</span>
                      <span className="type-meta text-text-sub">{percent.toFixed(2)}%</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Assessment Link + SDG Alignment */}
      {selectedAssessment && (
        <div className="surface-inset space-y-4">
          <div className="flex items-start gap-3">
            <RiFileTextLine className="mt-0.5 h-5 w-5 flex-shrink-0 text-primary-on-surface" />
            <div className="min-w-0 flex-1">
              <p className="type-label-sm text-text-soft">
                {formatMessage({ id: "app.hypercerts.preview.assessment" })}
              </p>
              <p className="mt-1 type-body font-medium text-text-strong">
                {selectedAssessment.title}
              </p>
              {assessmentDescription && (
                <p className="mt-0.5 type-meta text-text-sub line-clamp-2">
                  {assessmentDescription}
                </p>
              )}
              {gardenId && (
                <Link
                  to={adminRoutes.gardenImpact({
                    gardenAddress: gardenId,
                    section: "assessments",
                  })}
                  className="mt-1 inline-block type-meta text-primary-on-surface hover:underline"
                >
                  {formatMessage({ id: "app.hypercerts.preview.assessment.viewAll" })}
                </Link>
              )}
            </div>
          </div>

          {/* SDG Alignment */}
          {assessmentSdgTargets.length > 0 && (
            <div>
              <p className="type-label-sm text-text-soft mb-2">
                {formatMessage({ id: "app.hypercerts.preview.sdgAlignment" })}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {assessmentSdgTargets.map((sdgId) => {
                  const label = getSDGLabel(sdgId);
                  return (
                    <span
                      key={sdgId}
                      className="inline-flex items-center gap-1 rounded-full border border-primary-light bg-primary-lighter/40 px-2 py-0.5 type-label-sm text-primary-dark"
                    >
                      <span className="flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-full bg-primary-base type-meta-sm font-bold text-primary-foreground">
                        {sdgId}
                      </span>
                      {label}
                    </span>
                  );
                })}
              </div>
            </div>
          )}

          {/* Verification Summary (SMART Outcomes) */}
          {assessmentSmartOutcomes.length > 0 && (
            <div>
              <p className="type-label-sm text-text-soft mb-2">
                {formatMessage({ id: "app.hypercerts.preview.outcomes" })}
              </p>
              <div className="space-y-1.5">
                {assessmentSmartOutcomes.map((outcome, index) => (
                  <div
                    key={`${outcome.metric}-${index}`}
                    className="flex items-center justify-between rounded-md border border-stroke-soft bg-bg-weak px-3 py-1.5 type-meta"
                  >
                    <span className="text-text-sub">{outcome.description}</span>
                    <span className="font-medium text-text-strong">
                      {outcome.target.toLocaleString()} {outcome.metric}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
