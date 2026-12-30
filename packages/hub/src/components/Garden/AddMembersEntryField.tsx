import { Button } from "@green-goods/shared/components/Button";
import { IconButton } from "@green-goods/shared/components/IconButton";
import {
  GARDEN_ROLE_ORDER,
  type GardenRole,
} from "@green-goods/shared/utils/blockchain/garden-roles";
import { RiAddLine, RiClipboardLine } from "@remixicon/react";
import { useIntl } from "react-intl";
import { AdminTextField } from "../AdminTextField";
import { AddMembersEntryStatus, type AddMembersEntryStatusProps } from "./AddMembersEntryStatus";
import { MemberRoleSelect } from "./MemberRoleSelect";

interface AddMembersEntryFieldProps {
  allowedRoles?: readonly GardenRole[];
  /** The field also takes an email, whose account Add to List sets up. */
  emailEntry?: boolean;
  value: string;
  onChange: (value: string) => void;
  /** The steward left the field: an entry that resolves to nobody can be named now. */
  onBlur?: () => void;
  onRoleChange: (role: GardenRole) => void;
  onPaste: () => void;
  onStage: () => void;
  disabled: boolean;
  stageDisabled: boolean;
  invalid: boolean;
  error?: string;
  status: AddMembersEntryStatusProps;
}

/**
 * One list entry: identify the person, choose their role, then stage it. What
 * the entry means is the field's own message line, and each button sits in the
 * action slot of the field it acts on (DL-188).
 */
export function AddMembersEntryField({
  allowedRoles = GARDEN_ROLE_ORDER,
  emailEntry = false,
  value,
  onChange,
  onBlur,
  onRoleChange,
  onPaste,
  onStage,
  disabled,
  stageDisabled,
  invalid,
  error,
  status,
}: AddMembersEntryFieldProps) {
  const { formatMessage } = useIntl();
  return (
    <div className="space-y-3">
      <AdminTextField
        id="member-address"
        label={formatMessage({
          id: emailEntry ? "admin.addMember.emailAddressLabel" : "app.admin.roles.addressLabel",
        })}
        error={error}
        // The status stays mounted, so the line is always there and a hint never moves the form.
        helperText={<AddMembersEntryStatus {...status} />}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
        placeholder={formatMessage({
          id: emailEntry ? "admin.addMember.emailPlaceholder" : "admin.addMember.placeholder",
        })}
        disabled={disabled}
        inputProps={{ "aria-invalid": invalid }}
        action={
          <IconButton
            size="sm"
            onClick={onPaste}
            disabled={disabled}
            aria-label={formatMessage({ id: "admin.addMember.paste" })}
            title={formatMessage({ id: "admin.addMember.paste" })}
            icon={<RiClipboardLine />}
          />
        }
      />
      <MemberRoleSelect
        roles={allowedRoles}
        value={status.selectedRole}
        onChange={onRoleChange}
        disabled={disabled}
        action={
          <Button
            type="button"
            emphasis="secondary"
            size="sm"
            onClick={onStage}
            disabled={disabled || stageDisabled}
            leadingIcon={<RiAddLine className="h-[18px] w-[18px]" aria-hidden="true" />}
          >
            {formatMessage({ id: "admin.addMember.addToList" })}
          </Button>
        }
      />
    </div>
  );
}
