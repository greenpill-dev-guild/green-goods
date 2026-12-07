import { gardenContributionDetail } from "@green-goods/shared/components/GardenContributionDate";
import {
  useGardenMemberContributions,
  useGardenMemberReadiness,
} from "@green-goods/shared/hooks/garden/useGardenMemberContributions";
import { useGardenMemberHistory } from "@green-goods/shared/hooks/garden/useGardenMemberHistory";
import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import { PersonRow } from "@green-goods/shared/components/Cards/PersonRow/PersonRow";
import { IconButton } from "@green-goods/shared/components/IconButton";
import { EmptyState } from "@green-goods/shared/components/ListPrimitives";
import type { CommunityWorkspace } from "@green-goods/shared/hooks/admin-ui/community/useCommunityWorkspaceController";
import { useMediaQuery } from "@green-goods/shared/hooks/ui/useMediaQuery";
import type { Address } from "@green-goods/shared/types/domain";
import type { GardenRole } from "@green-goods/shared/utils/blockchain/garden-roles";
import { adminRoutes } from "@green-goods/shared/utils/navigation/admin-routes";
import { RiGroupLine, RiUserSettingsLine, RiUserUnfollowLine } from "@remixicon/react";
import { useCallback, useMemo, useState } from "react";
import { useIntl } from "react-intl";
import { Link } from "react-router-dom";
import { isAddress } from "viem";
import { AdminCard, AdminCardBody, AdminCardTitle } from "@/components/AdminCard";
import { AdminFilterChip } from "@/components/AdminFilterChip";
import { AdminSearchToolbar } from "@/components/AdminSearchToolbar";
import { AdminSelect } from "@/components/AdminTextField";
import { getRoleLabel } from "@/components/Garden/gardenUtils";
import { MemberNameReaders, withMemberName } from "@/components/Garden/MemberNames";
import { memberMatchesSearch } from "@/components/Garden/manageRoles";
import { CommunityJoinRequests } from "./CommunityJoinRequests";
import {
  CommunityReadinessCard,
  READINESS_STAGES,
  type ReadinessStage,
  readinessRowParts,
  readinessStageLabel,
  readinessStageOf,
} from "./CommunityMembersReadiness";
import { communityRoleIcons } from "./communityRoleIcons";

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
> & {
  garden: NonNullable<CommunityWorkspace["garden"]>;
};

export function CommunityMembersTab({
  garden,
  canManage,
  keepJoinRequestCountGrant,
  memberCount,
  memberSearch,
  noteJoinRequestsRead,
  roleSummary,
  setMemberSearch,
  visibleDirectory,
}: CommunityMembersTabProps) {
  const intl = useIntl();
  const { formatMessage, formatDate } = intl;
  const isPhone = useMediaQuery("(max-width: 639px)");
  const contributions = useGardenMemberContributions({
    garden,
    accounts: visibleDirectory.map((entry) => entry.address),
  });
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
    <div className="garden-tab-shell">
      <div className="garden-tab-layout">
        {canManage && hasValidGardenAddress ? (
          <div className="garden-tab-lead flex flex-col gap-section">
            <CommunityJoinRequests
              gardenAddress={gardenAddress}
              onRead={noteJoinRequestsRead}
              onCountGrant={keepJoinRequestCountGrant}
            />
          </div>
        ) : null}

        <div className="garden-tab-main min-w-0">
          <AdminCard variant="elevated" density="none" scrollable className="@container">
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

            <div className="min-h-0 flex-1 lg:relative lg:min-h-[24.5rem]">
              <AdminCardBody
                scrollable
                className="px-4 pt-1 pb-4 sm:px-6 sm:pb-6 lg:absolute lg:inset-0"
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
                      {displayedDirectory.map((entry) => {
                        const contribution = contributions.canView
                          ? gardenContributionDetail(
                              contributions.byAccount[entry.address.toLowerCase()],
                              intl
                            )
                          : undefined;
                        const joinedAt = historyByAccount.get(
                          entry.address.toLowerCase()
                        )?.joinedAt;
                        const joined = joinedAt
                          ? {
                              text: formatMessage(
                                { id: "app.garden.membership.joinedOn" },
                                {
                                  date: formatDate(joinedAt, {
                                    year: "numeric",
                                    month: "short",
                                    day: "numeric",
                                  }),
                                }
                              ),
                              dateTime: new Date(joinedAt).toISOString(),
                            }
                          : undefined;
                        // In readiness mode the stage is the row's pill and its evidence and hint the
                        // details; the role filter still narrows the list.
                        const ready = showsReadiness
                          ? readinessRowParts(
                              readiness.byAccount[entry.address.toLowerCase()],
                              joinedAt,
                              intl
                            )
                          : undefined;
                        const count =
                          entry.roles.length > 1
                            ? formatMessage(
                                { id: "hub.community.members.roleCount" },
                                { count: entry.roles.length }
                              )
                            : undefined;
                        const memberDialogTo = adminRoutes.communityMembers({
                          ...gardenRouteContext,
                          item: "manage-members",
                          member: entry.address,
                        });
                        const manageRolesLabel = formatMessage({
                          id: "hub.community.members.manageRoles",
                        });
                        const removeMemberLabel = formatMessage({
                          id: "app.admin.garden.members.remove",
                        });
                        return (
                          <li key={entry.address}>
                            <PersonRow
                              address={entry.address}
                              roles={entry.roles}
                              chainId={garden.chainId}
                              status={ready?.status}
                              details={
                                ready
                                  ? ready.details
                                  : contribution
                                    ? count
                                      ? joined
                                        ? [contribution, count, joined]
                                        : [contribution, count]
                                      : joined
                                        ? [contribution, joined]
                                        : [contribution]
                                    : joined
                                      ? count
                                        ? [joined, count]
                                        : [joined]
                                      : count
                                        ? [count]
                                        : undefined
                              }
                              // Readiness rows give the line its width; the header still opens Manage Roles.
                              action={
                                canManage && !ready ? (
                                  <span className="inline-flex items-center gap-0.5">
                                    <IconButton
                                      asChild
                                      emphasis="tertiary"
                                      size="sm"
                                      aria-label={manageRolesLabel}
                                      title={manageRolesLabel}
                                    >
                                      <Link to={memberDialogTo}>
                                        <RiUserSettingsLine />
                                      </Link>
                                    </IconButton>
                                    <IconButton
                                      asChild
                                      emphasis="tertiary"
                                      size="sm"
                                      className="hidden sm:inline-flex"
                                      aria-label={removeMemberLabel}
                                      title={removeMemberLabel}
                                    >
                                      <Link to={memberDialogTo}>
                                        <RiUserUnfollowLine />
                                      </Link>
                                    </IconButton>
                                  </span>
                                ) : undefined
                              }
                            />
                          </li>
                        );
                      })}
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
