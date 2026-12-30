import { AddressDisplay } from "@green-goods/shared/components/AddressDisplay";
import { Button } from "@green-goods/shared/components/Button";
import { PersonRow } from "@green-goods/shared/components/Cards/PersonRow/PersonRow";
import { gardenContributionDetail } from "@green-goods/shared/components/GardenContributionDate";
import { IconButton } from "@green-goods/shared/components/IconButton";
import type {
  useGardenMemberContributions,
  useGardenMemberReadiness,
} from "@green-goods/shared/hooks/garden/useGardenMemberContributions";
import { SEND_STAGE_WORDS } from "@green-goods/shared/modules/transactions/send-stage";
import type { RoleDirectoryEntry } from "@green-goods/shared/types/garden-detail";
import { formatAddress, formatEnsNameForDisplay } from "@green-goods/shared/utils/app/text";
import { compareAddresses } from "@green-goods/shared/utils/blockchain/address";
import { adminRoutes } from "@green-goods/shared/utils/navigation/admin-routes";
import { RiUserSettingsLine, RiUserUnfollowLine } from "@remixicon/react";
import { useIntl } from "react-intl";
import { Link } from "react-router-dom";
import type { ManageRolesViewer } from "@/components/Garden/manageRoles";
import { readinessRowParts } from "./CommunityMembersReadiness";
import {
  buildMemberRowDetails,
  canRemoveMemberFromGarden,
  isRemovalInFlight,
  type MemberRemovalState,
} from "./memberRemoval";

export interface CommunityMemberRemoveRowProps {
  state: MemberRemovalState;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Inline confirm row that replaces a member's `PersonRow` in place when a steward removes them
 * from the garden (PRD-1730; `Community-People.dc.html`).
 */
export function CommunityMemberRemoveRow({
  state,
  onCancel,
  onConfirm,
}: CommunityMemberRemoveRowProps) {
  const { formatMessage } = useIntl();
  const inFlight = isRemovalInFlight(state);
  const canConfirm =
    state.kind === "confirming" || inFlight || (state.kind === "error" && state.retryable);
  const dismissLabel = canConfirm
    ? formatMessage({ id: "app.common.cancel" })
    : formatMessage({ id: "admin.common.close" });
  const confirmLabel =
    state.kind === "error"
      ? formatMessage({ id: "app.common.retry" })
      : formatMessage({ id: "app.common.remove" });

  return (
    <AddressDisplay address={state.address} list>
      {(name) => {
        const title = formatMessage({ id: "hub.community.members.removeConfirm.title" }, { name });
        return (
          <div
            data-component="CommunityMemberRemoveRow"
            data-state={state.kind}
            role="region"
            aria-label={title}
            className="flex min-h-(--gg-item-row-height) flex-wrap items-center gap-x-2 gap-y-2 rounded-(--gg-row-radius) border border-error-base bg-error-lighter px-3 py-2"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate type-title-sm text-text-strong" title={title}>
                {title}
              </p>
              {state.kind === "confirming" ? (
                <p className="type-meta text-text-sub">
                  {formatMessage({ id: "hub.community.members.removeConfirm.body" })}
                </p>
              ) : state.kind === "waiting-wallet" ? (
                <p role="status" className="type-meta text-text-sub">
                  {formatMessage(SEND_STAGE_WORDS.wallet.label)}
                </p>
              ) : state.kind === "pending" ? (
                <p role="status" className="type-meta text-text-sub">
                  {formatMessage(SEND_STAGE_WORDS.confirming.label)}
                </p>
              ) : state.kind === "error" ? (
                <p
                  role="alert"
                  className="line-clamp-2 type-meta text-error-dark"
                  title={state.message}
                >
                  {state.message}
                </p>
              ) : state.kind === "proposed" ? (
                <p role="status" className="type-meta text-text-sub">
                  {formatMessage(SEND_STAGE_WORDS["safe-signers"].label)}
                </p>
              ) : (
                <p role="status" className="type-meta text-text-sub">
                  {formatMessage(SEND_STAGE_WORDS["still-confirming"].detail)}
                </p>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <Button
                type="button"
                emphasis="tertiary"
                size="sm"
                disabled={inFlight}
                onClick={onCancel}
              >
                {dismissLabel}
              </Button>
              {canConfirm ? (
                <Button
                  type="button"
                  emphasis="primary"
                  tone="danger"
                  size="sm"
                  loading={inFlight}
                  onClick={onConfirm}
                >
                  {confirmLabel}
                </Button>
              ) : null}
            </div>
          </div>
        );
      }}
    </AddressDisplay>
  );
}

interface CommunityMemberRowActionsProps {
  canManage: boolean;
  showRemove: boolean;
  manageRolesTo: string;
  memberDisplayName: string;
  removeDisabled: boolean;
  onAskRemove: () => void;
}

/** Right-slot icon actions for an idle member directory row (Manage Roles + Remove From Garden). */
function CommunityMemberRowActions({
  canManage,
  showRemove,
  manageRolesTo,
  memberDisplayName,
  removeDisabled,
  onAskRemove,
}: CommunityMemberRowActionsProps) {
  const { formatMessage } = useIntl();
  const manageRolesLabel = formatMessage({ id: "hub.community.members.manageRoles" });
  const removeTitle = formatMessage({ id: "hub.community.members.removeAction" });

  return (
    <div className="flex items-center gap-0.5">
      {canManage ? (
        <IconButton
          asChild
          emphasis="tertiary"
          size="sm"
          aria-label={manageRolesLabel}
          title={manageRolesLabel}
        >
          <Link to={manageRolesTo}>
            <RiUserSettingsLine />
          </Link>
        </IconButton>
      ) : null}
      {showRemove ? (
        <IconButton
          type="button"
          emphasis="tertiary"
          size="sm"
          disabled={removeDisabled}
          aria-label={formatMessage(
            { id: "hub.community.members.removeActionAria" },
            { name: memberDisplayName }
          )}
          title={removeTitle}
          icon={<RiUserUnfollowLine />}
          onClick={onAskRemove}
        />
      ) : null}
    </div>
  );
}

export interface CommunityMemberDirectoryItemProps {
  entry: RoleDirectoryEntry;
  gardenId: string;
  chainId: number;
  canManage: boolean;
  isPhone: boolean;
  showsReadiness: boolean;
  contributions: ReturnType<typeof useGardenMemberContributions>;
  readiness: ReturnType<typeof useGardenMemberReadiness>;
  joinedAt?: number | null;
  resolvedName?: string;
  removalViewer: ManageRolesViewer;
  ownerCount: number;
  removalState: MemberRemovalState | null;
  removalInFlight: boolean;
  /**
   * The email this garden's stewards may see. It is the name the list holds for the person
   * (DL-112), so it shows only while they have no Green Goods or ENS name.
   */
  email?: string;
  onAskRemove: (entry: RoleDirectoryEntry) => void;
  onCancelRemove: () => void;
  onConfirmRemove: () => void;
}

/** One member row in the Community Members directory, switching to inline confirm when removing. */
export function CommunityMemberDirectoryItem({
  entry,
  gardenId,
  chainId,
  canManage,
  isPhone,
  showsReadiness,
  contributions,
  readiness,
  joinedAt,
  resolvedName,
  removalViewer,
  ownerCount,
  removalState,
  removalInFlight,
  email,
  onAskRemove,
  onCancelRemove,
  onConfirmRemove,
}: CommunityMemberDirectoryItemProps) {
  const intl = useIntl();
  const { formatMessage, formatDate } = intl;
  const key = entry.address.toLowerCase();
  const contribution = contributions.canView
    ? gardenContributionDetail(contributions.byAccount[key], intl)
    : undefined;
  const joined = joinedAt
    ? {
        text: formatMessage(
          { id: "app.garden.membership.joinedOn" },
          {
            date: formatDate(joinedAt, { year: "numeric", month: "short", day: "numeric" }),
          }
        ),
        dateTime: new Date(joinedAt).toISOString(),
      }
    : undefined;
  // In readiness mode the stage is the row's pill and its evidence and hint the details.
  const ready = showsReadiness
    ? readinessRowParts(readiness.byAccount[key], joinedAt, intl)
    : undefined;
  const count =
    entry.roles.length > 1
      ? formatMessage({ id: "hub.community.members.roleCount" }, { count: entry.roles.length })
      : undefined;
  const manageRolesTo = adminRoutes.communityMembers({
    gardenId,
    item: "manage-members",
    member: entry.address,
  });
  const showRemove =
    !isPhone && !ready && canRemoveMemberFromGarden(entry, removalViewer, ownerCount);
  const isConfirmingRow =
    !ready && removalState !== null && compareAddresses(removalState.address, entry.address);
  const memberDisplayName =
    formatEnsNameForDisplay(resolvedName) ?? formatAddress(entry.address, { variant: "card" });

  return (
    <li>
      {isConfirmingRow ? (
        <CommunityMemberRemoveRow
          state={removalState}
          onCancel={onCancelRemove}
          onConfirm={onConfirmRemove}
        />
      ) : (
        <PersonRow
          address={entry.address}
          roles={entry.roles}
          chainId={chainId}
          status={ready?.status}
          fallbackName={email}
          details={ready ? ready.details : buildMemberRowDetails(contribution, count, joined)}
          // Readiness rows give the line its width; the header still opens Manage Roles.
          action={
            !ready && (canManage || showRemove) ? (
              <CommunityMemberRowActions
                canManage={canManage}
                showRemove={showRemove}
                manageRolesTo={manageRolesTo}
                memberDisplayName={memberDisplayName}
                removeDisabled={removalInFlight}
                onAskRemove={() => onAskRemove(entry)}
              />
            ) : undefined
          }
        />
      )}
    </li>
  );
}
