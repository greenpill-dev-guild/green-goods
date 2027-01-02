import type { Address } from "@green-goods/shared/types/domain";
import type { GardenRole } from "@green-goods/shared/utils/blockchain/garden-roles";
import type { ReactNode } from "react";
import { FormattedMessage, useIntl } from "react-intl";
import { EnsAddressText } from "@/components/EnsAddressText";
import { type EntryCheck, formatRoleNames } from "./addMembersEntry";
import { getRoleLabel } from "./gardenUtils";

export interface AddMembersEntryStatusProps {
  id: string;
  /** The field's trimmed text. */
  typed: string;
  isHexAddress: boolean;
  resolvedAddress: Address | null;
  /** The field holds a name that needs an ENS lookup. */
  isEnsName: boolean;
  isResolvingEns: boolean;
  /** The field holds an email; Add to List sets up the account it signs in with. */
  isEmail?: boolean;
  /** The email's account is being set up or looked up. */
  isSettingUpAccount?: boolean;
  check: EntryCheck | null;
  selectedRole: GardenRole;
  className?: string;
}

/**
 * What the typed entry means, most specific first. A typed ENS name is repeated
 * as typed; a pasted address shows its ENS name when it has one. Always mounted
 * so screen readers hear each change; guidance is calm supporting text, never an
 * error state. An entry that resolves to nobody is the field's error, named once
 * the steward leaves the field, so it is not repeated here while they type.
 */
export function AddMembersEntryStatus({
  id,
  typed,
  isHexAddress,
  resolvedAddress,
  isEnsName,
  isResolvingEns,
  isEmail = false,
  isSettingUpAccount = false,
  check,
  selectedRole,
  className,
}: AddMembersEntryStatusProps) {
  const intl = useIntl();
  const { formatMessage } = intl;
  const roleName = (role: GardenRole) => getRoleLabel(role, formatMessage).singular;
  const member: ReactNode =
    isHexAddress && resolvedAddress ? <EnsAddressText address={resolvedAddress} /> : typed;

  let status: ReactNode = null;
  if (isSettingUpAccount) {
    status = formatMessage({ id: "admin.addMember.email.settingUp" });
  } else if (isEmail && !resolvedAddress) {
    status = formatMessage({ id: "admin.addMember.email.hint" });
  } else if (isResolvingEns) {
    status = formatMessage({
      id: "admin.addMember.resolvingEns",
      defaultMessage: "Resolving ENS name...",
    });
  } else if (check?.kind === "staged") {
    status = (
      <FormattedMessage
        id="admin.addMember.alreadyStaged"
        values={{ member, role: roleName(check.stagedRole), roleKey: check.stagedRole }}
      />
    );
  } else if (check?.kind === "held") {
    status = (
      <FormattedMessage
        id="admin.addMember.alreadyHasRole"
        values={{ member, role: roleName(selectedRole), roleKey: selectedRole }}
      />
    );
  } else if (check?.kind === "ownerLocked") {
    status = formatMessage({ id: "admin.manageRoles.lock.ownerOnly" });
  } else if (check?.kind === "member") {
    status = (
      <FormattedMessage
        id="admin.addMember.currentRolesHint"
        values={{
          member,
          roles: formatRoleNames(check.currentRoles, intl),
          firstRoleKey: check.currentRoles[0],
        }}
      />
    );
  } else if (isEnsName && resolvedAddress) {
    status = (
      <FormattedMessage
        id="admin.addMember.ensResolved"
        defaultMessage="Resolves to {address}"
        values={{ address: <EnsAddressText address={resolvedAddress} /> }}
      />
    );
  }

  return (
    <span id={id} aria-live="polite" className={className}>
      {status}
    </span>
  );
}
