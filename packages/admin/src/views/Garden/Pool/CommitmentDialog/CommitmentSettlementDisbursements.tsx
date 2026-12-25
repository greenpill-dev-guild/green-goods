import type { Address } from "@green-goods/shared/types/domain";
import { Button } from "@green-goods/shared/components/Button";
import { StatusBadge } from "@green-goods/shared/components/StatusBadge";
import { toastService } from "@green-goods/shared/components/Toast/toast.service";
import type { CommitmentSettlementController } from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import type { SettlementDisbursementView } from "@green-goods/shared/modules/commitment-pooling/settlement-workflow";
import { type ReactNode, useState } from "react";
import { useIntl } from "react-intl";
import { AdminReasonDialog } from "@/components/AdminReasonDialog";
import { formatGdollar, shortAddress } from "../poolFundingPresentation";
import { type TransferAct, TransferReviewDialog } from "../TransferReviewDialog";
import { blockerMessage, displayChip } from "./commitmentSettlementPresentation";
import { deliveryDetail, deliveryLinks, resendNote } from "./settlementDeliveryPresentation";

type RowAct = TransferAct;
type OpenDialog = { act: RowAct | "cancel"; disbursementId: bigint } | null;

/**
 * Every child disbursement of the payout plan with where it stands, its trail
 * (the Arbitrum transaction, the CCIP message and the Celo transaction, as far
 * as each is known) and only the acts LifecycleLib still accepts for that
 * state: dispatch a queued child, start a new attempt for a failed one, cancel
 * an unbatched queued or failed one with a recorded reason, or resend a
 * dispatched one, which shows only once Celo has had no record of it for longer
 * than delivery takes (PRD-1648).
 */
export function CommitmentSettlementDisbursements({
  settlement,
  tone,
  target,
}: {
  settlement: CommitmentSettlementController;
  tone: "garden" | "review" | "community";
  target?: ReactNode;
}) {
  const intl = useIntl();
  const { formatMessage, locale } = intl;
  const [open, setOpen] = useState<OpenDialog>(null);
  const rows = settlement.workflow.disbursements;
  if (rows.length === 0) return null;
  const who = (address: Address) => shortAddress(address);
  const idLabel = (id: bigint) => `#${id.toString()}`;
  const celoChainId = settlement.payerAccount?.chainId ?? 42220;
  // A one-call payment sent every row it queued in one transaction, known before the index has it.
  const paidIn =
    settlement.lastAct?.kind === "pay" && settlement.lastAct.phase === "confirmed"
      ? (settlement.lastAct.hash ?? null)
      : null;
  const sourceTxOf = (view: SettlementDisbursementView) => {
    const messageId = view.disbursement.commandMessageId;
    if (!messageId || view.disbursement.state === "QUEUED") return null;
    return settlement.messageTx(messageId) ?? paidIn;
  };

  const runRowAct = async (act: RowAct, disbursementId: bigint) => {
    const hash = await (act === "dispatch"
      ? settlement.acts.dispatch(disbursementId)
      : act === "retry"
        ? settlement.acts.retry(disbursementId)
        : settlement.acts.requeue(disbursementId));
    // The panel's status line says whether it landed or is waiting on a Safe.
    toastService.success({
      title: formatMessage({
        id: "hub.garden.pool.settlement.toast.sent",
        defaultMessage: "Settlement step sent",
      }),
      message: `${idLabel(disbursementId)} · ${hash.slice(0, 10)}…`,
    });
  };

  const rowActions = (view: SettlementDisbursementView) => {
    const id = view.disbursement.disbursementId;
    const disabled = settlement.isActing;
    return (
      <div className="flex flex-wrap justify-end gap-1">
        {view.actions.dispatch ? (
          <Button
            type="button"
            emphasis="primary"
            size="compact"
            disabled={disabled}
            onClick={() => setOpen({ act: "dispatch", disbursementId: id })}
          >
            {formatMessage({
              id: "hub.garden.pool.settlement.act.dispatch",
              defaultMessage: "Dispatch…",
            })}
          </Button>
        ) : null}
        {view.actions.retry ? (
          <Button
            type="button"
            emphasis="secondary"
            size="compact"
            disabled={disabled}
            onClick={() => setOpen({ act: "retry", disbursementId: id })}
          >
            {formatMessage({
              id: "hub.garden.pool.settlement.act.retry",
              defaultMessage: "Resend…",
            })}
          </Button>
        ) : null}
        {view.actions.requeue ? (
          <Button
            type="button"
            emphasis="secondary"
            size="compact"
            disabled={disabled}
            onClick={() => setOpen({ act: "requeue", disbursementId: id })}
          >
            {formatMessage({
              id: "hub.garden.pool.settlement.act.requeue",
              defaultMessage: "Requeue…",
            })}
          </Button>
        ) : null}
        {view.actions.cancel ? (
          <Button
            type="button"
            emphasis="secondary"
            size="compact"
            disabled={disabled}
            onClick={() => setOpen({ act: "cancel", disbursementId: id })}
          >
            {formatMessage({
              id: "hub.garden.pool.settlement.act.cancel",
              defaultMessage: "Cancel…",
            })}
          </Button>
        ) : null}
      </div>
    );
  };

  const openView = open
    ? rows.find((row) => row.disbursement.disbursementId === open.disbursementId)
    : undefined;

  return (
    <div className="space-y-2" data-component="CommitmentSettlementDisbursements">
      <h5 className="type-meta-sm text-text-soft">
        {formatMessage({
          id: "hub.garden.pool.settlement.disbursements",
          defaultMessage: "Disbursements",
        })}
      </h5>
      <ul className="space-y-2">
        {rows.map((view) => {
          const chip = displayChip(view.display, intl);
          const { disbursement } = view;
          return (
            <li
              key={disbursement.disbursementId.toString()}
              className="space-y-1 rounded-[var(--m3-shape-sm)] bg-bg-soft p-3"
              data-disbursement={disbursement.disbursementId.toString()}
              data-display={view.display}
            >
              <div className="flex items-center justify-between gap-2 type-body">
                <span className="text-text-strong">
                  {formatMessage(
                    {
                      id: "hub.garden.pool.settlement.disbursement.row",
                      defaultMessage: "{id} · {amount} to {recipient}",
                    },
                    {
                      id: idLabel(disbursement.disbursementId),
                      amount: formatGdollar(disbursement.amount, locale),
                      recipient: who(disbursement.recipient),
                    }
                  )}
                </span>
                <StatusBadge variant={chip.variant} size="sm">
                  {chip.label}
                </StatusBadge>
              </div>
              {deliveryDetail(view, intl) ? (
                <p className="type-meta text-text-soft" data-testid="settlement-delivery-detail">
                  {deliveryDetail(view, intl)}
                </p>
              ) : null}
              {resendNote(view, intl) ? (
                <p className="type-meta text-text-soft" data-testid="settlement-resend-note">
                  {resendNote(view, intl)}
                </p>
              ) : null}
              <DeliveryLinks
                links={deliveryLinks(
                  view,
                  {
                    sourceChainId: settlement.chainId,
                    celoChainId,
                    sourceTx: sourceTxOf(view),
                  },
                  intl
                )}
              />
              {view.retryBlocker ? (
                <p className="type-meta text-text-soft" data-testid="settlement-resend-block">
                  {blockerMessage(view.retryBlocker, intl)}
                </p>
              ) : null}
              {rowActions(view)}
            </li>
          );
        })}
      </ul>

      <TransferReviewDialog
        review={
          open && open.act !== "cancel"
            ? { act: open.act, disbursementId: open.disbursementId }
            : null
        }
        amount={openView?.disbursement.amount ?? null}
        recipient={openView ? who(openView.disbursement.recipient) : "—"}
        tone={tone}
        target={target}
        isLoading={settlement.isActing}
        onClose={() => setOpen(null)}
        onConfirm={async () => {
          if (!open || open.act === "cancel") return;
          await runRowAct(open.act, open.disbursementId);
        }}
      />
      <AdminReasonDialog
        isOpen={open?.act === "cancel"}
        onClose={() => setOpen(null)}
        tone={tone}
        variant="danger"
        title={formatMessage(
          {
            id: "hub.garden.pool.settlement.cancel.title",
            defaultMessage: "Cancel disbursement {id}",
          },
          { id: open ? idLabel(open.disbursementId) : "" }
        )}
        description={formatMessage({
          id: "hub.garden.pool.settlement.cancel.body",
          defaultMessage:
            "This can't be undone. A canceled payout can't be requeued, replaced or sent, so the Hub can't pay it after this. If you only want to wait, keep the payout as it is.",
        })}
        confirmLabel={formatMessage({
          id: "hub.garden.pool.settlement.cancel.confirm",
          defaultMessage: "Cancel Disbursement",
        })}
        cancelLabel={formatMessage({
          id: "hub.garden.pool.settlement.cancel.keep",
          defaultMessage: "Keep Payout",
        })}
        isLoading={settlement.isActing}
        onConfirm={async (reason) => {
          if (!open) return;
          await settlement.acts.cancel(open.disbursementId, reason);
          setOpen(null);
        }}
        onError={() => undefined}
      />
    </div>
  );
}

function DeliveryLinks({ links }: { links: ReturnType<typeof deliveryLinks> }) {
  if (links.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-x-3 gap-y-1 type-meta" data-testid="settlement-links">
      {links.map((link) => (
        <li key={link.key}>
          <a
            href={link.href}
            target="_blank"
            rel="noreferrer"
            className="text-text-sub underline underline-offset-2 hover:text-text-strong"
            data-link={link.key}
          >
            {link.label}
          </a>
        </li>
      ))}
    </ul>
  );
}
