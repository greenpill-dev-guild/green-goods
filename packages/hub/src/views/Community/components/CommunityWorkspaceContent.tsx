import { ErrorBoundary } from "@green-goods/shared/components/ErrorBoundary/ErrorBoundary";
import { GOVERNANCE_ENABLED } from "@green-goods/shared/config/app";
import type { CommunityWorkspace } from "@green-goods/shared/hooks/hub-ui/community/useCommunityWorkspaceController";
import type { Address } from "@green-goods/shared/types/domain";
import { useIntl } from "react-intl";
import {
  CanvasRouteErrorState,
  CanvasWorkspaceLoadingState,
  CanvasWorkspaceSelectionGate,
} from "@/components/Layout/CanvasRouteState";
import { CommunityCoordinationTab } from "./CommunityCoordinationTab";
import { CommunityEndowmentTab } from "./CommunityEndowmentTab";
import { CommunityMembersDialogs } from "./CommunityMembersDialogs";
import { CommunityMembersTab } from "./CommunityMembersTab";
import { CommunityPayoutsTab } from "./CommunityPayoutsTab";
import { CommunityPools } from "./CommunityPools";
import { CommunityTabSkeleton } from "./CommunityTabSkeleton";
import { CommunityYieldStatus } from "./CommunityYieldStatus";

interface CommunityWorkspaceContentProps {
  workspace: CommunityWorkspace;
}

export function CommunityWorkspaceContent({ workspace }: CommunityWorkspaceContentProps) {
  const { formatMessage } = useIntl();

  if (!workspace.selectedGarden) {
    return (
      <CanvasWorkspaceSelectionGate
        workspaceLabel={formatMessage({
          id: "hub.nav.community",
          defaultMessage: "Community",
        })}
        gardens={workspace.gardenOptions}
        onSelectGarden={workspace.handleSelectGarden}
      />
    );
  }

  if (workspace.fetching) {
    return <CanvasWorkspaceLoadingState />;
  }

  if (!workspace.garden || workspace.error) {
    return (
      <CanvasRouteErrorState
        message={
          workspace.error?.message ??
          formatMessage({
            id: "hub.community.loadFailed",
            defaultMessage: "Unable to load this community workspace.",
          })
        }
      />
    );
  }

  const isLoading =
    workspace.mode === "members" || (workspace.mode === "coordination" && GOVERNANCE_ENABLED)
      ? workspace.communityLoading
      : workspace.mode === "endowment"
        ? workspace.vaultsLoading
        : workspace.mode === "payouts" && workspace.allocationsLoading;

  const tab = isLoading ? (
    <CommunityTabSkeleton mode={workspace.mode} />
  ) : workspace.mode === "members" ? (
    <CommunityMembersTab
      garden={workspace.garden}
      canManage={workspace.canManage}
      canManageStewards={workspace.canManageStewards}
      isOwner={workspace.isOwner}
      memberCount={workspace.memberCount}
      memberSearch={workspace.memberSearch}
      noteJoinRequestsRead={workspace.noteJoinRequestsRead}
      keepJoinRequestCountGrant={workspace.keepJoinRequestCountGrant}
      roleSummary={workspace.roleSummary}
      scheduleBackgroundRefetch={workspace.scheduleBackgroundRefetch}
      setMemberSearch={workspace.setMemberSearch}
      viewerOutsideGarden={workspace.viewerOutsideGarden}
      visibleDirectory={workspace.visibleDirectory}
    />
  ) : workspace.mode === "coordination" ? (
    // Commitment pooling remains available while conviction governance is disabled.
    <div className="garden-tab-shell">
      {GOVERNANCE_ENABLED && (
        <CommunityCoordinationTab
          garden={workspace.garden}
          gardenId={workspace.gardenId}
          canManage={workspace.canManage}
          community={workspace.community}
          pools={workspace.pools}
          poolsRead={workspace.poolsRead}
          poolsUnread={workspace.poolsUnread}
          rereadPools={workspace.rereadPools}
          createPools={workspace.createPools}
          isCreatingPools={workspace.isCreatingPools}
        />
      )}
      <CommunityPools
        railContent={
          <CommunityYieldStatus
            gardenId={workspace.gardenId as Address}
            // The wiring check makes its own reads, so an unread pool list must not hide it.
            enabled={
              Boolean(workspace.community) && (workspace.pools.length > 0 || workspace.poolsUnread)
            }
            // With governance on, the coordination tab already offers this retry.
            onRereadPools={
              !GOVERNANCE_ENABLED && workspace.poolsUnread ? workspace.rereadPools : undefined
            }
          />
        }
        chainId={workspace.garden.chainId}
        garden={{ id: workspace.garden.id as Address, name: workspace.garden.name }}
        canManage={workspace.canManage}
      />
    </div>
  ) : workspace.mode === "endowment" ? (
    <CommunityEndowmentTab
      garden={workspace.garden}
      hasVaults={workspace.hasVaults}
      treasurySeverity={workspace.treasurySeverity}
      endowmentByAsset={workspace.endowmentByAsset}
    />
  ) : (
    <CommunityPayoutsTab
      garden={workspace.garden}
      allocations={workspace.allocations}
      allocationsAtLimit={workspace.allocationsAtLimit}
      allocationsUnread={workspace.allocationsUnread}
      selectedItem={workspace.selectedItem}
    />
  );

  return (
    <div className="mt-4 flex min-h-0 flex-1 flex-col">
      <ErrorBoundary context="GardenDetail.CommunityIA">
        {/* Add Member opens over any tab, so its dialog outlives a tab's loading state (DL-140). */}
        <CommunityMembersDialogs
          garden={workspace.garden}
          canManage={workspace.canManage}
          canManageStewards={workspace.canManageStewards}
          closeMembersModal={workspace.closeMembersModal}
          isOwner={workspace.isOwner}
          roleMembers={workspace.roleMembers}
          scheduleBackgroundRefetch={workspace.scheduleBackgroundRefetch}
          selectedItem={workspace.selectedItem}
          viewerOutsideGarden={workspace.viewerOutsideGarden}
        />
        {tab}
      </ErrorBoundary>
    </div>
  );
}
