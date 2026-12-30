import type { VoucherBooking } from "@green-goods/shared/modules/commitment-pooling/pool-console";
import type { IntlShape } from "react-intl";
import { dayText, fullDay, visitDayMs } from "./poolTime";
import type { VoucherBookingRowView } from "./voucherPresentation";

type Intl = Pick<IntlShape, "formatMessage" | "formatDate" | "formatDateToParts">;
type Visit = Extract<VoucherBooking["service"], { kind: "visit" }>;

/**
 * How a hub day under way reads on its offer's row (PRD-1669, PRD-1668): its report due, or the
 * day the report records with the hours, Reported once it went to the member and Not sent while
 * its send waits on the steward.
 */
export function visitBookingRow(
  service: Visit,
  intl: Intl,
  nowMs: number
): Omit<VoucherBookingRowView, "act"> {
  const { formatMessage } = intl;
  // A hub day is an undated pass: its day is the one its report records.
  if (!service.report && service.sent)
    return {
      note: formatMessage(
        {
          id: "hub.garden.pool.voucher.row.visitSent",
          defaultMessage: "{hours}-hour hub day · sent to confirm",
        },
        { hours: service.hours }
      ),
      status: null,
    };
  if (!service.report)
    return {
      note: formatMessage(
        {
          id: "hub.garden.pool.voucher.row.visitDue",
          defaultMessage: "{hours}-hour hub day · report due",
        },
        { hours: service.hours }
      ),
      status: null,
    };
  const day = visitDayMs(service.report.visitedOn);
  return {
    note: {
      text: formatMessage(
        {
          id: "hub.garden.pool.voucher.row.visitReported",
          defaultMessage: "Visited {date} · {used} of {of} hours",
        },
        {
          date: dayText(intl, day, nowMs),
          used: service.report.usableHours,
          of: service.report.ofHours,
        }
      ),
      dateTime: service.report.visitedOn,
      title: fullDay(intl, day),
    },
    status: service.sent
      ? {
          label: formatMessage({
            id: "hub.garden.pool.voucher.row.reported",
            defaultMessage: "Reported",
          }),
          tone: "neutral",
        }
      : {
          label: formatMessage({
            id: "hub.garden.pool.voucher.row.notSent",
            defaultMessage: "Not sent",
          }),
          tone: "warning",
        },
  };
}
