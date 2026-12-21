import { useActionsByUID } from "@green-goods/shared/hooks/action/useAction";
import { useJoinRequestsWaiting } from "@green-goods/shared/hooks/admin-ui/community/useJoinRequestsWaiting";
import type { useGardenWorkspaceController } from "@green-goods/shared/hooks/admin-ui/garden/useGardenWorkspaceController";
import { useCommitmentCycleNames } from "@green-goods/shared/hooks/commitment-pooling/useCommitmentCycleNames";
import {
  useCommitmentCycle,
  useCommitmentPools,
  useCommitments,
} from "@green-goods/shared/hooks/commitment-pooling/useCommitmentPooling";
import { usePoolClaimRequests } from "@green-goods/shared/hooks/commitment-pooling/usePoolClaimRequests";
import { useGardenVaults } from "@green-goods/shared/hooks/vault/useGardenVaults";
import type { PoolConsoleStatus } from "@green-goods/shared/modules/commitment-pooling/pool-console";
import type { Address } from "@green-goods/shared/types/domain";
import { useMemo } from "react";
import { useIntl } from "react-intl";
import { useNavigate } from "react-router-dom";
import {
  CanvasRouteErrorState,
  CanvasWorkspaceSelectionGate,
} from "@/components/Layout/CanvasRouteState";
import { EditGardenDialog } from "./EditGardenDialog";
import { deriveHealthSeasonSummary, type GardenHealthPoolSummary } from "./gardenHealthSummary";
import { GardenTabSkeleton, type GardenSkeletonTab } from "./GardenTabSkeleton";
import { OverviewTab } from "./OverviewTab";
import { ImpactTab } from "./ImpactTab";
import { ReviewHealthCard } from "./ReviewHealthCard";
import { WorkCalendarCard } from "./WorkCalendarCard";
import { GardenPoolTab } from "../Pool";

interface GardenWorkspaceContentProps {
  workspace: ReturnType<typeof useGardenWorkspaceController>;
}

function poolStatusFromState(state: string | null | undefined): PoolConsoleStatus {
  switch (state) {
    case "NOT_READY":
      return "not-ready";
    case "READY":
      return "ready";
    case "OPEN":
      return "open";
    case "PAUSED":
      return "paused";
    case "CLOSED":
      return "closed";
    case "COMPOSTED":
      return "composted";
    default:
      return "unknown";
  }
}

function skeletonTabOf(
  view: ReturnType<typeof useGardenWorkspaceController>["view"]
): GardenSkeletonTab {
  if (view === "pool") return "promises";
  if (view === "activity") return "activity";
  if (view === "impact") return "impact";
  return "health";
}

function GardenImpactWithPool({
  workspace,
}: {
  workspace: ReturnType<typeof useGardenWorkspaceController>;
}) {
  const garden = workspace.garden!;
  const poolsQuery = useCommitmentPools(
    { chainId: garden.chainId, garden: garden.id as Address },
    { enabled: Boolean(garden.id) }
  );
  const poolId = poolsQuery.pools[0]?.poolId;
  const commitmentsQuery = useCommitments(
    { chainId: garden.chainId, poolId, state: "FULFILLED" },
    { enabled: poolId !== undefined }
  );
  const actions = useActionsByUID(
    workspace.derived.approvedWorks.flatMap((work) =>
      work.actionUID === undefined ? [] : [work.actionUID]
    ),
    garden.chainId
  );

  return (
    <ImpactTab
      garden={garden}
      gardenId={garden.id}
      canManage={false}
      canReview={workspace.canReview}
      canCertify={workspace.canManage}
      section={workspace.section}
      selectedItem={workspace.selectedItem}
      clearSection={workspace.clearSection}
      openSection={workspace.openSection}
      assessments={workspace.assessments}
      fetchingAssessments={workspace.fetchingAssessments}
      assessmentsError={workspace.assessmentsError}
      hypercerts={workspace.hypercerts}
      hypercertsLoading={workspace.hypercertsLoading}
      hypercertsError={workspace.hypercertsError}
      domainLabels={workspace.derived.domainLabels}
      approvedInLastThirtyDays={workspace.derived.approvedInLastThirtyDays}
      approvedWorks={workspace.derived.approvedWorks}
      actions={actions}
      keptPromises={commitmentsQuery.commitments}
      gardenerCount={garden.gardeners.length}
      medianReviewLatencyMs={workspace.derived.reviewQueue.medianReviewLatencyMs}
      karmaSynced={workspace.karmaIntegration.status.status === "synced"}
    />
  );
}

export function GardenWorkspaceContent({ workspace }: GardenWorkspaceContentProps) {
  const { formatMessage } = useIntl();
  const navigate = useNavigate();
  const gardenId = workspace.garden?.id ?? "";
  const gardenChainId = workspace.garden?.chainId ?? 0;
  const isHealthView = Boolean(gardenId) && workspace.view === "health";

  const { vaults: gardenVaults = [] } = useGardenVaults(
    workspace.garden?.id as Address | undefined,
    { enabled: isHealthView }
  );
  const healthPoolsQuery = useCommitmentPools(
    {
      chainId: gardenChainId,
      garden: workspace.garden?.id as Address | undefined,
    },
    { enabled: isHealthView }
  );
  const healthPool = healthPoolsQuery.pools[0] ?? null;
  const healthPoolId = healthPool?.poolId;
  const activeSeasonCycleId =
    healthPool?.openSeasonCycleId !== null &&
    healthPool?.openSeasonCycleId !== undefined &&
    healthPool.openSeasonCycleId !== 0n
      ? healthPool.openSeasonCycleId
      : null;

  const healthClaimsQuery = usePoolClaimRequests(
    { chainId: gardenChainId, poolId: healthPoolId ?? 0n, state: "PENDING" },
    { enabled: isHealthView && healthPoolId !== undefined }
  );
  const seasonCycleQuery = useCommitmentCycle(
    { chainId: gardenChainId, cycleId: activeSeasonCycleId ?? 0n },
    { enabled: isHealthView && activeSeasonCycleId !== null }
  );
  const seasonCycles = useMemo(
    () => (seasonCycleQuery.cycle ? [seasonCycleQuery.cycle] : []),
    [seasonCycleQuery.cycle]
  );
  const seasonCycleNames = useCommitmentCycleNames(seasonCycles);
  const seasonCommitmentsQuery = useCommitments(
    {
      chainId: gardenChainId,
      poolId: healthPoolId,
      cycleId: activeSeasonCycleId ?? undefined,
    },
    { enabled: isHealthView && healthPoolId !== undefined && activeSeasonCycleId !== null }
  );
  const { joinRequestsWaiting } = useJoinRequestsWaiting(gardenId, {
    enabled: isHealthView && workspace.canManage,
  });

  if (!workspace.selectedGarden) {
    return (
      <CanvasWorkspaceSelectionGate
        workspaceLabel={formatMessage({ id: "hub.nav.garden", defaultMessage: "Garden" })}
        gardens={workspace.gardenOptions}
        onSelectGarden={workspace.handleSelectGarden}
      />
    );
  }

  if (workspace.fetching) {
    return (
      <div className="mt-4 flex min-h-0 flex-1 flex-col gap-4">
        <GardenTabSkeleton tab={skeletonTabOf(workspace.view)} />
      </div>
    );
  }

  if (!workspace.garden || workspace.error) {
    return (
      <CanvasRouteErrorState
        message={
          workspace.error?.message ??
          formatMessage({
            id: "hub.garden.loadFailedDescription",
            defaultMessage: "Try choosing a different garden or refreshing the page.",
          })
        }
      />
    );
  }

  const endowmentPaused = gardenVaults.some((vault) => vault.paused);
  const seasonDetails = deriveHealthSeasonSummary({
    seasonCycleId: activeSeasonCycleId,
    commitments: seasonCommitmentsQuery.isSuccess ? seasonCommitmentsQuery.commitments : undefined,
    nameResolution: seasonCycleQuery.cycle
      ? seasonCycleNames.byCycleId.get(seasonCycleQuery.cycle.cycleId.toString())
      : undefined,
  });
  const poolSummary: GardenHealthPoolSummary | null | undefined = healthPool
    ? {
        status: poolStatusFromState(healthPool.state),
        hasSeason: activeSeasonCycleId !== null,
        openCount: Number(healthPool.liveCommitmentCount),
        pastDueCount: Number(healthPool.commitmentsDue),
        keptCount: Number(healthPool.commitmentsFulfilled),
        pendingReviewCount: healthClaimsQuery.isSuccess ? healthClaimsQuery.rows.length : undefined,
        seasonName: seasonDetails.seasonName,
        seasonKeptOfMade: seasonDetails.seasonKeptOfMade,
      }
    : healthPoolsQuery.isSuccess
      ? null
      : undefined;

  return (
    <div className="mt-4 flex min-h-0 flex-1 flex-col gap-4">
      {workspace.view === "activity" && workspace.section === undefined ? (
        <WorkCalendarCard
          calendar={workspace.workCalendar}
          activityEvents={workspace.derived.activityEvents}
          activityFilter={workspace.activityFilter}
          onActivityFilterChange={workspace.setActivityFilter}
          gardenId={workspace.garden.id}
          chainId={workspace.garden.chainId}
          onOpenEvent={(href) => navigate(href)}
        />
      ) : null}

      {workspace.view === "health" ||
      (workspace.view === "activity" && workspace.section !== undefined) ? (
        <OverviewTab
          chainId={workspace.garden.chainId}
          gardenId={workspace.garden.id}
          canManage={workspace.canManage}
          isOwner={workspace.isOwner}
          mode={workspace.view}
          section={workspace.section}
          selectedItem={workspace.selectedItem}
          selectedRange={workspace.range}
          clearSection={workspace.clearSection}
          updateQueryState={workspace.updateOverviewQueryState}
          overviewAlerts={workspace.derived.overviewAlerts}
          gardenHealthLabel={workspace.derived.gardenHealthLabel}
          approvedInRangeCount={workspace.derived.approvedInRangeCount}
          impactVelocityDelta={workspace.derived.impactVelocityDelta}
          oldestPendingAt={workspace.derived.reviewQueue.oldestPendingAt}
          poolSummary={poolSummary}
          openJoining={workspace.garden.openJoining}
          joinRequestsWaiting={joinRequestsWaiting > 0 ? joinRequestsWaiting : undefined}
          activityFilter={workspace.activityFilter}
          setActivityFilter={workspace.setActivityFilter}
          filteredActivityEvents={workspace.canvasActivityEvents}
          isLoading={workspace.fetching}
          pendingWorkCount={workspace.derived.reviewQueue.pendingCount}
          assessmentCount30d={workspace.assessments.length}
          gardenerCount={workspace.garden.gardeners.length}
          treasuryBalance={workspace.treasuryBalance}
          karmaIntegration={workspace.karmaIntegration}
          endowmentPaused={endowmentPaused}
          canAccessCommunity={workspace.canManage}
          domainLabels={workspace.derived.domainLabels}
          stewardCount={workspace.roleMembers?.steward?.length}
          memberCount={workspace.derived.memberCount}
          reviewHealth={
            <ReviewHealthCard
              health={workspace.reviewHealth}
              gardenId={workspace.garden.id}
              waiting={{
                pendingCount: workspace.derived.reviewQueue.pendingCount,
                oldestPendingAt: workspace.derived.reviewQueue.oldestPendingAt,
                complete: workspace.derived.reviewQueue.waitingByBandComplete,
              }}
            />
          }
        />
      ) : null}

      {workspace.view === "pool" ? (
        <GardenPoolTab
          garden={{ id: workspace.garden.id as Address, name: workspace.garden.name }}
          chainId={workspace.garden.chainId}
          canManage={workspace.canManage}
          overlayOpen={Boolean(workspace.poolCommitmentId || workspace.poolSeedOpen)}
        />
      ) : null}

      {workspace.view === "impact" ? <GardenImpactWithPool workspace={workspace} /> : null}

      {/* Edit Garden opens from the workspace action over whichever tab the URL
          is on, and closing returns there (DL-140). /garden/settings redirects
          to it over Health. */}
      <EditGardenDialog
        open={workspace.settingsOpen}
        onClose={workspace.handleSettingsClose}
        garden={workspace.garden}
        canManage={workspace.canManage}
        isOwner={workspace.isOwner}
      />
    </div>
  );
}
