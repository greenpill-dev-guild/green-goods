import { Button } from "@green-goods/shared/components/Button";
import { ItemRow } from "@green-goods/shared/components/Cards/ItemRow/ItemRow";
import { resolveIPFSUrl } from "@green-goods/shared/modules/data/ipfs/resolve";
import { useAddressDisplayName } from "@green-goods/shared/hooks/ens/useAddressDisplayName";
import { Fragment, type ReactNode, useState } from "react";
import { EmptyState } from "@green-goods/shared/components/ListPrimitives";
import { useActionsByUID } from "@green-goods/shared/hooks/action/useAction";
import type { AdminWorkspaceSectionTab } from "@green-goods/shared/hooks/admin-ui/navigation/workspaceNavigation";
import { useLocalizedEventTime } from "@green-goods/shared/hooks/app/useLocalizedRelativeTime";
import type { KarmaIntegrationController } from "@green-goods/shared/hooks/garden/useKarmaIntegration";
import { useMediaQuery } from "@green-goods/shared/hooks/ui/useMediaQuery";
import type {
  ActivityFilter,
  GardenActivityEvent,
  GardenRange,
} from "@green-goods/shared/types/garden-detail";
import { findActionByUID } from "@green-goods/shared/utils/action/parsers";
import { adminRoutes } from "@green-goods/shared/utils/navigation/admin-routes";
import { RiLeafLine, RiGroupLine, RiTimeLine } from "@remixicon/react";
import { useIntl } from "react-intl";
import { Link, useNavigate } from "react-router-dom";
import { localizeWorkActivityTitle } from "@/components/Action/actionDisplay";
import { AdminCard, AdminCardBody, AdminCardHeader, AdminCardTitle } from "@/components/AdminCard";
import { AdminFilterChip } from "@/components/AdminFilterChip";
import { type GardenAlert, GardenAlertsCard } from "./GardenAlertsCard";
import { SectionStateCard } from "./GardenDetailHelpers";
import { GardenAboutFactList, GardenHealthStatStrip } from "./GardenHealthCards";
import { type GardenHealthPoolSummary, GardenStatusCard } from "./GardenStatusCard";
import { GardenTabSkeleton } from "./GardenTabSkeleton";
import { ACTIVITY_CARD_CLASS } from "./gardenDetail.constants";
import { GardenSetupPanel } from "./GardenSetupCard";
import { KarmaIntegrationPanel } from "./KarmaIntegrationPanel";

export interface OverviewTabProps {
  chainId?: number;
  gardenId: string;
  canManage: boolean;
  /** Whether the viewer holds the garden's Owner role; the setup card has parts only an Owner can finish. */
  isOwner?: boolean;
  mode: "health" | "activity";
  section: string | undefined;
  selectedItem: string | undefined;
  selectedRange: GardenRange;
  clearSection: () => void;
  updateQueryState: (
    updates: {
      tab?: AdminWorkspaceSectionTab;
      range?: string;
      section?: string;
      item?: string;
    },
    replace?: boolean
  ) => void;
  overviewAlerts: GardenAlert[];
  gardenHealthLabel: string;
  approvedInRangeCount: number;
  impactVelocityDelta: number;
  /** Oldest pending work submission timestamp (ms), or null when nothing waits. */
  oldestPendingAt?: number | null;
  /** Pool summary for Health's Open Promises stat and Promise Pool status row. */
  poolSummary?: GardenHealthPoolSummary | null;
  /** Whether anyone can join this garden directly. */
  openJoining?: boolean;
  /** Pending join/steward requests waiting on steward review; omitted when unknown, zero, or non-steward. */
  joinRequestsWaiting?: number;
  activityFilter: ActivityFilter;
  setActivityFilter: (filter: ActivityFilter) => void;
  filteredActivityEvents: GardenActivityEvent[];
  isLoading?: boolean;
  pendingWorkCount: number;
  assessmentCount30d: number;
  gardenerCount: number;
  treasuryBalance: string;
  karmaIntegration: KarmaIntegrationController;
  /** Review Health, under What Needs You on the Health root (PRD-1578). */
  reviewHealth?: ReactNode;
  /** True when at least one endowment vault has deposits paused (shown inside Garden Status). */
  endowmentPaused?: boolean;
  /** Whether the viewer can open Community / Endowment links. */
  canAccessCommunity?: boolean;
  /** Configured garden domains for the About card. */
  domainLabels?: string[];
  /** Distinct steward count for the About card. */
  stewardCount?: number;
  /** Distinct member count for the About card. */
  memberCount?: number;
}

const RECENT_ACTIVITY_PREVIEW_LIMIT = 5;
const WHAT_NEEDS_YOU_LIMIT = 5;

export function OverviewTab({
  chainId,
  gardenId,
  canManage,
  isOwner = false,
  mode,
  section,
  selectedItem,
  selectedRange,
  clearSection,
  updateQueryState,
  overviewAlerts,
  gardenHealthLabel,
  approvedInRangeCount,
  impactVelocityDelta,
  oldestPendingAt = null,
  poolSummary,
  openJoining,
  joinRequestsWaiting,
  activityFilter,
  setActivityFilter,
  filteredActivityEvents,
  isLoading,
  pendingWorkCount,
  assessmentCount30d,
  gardenerCount,
  treasuryBalance,
  karmaIntegration,
  reviewHealth,
  endowmentPaused = false,
  canAccessCommunity = false,
  domainLabels = [],
  stewardCount,
  memberCount,
}: OverviewTabProps) {
  const intl = useIntl();
  const navigate = useNavigate();
  const [page, setPage] = useState({ filter: activityFilter, limit: 20 });
  const activityEventLimit = page.filter === activityFilter ? page.limit : 20;
  const { formatMessage } = intl;
  // Below the 1024px desktop split, alerts lead the stacked main column (DL-051).
  const isStacked = !useMediaQuery("(min-width: 1024px)");
  const isHealthMode = mode === "health";
  const isActivityMode = mode === "activity";
  const actions = useActionsByUID(
    filteredActivityEvents
      .slice(0, isHealthMode ? RECENT_ACTIVITY_PREVIEW_LIMIT : activityEventLimit)
      .flatMap((event) => (event.actionUID === undefined ? [] : [event.actionUID])),
    chainId
  );
  const formatActivityTitle = (event: GardenActivityEvent) =>
    event.category === "work"
      ? localizeWorkActivityTitle(
          event.title,
          findActionByUID(actions, event.actionUID ?? null),
          intl,
          event.hasGeneratedTitle
        )
      : event.title;

  const dayLabel = (event: GardenActivityEvent) =>
    event.timestamp
      ? intl.formatDate(event.timestamp, { dateStyle: "full" })
      : formatMessage({ id: "app.garden.detail.activity.unknownDay" });

  const timezoneLabel = formatMessage(
    { id: "app.garden.detail.activity.timezone" },
    {
      zone:
        new Intl.DateTimeFormat(intl.locale, { timeZoneName: "short" })
          .formatToParts()
          .find((part) => part.type === "timeZoneName")?.value ?? "",
    }
  );

  const keyMetrics = (
    <GardenAboutFactList
      gardenId={gardenId}
      domainLabels={domainLabels}
      stewardCount={stewardCount}
      memberCount={memberCount}
      gardenerCount={gardenerCount}
      pendingWorkCount={pendingWorkCount}
      assessmentCount30d={assessmentCount30d}
      treasuryBalance={treasuryBalance}
    />
  );

  if (isLoading) {
    return <GardenTabSkeleton tab={mode} />;
  }

  const alertsCard = (
    <GardenAlertsCard
      alerts={overviewAlerts}
      title={formatMessage({
        id: "hub.garden.health.whatNeedsYou",
        defaultMessage: "What Needs You",
      })}
      emptyText={formatMessage({
        id: "hub.garden.health.nothingNeedsYou",
        defaultMessage: "Nothing needs your attention right now.",
      })}
      maxItems={WHAT_NEEDS_YOU_LIMIT}
    />
  );

  const gardenStatusCard = (
    <GardenStatusCard
      gardenId={gardenId}
      treasuryBalance={treasuryBalance}
      endowmentPaused={endowmentPaused}
      canAccessCommunity={canAccessCommunity}
      canManage={canManage}
      poolSummary={poolSummary}
      openJoining={openJoining}
      joinRequestsWaiting={joinRequestsWaiting}
      karmaStatus={karmaIntegration.isLoading ? null : karmaIntegration.status.status}
    />
  );

  return (
    <div className="garden-tab-shell">
      {isHealthMode && (section === undefined || section === "health") ? (
        <GardenHealthStatStrip
          selectedRange={selectedRange}
          onSelectRange={(range) => updateQueryState({ range })}
          gardenHealthLabel={gardenHealthLabel}
          gardenerCount={gardenerCount}
          memberCount={memberCount}
          approvedInRangeCount={approvedInRangeCount}
          impactVelocityDelta={impactVelocityDelta}
          pendingWorkCount={pendingWorkCount}
          oldestPendingAt={oldestPendingAt}
          poolSummary={poolSummary}
        />
      ) : null}

      <div className="garden-tab-layout">
        <div className="garden-tab-main">
          {isActivityMode && isStacked ? alertsCard : null}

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

          {isHealthMode && (section === undefined || section === "health") ? alertsCard : null}

          {isActivityMode && (section === undefined || section === "activity") && (
            <AdminCard density="none" className={ACTIVITY_CARD_CLASS}>
              <AdminCardHeader className="flex-wrap gap-3">
                <div>
                  <AdminCardTitle as="h2">
                    {formatMessage({ id: "app.garden.detail.activity.title" })}
                  </AdminCardTitle>
                  <p className="mt-1 type-body text-text-sub">
                    {formatMessage({ id: "app.garden.detail.activity.description" })}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {(["all", "work", "impact", "community"] as ActivityFilter[]).map((filter) => (
                    <AdminFilterChip
                      key={filter}
                      label={formatMessage({ id: `app.garden.detail.activity.filter.${filter}` })}
                      selected={activityFilter === filter}
                      onToggle={() => setActivityFilter(filter)}
                    />
                  ))}
                </div>
              </AdminCardHeader>
              <AdminCardBody>
                {filteredActivityEvents.length === 0 ? (
                  <EmptyState
                    icon={<RiTimeLine className="h-6 w-6" />}
                    title={
                      activityFilter !== "all"
                        ? formatMessage(
                            {
                              id: "app.garden.detail.activity.emptyFiltered",
                              defaultMessage: "No {filter} activity in this period",
                            },
                            {
                              filter: formatMessage({
                                id: `app.garden.detail.activity.filter.${activityFilter}`,
                              }),
                            }
                          )
                        : formatMessage({ id: "app.garden.detail.activity.empty" })
                    }
                    description={formatMessage({
                      id: "app.garden.detail.activity.emptyDescription",
                    })}
                  />
                ) : (
                  <>
                    <p className="mb-3 type-meta text-text-soft">{timezoneLabel}</p>
                    <div className="space-y-3">
                      {filteredActivityEvents
                        .slice(0, activityEventLimit)
                        .map((event, index, events) => {
                          const day = dayLabel(event);
                          const previousDay = index > 0 ? dayLabel(events[index - 1]) : null;
                          return (
                            <Fragment key={event.id}>
                              {day !== previousDay ? (
                                <h3 className="type-label-sm font-medium text-text-sub">{day}</h3>
                              ) : null}
                              <ActivityItem
                                event={event}
                                title={formatActivityTitle(event)}
                                selected={Boolean(selectedItem && event.itemId === selectedItem)}
                                showCategory={activityFilter === "all"}
                                onOpen={event.href ? () => navigate(event.href!) : undefined}
                              />
                            </Fragment>
                          );
                        })}
                    </div>
                    {filteredActivityEvents.length > activityEventLimit ? (
                      <Button
                        type="button"
                        emphasis="tertiary"
                        size="sm"
                        onClick={() =>
                          setPage({ filter: activityFilter, limit: activityEventLimit + 20 })
                        }
                        className="mt-3 w-full"
                      >
                        {formatMessage({ id: "app.common.showMore" })}
                      </Button>
                    ) : null}
                  </>
                )}
              </AdminCardBody>
            </AdminCard>
          )}
          {isHealthMode && section === undefined ? reviewHealth : null}
          {isHealthMode ? (
            <AdminCard density="none">
              <AdminCardHeader>
                <AdminCardTitle as="h2">
                  {formatMessage({
                    id: "hub.garden.health.recentActivity",
                    defaultMessage: "Recent Activity",
                  })}
                </AdminCardTitle>
                <Button emphasis="tertiary" size="compact" asChild>
                  <Link to={adminRoutes.gardenActivity({ gardenId })}>
                    {formatMessage({
                      id: "hub.garden.health.openActivity",
                      defaultMessage: "Open Activity",
                    })}
                  </Link>
                </Button>
              </AdminCardHeader>
              <AdminCardBody className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  {(["all", "work", "impact", "community"] as ActivityFilter[]).map((filter) => (
                    <AdminFilterChip
                      key={filter}
                      label={formatMessage({ id: `app.garden.detail.activity.filter.${filter}` })}
                      selected={activityFilter === filter}
                      onToggle={() => setActivityFilter(filter)}
                    />
                  ))}
                  <span className="ml-auto type-meta text-text-soft">{timezoneLabel}</span>
                </div>
                {filteredActivityEvents.slice(0, RECENT_ACTIVITY_PREVIEW_LIMIT).map((event) => (
                  <ActivityItem
                    key={event.id}
                    event={event}
                    title={formatActivityTitle(event)}
                    showCategory={false}
                    onOpen={event.href ? () => navigate(event.href!) : undefined}
                  />
                ))}
                {filteredActivityEvents.length === 0 ? (
                  <p className="type-body text-text-soft">
                    {formatMessage({ id: "app.garden.detail.activity.empty" })}
                  </p>
                ) : null}
              </AdminCardBody>
            </AdminCard>
          ) : null}
        </div>

        <aside className="garden-tab-rail">
          <div className="garden-tab-rail-sticky">
            {isActivityMode && !isStacked ? alertsCard : null}

            {isHealthMode ? gardenStatusCard : null}
            {isHealthMode ? (
              <GardenSetupPanel gardenId={gardenId} canManage={canManage} isOwner={isOwner} />
            ) : null}
            {isHealthMode ? <KarmaIntegrationPanel integration={karmaIntegration} /> : null}
            {isHealthMode ? (
              <AdminCard density="none" data-component="GardenAboutCard">
                <AdminCardHeader>
                  <AdminCardTitle as="h2">
                    {formatMessage({
                      id: "hub.garden.health.aboutTitle",
                      defaultMessage: "About",
                    })}
                  </AdminCardTitle>
                </AdminCardHeader>
                <AdminCardBody>{keyMetrics}</AdminCardBody>
              </AdminCard>
            ) : null}

            {isActivityMode ? (
              <AdminCard density="none">
                <AdminCardHeader>
                  <AdminCardTitle as="h2">
                    {formatMessage({ id: "app.garden.detail.keyMetrics" })}
                  </AdminCardTitle>
                </AdminCardHeader>
                <AdminCardBody className="space-y-2">{keyMetrics}</AdminCardBody>
              </AdminCard>
            ) : null}
          </div>
        </aside>
      </div>
    </div>
  );
}

function ActivityItem({
  event,
  title,
  selected,
  showCategory,
  onOpen,
}: {
  event: GardenActivityEvent;
  title: string;
  selected?: boolean;
  showCategory: boolean;
  onOpen?: () => void;
}) {
  const intl = useIntl();
  const actor = useAddressDisplayName(event.actorAddress, { list: true });
  const formatEventTime = useLocalizedEventTime();
  const Icon =
    event.category === "work"
      ? RiLeafLine
      : event.category === "community"
        ? RiGroupLine
        : RiTimeLine;
  const moment = formatEventTime(event.timestamp);
  const category = showCategory
    ? intl.formatMessage({ id: `app.garden.detail.activity.filter.${event.category}` })
    : undefined;
  const detail = actor.display ? `${actor.display} · ${event.description}` : event.description;
  return (
    <ItemRow
      title={title}
      selected={selected}
      onOpen={onOpen}
      lead={
        event.category === "work" && event.photo
          ? {
              kind: "photo",
              src: resolveIPFSUrl(event.photo),
              mark: category,
            }
          : {
              kind: "icon",
              icon: <Icon />,
              mark: category,
            }
      }
      status={
        event.statusLabel
          ? { label: event.statusLabel, tone: event.statusTone ?? "neutral" }
          : undefined
      }
      details={
        moment
          ? [
              detail,
              {
                text: moment,
                tone: "soft",
                dateTime: new Date(event.timestamp).toISOString(),
                title: intl.formatDate(event.timestamp, {
                  dateStyle: "medium",
                  timeStyle: "short",
                }),
              },
            ]
          : [detail]
      }
    />
  );
}
