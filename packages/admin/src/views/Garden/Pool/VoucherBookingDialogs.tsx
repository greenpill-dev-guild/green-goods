import { Alert } from "@green-goods/shared/components/Alert";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import type { VoucherConsoleView } from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import type {
  IssuerSafeThreshold,
  VoucherBooking,
  VoucherVisitReportEntry,
} from "@green-goods/shared/modules/commitment-pooling/pool-console";
import { Button } from "@green-goods/shared/components/Button";
import { parseContractError } from "@green-goods/shared/utils/errors/contract-errors";
import { useState } from "react";
import { useIntl } from "react-intl";
import type { AdminDialogProps } from "@/components/AdminDialog";
import { PoolTarget, type PoolWriteTarget } from "./PoolTarget";
import { VoucherActDialog, WithPerson } from "./VoucherActDialog";
import { VoucherProposeReturnDialog } from "./VoucherProposeReturnDialog";
import { dayText, visitDayMs } from "./poolTime";
import {
  emptyVisitReportDraft,
  type VisitReportDraft,
  VoucherVisitReportFields,
  visitReportEntry,
} from "./VoucherVisitReportFields";

export interface VoucherReportVisitDialogProps {
  /** The visit to report; the dialog is open while one is set. */
  booking: VoucherBooking | null;
  /** The offer the booking is for. */
  title: string;
  /** The pool the report is recorded in. */
  target: PoolWriteTarget;
  nowMs: number;
  /** Offline, or another act is with the wallet or the chain: the row's state, live while open. */
  disabled: boolean;
  tone?: AdminDialogProps["tone"];
  onClose: () => void;
  /** The report entered here; none when a report already added only needs its send. */
  onReport: (booking: VoucherBooking, entry?: VoucherVisitReportEntry) => Promise<void>;
  /** Propose Return for a day cut short, with the report as entered. */
  onProposeReturn?: (booking: VoucherBooking) => void;
}

/**
 * Report a visit (`SIssuer` · Report visit): what the steward records about a
 * hub day, as evidence for the final split, sent for the member's confirmation
 * with it (PRD-1668). It moves no vouchers, and the holder still approves the
 * split, which the dialog says before it sends. A day cut short offers Propose
 * Return here. A report already added whose send didn't go is only sent.
 */
export function VoucherReportVisitDialog({
  booking,
  title,
  target,
  nowMs,
  disabled,
  tone,
  onClose,
  onReport,
  onProposeReturn,
}: VoucherReportVisitDialogProps) {
  const intl = useIntl();
  const { formatMessage } = intl;
  const visit = booking?.service.kind === "visit" ? booking.service : null;
  // A report added this time whose send didn't go: from here the dialog only sends it.
  const [addedFor, setAddedFor] = useState<string | null>(null);
  // While the report goes out, Propose Return waits: it would sign beside it.
  const [sending, setSending] = useState(false);
  const key = booking ? booking.commitmentId.toString() : "";
  // A report already on the promise only needs its send; otherwise the steward enters one.
  const sendOnly =
    (Boolean(visit?.report) && visit?.sent === false) || (addedFor !== null && addedFor === key);
  const [draft, setDraft] = useState<{ key: string; value: VisitReportDraft } | null>(null);
  const current =
    draft?.key === key ? draft.value : visit ? emptyVisitReportDraft(visit.hours) : null;
  const entry = visit && current ? visitReportEntry(current, visit.hours) : null;
  const cutShort = !sendOnly && entry !== null && visit !== null && entry.usableHours < visit.hours;
  const close = () => {
    setDraft(null);
    setAddedFor(null);
    onClose();
  };
  // The report landed but its send didn't: say why, and offer the send alone.
  const describeFailure = (error: unknown) => {
    if (!(error instanceof Error) || error.name !== "ReportAddedNotSent") return null;
    setAddedFor(key);
    const { reason, cause } = error as Error & { reason?: string; cause?: unknown };
    const why =
      reason === "queued"
        ? formatMessage({
            id: "hub.garden.pool.voucher.report.sendQueued",
            defaultMessage: "Its send is waiting in this browser's queue.",
          })
        : reason === "failed"
          ? parseContractError(cause).message
          : "";
    return [
      formatMessage({
        id: "hub.garden.pool.voucher.report.addedNotSent",
        defaultMessage: "The report was added, but not sent for confirmation.",
      }),
      why,
      formatMessage({
        id: "hub.garden.pool.voucher.report.sendNow",
        defaultMessage: "Send it for confirmation now.",
      }),
    ]
      .filter(Boolean)
      .join(" ");
  };
  return (
    <WithPerson address={booking?.holder}>
      {(name) => (
        <VoucherActDialog
          open={booking !== null}
          onClose={close}
          tone={tone}
          title={formatMessage(
            {
              id: "hub.garden.pool.voucher.report.title",
              defaultMessage: "Report {name}’s Visit",
            },
            { name }
          )}
          description={title}
          target={<PoolTarget target={target} />}
          confirmLabel={
            sendOnly
              ? formatMessage({
                  id: "hub.garden.pool.voucher.report.send",
                  defaultMessage: "Send for Confirmation",
                })
              : formatMessage({
                  id: "hub.garden.pool.voucher.report.confirm",
                  defaultMessage: "Report Visit",
                })
          }
          confirmDisabled={disabled || (!sendOnly && entry === null)}
          describeFailure={describeFailure}
          act={async () => {
            if (!booking) return;
            setSending(true);
            try {
              if (sendOnly) await onReport(booking);
              else if (entry) await onReport(booking, entry);
            } finally {
              setSending(false);
            }
            setDraft(null);
          }}
          note={formatMessage({
            id: "hub.garden.pool.voucher.wallet",
            defaultMessage: "Your wallet will ask you to approve.",
          })}
        >
          {visit ? (
            <FactList frame="card">
              <FactRow
                label={formatMessage({
                  id: "hub.garden.pool.voucher.fact.visit",
                  defaultMessage: "Visit",
                })}
                value={formatMessage(
                  {
                    id: "hub.garden.pool.voucher.fact.hubDay",
                    defaultMessage: "{hours}-hour hub day",
                  },
                  { hours: visit.hours }
                )}
              />
              {visit.report ? (
                <>
                  <FactRow
                    label={formatMessage({
                      id: "hub.garden.pool.voucher.fact.date",
                      defaultMessage: "Date",
                    })}
                    value={dayText(intl, visitDayMs(visit.report.visitedOn), nowMs)}
                  />
                  <FactRow
                    label={formatMessage({
                      id: "hub.garden.pool.voucher.fact.attendance",
                      defaultMessage: "Attendance",
                    })}
                    value={
                      visit.report.checkedIn
                        ? formatMessage(
                            {
                              id: "hub.garden.pool.voucher.fact.checkedIn",
                              defaultMessage: "{name} checked in",
                            },
                            { name }
                          )
                        : formatMessage(
                            {
                              id: "hub.garden.pool.voucher.fact.noCheckIn",
                              defaultMessage: "{name} didn’t check in",
                            },
                            { name }
                          )
                    }
                  />
                  <FactRow
                    label={formatMessage({
                      id: "hub.garden.pool.voucher.fact.usableTime",
                      defaultMessage: "Usable time",
                    })}
                    value={formatMessage(
                      {
                        id: "hub.garden.pool.voucher.fact.usableHours",
                        defaultMessage: "{used} of {of} hours",
                      },
                      { used: visit.report.usableHours, of: visit.report.ofHours }
                    )}
                  />
                  <FactRow
                    label={formatMessage({
                      id: "hub.garden.pool.voucher.fact.evidence",
                      defaultMessage: "Evidence",
                    })}
                    value={formatMessage(
                      {
                        id: "hub.garden.pool.voucher.fact.photos",
                        defaultMessage: "{count, plural, one {# photo} other {# photos}}",
                      },
                      { count: visit.report.photos }
                    )}
                  />
                </>
              ) : null}
            </FactList>
          ) : null}
          {visit && current && !visit.report ? (
            <VoucherVisitReportFields
              draft={current}
              onChange={(value) => setDraft({ key, value })}
              hours={visit.hours}
              name={name}
            />
          ) : null}
          {sendOnly ? (
            <Alert
              variant="warning"
              title={formatMessage({
                id: "hub.garden.pool.voucher.report.notSentTitle",
                defaultMessage: "Reported, not sent yet",
              })}
            >
              {formatMessage(
                {
                  id: "hub.garden.pool.voucher.report.notSentBody",
                  defaultMessage:
                    "The report is on the promise, but it hasn’t gone to {name} to confirm. Send it now.",
                },
                { name }
              )}
            </Alert>
          ) : null}
          {cutShort && booking && visit && entry ? (
            <Alert
              variant="info"
              title={formatMessage({
                id: "hub.garden.pool.voucher.report.cutShortTitle",
                defaultMessage: "The day was cut short",
              })}
              action={
                onProposeReturn && visit.returnLimit !== null ? (
                  <Button
                    type="button"
                    emphasis="secondary"
                    size="compact"
                    disabled={disabled || sending}
                    onClick={() =>
                      onProposeReturn({
                        ...booking,
                        service: {
                          ...visit,
                          report: {
                            visitedOn: entry.visitedOn,
                            checkedIn: entry.checkedIn,
                            usableHours: entry.usableHours,
                            ofHours: visit.hours,
                            photos: entry.photos.length,
                          },
                        },
                      })
                    }
                  >
                    {formatMessage({
                      id: "hub.garden.pool.voucher.act.propose",
                      defaultMessage: "Propose Return…",
                    })}
                  </Button>
                ) : undefined
              }
            >
              {formatMessage(
                {
                  id: "hub.garden.pool.voucher.report.cutShortBody",
                  defaultMessage:
                    "{name} had {used} of {of} hours. Propose a return so the unused part can come back.",
                },
                { name, used: entry.usableHours, of: visit.hours }
              )}
            </Alert>
          ) : null}
          <Alert
            variant="info"
            title={formatMessage({
              id: "hub.garden.pool.voucher.report.noteTitle",
              defaultMessage: "Reports are evidence",
            })}
          >
            {formatMessage(
              {
                id: "hub.garden.pool.voucher.report.noteBody",
                defaultMessage: "They don’t move vouchers. {name} approves the final split later.",
              },
              { name }
            )}
          </Alert>
        </VoucherActDialog>
      )}
    </WithPerson>
  );
}

/** The act a booking's row opened, and on which booking. */
export type VoucherBookingAct = { kind: "report" | "propose"; booking: VoucherBooking } | null;

/**
 * The dialog a booking's act opens from its row in Offers and Asks: a
 * visit's report, or the return proposed for access that ended early.
 */
export function VoucherBookingDialogs({
  open,
  title,
  vouchers,
  safe,
  target,
  nowMs,
  disabled,
  tone,
  onClose,
}: {
  open: VoucherBookingAct;
  /** The offer the booking is for. */
  title: string;
  vouchers: Pick<VoucherConsoleView, "acts">;
  /** The issuer Safe's signature rule, read from the Safe. */
  safe: IssuerSafeThreshold | undefined;
  target: PoolWriteTarget;
  nowMs: number;
  /** Offline, or another act is with the wallet or the chain, as on the row that opened it. */
  disabled: boolean;
  tone?: AdminDialogProps["tone"];
  onClose: () => void;
}) {
  // Propose Return opened from a report of a day cut short, over the report it came from.
  const [proposing, setProposing] = useState<VoucherBooking | null>(null);
  const closeAll = () => {
    setProposing(null);
    onClose();
  };
  return (
    <>
      <VoucherReportVisitDialog
        booking={open?.kind === "report" && !proposing ? open.booking : null}
        title={title}
        target={target}
        nowMs={nowMs}
        disabled={disabled}
        tone={tone}
        onClose={closeAll}
        onReport={vouchers.acts.reportVisit}
        onProposeReturn={setProposing}
      />
      <VoucherProposeReturnDialog
        booking={proposing ?? (open?.kind === "propose" ? open.booking : null)}
        title={title}
        safe={safe}
        disabled={disabled}
        tone={tone}
        onClose={proposing ? () => setProposing(null) : closeAll}
        onPropose={vouchers.acts.proposeReturn}
      />
    </>
  );
}
