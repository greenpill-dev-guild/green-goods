import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import { DialogShell } from "@green-goods/shared/components/Dialog/DialogShell";
import { SheetHeading } from "@green-goods/shared/components/Dialog/SheetHeading";
import { TextInput } from "@green-goods/shared/components/Form/ControlPrimitives";
import { FormField } from "@green-goods/shared/components/Form/FormFieldWrapper";
import type { useVoucherVisitReport } from "@green-goods/shared/commitment-pooling";
import { useEffect, useId, useState } from "react";
import { useIntl } from "react-intl";
import { formatUnits, parseUnits } from "viem";
import { FormProgress } from "@/components/Communication";
import { formatVoucherMessage, splitWithRefund } from "./serviceBooking";
import type { ServiceBookingView, ServiceSplit } from "./serviceBookingTypes";

type VisitReport = NonNullable<ReturnType<typeof useVoucherVisitReport>["report"]>;

/** The holder's return as typed, in vouchers: a plain decimal within the token's places. */
function typedRefund(text: string, decimals: number): bigint | null {
  const entry = text.trim();
  const [, fraction = ""] = entry.split(".");
  if (!/^\d+(\.\d+)?$/.test(entry) || fraction.length > decimals) return null;
  return parseUnits(entry, decimals);
}
import { detailed } from "./ServiceRedeemSheet";

export interface ServiceSplitSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  view: ServiceBookingView;
  /** The promise's title, under the sheet's own. */
  title: string;
  /** The confirm also says the promise was kept, after the split and its transfer (DL-192). */
  confirms: boolean;
  isPending: boolean;
  /** Approves the split as the holder leaves it: the proposal, or the return they changed. */
  onApprove: (split: ServiceSplit) => void;
  onReport: (() => void) | null;
  /** The steward's report of a hub day, shown before the split it starts from (PRD-1670). */
  report?: VisitReport | null;
  /**
   * How the hub day's report read stands: while it loads or can't be read, a day cut short could
   * open as a full day, which can't be undone, so approval waits for it.
   */
  reportRead?: { loading: boolean; unreadable: boolean; retry: () => void };
}

/**
 * Confirm Your Visit (DL-192): one sheet that approves the split, sends its transfer and confirms
 * the promise was kept, in that order. A visit delivered in full asks one question and says where
 * the voucher goes. A visit cut short, or a return the issuer proposed, shows the split first: the
 * proportion as a bar with the exact figures under it, and one checkbox saying what the reader
 * received (V3). A full return delivered nothing, so it asks for no such confirmation and never says
 * the service happened. Where the reader can't confirm the promise, the sheet only approves the
 * split, as Approve the Final Split, and the promise's own Confirm It Was Kept follows.
 */
export function ServiceSplitSheet({
  open,
  onOpenChange,
  view,
  title,
  confirms,
  isPending,
  onApprove,
  onReport,
  report = null,
  reportRead,
}: ServiceSplitSheetProps) {
  const intl = useIntl();
  const { formatMessage } = intl;
  const checkboxId = useId();
  const refundId = useId();
  const w = view.words;
  const proposed = view.split;
  // The split starts from the proposal (everything released for a full day, the issuer's return
  // for one cut short), and the holder may bring back anything up to the issuer's ceiling.
  const [refundText, setRefundText] = useState<string | null>(null);
  const typed = proposed && refundText !== null ? typedRefund(refundText, proposed.decimals) : null;
  const refundValid =
    refundText === null || (typed !== null && proposed !== null && typed <= proposed.ceiling);
  const split =
    proposed && refundText !== null && typed !== null && refundValid
      ? splitWithRefund(proposed, typed)
      : proposed;
  // The box affirms one split's figures: a new proposal or a reopened sheet asks again.
  const figures = split ? `${split.delivered}:${split.release}:${split.refund}` : null;
  const [receivedFor, setReceivedFor] = useState<string | null>(null);
  useEffect(() => {
    if (!open) {
      setReceivedFor(null);
      setRefundText(null);
    }
  }, [open]);
  if (!split) return null;
  const received = receivedFor === figures;
  const t = (id: string, values: Record<string, string | number> = {}) =>
    formatVoucherMessage(intl, id, { issuer: w.issuer, ...values });
  const rel = w.count(split.release);
  const back = w.count(split.refund);
  const done = Number(split.delivered);
  const of = w.accessDays;
  // Nothing was delivered when the whole booking comes back: no "I had it" box, no received line.
  const delivered = split.delivered > 0n;
  // A hub day that returns part of its voucher was cut short, never the full day.
  const part = split.release > 0n && split.refund > 0n;
  const minutes = { done, of: Number(w.serviceUnits) };
  const deliveredValue =
    view.profile === "access"
      ? t("rd.sh.deliveredC", { done, of })
      : view.profile === "hubDay"
        ? t(part ? "rd.sh.deliveredSP" : "rd.sh.deliveredS")
        : view.profile === "minutes"
          ? t("rd.sh.deliveredL", minutes)
          : formatMessage({ id: "app.commitment.progress.count" }, minutes);
  const check =
    view.profile === "access"
      ? t("rd.sh.chkC", { done, of })
      : view.profile === "hubDay"
        ? t(part ? "rd.sh.chkSP" : "rd.sh.chkS")
        : view.profile === "minutes"
          ? t("rd.sh.chkL", minutes)
          : `${t("rd.sh.delivered")}: ${deliveredValue}`;
  const total = Number(split.release + split.refund) || 1;
  // A day the steward reported cut short waits for the issuer's authorizeReturn ceiling: until it
  // lands there is no split to approve, only the report and what it waits on.
  // A hub day's split waits for its report: one loading or unreadable may hide a day cut short.
  const reportPending =
    view.profile === "hubDay" &&
    reportRead !== undefined &&
    (reportRead.loading || reportRead.unreadable);
  const awaitingReturn =
    report !== null && report.usableHours < report.ofHours && proposed?.returnAuthorized !== true;
  // Delivered in full, nothing comes back: the question is the visit itself, not a split.
  const plain = !awaitingReturn && confirms && delivered && split.refund === 0n;
  const hubDay = view.profile === "hubDay";
  const question = !confirms
    ? null
    : awaitingReturn
      ? t(hubDay ? "rd.sh.visitShortS" : "rd.sh.visitShort")
      : plain
        ? t(hubDay ? "rd.sh.visitAskS" : "rd.sh.visitAsk")
        : t(hubDay ? "rd.sh.visitShortS" : "rd.sh.visitShort");
  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      preventClose={isPending}
      title={t(confirms ? "rd.sh.visitTitle" : "rd.sh.splitTitle")}
      description={title}
      size="md"
      sheetSize={plain || awaitingReturn ? "tall" : "full"}
      actions={{
        primary: {
          label: t(
            !confirms ? "rd.sh.approve" : plain ? "rd.sh.visitConfirm" : "rd.sh.visitConfirmSplit"
          ),
          loading: isPending,
          disabled:
            reportPending || awaitingReturn || (!plain && delivered && !received) || !refundValid,
          onClick: () => onApprove(split),
        },
        secondary: onReport
          ? { label: t("rd.a.report"), disabled: isPending, onClick: onReport }
          : undefined,
      }}
    >
      <div className="space-y-4" data-component="ServiceSplitSheet">
        {view.tracker ? (
          <FormProgress
            currentStep={view.tracker.at}
            steps={view.tracker.markers}
            waiting={view.tracker.waiting ?? undefined}
          />
        ) : null}
        {question ? <SheetHeading>{question}</SheetHeading> : null}
        {report ? (
          <FactList frame="inset" data-component="ServiceVisitReport">
            <FactRow
              label={t("rd.vr.day")}
              value={intl.formatDate(new Date(`${report.visitedOn}T12:00:00`), {
                weekday: "short",
                month: "short",
                day: "numeric",
              })}
            />
            <FactRow
              label={t("rd.vr.attendance")}
              value={t(report.checkedIn ? "rd.vr.checkedIn" : "rd.vr.noCheckIn")}
            />
            <FactRow
              label={t("rd.vr.hours")}
              value={t("rd.vr.hoursV", { used: report.usableHours, of: report.ofHours })}
            />
            <FactRow
              label={t("rd.vr.photos")}
              value={t("rd.vr.photosV", { count: report.photos })}
            />
            {report.note ? <FactRow label={t("rd.vr.note")} value={report.note} /> : null}
          </FactList>
        ) : null}
        {view.profile === "hubDay" && reportRead?.unreadable ? (
          <Alert
            variant="warning"
            className="p-3"
            action={
              <Button type="button" emphasis="secondary" size="sm" onClick={reportRead.retry}>
                {formatMessage({ id: "app.common.retry" })}
              </Button>
            }
          >
            {t("rd.sh.reportUnread")}
          </Alert>
        ) : null}
        {awaitingReturn ? (
          <Alert variant="info" title={t("rd.sh.awaitReturnT")} className="p-3">
            {t("rd.sh.awaitReturnB")}
          </Alert>
        ) : null}
        {plain || awaitingReturn ? null : (
          <div
            className="flex h-8 overflow-hidden rounded-[var(--radius-md)] border border-stroke-soft-200 text-xs font-bold"
            role="img"
            aria-label={t("rd.sh.bar", { rel, back })}
            data-component="ServiceSplitBar"
          >
            {split.release > 0n ? (
              <span
                className="grid min-w-0 place-items-center truncate bg-bg-weak-50 px-1 text-text-strong-950"
                style={{ flex: Number(split.release) / total }}
              >
                {t("rd.sh.relShort", { rel })}
              </span>
            ) : null}
            {split.refund > 0n ? (
              <span
                className="grid min-w-0 place-items-center truncate bg-primary-alpha-10 px-1 text-primary-on-surface"
                style={{ flex: Number(split.refund) / total }}
              >
                {t("rd.sh.backShort", { back })}
              </span>
            ) : null}
          </div>
        )}
        {awaitingReturn ? null : (
          <FactList frame="inset">
            {delivered ? (
              <FactRow
                label={t("rd.sh.delivered")}
                value={detailed(deliveredValue, t("rd.sh.deliveredSub"))}
              />
            ) : null}
            <FactRow
              label={t("rd.sh.toSun")}
              value={detailed(
                t("rd.sh.toSunV", { rel, unit: w.unit(split.release) }),
                split.release === 0n
                  ? null
                  : view.profile === "access"
                    ? t("rd.sh.toSunC", { done })
                    : view.profile === "hubDay"
                      ? t("rd.sh.toSunS")
                      : view.profile === "minutes"
                        ? t("rd.sh.toSunL", { done })
                        : null
              )}
            />
            {plain ? null : (
              <FactRow
                label={t("rd.sh.toYou")}
                value={detailed(
                  t("rd.sh.toYouV", { back, unit: w.unit(split.refund) }),
                  split.refund > 0n
                    ? t("rd.sh.toYouSub")
                    : view.profile === "hubDay"
                      ? t("rd.sh.toYouNone")
                      : null
                )}
              />
            )}
          </FactList>
        )}
        {!awaitingReturn && proposed && proposed.ceiling > 0n ? (
          <FormField
            label={t("rd.sh.refundField")}
            htmlFor={refundId}
            hint={t("rd.sh.refundHint", { most: w.count(proposed.ceiling) })}
            error={
              refundValid
                ? undefined
                : t("rd.sh.refundInvalid", { most: w.count(proposed.ceiling) })
            }
          >
            <TextInput
              id={refundId}
              value={refundText ?? formatUnits(proposed.refund, proposed.decimals)}
              inputMode="decimal"
              disabled={isPending}
              aria-describedby={`${refundId}-helper-text`}
              onChange={(event) => {
                setRefundText(event.target.value);
                setReceivedFor(null);
              }}
            />
          </FormField>
        ) : null}
        {!awaitingReturn && !plain && delivered ? (
          <label
            htmlFor={checkboxId}
            className="flex min-h-11 cursor-pointer items-start gap-3 rounded-[var(--radius-lg)] bg-bg-weak-50 p-3 text-sm text-text-strong-950"
          >
            <input
              id={checkboxId}
              type="checkbox"
              checked={received}
              disabled={isPending}
              onChange={(event) => setReceivedFor(event.target.checked ? figures : null)}
              className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--color-primary-on-surface)]"
            />
            <span>{check}</span>
          </label>
        ) : null}
        {plain || awaitingReturn ? null : (
          <Alert variant="info" title={t("rd.sh.finalT")} className="p-3">
            {t("rd.sh.finalB")}
          </Alert>
        )}
        <p className="text-xs text-text-sub-600">
          {t(confirms ? "rd.sh.visitNote" : "rd.sh.footSplit")}
        </p>
      </div>
    </DialogShell>
  );
}
