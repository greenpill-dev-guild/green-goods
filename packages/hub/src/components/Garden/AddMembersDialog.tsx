import { useDirtyClose } from "@green-goods/shared/hooks/hub-ui/useDirtyClose";
import {
  useMemberEmailAccount,
  useMemberEmailEntryAvailable,
  useMemberEmailNotices,
  useTypedMemberEntry,
} from "@green-goods/shared/hooks/garden/useGardenJoinRequests";
import type { useAddMembersBatch } from "@green-goods/shared/hooks/garden/useGardenOperations";
import { useGardenRoleHat } from "@green-goods/shared/hooks/roles/useGardenRoleHat";
import { logger } from "@green-goods/shared/modules/app/logger";
import type { Address } from "@green-goods/shared/types/domain";
import { compareAddresses } from "@green-goods/shared/utils/blockchain/address";
import {
  GARDEN_ROLE_ORDER,
  type GardenRole,
} from "@green-goods/shared/utils/blockchain/garden-roles";
import { parseAndFormatError } from "@green-goods/shared/utils/errors/contract-errors";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useIntl } from "react-intl";
import { AdminDialog, type AdminDialogProps } from "../AdminDialog";
import { DiscardChangesDialog } from "../DiscardChangesDialog";
import { AddMembersEntryField } from "./AddMembersEntryField";
import type { AddMembersEntryStatusProps } from "./AddMembersEntryStatus";
import {
  addMembersSubmitLabel,
  addRoleSubmitLabel,
  buildRolesByAddress,
  canStage,
  checkEntry,
  memberListKey,
  memberRowKey,
  type StagedMember,
} from "./addMembersEntry";
import { heldRowsForMember, runAddMembers, stagedAfterRead } from "./addMembersRun";
import { BatchHoldAlert } from "./BatchHoldAlert";
import { MemberRolePicker } from "./MemberRolePicker";
import { StagedMemberList } from "./StagedMemberList";

export interface AddMembersDialogProps {
  open: boolean;
  onClose: () => void;
  /** Commits one person. `{ success: false }` or a throw keeps that row staged for retry. */
  onAdd: (role: GardenRole, address: Address) => Promise<{ success: boolean }>;
  /** Lets a list go under fewer signatures, and settles an add whose outcome is unknown. */
  batch?: ReturnType<typeof useAddMembersBatch>;
  /** The garden being written to; the chain confirms held roles against it. */
  gardenAddress: Address;
  /** Indexed roles for display and duplicate checks; live chain reads take precedence. */
  roleMembers: Record<GardenRole, Address[]>;
  allowedRoles?: readonly GardenRole[];
  /** This viewer may not change an owner's roles, so an owner typed here is not added. */
  ownersLocked?: boolean;
  initialAddress?: Address;
  /** Adds one role to this fixed member, without a bulk staging step. */
  memberAddress?: Address;
  isLoading?: boolean;
  /** A route item opened it, so the router guards its draft: browser Back asks before dropping it. */
  closesByRoute?: boolean;
  /** Offer email entry; by default only when email sign-in is on and the agent can add by email. */
  emailEntry?: boolean;
  tone?: AdminDialogProps["tone"];
}

/** Stage bulk additions or add one member's role, preserving failed writes for retry. */
export function AddMembersDialog({
  open,
  onClose,
  onAdd,
  batch,
  gardenAddress,
  roleMembers,
  allowedRoles = GARDEN_ROLE_ORDER,
  ownersLocked = false,
  initialAddress,
  memberAddress,
  isLoading = false,
  closesByRoute = false,
  emailEntry: emailEntryProp,
  tone,
}: AddMembersDialogProps) {
  const intl = useIntl();
  const { formatMessage } = intl;
  const statusId = useId();
  const entryAddress = memberAddress ?? initialAddress;
  const [roleChosen, setRoleChosen] = useState(false);
  const [selectedRole, setSelectedRole] = useState<GardenRole>("gardener");
  const permissionKey = allowedRoles.join(",");
  const [shownPermissions, setShownPermissions] = useState(permissionKey);
  const permissionRef = useRef(permissionKey);
  useLayoutEffect(() => {
    permissionRef.current = permissionKey;
  }, [permissionKey]);
  // Adding by email sets up the person's account first, so it is for bulk entry only.
  const emailEntryAvailable = useMemberEmailEntryAvailable();
  const emailEntry = (emailEntryProp ?? emailEntryAvailable) && !memberAddress;
  const emailAccount = useMemberEmailAccount(gardenAddress);
  const entry = useTypedMemberEntry(entryAddress ?? "", { emailEntry, emailAccount });
  const typedResolvedAddress = entry.address;
  const [pending, setPending] = useState<StagedMember[]>([]);
  const [error, setError] = useState("");
  const [submitResolving, setSubmitResolving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [shownFor, setShownFor] = useState({ open, entryAddress });
  // Over-limit batches retry individually; editing the list starts a new attempt.
  const [overCeilings, setOverCeilings] = useState<string | null>(null);
  const [draftAccount, setDraftAccount] = useState(batch?.account ?? null);
  // Drafts and uncertain writes belong to the signer; reconnecting the same account preserves them.
  if (batch?.account && !compareAddresses(batch.account, draftAccount)) {
    setDraftAccount(batch.account);
    if (draftAccount) {
      setPending([]);
      entry.setInput(entryAddress ?? "");
      setError("");
      setOverCeilings(null);
      setRoleChosen(false);
    }
  }
  // Update the signer guard before an outstanding send can resume after an account change.
  const draftAccountRef = useRef(draftAccount);
  useLayoutEffect(() => {
    draftAccountRef.current = draftAccount;
  }, [draftAccount]);
  const hold = batch?.hold ?? null;
  const isSettlingHold = batch?.isSettlingHold ?? false;
  const lastReadAt = batch?.lastReadAt ?? 0;
  const landedRows = batch?.saved;
  const heldKeys = new Set(hold?.rows.map(memberRowKey));
  const isHeld = (row: StagedMember) => heldKeys.has(memberRowKey(row));
  const sendable = pending.filter((row) => !isHeld(row) && allowedRoles.includes(row.role));
  if (shownPermissions !== permissionKey || !allowedRoles.includes(selectedRole)) {
    if (shownPermissions !== permissionKey) {
      setShownPermissions(permissionKey);
      setPending((current) => current.filter(isHeld));
      setRoleChosen(false);
    }
    if (allowedRoles.length && !allowedRoles.includes(selectedRole))
      setSelectedRole(allowedRoles[0]);
  }

  // Reconcile each held-write read once, removing landed rows and preserving unsettled ones.
  const lastAppliedReadRef = useRef(0);
  useEffect(() => {
    if (!lastReadAt || lastAppliedReadRef.current === lastReadAt) return;
    lastAppliedReadRef.current = lastReadAt;
    const heldRows = heldRowsForMember(hold?.rows ?? [], memberAddress);
    setPending((current) => stagedAfterRead(current, heldRows, landedRows ?? []));
    // Restoring an unsettled attempt preserves the role already reviewed for this member.
    if (memberAddress && heldRows[0] && allowedRoles.includes(heldRows[0].role)) {
      setSelectedRole(heldRows[0].role);
      setRoleChosen(true);
    }
  }, [lastReadAt, hold, landedRows, memberAddress, allowedRoles]);

  // Reopening restores the supplied person while keeping the exit animation mounted.
  if (open !== shownFor.open || entryAddress !== shownFor.entryAddress) {
    setShownFor({ open, entryAddress });
    if (open) {
      entry.setInput(entryAddress ?? "");
      setError("");
    }
  }

  const sendEmailNotices = useMemberEmailNotices(gardenAddress);
  // Setting up an email's account holds the draft still, as sending does.
  const busy = submitResolving || submitting || isLoading || entry.settingUpAccount;
  const rolesByAddress = useMemo(() => buildRolesByAddress(roleMembers), [roleMembers]);
  // Live membership overrides the roster; pending or failed reads retain its display value.
  const typedRosterCheck = typedResolvedAddress
    ? checkEntry(typedResolvedAddress, selectedRole, pending, rolesByAddress)
    : null;
  const { wearsHat: typedHeldOnChain } = useGardenRoleHat(
    gardenAddress,
    typedResolvedAddress,
    selectedRole,
    { enabled: typedRosterCheck !== null && typedRosterCheck.kind !== "staged" }
  );
  const typedCheck = typedResolvedAddress
    ? checkEntry(
        typedResolvedAddress,
        selectedRole,
        pending,
        rolesByAddress,
        typedHeldOnChain,
        ownersLocked
      )
    : null;
  const typedEntryCommitReady =
    allowedRoles.includes(selectedRole) &&
    (!memberAddress || roleChosen) &&
    typedCheck !== null &&
    canStage(typedCheck);

  // A lookup that finishes after its draft was reset stages nothing.
  const draftGeneration = useRef(0);
  const resetDraft = () => {
    draftGeneration.current += 1;
    entry.setInput(memberAddress ?? "");
    setRoleChosen(false);
    // A held row is not the person's to drop: it stays until it settles.
    setPending((current) => current.filter(isHeld));
    setError("");
    setOverCeilings(null);
  };

  const stageable = (address: Address) => {
    if (!allowedRoles.includes(selectedRole)) return false;
    const isTyped = address.toLowerCase() === typedResolvedAddress?.toLowerCase();
    return canStage(
      checkEntry(
        address,
        selectedRole,
        pending,
        rolesByAddress,
        isTyped ? typedHeldOnChain : undefined,
        ownersLocked
      )
    );
  };

  /** The typed person as a list row, with the email they were added by; null after saying why not. */
  const resolveTypedRow = async (): Promise<StagedMember | null> => {
    const resolved = await entry.resolve();
    if (!("failureId" in resolved)) {
      return {
        address: resolved.address,
        role: selectedRole,
        ...(entry.email && { email: entry.email }),
      };
    }
    setError(formatMessage({ id: resolved.failureId }));
    return null;
  };

  const handleAddToList = async () => {
    setError("");
    const generation = draftGeneration.current;
    const row = await resolveTypedRow();
    // A person already listed or already holding the role stays typed: the field says which.
    if (!row || generation !== draftGeneration.current || !stageable(row.address)) return;
    setPending((prev) => [...prev, row]);
    entry.setInput("");
  };

  const removeEntry = (row: StagedMember) => {
    setPending((prev) => prev.filter((entry) => memberRowKey(entry) !== memberRowKey(row)));
    if (memberAddress) {
      setRoleChosen(false);
      setError("");
    }
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        entry.setInput(text.trim(), { checked: true });
        setError("");
      }
    } catch (err) {
      logger.error("Failed to read clipboard", { error: err });
      setError(formatMessage({ id: "app.admin.roles.error.clipboardFailed" }));
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || isSettlingHold || entry.awaitingAccount || !allowedRoles.includes(selectedRole))
      return;
    if (memberAddress && !roleChosen) return;
    setError("");

    const addFailed = formatMessage({ id: "app.admin.roles.error.addFailed" });
    const sentBy = draftAccount;
    const permissions = permissionKey;
    let rows = sendable;
    try {
      // Guard ENS resolution before awaiting so cancellation cannot resume into a wallet write.
      if (entry.trimmed) {
        if (!entry.isHexAddress) setSubmitResolving(true);
        const row = await resolveTypedRow();
        if (!row) return;
        if (draftAccountRef.current !== sentBy || permissionRef.current !== permissions) return;
        if (stageable(row.address)) rows = [...sendable, row];
      }

      if (rows.length === 0) {
        setError(formatMessage({ id: "app.admin.roles.error.addressRequired" }));
        return;
      }

      setSubmitResolving(false);
      setSubmitting(true);
      const run = await runAddMembers({
        rows,
        addOne: onAdd,
        addBatch: batch?.available && memberListKey(rows) !== overCeilings ? batch.add : undefined,
        onLanded: (landed) => setPending((current) => stagedAfterRead(current, [], landed)),
        // Each person added by email hears once their add lands; a notice never holds up the list.
        onLandedByEmail: (added) => void sendEmailNotices(added, intl.locale),
      });
      if (draftAccountRef.current !== sentBy) return;
      setPending((current) => [...current.filter(isHeld), ...run.remaining]);
      if (!memberAddress) entry.setInput("");
      const refusedCount = run.remaining.filter((row) => row.refusal).length;
      if (run.thrown) {
        // Refused rows show their own reasons, so this line names what else stopped the send.
        const { message, parsed } = parseAndFormatError(run.thrown);
        setError(parsed.isKnown ? message : addFailed);
      } else if (refusedCount > 0) {
        setError(formatMessage({ id: "admin.addMember.refused" }, { count: refusedCount }));
      } else if (run.failedCount > 0) {
        setError(addFailed);
      } else if (run.needsMoreSignatures) {
        setOverCeilings(memberListKey(run.remaining));
      } else if (run.remaining.length === 0 && !hold) {
        closeAndReset();
      }
    } catch (err) {
      logger.error("Failed to add members", { error: err, gardenAddress });
      setError(addFailed);
    } finally {
      setSubmitResolving(false);
      setSubmitting(false);
    }
  };

  const heldNote = (row: StagedMember) => {
    if (!isHeld(row)) return null;
    const read = hold?.onChain.find((line) => memberRowKey(line) === memberRowKey(row));
    if (!read) return formatMessage({ id: "admin.addMember.held.unread" });
    return formatMessage({
      id: read.wearsRole ? "admin.addMember.held.onChain" : "admin.addMember.held.notOnChain",
    });
  };

  const entryStatus: AddMembersEntryStatusProps = {
    id: statusId,
    ...entry.status,
    check: typedCheck,
    selectedRole,
  };
  const formId = "admin-add-members-dialog";
  const batchRows: StagedMember[] =
    typedEntryCommitReady && typedResolvedAddress
      ? [...sendable, { address: typedResolvedAddress, role: selectedRole }]
      : sendable;
  const batchRoles = batchRows.map((entry) => entry.role);
  const batchCount = batchRoles.length;
  const submitLabel = memberAddress
    ? addRoleSubmitLabel(roleChosen ? selectedRole : null, formatMessage)
    : batchCount > 0
      ? addMembersSubmitLabel(batchRoles, selectedRole, formatMessage)
      : formatMessage({ id: "admin.addMember.openAction" });
  const pastCeilings = memberListKey(batchRows) === overCeilings;
  const signatureCount =
    batch?.available && !pastCeilings ? batch.signaturesFor(batchRoles) : batchCount;
  const ceilingNote = pastCeilings
    ? formatMessage({ id: "admin.addMember.needsMoreSignatures" }, { action: submitLabel })
    : null;
  const closeAndReset = () => {
    // Commits the empty draft first, so a close by route change finds no guard armed.
    flushSync(() => {
      resetDraft();
      setSubmitting(false);
    });
    onClose();
  };
  // Guard unsaved choices on dismissal; Cancel discards, while untouched prefills and holds stay clean.
  const dirtyClose = useDirtyClose({
    isDirty:
      open &&
      (sendable.length > 0 ||
        (memberAddress
          ? roleChosen && !pending.length
          : Boolean(entry.trimmed) && entry.trimmed !== (initialAddress ?? ""))),
    onClose: closesByRoute ? onClose : closeAndReset,
    blockRouteChange: open,
    closesInPlace: !closesByRoute,
    preventRouteChange: submitResolving || submitting,
    onDiscard: resetDraft,
  });
  const handleOpenChange = (next: boolean) => {
    if (next || busy) return;
    dirtyClose.onOpenChange(false);
  };

  return (
    <>
      <AdminDialog
        open={open}
        onOpenChange={handleOpenChange}
        size="small"
        tone={tone}
        preventClose={busy}
        title={formatMessage({
          id: memberAddress ? "admin.members.addRole" : "admin.addMember.title",
        })}
        description={formatMessage({
          id: memberAddress ? "admin.members.roleDescription" : "admin.addMember.description",
        })}
        actions={{
          // How many signatures the save takes, beside the buttons that ask for them.
          note:
            batchCount > 0
              ? formatMessage({ id: "admin.addMember.signatureCount" }, { count: signatureCount })
              : null,
          primary: {
            label: submitLabel,
            type: "submit",
            form: formId,
            loading: submitResolving || submitting,
            disabled:
              busy ||
              isSettlingHold ||
              batchCount === 0 ||
              entry.awaitingAccount ||
              entry.unresolved ||
              entry.resolvingEns ||
              entry.settingUpAccount,
          },
          secondary: {
            label: formatMessage({ id: "admin.common.cancel", defaultMessage: "Cancel" }),
            onClick: closeAndReset,
            disabled: busy,
          },
        }}
      >
        <form id={formId} onSubmit={handleSubmit} className="space-y-4">
          {hold ? (
            <BatchHoldAlert
              title={formatMessage({ id: "admin.addMember.hold.title" })}
              body={formatMessage({ id: "admin.addMember.hold.body" })}
              hasUnreadValues={hold.onChain.length < hold.rows.length}
              isSettling={isSettlingHold}
              isSaving={busy}
              onCheckAgain={() => void batch?.checkAgain()}
              onMoveOn={() => void batch?.moveOn()}
            />
          ) : null}
          {memberAddress ? (
            <MemberRolePicker
              allowedRoles={allowedRoles}
              address={memberAddress}
              roles={rolesByAddress.get(memberAddress.toLowerCase()) ?? []}
              value={roleChosen ? selectedRole : null}
              disabled={busy || isSettlingHold || pending.length > 0}
              error={error || ceilingNote || undefined}
              status={
                roleChosen && (typedCheck?.kind === "held" || typedCheck?.kind === "ownerLocked")
                  ? entryStatus
                  : undefined
              }
              onChange={(role) => {
                setSelectedRole(role);
                setRoleChosen(true);
                setError("");
              }}
            />
          ) : (
            <AddMembersEntryField
              allowedRoles={allowedRoles}
              value={entry.input}
              onChange={(value) => {
                entry.setInput(value);
                setError("");
              }}
              onBlur={entry.markLeft}
              onRoleChange={setSelectedRole}
              onPaste={() => void handlePaste()}
              onStage={() => void handleAddToList()}
              disabled={busy}
              emailEntry={emailEntry}
              stageDisabled={
                !(
                  typedEntryCommitReady ||
                  (entry.awaitingAccount && allowedRoles.includes(selectedRole))
                ) ||
                entry.resolvingEns ||
                entry.settingUpAccount
              }
              invalid={!!error || entry.errorShown}
              error={
                error ||
                ceilingNote ||
                (entry.errorShown ? formatMessage({ id: entry.invalidMessageId }) : undefined)
              }
              status={entryStatus}
            />
          )}

          {!memberAddress || pending.length > 0 ? (
            <StagedMemberList
              members={pending}
              reserveSpace={!memberAddress}
              rolesByAddress={rolesByAddress}
              onRemove={removeEntry}
              disabled={busy || isSettlingHold}
              heldNote={heldNote}
            />
          ) : null}
        </form>
      </AdminDialog>
      <DiscardChangesDialog
        open={dirtyClose.confirmOpen}
        onKeepEditing={dirtyClose.cancelClose}
        onDiscard={dirtyClose.confirmClose}
        tone={tone}
      />
    </>
  );
}
