import type { GardenRole } from "@green-goods/shared/utils/blockchain/garden-roles";
import type { ReactNode } from "react";
import { useIntl } from "react-intl";
import { AdminSelect } from "../AdminTextField";

/** Only the roles the current actor can grant appear in this picker. */
export function MemberRoleSelect({
  roles,
  value,
  onChange,
  disabled,
  className,
  action,
}: {
  roles: readonly GardenRole[];
  value: GardenRole;
  onChange: (role: GardenRole) => void;
  disabled: boolean;
  className?: string;
  /** A button that acts on the chosen role, in the select's own row (DL-188). */
  action?: ReactNode;
}) {
  const { formatMessage } = useIntl();
  return (
    <AdminSelect
      id="member-role"
      className={className}
      action={action}
      label={formatMessage({ id: "app.admin.roles.roleLabel", defaultMessage: "Role" })}
      value={value}
      onChange={(event) => {
        const role = event.target.value as GardenRole;
        if (roles.includes(role)) onChange(role);
      }}
      disabled={disabled || roles.length === 0}
    >
      {roles.map((role) => (
        <option key={role} value={role}>
          {formatMessage({ id: `app.roles.${role}` })}
        </option>
      ))}
    </AdminSelect>
  );
}
