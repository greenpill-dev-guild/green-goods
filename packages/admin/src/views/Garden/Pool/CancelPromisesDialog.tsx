import { Button } from "@green-goods/shared/components/Button";
import { StatusBadge } from "@green-goods/shared/components/StatusBadge";
import { useCancelCommitments } from "@green-goods/shared/hooks/admin-ui/pool/usePoolConsoleController";
import { MAX_REASON } from "@green-goods/shared/modules/commitment-pooling/reasons";
import type { CommitmentReadModel } from "@green-goods/shared/modules/commitment-pooling/types-core";
import type { Address } from "@green-goods/shared/types/domain";
import { useMemo, useRef, useState } from "react";
import { useIntl } from "react-intl";
import { AdminDialog } from "@/components/AdminDialog";
import { AdminTextArea } from "@/components/AdminTextField";
import { FlowStatusRow } from "@/components/Layout/FlowStatusRow";
import {
  buildCancelPromisesFooter,
  mergeCancelOptions,
  resolveCancelNote,
  resolveCancelRowBadge,
  resolveCancelRunError,
  summarizeCancelPromises,
} from "./cancelPromisesStatus";
import { GardenPoolTarget } from "./PoolTarget";
import { commitmentStateChip } from "./poolPresentation";

interface CancelPromiseOption {
  commitment: CommitmentReadModel;
  title: string;
}

export interface CancelPromisesDialogProps {
  open: boolean;
  onClose: () => void;
  /** Called once every selected promise was canceled on chain. */
  onCancelled: (count: number) => void;
  chainId: number;
  garden: Address;
  isProtocol?: boolean;
  tone?: "garden" | "community";
  /** Context label under the dialog title (for example the group title). */
  record?: string;
  /** Cancelable promises to choose from (`OFFERED`, `REQUESTED`, or `ACCEPTED`). */
  options: readonly CancelPromiseOption[];
  /** Pre-select untaken promises on mount (used inside a single group). */
  defaultSelectAvailable?: boolean;
}

function isUntaken(commitment: CommitmentReadModel): boolean {
  return commitment.onchainState === "OFFERED" || commitment.onchainState === "REQUESTED";
}

/**
 * Bulk promise cancellation (PRD-1781): lets a steward cancel several unwanted
 * promises in one step with one shared reason, for any sign-in (passkey, email,
 * EIP-5792 wallet/Safe, or plain EOA sequential fallback).
 */
export function CancelPromisesDialog({
  open,
  onClose,
  onCancelled,
  chainId,
  garden,
  isProtocol,
  tone = "garden",
  record,
  options,
  defaultSelectAvailable = false,
}: CancelPromisesDialogProps) {
  const { formatMessage } = useIntl();
  const cancel = useCancelCommitments({ chainId, garden });
  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    if (!defaultSelectAvailable) return [];
    return options
      .filter((entry) => isUntaken(entry.commitment))
      .map((entry) => entry.commitment.commitmentId.toString());
  });
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [stickyOverCeilings, setStickyOverCeilings] = useState(false);
  const pinnedReasonCID = useRef<string | undefined>(undefined);
  const sentTotal = useRef(0);
  const knownOptionsRef = useRef(new Map<string, CancelPromiseOption>());
  for (const entry of options) {
    knownOptionsRef.current.set(entry.commitment.commitmentId.toString(), entry);
  }

  const displayOptions = useMemo(
    () => mergeCancelOptions(options, knownOptionsRef.current, cancel.copies),
    [options, cancel.copies]
  );

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedOptions = useMemo(
    () => displayOptions.filter((e) => selectedSet.has(e.commitment.commitmentId.toString())),
    [displayOptions, selectedSet]
  );
  const availableOptions = displayOptions.filter((e) => isUntaken(e.commitment));
  const takenSelectedCount = selectedOptions.filter(
    (e) => e.commitment.onchainState === "ACCEPTED"
  ).length;

  const status = summarizeCancelPromises(
    cancel.copies,
    cancel.isSending,
    selectedOptions.length,
    formatMessage
  );
  const retryIds = status.retry;
  const retrying = retryIds.length > 0 && !status.busy;
  const locked =
    status.busy ||
    status.phase === "partial" ||
    status.phase === "cancelled" ||
    status.phase === "unconfirmed";
  const trimmedReason = reason.replace(/\s+/g, " ").trim();
  const reasonTooLong = trimmedReason.length > MAX_REASON;
  const count = retrying ? retryIds.length : selectedOptions.length;
  const forceOneByOne = stickyOverCeilings || status.overCeilings;
  const sendOneByOne = forceOneByOne || cancel.mode === "one-by-one";

  const clearFailedRetry = () => {
    if (status.phase !== "failed") return;
    cancel.reset();
    pinnedReasonCID.current = undefined;
    sentTotal.current = 0;
    setStickyOverCeilings(false);
    setError(null);
  };

  const selectEntries = (entries: readonly CancelPromiseOption[]) => {
    clearFailedRetry();
    setSelectedIds(entries.map((e) => e.commitment.commitmentId.toString()));
  };

  const toggle = (id: string) => {
    if (locked) return;
    clearFailedRetry();
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const finishCancelled = () => {
    const completed = cancel.copies?.filter((e) => e.status === "changed").length ?? 0;
    onCancelled(completed || sentTotal.current || selectedOptions.length);
  };

  const handleClose = () => (status.phase === "cancelled" ? finishCancelled() : onClose());

  const runCancel = async () => {
    setError(null);
    const ids = retrying ? retryIds : selectedOptions.map((e) => e.commitment.commitmentId);
    if (!retrying) sentTotal.current = ids.length;
    const result = await cancel.cancelMany(ids, trimmedReason, {
      oneByOne: forceOneByOne,
      reasonCID: pinnedReasonCID.current,
    });
    if (result.reasonCID) pinnedReasonCID.current = result.reasonCID;
    if (status.overCeilings) setStickyOverCeilings(true);
    const runError = resolveCancelRunError(result.outcome, formatMessage);
    if (runError) setError(runError);
  };

  const note = resolveCancelNote({
    status,
    error,
    reasonTooLong,
    maxReason: MAX_REASON,
    count,
    sendOneByOne,
    formatMessage,
  });
  const canSubmit =
    !status.busy && count > 0 && (retrying || (trimmedReason.length > 0 && !reasonTooLong));
  const footer = buildCancelPromisesFooter({
    status,
    note,
    retrying,
    count,
    canSubmit,
    onCancelRun: () => void runCancel(),
    onDone: finishCancelled,
    onClose: handleClose,
    formatMessage,
  });

  return (
    <AdminDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) handleClose();
      }}
      size="medium"
      tone={tone}
      preventClose={status.busy}
      title={formatMessage({
        id: "hub.garden.pool.cancelMany.title",
        defaultMessage: "Cancel Promises",
      })}
      target={
        <GardenPoolTarget
          chainId={chainId}
          garden={garden}
          isProtocol={isProtocol}
          record={record}
        />
      }
      actions={footer}
    >
      <div className="space-y-4" data-testid="cancel-promises-dialog">
        <FlowStatusRow
          tone={status.tone}
          busy={status.busy}
          title={status.title}
          description={status.description}
          progress={status.progress}
        />

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="type-meta font-medium text-text-strong">
              {formatMessage(
                {
                  id: "hub.garden.pool.cancelMany.selectedCount",
                  defaultMessage: "{selected} of {total} selected",
                },
                { selected: selectedOptions.length, total: displayOptions.length }
              )}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {availableOptions.length > 0 && availableOptions.length < displayOptions.length ? (
                <Button
                  type="button"
                  emphasis="tertiary"
                  size="compact"
                  disabled={locked}
                  onClick={() => selectEntries(availableOptions)}
                >
                  {formatMessage({
                    id: "hub.garden.pool.cancelMany.selectAvailable",
                    defaultMessage: "Available only",
                  })}
                </Button>
              ) : null}
              <Button
                type="button"
                emphasis="tertiary"
                size="compact"
                disabled={locked || selectedOptions.length === displayOptions.length}
                onClick={() => selectEntries(displayOptions)}
              >
                {formatMessage({
                  id: "hub.garden.pool.cancelMany.selectAll",
                  defaultMessage: "Select all",
                })}
              </Button>
              <Button
                type="button"
                emphasis="tertiary"
                size="compact"
                disabled={locked || selectedOptions.length === 0}
                onClick={() => selectEntries([])}
              >
                {formatMessage({
                  id: "hub.garden.pool.cancelMany.clearSelection",
                  defaultMessage: "Clear",
                })}
              </Button>
            </div>
          </div>

          <ul
            className="max-h-60 divide-y divide-stroke-soft overflow-y-auto rounded-[var(--m3-shape-sm)] border border-stroke-soft"
            aria-label={formatMessage({
              id: "hub.garden.pool.cancelMany.listLabel",
              defaultMessage: "Promises to cancel",
            })}
          >
            {displayOptions.map(({ commitment, title }) => {
              const id = commitment.commitmentId.toString();
              const checked = selectedSet.has(id);
              const chip = commitmentStateChip(commitment, formatMessage);
              const copyState = cancel.copies?.find(
                (entry) => entry.commitmentId === commitment.commitmentId
              );
              const badge = resolveCancelRowBadge(copyState, chip, formatMessage);
              return (
                <li key={id}>
                  <label
                    aria-label={`${title} #${id}`}
                    className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 px-3 py-2 hover:bg-bg-weak-50"
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={locked}
                        onChange={() => toggle(id)}
                        className="h-4 w-4 shrink-0 rounded border-stroke-soft accent-[var(--tone-action)]"
                      />
                      <span className="min-w-0">
                        <span className="block truncate type-body text-text-strong">{title}</span>
                        <span className="block type-meta text-text-soft">#{id}</span>
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <StatusBadge variant={badge.variant} size="sm">
                        {badge.label}
                      </StatusBadge>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>

          {takenSelectedCount > 0 ? (
            <p className="type-meta text-warning-dark">
              {formatMessage(
                {
                  id: "hub.garden.pool.cancelMany.takenWarning",
                  defaultMessage:
                    "{count, plural, one {# selected promise is already in progress.} other {# selected promises are already in progress.}}",
                },
                { count: takenSelectedCount }
              )}
            </p>
          ) : null}
        </div>

        <AdminTextArea
          label={formatMessage({
            id: "hub.garden.pool.cancelMany.reasonLabel",
            defaultMessage: "Reason for canceling",
          })}
          placeholder={formatMessage({
            id: "hub.garden.pool.cancelMany.reasonPlaceholder",
            defaultMessage: "Explain why these promises are no longer needed",
          })}
          value={reason}
          onChange={(event) => {
            clearFailedRetry();
            setReason(event.target.value);
          }}
          rows={3}
          disabled={locked}
          required
          textareaProps={{ maxLength: MAX_REASON }}
        />
      </div>
    </AdminDialog>
  );
}
