import { Alert } from "@green-goods/shared/components/Alert";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import type { VoucherConsoleView } from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import type {
  IssuerSafeThreshold,
  VoucherBooking,
} from "@green-goods/shared/modules/commitment-pooling/pool-console";
import { useIntl } from "react-intl";
import type { AdminDialogProps } from "@/components/AdminDialog";
import { PoolTarget, type PoolWriteTarget } from "./PoolTarget";
import { VoucherActDialog, WithPerson } from "./VoucherActDialog";
import { VoucherProposeReturnDialog } from "./VoucherProposeReturnDialog";
import { dayText, visitDayMs } from "./poolTime";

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
  onReport: (booking: VoucherBooking) => Promise<void>;
}

/**
 * Report a visit (`SIssuer` · Report visit): what the steward records about a
 * hub day, as evidence for the final split. It moves no vouchers, and the
 * holder still approves the split, which the dialog says before it sends.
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
}: VoucherReportVisitDialogProps) {
  const intl = useIntl();
  const { formatMessage } = intl;
  const visit = booking?.service.kind === "visit" ? booking.service : null;
  // A report already on the promise only needs its send (Reported but not sent).
  const sendOnly = Boolean(visit?.report) && visit?.sent === false;
  return (
    <WithPerson address={booking?.holder}>
      {(name) => (
        <VoucherActDialog
          open={booking !== null}
          onClose={onClose}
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
          confirmDisabled={disabled}
          act={async () => {
            if (booking) await onReport(booking);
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
              ) : (
                <FactRow
                  label={formatMessage({
                    id: "hub.garden.pool.voucher.fact.report",
                    defaultMessage: "Report",
                  })}
                  value={formatMessage({
                    id: "hub.garden.pool.voucher.fact.notReported",
                    defaultMessage: "Not reported yet",
                  })}
                />
              )}
            </FactList>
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
  return (
    <>
      <VoucherReportVisitDialog
        booking={open?.kind === "report" ? open.booking : null}
        title={title}
        target={target}
        nowMs={nowMs}
        disabled={disabled}
        tone={tone}
        onClose={onClose}
        onReport={vouchers.acts.reportVisit}
      />
      <VoucherProposeReturnDialog
        booking={open?.kind === "propose" ? open.booking : null}
        title={title}
        safe={safe}
        disabled={disabled}
        tone={tone}
        onClose={onClose}
        onPropose={vouchers.acts.proposeReturn}
      />
    </>
  );
}
