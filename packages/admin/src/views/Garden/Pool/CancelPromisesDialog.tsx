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
  resolveCancelNote,
  summarizeCancelPromises,
} from "./cancelPromisesStatus";
import { GardenPoolTarget } from "./PoolTarget";
import { commitmentStateChip } from "./poolPresentation";

export interface CancelPromiseOption {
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
    const available = options.filter((entry) => isUntaken(entry.commitment));
    const initial = available.length > 0 ? available : options;
    return initial.map((entry) => entry.commitment.commitmentId.toString());
  });
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const pinnedReasonCID = useRef<string | undefined>(undefined);
  const sentTotal = useRef(0);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedOptions = useMemo(
    () => options.filter((entry) => selectedSet.has(entry.commitment.commitmentId.toString())),
    [options, selectedSet]
  );
  const availableOptions = useMemo(
    () => options.filter((entry) => isUntaken(entry.commitment)),
    [options]
  );
  const takenSelectedCount = useMemo(
    () => selectedOptions.filter((entry) => entry.commitment.onchainState === "ACCEPTED").length,
    [selectedOptions]
  );

  const status = summarizeCancelPromises(
    cancel.copies,
    cancel.isSending,
    selectedOptions.length,
    formatMessage
  );
  const retryIds = status.retry;
  const retrying = retryIds.length > 0 && !status.busy;
  const locked = status.busy || status.phase === "partial" || status.phase === "cancelled";
  const trimmedReason = reason.replace(/\s+/g, " ").trim();
  const reasonTooLong = trimmedReason.length > MAX_REASON;
  const count = retrying ? retryIds.length : selectedOptions.length;
  const sendOneByOne = status.overCeilings || cancel.mode === "one-by-one";

  const toggle = (id: string) => {
    if (locked) return;
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const runCancel = async () => {
    setError(null);
    const ids = retrying ? retryIds : selectedOptions.map((entry) => entry.commitment.commitmentId);
    if (!retrying) sentTotal.current = ids.length;
    const result = await cancel.cancelMany(ids, trimmedReason, {
      oneByOne: status.overCeilings,
      reasonCID: pinnedReasonCID.current,
    });
    if (result.reasonCID) pinnedReasonCID.current = result.reasonCID;
    if (result.outcome === "cancelled") {
      onCancelled(sentTotal.current || ids.length);
      return;
    }
    if (result.outcome === "blocked") {
      setError(
        formatMessage({
          id: "hub.garden.pool.reward.blocked",
          defaultMessage: "Nothing could be sent from here. Check your wallet, then try again.",
        })
      );
    }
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
    onDone: () => onCancelled(sentTotal.current || selectedOptions.length),
    onClose,
    formatMessage,
  });

  return (
    <AdminDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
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
                { selected: selectedOptions.length, total: options.length }
              )}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {availableOptions.length > 0 && availableOptions.length < options.length ? (
                <Button
                  type="button"
                  emphasis="tertiary"
                  size="compact"
                  disabled={locked}
                  onClick={() =>
                    setSelectedIds(
                      availableOptions.map((entry) => entry.commitment.commitmentId.toString())
                    )
                  }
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
                disabled={locked || selectedOptions.length === options.length}
                onClick={() =>
                  setSelectedIds(options.map((entry) => entry.commitment.commitmentId.toString()))
                }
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
                onClick={() => setSelectedIds([])}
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
            {options.map(({ commitment, title }) => {
              const id = commitment.commitmentId.toString();
              const checked = selectedSet.has(id);
              const chip = commitmentStateChip(commitment, formatMessage);
              const copyState = cancel.copies?.find(
                (entry) => entry.commitmentId === commitment.commitmentId
              );
              return (
                <li key={id}>
                  <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 px-3 py-2 hover:bg-bg-weak-50">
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
                      {copyState?.status === "changed" ? (
                        <StatusBadge variant="success" size="sm">
                          {formatMessage({
                            id: "hub.garden.pool.cancelMany.rowCancelled",
                            defaultMessage: "Canceled",
                          })}
                        </StatusBadge>
                      ) : copyState?.status === "not-changed" ? (
                        <StatusBadge variant="warning" size="sm">
                          {formatMessage({
                            id: "hub.garden.pool.cancelMany.rowNotCancelled",
                            defaultMessage: "Still open",
                          })}
                        </StatusBadge>
                      ) : (
                        <StatusBadge variant={chip.variant} size="sm">
                          {chip.label}
                        </StatusBadge>
                      )}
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
          onChange={(event) => setReason(event.target.value)}
          rows={3}
          disabled={locked}
          required
          textareaProps={{ maxLength: MAX_REASON }}
        />
      </div>
    </AdminDialog>
  );
}
