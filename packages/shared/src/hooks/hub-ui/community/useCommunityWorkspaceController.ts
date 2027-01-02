import { GOVERNANCE_ENABLED } from "../../../config/app";
import { useViewActions } from "../../../components/Canvas/useViewActions";
import { useGardenStateStore } from "../../../stores/useGardenStateStore";
import { adminRoutes } from "../../../utils/navigation/admin-routes";
import { useAdminGardenWorkspaceSelection } from "../../garden/useAdminGardenWorkspaceSelection";
import { useGardenDerivedState } from "../../garden/useGardenDerivedState";
import { useGardenDetailData } from "../../garden/useGardenDetailData";
import { useOutsideGarden } from "../../garden/useOutsideGarden";
import { useCanvasSearchParams } from "../../navigation/useCanvasSearchParams";
import { useMediaQuery } from "../../ui/useMediaQuery";
import { useSheetWidth } from "../../useSheetWidth";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useIntl } from "react-intl";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { isAddress } from "viem";
import {
  type AdminWorkspaceSectionTab,
  resolveAdminWorkspaceSectionRoute,
} from "../navigation/workspaceNavigation";
import {
  buildCommunityViewActions,
  communitySectionForMode,
  resolveCommunityMode,
} from "./community.utils";
import { useJoinRequestsWaiting } from "./useJoinRequestsWaiting";

export function useCommunityWorkspaceController() {
  const { formatMessage } = useIntl();
  const navigate = useNavigate();
  const location = useLocation();
  const { poolType } = useParams<{ poolType?: string }>();
  const mode = resolveCommunityMode(location.pathname);
  // Auto-select stays silent: the AppBar GardenChip already declares the active
  // garden (chrome is canonical — no toast redeclaring it on every entry).
  const { selectedGarden, gardenOptions, handleSelectGarden } = useAdminGardenWorkspaceSelection({
    autoSelectFirstGarden: true,
  });
  const { searchParams } = useCanvasSearchParams();
  const { containerRef } = useSheetWidth();
  const gardenStateKey = selectedGarden?.id ?? "";
  const selectedGardenAddress = selectedGarden?.id;
  const getGardenWorkspaceState = useGardenStateStore((state) => state.getGardenWorkspaceState);
  const setGardenWorkspaceState = useGardenStateStore((state) => state.setGardenWorkspaceState);
  const lastHydratedGardenStateKeyRef = useRef<string | null>(null);
  const [memberSearch, setMemberSearchState] = useState("");
  const { joinRequestsWaiting, noteJoinRequestsRead, keepJoinRequestCountGrant } =
    useJoinRequestsWaiting(gardenStateKey);

  const isVaultDepositRoute =
    location.pathname.startsWith("/community/endowment/vault/deposit") ||
    location.pathname.startsWith("/community/resources/vault/deposit") ||
    location.pathname.startsWith("/community/treasury/vault/deposit");
  const isVaultWithdrawRoute =
    location.pathname.startsWith("/community/endowment/vault/withdraw") ||
    location.pathname.startsWith("/community/resources/vault/withdraw") ||
    location.pathname.startsWith("/community/treasury/vault/withdraw");
  const vaultAction: "deposit" | "withdraw" | null = isVaultDepositRoute
    ? "deposit"
    : isVaultWithdrawRoute
      ? "withdraw"
      : null;
  const isStrategiesRoute =
    GOVERNANCE_ENABLED &&
    (location.pathname.startsWith("/community/coordination/strategies") ||
      location.pathname.startsWith("/community/governance/strategies"));
  const isSignalPoolRoute =
    GOVERNANCE_ENABLED &&
    (location.pathname.startsWith("/community/coordination/signal-pool/") ||
      location.pathname.startsWith("/community/governance/signal-pool/"));
  const selectedItem = searchParams.get("item") ?? poolType ?? null;
  const sheetOpen = vaultAction !== null || isStrategiesRoute || isSignalPoolRoute;

  useEffect(() => {
    if (lastHydratedGardenStateKeyRef.current === gardenStateKey) return;

    const persistedState = getGardenWorkspaceState(gardenStateKey, "community");
    setMemberSearchState(persistedState.search);
    lastHydratedGardenStateKeyRef.current = gardenStateKey;
  }, [gardenStateKey, getGardenWorkspaceState]);

  useEffect(() => {
    if (!selectedGarden) return;

    setGardenWorkspaceState(gardenStateKey, "community", {
      activeMode: mode,
      search: memberSearch,
      selectedItem,
      sheetOpen,
    });
  }, [
    gardenStateKey,
    memberSearch,
    mode,
    selectedGarden,
    selectedItem,
    setGardenWorkspaceState,
    sheetOpen,
  ]);

  const {
    garden,
    fetching,
    error,
    gardenId,
    canManage,
    canManageStewards,
    isOwner,
    community,
    communityLoading,
    pools,
    poolsRead,
    poolsUnread,
    rereadPools,
    createPools,
    isCreatingPools,
    gardenVaults,
    vaultsLoading,
    endowmentByAsset,
    hasEndowment,
    allocations,
    allocationsAtLimit,
    allocationsLoading,
    allocationsUnread,
    hasNoPayoutJar,
    roleMembers,
    works,
    worksComplete,
    gardenReviewQueue,
    assessments,
    hypercerts,
    scheduleBackgroundRefetch,
  } = useGardenDetailData(selectedGarden?.id);
  // Read only when the team seat is all the roster shows, the one time it decides anything.
  const viewerOutsideGarden = useOutsideGarden(
    garden && isAddress(garden.id) ? garden.id : undefined,
    canManageStewards && !canManage
  );
  // Only a finished read can say the garden has no jar; until then, and after
  // a failed read, the action stays live.
  const hasPayoutJar = !hasNoPayoutJar;

  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const viewActions = useMemo(
    () =>
      buildCommunityViewActions(
        mode,
        canManage,
        isOwner,
        Boolean(selectedGarden),
        navigate,
        { gardenAddress: selectedGardenAddress },
        hasPayoutJar,
        canManage || canManageStewards
      ),
    [
      canManage,
      canManageStewards,
      hasPayoutJar,
      isOwner,
      mode,
      navigate,
      selectedGarden,
      selectedGardenAddress,
    ]
  );
  const { desktopActions } = useViewActions({
    actions: viewActions,
    isDesktop,
    blocked: sheetOpen,
  });

  const openSection = useCallback(
    (tab: AdminWorkspaceSectionTab, section: string, itemId?: string) => {
      if (!selectedGarden) return;
      navigate(
        resolveAdminWorkspaceSectionRoute({
          tab,
          section,
          itemId,
          gardenAddress: selectedGardenAddress,
        })
      );
    },
    [navigate, selectedGarden, selectedGardenAddress]
  );

  const section = communitySectionForMode(mode);
  const derived = useGardenDerivedState({
    garden: garden ?? { id: selectedGarden?.id ?? "", domainMask: 0, name: "", chainId: 0 },
    works,
    worksComplete,
    gardenReviewQueue,
    assessments,
    hypercerts,
    allocations,
    gardenVaults,
    hasEndowment,
    roleMembers,
    selectedRange: "30d",
    activityFilter: "all",
    section,
    formatMessage,
    openSection,
  });

  const handleModeChange = useCallback(
    (nextMode: string) =>
      navigate(
        nextMode === "coordination"
          ? adminRoutes.communityCoordination({ gardenId: selectedGardenAddress })
          : nextMode === "endowment"
            ? adminRoutes.communityEndowment({ gardenId: selectedGardenAddress })
            : nextMode === "payouts"
              ? adminRoutes.communityPayouts({ gardenId: selectedGardenAddress })
              : adminRoutes.communityMembers({ gardenId: selectedGardenAddress })
      ),
    [navigate, selectedGardenAddress]
  );

  const clearSection = useCallback(
    () =>
      navigate(
        mode === "coordination"
          ? adminRoutes.communityCoordination({ gardenId: selectedGardenAddress })
          : mode === "payouts"
            ? adminRoutes.communityPayouts({ gardenId: selectedGardenAddress })
            : mode === "members"
              ? adminRoutes.communityMembers({ gardenId: selectedGardenAddress })
              : adminRoutes.communityEndowment({ gardenId: selectedGardenAddress })
      ),
    [mode, navigate, selectedGardenAddress]
  );
  // Manage Members opens over the Members workspace and leaves the tab visible.
  const openMembersModal = useCallback(
    () =>
      navigate(
        adminRoutes.communityMembers({ gardenId: selectedGardenAddress, item: "manage-members" })
      ),
    [navigate, selectedGardenAddress]
  );
  const closeMembersModal = useCallback(
    () => navigate(adminRoutes.communityMembers({ gardenId: selectedGardenAddress })),
    [navigate, selectedGardenAddress]
  );
  const createPoolsAsync = useCallback(async () => {
    createPools();
  }, [createPools]);

  const setMemberSearch = useCallback(
    (nextMemberSearch: string) => {
      setMemberSearchState(nextMemberSearch);
      setGardenWorkspaceState(gardenStateKey, "community", { search: nextMemberSearch });
    },
    [gardenStateKey, setGardenWorkspaceState]
  );

  return {
    allocations,
    allocationsAtLimit,
    allocationsLoading,
    allocationsUnread,
    canManage,
    canManageStewards,
    clearSection,
    closeMembersModal,
    community,
    communityLoading,
    containerRef,
    createPools: createPoolsAsync,
    derived,
    desktopActions,
    error,
    fetching,
    garden,
    gardenId,
    gardenOptions,
    hasVaults: derived.hasVaults,
    handleModeChange,
    handleSelectGarden,
    hypercerts,
    isCreatingPools,
    isOwner,
    isSignalPoolRoute,
    isStrategiesRoute,
    joinRequestsWaiting,
    keepJoinRequestCountGrant,
    vaultAction,
    memberCount: derived.memberCount,
    memberSearch,
    mode,
    noteJoinRequestsRead,
    openMembersModal,
    openSection,
    pools,
    poolsRead,
    poolsUnread,
    poolType,
    rereadPools,
    roleMembers,
    roleSummary: derived.roleSummary,
    scheduleBackgroundRefetch,
    section,
    selectedItem,
    selectedGarden,
    selectedGardenAddress,
    setMemberSearch,
    treasurySeverity: derived.treasurySeverity,
    endowmentByAsset,
    vaultsLoading,
    viewerOutsideGarden,
    visibleDirectory: derived.visibleDirectory,
  };
}

export type CommunityWorkspace = ReturnType<typeof useCommunityWorkspaceController>;
