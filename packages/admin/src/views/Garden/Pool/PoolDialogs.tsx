import { toastService } from "@green-goods/shared/components/Toast/toast.service";
import type { PoolConsoleController } from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import { isCancelableCommitment } from "@green-goods/shared/modules/commitment-pooling/pool-console";
import type { Dispatch, SetStateAction } from "react";
import { useIntl } from "react-intl";
import { AdminConfirmDialog } from "@/components/AdminDialog";
import { CancelPromisesDialog } from "./CancelPromisesDialog";
import { PoolCycleDialogs } from "./PoolCycleDialogs";
import { PoolReasonDialogs } from "./PoolReasonDialogs";
import { PoolSettingsDialog } from "./PoolSettingsDialog";
import { PoolTarget, type PoolWriteTarget } from "./PoolTarget";
import type { ConfirmDialog, CycleDialog, FlowState, ReasonDialog } from "./poolDialogState";
import { PoolSetupFlow } from "./SetupFlow";

export interface PoolDialogsProps {
  pool: PoolConsoleController;
  /** The pool every dialog here writes to, named first in each of them. */
  target: PoolWriteTarget;
  tone: "garden" | "review" | "community";
  flow: FlowState;
  setFlow: Dispatch<SetStateAction<FlowState>>;
  settingsOpen: boolean;
  setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  reasonDialog: ReasonDialog;
  setReasonDialog: Dispatch<SetStateAction<ReasonDialog>>;
  confirmDialog: ConfirmDialog;
  setConfirmDialog: Dispatch<SetStateAction<ConfirmDialog>>;
  cycleDialog: CycleDialog;
  setCycleDialog: Dispatch<SetStateAction<CycleDialog>>;
  cancelManyOpen?: boolean;
  setCancelManyOpen?: Dispatch<SetStateAction<boolean>>;
}

/**
 * Every dialog the pool console opens in place: the setup and open flows, the
 * settings sheet, the three reasoned acts, the three blast-radius
 * confirmations, and a cycle's end. Each one names the pool it writes to
 * before anything else.
 * The seeding console and the commitment inspector are routes of the Garden
 * workspace, not dialogs here.
 */
export function PoolDialogs({
  pool,
  target,
  tone,
  flow,
  setFlow,
  settingsOpen,
  setSettingsOpen,
  reasonDialog,
  setReasonDialog,
  confirmDialog,
  setConfirmDialog,
  cycleDialog,
  setCycleDialog,
  cancelManyOpen = false,
  setCancelManyOpen,
}: PoolDialogsProps) {
  const { formatMessage } = useIntl();
  const cancelable = cancelManyOpen ? pool.commitments.filter(isCancelableCommitment) : [];
  return (
    <>
      <PoolSetupFlow
        open={flow !== null}
        intent={flow?.intent ?? "first-run"}
        cycle={flow?.cycle ?? null}
        console={pool}
        target={target}
        onClose={() => setFlow(null)}
      />

      <PoolSettingsDialog
        console={pool}
        target={target}
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
      />

      <PoolReasonDialogs
        pool={pool}
        target={target}
        tone={tone}
        reasonDialog={reasonDialog}
        setReasonDialog={setReasonDialog}
      />

      <PoolCycleDialogs
        pool={pool}
        target={target}
        tone={tone}
        cycleDialog={cycleDialog}
        setCycleDialog={setCycleDialog}
      />

      <AdminConfirmDialog
        isOpen={confirmDialog === "close"}
        onClose={() => setConfirmDialog(null)}
        tone={tone}
        variant="danger"
        title={formatMessage({
          id: "hub.garden.pool.close.title",
          defaultMessage: "Close This Pool",
        })}
        description={formatMessage({
          id: "hub.garden.pool.close.description",
          defaultMessage:
            "Closing ends participation for every member. Every cycle is finished and no promise is live; history stays with the garden. Archiving and reopening stay available.",
        })}
        confirmLabel={formatMessage({
          id: "hub.garden.pool.close.confirm",
          defaultMessage: "Close Pool",
        })}
        cancelLabel={formatMessage({
          id: "hub.garden.pool.close.keep",
          defaultMessage: "Keep Open",
        })}
        isLoading={pool.isActing}
        onConfirm={async () => {
          await pool.acts.closePool();
          setConfirmDialog(null);
        }}
        target={<PoolTarget target={target} />}
      />

      <AdminConfirmDialog
        isOpen={confirmDialog === "compost"}
        onClose={() => setConfirmDialog(null)}
        tone={tone}
        variant="warning"
        title={formatMessage({
          id: "hub.garden.pool.compost.title",
          defaultMessage: "Archive This Pool",
        })}
        description={formatMessage({
          id: "hub.garden.pool.compost.description",
          defaultMessage:
            "Archiving keeps this closed pool’s seasons, promises, reasons, and history readable. Reopening later begins from set-up.",
        })}
        confirmLabel={formatMessage({
          id: "hub.garden.pool.compost.confirm",
          defaultMessage: "Archive Pool",
        })}
        cancelLabel={formatMessage({
          id: "hub.garden.pool.compost.keep",
          defaultMessage: "Keep Closed",
        })}
        isLoading={pool.isActing}
        onConfirm={async () => {
          await pool.acts.compostPool();
          setConfirmDialog(null);
        }}
        target={<PoolTarget target={target} />}
      />

      <AdminConfirmDialog
        isOpen={confirmDialog === "reopen"}
        onClose={() => setConfirmDialog(null)}
        tone={tone}
        title={formatMessage({
          id: "hub.garden.pool.reopen.title",
          defaultMessage: "Reopen This Pool",
        })}
        description={formatMessage({
          id: "hub.garden.pool.reopen.description",
          defaultMessage:
            "Reopening moves the archived pool back to set-up. Members still cannot take part until a season opens again; history is preserved.",
        })}
        confirmLabel={formatMessage({
          id: "hub.garden.pool.reopen.confirm",
          defaultMessage: "Reopen to Set-Up",
        })}
        cancelLabel={formatMessage({
          id: "hub.garden.pool.reopen.keep",
          defaultMessage: "Keep Archived",
        })}
        isLoading={pool.isActing}
        onConfirm={async () => {
          await pool.acts.reopenPool(false);
          setConfirmDialog(null);
        }}
        target={<PoolTarget target={target} />}
      />

      {cancelManyOpen && setCancelManyOpen && cancelable.length > 0 ? (
        <CancelPromisesDialog
          open
          onClose={() => setCancelManyOpen(false)}
          onCancelled={(count) => {
            toastService.success({
              title: formatMessage(
                {
                  id: "hub.garden.pool.cancelMany.toast",
                  defaultMessage:
                    "{count, plural, one {# promise canceled} other {# promises canceled}}",
                },
                { count }
              ),
            });
            setCancelManyOpen(false);
          }}
          chainId={pool.chainId}
          garden={pool.garden}
          isProtocol={pool.pool?.poolType === "PROTOCOL"}
          tone={tone === "community" ? "community" : "garden"}
          options={cancelable.map((commitment) => ({
            commitment,
            title:
              (commitment.metadataCID && pool.titles.get(commitment.metadataCID.trim())?.title) ||
              formatMessage(
                { id: "hub.garden.pool.row.untitled", defaultMessage: "Promise {id}" },
                { id: commitment.commitmentId.toString() }
              ),
          }))}
        />
      ) : null}
    </>
  );
}
