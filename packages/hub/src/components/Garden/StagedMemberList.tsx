import { AddressDisplay } from "@green-goods/shared/components/AddressDisplay";
import { IconButton } from "@green-goods/shared/components/IconButton";
import { EmptyState } from "@green-goods/shared/components/ListPrimitives";
import { useMediaQuery } from "@green-goods/shared/hooks/ui/useMediaQuery";
import { useScrollRegionFocus } from "@green-goods/shared/hooks/utils/useElementHeight";
import type { GardenRole } from "@green-goods/shared/utils/blockchain/garden-roles";
import { cn } from "@green-goods/shared/utils/styles/cn";
import { RiCloseLine, RiUserAddLine } from "@remixicon/react";
import { useIntl } from "react-intl";
import { formatRoleNames, memberRowKey, type StagedMember } from "./addMembersEntry";
import { RoleChip } from "./RoleChip";

interface StagedMemberListProps {
  members: StagedMember[];
  /** Roles each address holds today (lowercase keys), for the "Currently a …" line. */
  rolesByAddress: Map<string, GardenRole[]>;
  onRemove: (member: StagedMember) => void;
  disabled?: boolean;
  /** Bulk entry reserves list space; a fixed member only needs their recovery row. */
  reserveSpace?: boolean;
  /** What a row with an unknown outcome says. It cannot be removed until that settles. */
  heldNote?: (member: StagedMember) => string | null;
}

/**
 * The Add Members queue: who is being added and the role each person is
 * getting. People already in the garden also show the roles they hold today,
 * so a promotion reads at a glance; new people stay one line. A row the chain
 * would refuse says why, and a row with an unknown outcome is locked.
 */
export function StagedMemberList({
  members,
  rolesByAddress,
  onRemove,
  disabled = false,
  reserveSpace = true,
  heldNote,
}: StagedMemberListProps) {
  const intl = useIntl();
  const { formatMessage } = intl;
  // The list keeps its group name; it takes a tab stop only while it scrolls.
  const [measureList, listRegion] = useScrollRegionFocus("own");
  // Below 640px the dialog is a bottom sheet held to 70% of the screen
  // (AdminDialog's own switch). There the empty list keeps to its words, so the
  // sheet does not scroll before anyone is added: no reserved height, no icon.
  const inSheet = useMediaQuery("(max-width: 639px)");

  return (
    // Bulk entry reserves list geometry; single-member recovery fits its content.
    <div
      {...listRegion}
      ref={measureList}
      className={cn(
        "overflow-y-auto rounded-[var(--m3-shape-md)] border border-stroke-soft bg-bg-weak/40 p-2",
        reserveSpace && !inSheet ? "h-44" : "max-h-44"
      )}
      role="group"
      aria-label={formatMessage({
        id: "admin.addMember.pendingList",
        defaultMessage: "Members to add",
      })}
    >
      {members.length === 0 ? (
        <EmptyState
          className="h-full min-h-0 py-0"
          icon={inSheet ? undefined : <RiUserAddLine />}
          title={formatMessage({
            id: "admin.addMember.stagedEmpty.title",
            defaultMessage: "No one to add yet",
          })}
          description={formatMessage({
            id: "admin.addMember.stagedEmpty.description",
            defaultMessage: "Add someone above to start the list.",
          })}
        />
      ) : (
        <ul className="space-y-2">
          {members.map((member) => {
            const { address, role } = member;
            const held = heldNote?.(member) ?? null;
            // A Steward's grant to an owner is refused by code, as a removal is; the chain's own
            // refusals arrive as words.
            const refusal =
              member.refusal === "owner-only"
                ? formatMessage({ id: "admin.manageRoles.lock.ownerOnly" })
                : member.refusal;
            const note = held ?? refusal ?? null;
            // A row's own role is never one they hold: only people without it
            // are staged, and the chain can overrule a roster that lags a revoke.
            const currentRoles = (rolesByAddress.get(address.toLowerCase()) ?? []).filter(
              (held) => held !== role
            );
            const currentRolesLabel =
              currentRoles.length > 0
                ? formatMessage(
                    { id: "admin.addMember.currentRoles" },
                    {
                      roles: formatRoleNames(currentRoles, intl),
                      firstRoleKey: currentRoles[0],
                    }
                  )
                : null;
            return (
              <li
                key={memberRowKey(member)}
                className="flex items-center justify-between gap-2 rounded-[var(--m3-shape-md)] bg-bg-soft px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <AddressDisplay address={address}>
                    {(name) =>
                      // Someone added by email reads as that email, then the account it signs in to.
                      member.email ? (
                        <span
                          className="block truncate type-body text-text-strong"
                          title={`${member.email} · ${name} · ${address}`}
                        >
                          {member.email} <span className="text-text-sub">· {name}</span>
                        </span>
                      ) : (
                        <span
                          className="block truncate type-body text-text-strong"
                          title={`${name} · ${address}`}
                        >
                          {name}
                        </span>
                      )
                    }
                  </AddressDisplay>
                  {currentRolesLabel ? (
                    <span
                      className="block truncate type-body text-text-soft"
                      title={currentRolesLabel}
                    >
                      {currentRolesLabel}
                    </span>
                  ) : null}
                  {note ? (
                    <span
                      className={cn(
                        // Two lines, because this is what the person decides from, and a phone has no tooltip.
                        "line-clamp-2 type-body",
                        held ? "text-warning-dark" : "text-error-dark"
                      )}
                      title={note}
                    >
                      {note}
                    </span>
                  ) : null}
                </div>
                <RoleChip role={role} />
                <IconButton
                  size="compact"
                  className="shrink-0"
                  onClick={() => onRemove(member)}
                  disabled={disabled || held !== null}
                  aria-label={formatMessage({
                    id: "admin.addMember.remove",
                    defaultMessage: "Remove",
                  })}
                  title={formatMessage({ id: "admin.addMember.remove", defaultMessage: "Remove" })}
                  icon={<RiCloseLine />}
                />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
