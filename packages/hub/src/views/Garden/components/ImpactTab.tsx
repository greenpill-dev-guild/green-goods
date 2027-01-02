import { Button } from "@green-goods/shared/components/Button";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import { ItemRow } from "@green-goods/shared/components/Cards/ItemRow/ItemRow";
import { EmptyState } from "@green-goods/shared/components/ListPrimitives";
import { StatusBadge } from "@green-goods/shared/components/StatusBadge";
import { DOMAIN_CONFIG } from "@green-goods/shared/config/domain";
import type { CommitmentReadModel } from "@green-goods/shared/modules/commitment-pooling/types-core";
import type { Address, Domain } from "@green-goods/shared/types/domain";
import type { GardenDetailTab } from "@green-goods/shared/types/garden-detail";
import type { HypercertRecord } from "@green-goods/shared/types/hypercerts";
import { adminRoutes } from "@green-goods/shared/utils/navigation/admin-routes";
import { normalizeTimestamp } from "@green-goods/shared/utils/time";
import { RiErrorWarningLine, RiFileList3Line, RiMedalLine } from "@remixicon/react";
import { useMemo, useState } from "react";
import { useIntl } from "react-intl";
import { Link, useNavigate } from "react-router-dom";
import { AdminCard, AdminCardBody, AdminCardHeader, AdminCardTitle } from "@/components/AdminCard";
import { AdminSkeletonItemRow } from "@/components/AdminCardSkeleton";
import { GardenAssessmentsPanel } from "@/components/Garden/GardenAssessmentsPanel";
import { GardenHypercertsPanel } from "@/components/Garden/GardenHypercertsPanel";
import { SectionStateCard } from "./GardenDetailHelpers";
import { ImpactChartsSection, ImpactTotalsStrip } from "./ImpactChartsSection";
import {
  buildImpactMetrics,
  type ImpactActionLike,
  type ImpactApprovedWork,
  type ImpactRange,
} from "./impactPresentation";

export interface ImpactTabProps {
  garden: { id: string; chainId: number; tokenAddress?: Address | null };
  gardenId: string;
  canManage: boolean;
  canReview: boolean;
  /** Whether the viewer may create a hypercert in Review, where the empty state points. */
  canCertify?: boolean;
  section: string | undefined;
  selectedItem: string | undefined;
  clearSection: () => void;
  openSection: (tab: GardenDetailTab, section: string, itemId?: string) => void;
  assessments: Array<{
    id: string;
    title?: string;
    assessmentType?: string;
    domain?: number;
    createdAt: number;
  }>;
  fetchingAssessments: boolean;
  assessmentsError: Error | null;
  hypercerts: HypercertRecord[];
  hypercertsLoading: boolean;
  hypercertsError: Error | null;
  domainLabels: string[];
  approvedInLastThirtyDays: number;
  /** Approved works for the garden, for monthly charts and Work by Domain and Action. */
  approvedWorks?: readonly ImpactApprovedWork[];
  /** Action definitions referenced by approved works, for domain + action grouping. */
  actions?: readonly ImpactActionLike[];
  /** Fulfilled commitments in the garden's pool, for Promises Kept by Month and People. */
  keptPromises?: readonly CommitmentReadModel[];
  /** Total gardeners in the garden. */
  gardenerCount?: number;
  /** Median review time in ms. */
  medianReviewLatencyMs?: number | null;
  /** Whether Karma GAP sync is connected. */
  karmaSynced?: boolean;
}

export function ImpactTab({
  garden,
  gardenId,
  canManage,
  canReview,
  canCertify = false,
  section,
  selectedItem,
  clearSection,
  openSection,
  assessments,
  fetchingAssessments,
  assessmentsError,
  hypercerts,
  hypercertsLoading,
  hypercertsError,
  domainLabels,
  approvedInLastThirtyDays,
  approvedWorks = [],
  actions = [],
  keptPromises = [],
  gardenerCount = 0,
  medianReviewLatencyMs = null,
  karmaSynced = false,
}: ImpactTabProps) {
  const intl = useIntl();
  const { formatMessage, formatDate, locale } = intl;
  const navigate = useNavigate();
  const [range, setRange] = useState<ImpactRange>("6m");

  const metrics = useMemo(
    () =>
      buildImpactMetrics({
        approvedWorks,
        actions,
        keptPromises,
        range,
        now: Date.now(),
        locale,
        formatMessage,
      }),
    [approvedWorks, actions, keptPromises, range, locale, formatMessage]
  );

  const assessmentDetails = (
    date: string,
    domain: number | undefined
  ): [string] | [string, string] => {
    const config = domain === undefined ? undefined : DOMAIN_CONFIG[domain as Domain];
    return config ? [date, formatMessage({ id: config.labelId })] : [date];
  };
  const recentAssessments = assessments.slice(0, 5);
  const recentHypercerts = hypercerts.slice(0, 5);
  const gardenRouteContext = { gardenId: garden.id };
  const hasHypercerts = hypercerts.length > 0;
  const hasAssessments = assessments.length > 0;
  const assessmentsUnread = Boolean(assessmentsError) && !hasAssessments;
  const hypercertsUnread = Boolean(hypercertsError) && !hasHypercerts;

  const approvedDisplayCount =
    approvedWorks.length > 0 ? metrics.approvedCount : approvedInLastThirtyDays;

  return (
    <div className="garden-tab-shell" data-component="ImpactTab">
      {section === undefined ? (
        <ImpactTotalsStrip
          range={range}
          onRangeChange={setRange}
          approvedDisplayCount={approvedDisplayCount}
          metrics={metrics}
          gardenerCount={gardenerCount}
          medianReviewLatencyMs={medianReviewLatencyMs}
        />
      ) : null}

      <div className="garden-tab-layout">
        <div className="garden-tab-main">
          {section ? (
            <SectionStateCard
              title={formatMessage({ id: `app.garden.detail.section.${section}.title` })}
              description={formatMessage({
                id: `app.garden.detail.section.${section}.description`,
              })}
              closeLabel={formatMessage({ id: "app.common.close" })}
              onClose={clearSection}
            />
          ) : null}

          {section === undefined ? (
            <ImpactChartsSection
              metrics={metrics}
              approvedDisplayCount={approvedDisplayCount}
              domainLabels={domainLabels}
            />
          ) : null}

          {section === "assessments" ? (
            <GardenAssessmentsPanel
              assessments={assessments}
              isLoading={fetchingAssessments}
              error={assessmentsError}
              gardenId={gardenId}
              chainId={garden.chainId}
              selectedItem={selectedItem}
            />
          ) : null}

          {section === "hypercerts" ? (
            <GardenHypercertsPanel
              gardenId={gardenId}
              gardenAddress={garden.id as Address}
              hypercerts={hypercerts}
              isLoading={hypercertsLoading}
              unread={hypercertsUnread}
              canManage={canManage}
            />
          ) : null}
        </div>

        <aside className="garden-tab-rail">
          <div className="garden-tab-rail-sticky">
            <AdminCard density="none" data-testid="impact-records-card">
              <AdminCardHeader className="sm:px-6">
                <AdminCardTitle as="h2">
                  {formatMessage({ id: "hub.garden.impact.records", defaultMessage: "Records" })}
                </AdminCardTitle>
              </AdminCardHeader>
              <AdminCardBody className="divide-y divide-stroke-soft p-0">
                {section !== "assessments" ? (
                  <div className="space-y-2 px-4 py-3 sm:px-6">
                    <div className="flex items-center justify-between gap-2">
                      <span className="type-body font-semibold text-text-strong">
                        {formatMessage({
                          id: "hub.garden.impact.assessmentsName",
                          defaultMessage: "Assessments",
                        })}
                      </span>
                      {hasAssessments ? (
                        <Button emphasis="tertiary" size="compact" asChild>
                          <Link
                            to={adminRoutes.gardenImpact({
                              ...gardenRouteContext,
                              section: "assessments",
                            })}
                          >
                            {formatMessage({ id: "app.garden.admin.viewAll" })}
                          </Link>
                        </Button>
                      ) : !fetchingAssessments && !assessmentsUnread ? (
                        <StatusBadge variant="neutral" size="sm" showIcon={false}>
                          {formatMessage({
                            id: "hub.garden.impact.noneYet",
                            defaultMessage: "None Yet",
                          })}
                        </StatusBadge>
                      ) : null}
                    </div>
                    {fetchingAssessments ? (
                      <div role="status" aria-live="polite" className="space-y-2">
                        <span className="sr-only">
                          {formatMessage({ id: "app.garden.admin.loadingAssessments" })}
                        </span>
                        <AdminSkeletonItemRow lead="icon" />
                      </div>
                    ) : assessmentsUnread ? (
                      <EmptyState
                        tone="error"
                        icon={<RiErrorWarningLine />}
                        title={formatMessage({ id: "app.garden.admin.assessmentsFailed" })}
                      />
                    ) : recentAssessments.length === 0 ? (
                      <div className="space-y-1.5">
                        <p className="type-meta text-text-sub">
                          {formatMessage(
                            {
                              id: "hub.garden.impact.assessmentsReadyDetail",
                              defaultMessage:
                                "An assessment rates a season of approved work. {count, plural, one {# work is} other {# works are}} ready to assess.",
                            },
                            { count: approvedDisplayCount }
                          )}
                        </p>
                        {canReview ? (
                          <Button emphasis="tertiary" size="compact" asChild>
                            <Link to={adminRoutes.reviewAssessCreate(gardenRouteContext)}>
                              {formatMessage({ id: "hub.review.action.createAssessment" })}
                            </Link>
                          </Button>
                        ) : null}
                      </div>
                    ) : (
                      <ul className="flex flex-col gap-(--gg-list-gap)">
                        {recentAssessments.map((assessment) => (
                          <li key={assessment.id}>
                            <ItemRow
                              lead={{ kind: "icon", icon: <RiFileList3Line /> }}
                              title={
                                assessment.title ||
                                assessment.assessmentType ||
                                formatMessage({ id: "app.garden.admin.assessmentFallback" })
                              }
                              details={assessmentDetails(
                                formatDate(normalizeTimestamp(assessment.createdAt), {
                                  dateStyle: "medium",
                                }),
                                assessment.domain
                              )}
                              selected={section === "assessments" && assessment.id === selectedItem}
                              onOpen={() => openSection("impact", "assessments", assessment.id)}
                            />
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : null}

                {section !== "hypercerts" ? (
                  <div className="space-y-2 px-4 py-3 sm:px-6">
                    <div className="flex items-center justify-between gap-2">
                      <span className="type-body font-semibold text-text-strong">
                        {formatMessage({
                          id: "hub.garden.impact.hypercertsName",
                          defaultMessage: "Hypercerts",
                        })}
                      </span>
                      {hasHypercerts ? (
                        <Button emphasis="tertiary" size="compact" asChild>
                          <Link
                            to={adminRoutes.gardenImpact({
                              ...gardenRouteContext,
                              section: "hypercerts",
                            })}
                          >
                            {formatMessage({ id: "app.garden.admin.viewAll" })}
                          </Link>
                        </Button>
                      ) : !hypercertsLoading && !hypercertsUnread ? (
                        <StatusBadge variant="neutral" size="sm" showIcon={false}>
                          {formatMessage({
                            id: "hub.garden.impact.noneYet",
                            defaultMessage: "None Yet",
                          })}
                        </StatusBadge>
                      ) : null}
                    </div>
                    {hypercertsLoading ? (
                      <div role="status" aria-live="polite" className="space-y-2">
                        <span className="sr-only">
                          {formatMessage({ id: "app.hypercerts.list.title" })}
                        </span>
                        <AdminSkeletonItemRow lead="icon" />
                      </div>
                    ) : hypercertsUnread ? (
                      <EmptyState
                        tone="error"
                        icon={<RiErrorWarningLine />}
                        title={formatMessage({ id: "app.garden.admin.hypercertsFailed" })}
                      />
                    ) : recentHypercerts.length === 0 ? (
                      <div className="space-y-1.5">
                        <p className="type-meta text-text-sub">
                          {formatMessage({
                            id: "hub.garden.impact.hypercertsDetail",
                            defaultMessage:
                              "A hypercert bundles approved work into a claim funders can check.",
                          })}
                        </p>
                        {canCertify ? (
                          <Button emphasis="tertiary" size="compact" asChild>
                            <Link to={adminRoutes.reviewCertifyCreate(gardenRouteContext)}>
                              {formatMessage({ id: "hub.review.action.createHypercert" })}
                            </Link>
                          </Button>
                        ) : null}
                      </div>
                    ) : (
                      <ul className="flex flex-col gap-(--gg-list-gap)">
                        {recentHypercerts.map((record) => (
                          <li key={record.id}>
                            <ItemRow
                              lead={{ kind: "icon", icon: <RiMedalLine /> }}
                              title={
                                record.title?.trim() ||
                                formatMessage({ id: "app.hypercerts.list.fallbackTitle" })
                              }
                              details={[
                                record.mintedAt
                                  ? formatDate(record.mintedAt * 1000, { dateStyle: "medium" })
                                  : formatMessage({ id: "app.hypercerts.list.dateUnknown" }),
                                formatMessage(
                                  { id: "app.hypercerts.list.workCount" },
                                  { count: record.attestationCount ?? 0 }
                                ),
                              ]}
                              selected={Boolean(selectedItem) && record.id === selectedItem}
                              onOpen={() =>
                                navigate(
                                  adminRoutes.gardenHypercertDetail(record.id, gardenRouteContext)
                                )
                              }
                            />
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ) : null}
              </AdminCardBody>
            </AdminCard>

            <AdminCard density="none">
              <AdminCardHeader className="sm:px-6">
                <AdminCardTitle as="h2">
                  {formatMessage({
                    id: "hub.garden.impact.peopleInKeptPromises",
                    defaultMessage: "People in Kept Promises",
                  })}
                </AdminCardTitle>
              </AdminCardHeader>
              <AdminCardBody className="sm:px-6">
                <FactList frame="inset">
                  <FactRow
                    label={formatMessage({
                      id: "hub.garden.impact.gaveHelp",
                      defaultMessage: "Gave help",
                    })}
                    value={formatMessage(
                      {
                        id: "hub.garden.impact.membersCount",
                        defaultMessage: "{count, plural, one {# member} other {# members}}",
                      },
                      { count: metrics.peopleInKeptPromises.gaveHelp }
                    )}
                  />
                  <FactRow
                    label={formatMessage({
                      id: "hub.garden.impact.receivedHelp",
                      defaultMessage: "Received help",
                    })}
                    value={formatMessage(
                      {
                        id: "hub.garden.impact.membersCount",
                        defaultMessage: "{count, plural, one {# member} other {# members}}",
                      },
                      { count: metrics.peopleInKeptPromises.receivedHelp }
                    )}
                  />
                  <FactRow
                    label={formatMessage({
                      id: "hub.garden.impact.didBoth",
                      defaultMessage: "Did both",
                    })}
                    value={formatMessage(
                      {
                        id: "hub.garden.impact.membersCount",
                        defaultMessage: "{count, plural, one {# member} other {# members}}",
                      },
                      { count: metrics.peopleInKeptPromises.didBoth }
                    )}
                  />
                </FactList>
              </AdminCardBody>
            </AdminCard>

            <AdminCard density="none">
              <AdminCardHeader className="sm:px-6">
                <AdminCardTitle as="h2">
                  {formatMessage({
                    id: "hub.garden.impact.evidenceCollected",
                    defaultMessage: "Evidence Collected",
                  })}
                </AdminCardTitle>
              </AdminCardHeader>
              <AdminCardBody className="sm:px-6">
                <FactList frame="inset">
                  <FactRow
                    label={formatMessage({
                      id: "hub.garden.impact.evidencePhotos",
                      defaultMessage: "Photos",
                    })}
                    value={intl.formatNumber(metrics.photoCount)}
                  />
                  <FactRow
                    label={formatMessage({
                      id: "app.garden.detail.impactSummary.totalAssessments",
                    })}
                    value={assessmentsUnread ? "—" : assessments.length}
                  />
                  <FactRow
                    label={formatMessage({
                      id: "app.garden.detail.impactSummary.totalHypercerts",
                    })}
                    value={hypercertsUnread ? "—" : hypercerts.length}
                  />
                  {karmaSynced ? (
                    <FactRow
                      label={formatMessage({
                        id: "hub.garden.impact.evidenceKarma",
                        defaultMessage: "Published to Karma GAP",
                      })}
                      value={formatMessage(
                        {
                          id: "hub.garden.impact.worksCount",
                          defaultMessage: "{count, plural, one {# work} other {# works}}",
                        },
                        { count: approvedDisplayCount }
                      )}
                    />
                  ) : null}
                </FactList>
              </AdminCardBody>
            </AdminCard>
          </div>
        </aside>
      </div>
    </div>
  );
}
