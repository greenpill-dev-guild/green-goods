import {
  useGardenMemberContributions,
  useGardenMemberReadiness,
} from "@green-goods/shared/hooks/garden/useGardenMemberContributions";
import { useGardenMemberHistory } from "@green-goods/shared/hooks/garden/useGardenMemberHistory";
import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import { EmptyState } from "@green-goods/shared/components/ListPrimitives";
import type { CommunityWorkspace } from "@green-goods/shared/hooks/hub-ui/community/useCommunityWorkspaceController";
import { useGardenMemberEmails } from "@green-goods/shared/hooks/garden/useGardenJoinRequests";
import { useRemoveMemberRoles } from "@green-goods/shared/hooks/garden/useGardenOperations";
import { useMediaQuery } from "@green-goods/shared/hooks/ui/useMediaQuery";
import type { Address } from "@green-goods/shared/types/domain";
import type { GardenRole } from "@green-goods/shared/utils/blockchain/garden-roles";
import { adminRoutes } from "@green-goods/shared/utils/navigation/admin-routes";
import { RiGroupLine, RiUserSettingsLine } from "@remixicon/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useIntl } from "react-intl";
import { Link } from "react-router-dom";
import { isAddress } from "viem";
import { AdminCard, AdminCardBody, AdminCardTitle } from "@/components/AdminCard";
import { AdminFilterChip } from "@/components/AdminFilterChip";
import { AdminSearchToolbar } from "@/components/AdminSearchToolbar";
import { AdminSelect } from "@/components/AdminTextField";
import { getRoleLabel } from "@/components/Garden/gardenUtils";
import { MemberNameReaders, withMemberName } from "@/components/Garden/MemberNames";
import { grantableRoles, memberMatchesSearch } from "@/components/Garden/manageRoles";
import { CommunityJoinRequests } from "./CommunityJoinRequests";
import { CommunityMemberDirectoryItem } from "./CommunityMemberRemoveRow";
import {
  CommunityReadinessCard,
  READINESS_STAGES,
  type ReadinessStage,
  readinessStageLabel,
  readinessStageOf,
} from "./CommunityMembersReadiness";
import { communityRoleIcons } from "./communityRoleIcons";
import { executeMemberRemoval, isRemovalInFlight, type MemberRemovalState } from "./memberRemoval";

const PHONE_PAGE_SIZE = 10;

export type CommunityMembersTabProps = Pick<
  CommunityWorkspace,
  | "canManage"
  | "keepJoinRequestCountGrant"
  | "memberCount"
  | "memberSearch"
  | "noteJoinRequestsRead"
  | "roleSummary"
  | "setMemberSearch"
  | "visibleDirectory"
> &
  Partial<
    Pick<
      CommunityWorkspace,
      "canManageStewards" | "isOwner" | "scheduleBackgroundRefetch" | "viewerOutsideGarden"
    >
  > & {
    garden: NonNullable<CommunityWorkspace["garden"]>;
  };

export function CommunityMembersTab({
  garden,
  canManage,
  canManageStewards = false,
  isOwner = false,
  keepJoinRequestCountGrant,
  memberCount,
  memberSearch,
  noteJoinRequestsRead,
  roleSummary,
  scheduleBackgroundRefetch,
  setMemberSearch,
  viewerOutsideGarden = false,
  visibleDirectory,
}: CommunityMembersTabProps) {
  const intl = useIntl();
  const { formatMessage } = intl;
  const isPhone = useMediaQuery("(max-width: 639px)");
  const removal = useRemoveMemberRoles(garden.id);
  const [removalState, setRemovalState] = useState<MemberRemovalState | null>(null);
  const inFlightRef = useRef(false);
  const runTokenRef = useRef(0);
  const canManageMembers = canManage || canManageStewards;
  const ownerCount = roleSummary.find((entry) => entry.role === "owner")?.count ?? 0;
  const removalViewer = useMemo(
    () => ({
      address: removal.account,
      isOwner,
      canManage,
      canManageStewards,
      outsideGarden: viewerOutsideGarden,
      allowedRoles: grantableRoles({ isOwner, canManage, canManageStewards }),
    }),
    [canManage, canManageStewards, isOwner, removal.account, viewerOutsideGarden]
  );

  useEffect(() => {
    runTokenRef.current += 1;
    inFlightRef.current = false;
    setRemovalState(null);
    return () => {
      runTokenRef.current += 1;
      inFlightRef.current = false;
    };
  }, [garden.id]);
  const contributions = useGardenMemberContributions({
    garden,
    accounts: visibleDirectory.map((entry) => entry.address),
  });
  // The email a garden's stewards may see, as the name of a member who has none; others read none.
  const memberEmails = useGardenMemberEmails(
    garden.id,
    visibleDirectory.map((entry) => entry.address),
    { enabled: canManageMembers }
  );
  const history = useGardenMemberHistory({
    garden: isAddress(garden.id) ? garden.id : undefined,
    chainId: garden.chainId,
  });
  const historyByAccount = new Map(
    history.isError ? [] : history.members.map((member) => [member.account.toLowerCase(), member])
  );
  const [roleFilter, setRoleFilter] = useState<GardenRole | "all">("all");
  // Readiness is a mode of this list, for those who may read the members' records (PRD-1537).
  const [view, setView] = useState<"roles" | "readiness">("roles");
  const [stageFilter, setStageFilter] = useState<ReadinessStage | "all">("all");
  const readiness = useGardenMemberReadiness({
    garden,
    accounts: visibleDirectory.map((entry) => entry.address),
    enabled: view === "readiness",
  });
  const showsReadiness = view === "readiness" && readiness.canView;
  // While a member's records are still read, every row is "Not known": no stage filters yet.
  const readingStages = Object.values(readiness.byAccount).some(
    (entry) => entry.status === "loading"
  );
  const filtersStage = showsReadiness && stageFilter !== "all" && !readingStages;
  const stageOf = useCallback(
    (address: Address) => readinessStageOf(readiness.byAccount[address.toLowerCase()]),
    [readiness.byAccount]
  );
  const [names, setNames] = useState<ReadonlyMap<string, string>>(() => new Map());
  const onName = useCallback(
    (address: Address, name: string | null) =>
      setNames((current) => withMemberName(current, address, name)),
    []
  );
  const gardenAddress = garden.id;
  const hasValidGardenAddress = isAddress(gardenAddress);
  const gardenRouteContext = { gardenId: garden.id };
  const availableRoles = roleSummary.filter((entry) => entry.count > 0);
  const activeRole = availableRoles.some((entry) => entry.role === roleFilter) ? roleFilter : "all";
  // Search matches the names the rows show, as Manage Roles does, so a person found here is
  // found there.
  const filteredDirectory = useMemo(
    () =>
      visibleDirectory.filter(
        (entry) =>
          (activeRole === "all" || entry.roles.includes(activeRole)) &&
          (!filtersStage || stageOf(entry.address) === stageFilter) &&
          memberMatchesSearch(
            entry,
            memberSearch,
            names.get(entry.address.toLowerCase()),
            formatMessage
          )
      ),
    [
      activeRole,
      formatMessage,
      memberSearch,
      names,
      filtersStage,
      stageFilter,
      stageOf,
      visibleDirectory,
    ]
  );
  const stageCounts = useMemo(() => {
    const counts = Object.fromEntries(READINESS_STAGES.map((stage) => [stage, 0])) as Record<
      ReadinessStage,
      number
    >;
    for (const entry of visibleDirectory) counts[stageOf(entry.address)] += 1;
    return counts;
  }, [stageOf, visibleDirectory]);
  const missingCriticalRoles = useMemo(
    () =>
      roleSummary.filter(
        (entry) =>
          entry.count === 0 &&
          (entry.role === "owner" || entry.role === "steward" || entry.role === "evaluator")
      ),
    [roleSummary]
  );
  const filterKey = `${garden.id}:${memberSearch}:${activeRole}:${view}:${stageFilter}`;
  const [removalFilterKey, setRemovalFilterKey] = useState(filterKey);
  if (removalFilterKey !== filterKey) {
    setRemovalFilterKey(filterKey);
    if (removalState && !isRemovalInFlight(removalState)) setRemovalState(null);
  }
  const removalInFlight = isRemovalInFlight(removalState);
  const confirmRemoveMember = async () => {
    if (inFlightRef.current || !removalState) return;
    if (
      removalState.kind !== "confirming" &&
      !(removalState.kind === "error" && removalState.retryable)
    ) {
      return;
    }
    inFlightRef.current = true;
    runTokenRef.current += 1;
    const token = runTokenRef.current;
    const isLive = () => token === runTokenRef.current;
    try {
      await executeMemberRemoval({
        gardenId: garden.id,
        removal,
        state: removalState,
        formatMessage,
        isLive,
        setState: setRemovalState,
        onRefetch: scheduleBackgroundRefetch,
      });
    } finally {
      if (isLive()) inFlightRef.current = false;
    }
  };
  const [phonePagination, setPhonePagination] = useState({
    key: filterKey,
    count: PHONE_PAGE_SIZE,
  });
  const phoneVisibleCount =
    phonePagination.key === filterKey ? phonePagination.count : PHONE_PAGE_SIZE;
  const displayedDirectory = isPhone
    ? filteredDirectory.slice(0, phoneVisibleCount)
    : filteredDirectory;
  const hasMoreOnPhone = isPhone && filteredDirectory.length > displayedDirectory.length;

  return (
    <div className="garden-tab-shell flex-1 min-h-0">
      <div className="garden-tab-layout flex-1 min-h-0">
        {canManage && hasValidGardenAddress ? (
          <div className="garden-tab-lead flex flex-col gap-section">
            <CommunityJoinRequests
              gardenAddress={gardenAddress}
              onRead={noteJoinRequestsRead}
              onCountGrant={keepJoinRequestCountGrant}
            />
          </div>
        ) : null}

        <div className="garden-tab-main min-w-0 flex-1 min-h-0">
          <AdminCard
            variant="elevated"
            density="none"
            scrollable
            className="@container flex-1 min-h-0"
          >
            <div className="shrink-0 space-y-3 p-4 pb-3 sm:p-6 sm:pb-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <AdminCardTitle>
                    {formatMessage({ id: "hub.community.members.directory" })}
                  </AdminCardTitle>
                  <span className="type-meta text-text-sub">
                    {formatMessage(
                      { id: "app.admin.garden.members.count" },
                      { count: memberCount }
                    )}
                  </span>
                </div>
                {/* Manage Roles for everyone; a row's button opens it for that person (DL-112). */}
                {canManage ? (
                  <Button asChild emphasis="secondary" size="sm">
                    <Link
                      to={adminRoutes.communityMembers({
                        ...gardenRouteContext,
                        item: "manage-members",
                      })}
                    >
                      <RiUserSettingsLine className="h-[18px] w-[18px]" aria-hidden="true" />
                      {formatMessage({ id: "hub.community.members.manageRoles" })}
                    </Link>
                  </Button>
                ) : null}
              </div>

              <AdminSearchToolbar
                search={memberSearch}
                onSearchChange={setMemberSearch}
                placeholder={formatMessage({ id: "app.garden.detail.community.memberSearch" })}
              />

              {readiness.canView ? (
                <div
                  className="flex flex-wrap gap-2"
                  role="group"
                  aria-label={formatMessage({ id: "hub.community.readiness.view" })}
                >
                  {(["roles", "readiness"] as const).map((option) => (
                    <AdminFilterChip
                      key={option}
                      label={formatMessage({ id: `hub.community.readiness.view.${option}` })}
                      selected={view === option}
                      onToggle={() => setView(option)}
                    />
                  ))}
                </div>
              ) : null}

              {/* Counts live in the Members rail; these controls only filter (DL-141). */}
              <AdminSelect
                className="@[480px]:hidden"
                label={formatMessage({ id: "hub.community.members.filterAria" })}
                value={activeRole}
                onChange={(event) => setRoleFilter(event.target.value as GardenRole | "all")}
              >
                <option value="all">
                  {formatMessage({ id: "hub.community.members.filterAll" })}
                </option>
                {availableRoles.map((entry) => (
                  <option key={entry.role} value={entry.role}>
                    {getRoleLabel(entry.role, formatMessage).plural}
                  </option>
                ))}
              </AdminSelect>
              <div
                className="hidden flex-wrap gap-2 @[480px]:flex"
                role="group"
                aria-label={formatMessage({ id: "hub.community.members.filterAria" })}
              >
                <AdminFilterChip
                  label={formatMessage({ id: "hub.community.members.filterAll" })}
                  selected={activeRole === "all"}
                  onToggle={() => setRoleFilter("all")}
                />
                {availableRoles.map((entry) => {
                  const roleLabel = getRoleLabel(entry.role, formatMessage);
                  const Icon = communityRoleIcons[entry.role];
                  return (
                    <AdminFilterChip
                      key={entry.role}
                      label={roleLabel.plural}
                      selected={activeRole === entry.role}
                      leadingIcon={Icon}
                      onToggle={() => setRoleFilter(entry.role)}
                    />
                  );
                })}
              </div>
              {showsReadiness ? (
                <AdminSelect
                  label={formatMessage({ id: "hub.community.readiness.filterAria" })}
                  value={stageFilter}
                  onChange={(event) => setStageFilter(event.target.value as ReadinessStage | "all")}
                >
                  <option value="all">
                    {formatMessage({ id: "hub.community.readiness.filterAll" })}
                  </option>
                  {READINESS_STAGES.map((stage) => (
                    <option key={stage} value={stage}>
                      {readinessStageLabel(stage, intl)}
                    </option>
                  ))}
                </AdminSelect>
              ) : null}
            </div>

            <div className="min-h-0 flex-1 sm:relative sm:min-h-[calc(4*var(--gg-item-row-height)+3*var(--gg-list-gap))]">
              <AdminCardBody
                scrollable
                className="px-4 pt-1 pb-4 sm:absolute sm:inset-0 sm:px-6 sm:pb-6"
              >
                {filteredDirectory.length === 0 ? (
                  <EmptyState
                    icon={<RiGroupLine className="h-6 w-6" />}
                    title={
                      memberSearch.trim() || activeRole !== "all" || filtersStage
                        ? formatMessage({ id: "app.garden.detail.community.membersEmpty" })
                        : formatMessage({ id: "app.admin.garden.members.empty" })
                    }
                    description={
                      filtersStage
                        ? formatMessage({ id: "hub.community.readiness.emptyFiltered" })
                        : activeRole !== "all"
                          ? formatMessage({ id: "hub.community.members.emptyFiltered" })
                          : undefined
                    }
                  />
                ) : (
                  <>
                    {/* One 88px person row each; desktop lays two columns and scrolls inside (DL-112, DL-217). */}
                    <ul
                      className={
                        showsReadiness
                          ? "grid grid-cols-1 gap-(--gg-list-gap)"
                          : "grid grid-cols-1 gap-(--gg-list-gap) @[600px]:grid-cols-2"
                      }
                    >
                      {displayedDirectory.map((entry) => (
                        <CommunityMemberDirectoryItem
                          key={entry.address}
                          entry={entry}
                          gardenId={garden.id}
                          chainId={garden.chainId}
                          canManage={canManage}
                          isPhone={isPhone}
                          showsReadiness={showsReadiness}
                          contributions={contributions}
                          readiness={readiness}
                          joinedAt={historyByAccount.get(entry.address.toLowerCase())?.joinedAt}
                          resolvedName={names.get(entry.address.toLowerCase())}
                          email={memberEmails.emails[entry.address.toLowerCase()]}
                          removalViewer={removalViewer}
                          ownerCount={ownerCount}
                          removalState={removalState}
                          removalInFlight={removalInFlight}
                          onAskRemove={(member) => {
                            if (inFlightRef.current) return;
                            setRemovalState({
                              kind: "confirming",
                              address: member.address,
                              remainingRoles: [...member.roles],
                            });
                          }}
                          onCancelRemove={() => {
                            if (!inFlightRef.current) setRemovalState(null);
                          }}
                          onConfirmRemove={() => void confirmRemoveMember()}
                        />
                      ))}
                    </ul>
                    {hasMoreOnPhone ? (
                      <div className="mt-4 flex justify-center">
                        <Button
                          type="button"
                          emphasis="secondary"
                          size="sm"
                          onClick={() =>
                            setPhonePagination({
                              key: filterKey,
                              count: phoneVisibleCount + PHONE_PAGE_SIZE,
                            })
                          }
                        >
                          {formatMessage({
                            id: "app.common.showMore",
                            defaultMessage: "Show More",
                          })}
                        </Button>
                      </div>
                    ) : null}
                  </>
                )}
              </AdminCardBody>
            </div>
            <MemberNameReaders
              addresses={visibleDirectory.map((entry) => entry.address)}
              onName={onName}
            />
          </AdminCard>
        </div>

        <aside className="garden-tab-rail flex flex-col gap-section">
          {showsReadiness ? <CommunityReadinessCard counts={stageCounts} /> : null}
          <AdminCard variant="elevated" className="space-y-3">
            <AdminCardTitle>{formatMessage({ id: "hub.community.members.title" })}</AdminCardTitle>
            <FactList frame="inset">
              {roleSummary.map((entry) => (
                <FactRow
                  key={entry.role}
                  label={getRoleLabel(entry.role, formatMessage).plural}
                  value={entry.count}
                />
              ))}
            </FactList>
            {missingCriticalRoles.length > 0 ? (
              <Alert variant="warning" className="p-3">
                {formatMessage(
                  { id: "hub.community.members.missingCritical" },
                  {
                    roles: missingCriticalRoles
                      .map((entry) => getRoleLabel(entry.role, formatMessage).plural)
                      .join(", "),
                  }
                )}
              </Alert>
            ) : null}
          </AdminCard>
        </aside>
      </div>
    </div>
  );
}
