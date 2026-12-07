import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import { FileUploadField } from "@green-goods/shared/components/FileUploadField";
import { Switch } from "@green-goods/shared/components/Form/ControlPrimitives";
import {
  isVisitDay,
  type VoucherVisitReportEntry,
} from "@green-goods/shared/modules/commitment-pooling/pool-console";
import { useIntl } from "react-intl";
import { AdminFieldGroup } from "@/components/AdminFieldGroup";
import { AdminTextArea, AdminTextField } from "@/components/AdminTextField";

/** What the steward has typed into Report Visit, before it is a report. */
export interface VisitReportDraft {
  visitedOn: string;
  checkedIn: boolean;
  usableHours: string;
  note: string;
  photos: File[];
}

/** Today in the steward's own zone, as a visit's day is entered: `YYYY-MM-DD`. */
function today(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** A fresh draft: today, checked in, and the whole of the visit's hours. */
export function emptyVisitReportDraft(hours: number): VisitReportDraft {
  return { visitedOn: today(), checkedIn: true, usableHours: String(hours), note: "", photos: [] };
}

/** The draft as a report, or null while the day or the hours can't be one. */
export function visitReportEntry(
  draft: VisitReportDraft,
  hours: number
): VoucherVisitReportEntry | null {
  const usable = Number(draft.usableHours.trim());
  if (!isVisitDay(draft.visitedOn) || draft.visitedOn > today()) return null;
  if (!/^\d+(\.\d+)?$/.test(draft.usableHours.trim()) || usable > hours) return null;
  return {
    visitedOn: draft.visitedOn,
    checkedIn: draft.checkedIn,
    usableHours: usable,
    photos: draft.photos,
    ...(draft.note.trim() ? { note: draft.note.trim() } : {}),
  };
}

export interface VoucherVisitReportFieldsProps {
  draft: VisitReportDraft;
  onChange: (draft: VisitReportDraft) => void;
  /** The visit's hours: the most the day can count. */
  hours: number;
  /** The holder's name, for the attendance line. */
  name: string;
}

/**
 * What the steward records about a hub day (PRD-1668): the day it happened, since hub days are
 * undated passes; whether the member checked in; the usable hours of the day's hours; photos;
 * and a note. The report is evidence on the promise and moves no vouchers.
 */
export function VoucherVisitReportFields({
  draft,
  onChange,
  hours,
  name,
}: VoucherVisitReportFieldsProps) {
  const { formatMessage } = useIntl();
  const set = (change: Partial<VisitReportDraft>) => onChange({ ...draft, ...change });
  const usable = Number(draft.usableHours.trim());
  const hoursValid = /^\d+(\.\d+)?$/.test(draft.usableHours.trim()) && usable <= hours;
  const dayValid = isVisitDay(draft.visitedOn) && draft.visitedOn <= today();
  return (
    <div className="space-y-4">
      <AdminTextField
        label={formatMessage({
          id: "hub.garden.pool.voucher.report.day",
          defaultMessage: "Day of the visit",
        })}
        type="date"
        value={draft.visitedOn}
        inputProps={{ max: today() }}
        required
        onChange={(event) => set({ visitedOn: event.target.value })}
        error={
          dayValid
            ? undefined
            : formatMessage({
                id: "hub.garden.pool.voucher.report.dayInvalid",
                defaultMessage: "A day up to today",
              })
        }
      />
      <FactList frame="inset">
        <FactRow
          labelId="voucher-report-checked-in"
          label={formatMessage({
            id: "hub.garden.pool.voucher.fact.attendance",
            defaultMessage: "Attendance",
          })}
          description={
            draft.checkedIn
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
          action={
            <Switch
              surface="admin"
              checked={draft.checkedIn}
              onCheckedChange={(checked) => set({ checkedIn: checked === true })}
              aria-labelledby="voucher-report-checked-in"
            />
          }
        />
      </FactList>
      <AdminTextField
        label={formatMessage({
          id: "hub.garden.pool.voucher.report.usableHours",
          defaultMessage: "Usable hours",
        })}
        value={draft.usableHours}
        required
        inputProps={{ inputMode: "decimal", autoComplete: "off" }}
        onChange={(event) => set({ usableHours: event.target.value })}
        helperText={formatMessage(
          {
            id: "hub.garden.pool.voucher.report.ofHours",
            defaultMessage: "Of the day’s {hours} hours",
          },
          { hours }
        )}
        error={
          hoursValid
            ? undefined
            : formatMessage(
                {
                  id: "hub.garden.pool.voucher.report.hoursInvalid",
                  defaultMessage: "From 0 to {hours} hours",
                },
                { hours }
              )
        }
      />
      <AdminFieldGroup
        as="div"
        label={formatMessage({
          id: "hub.garden.pool.voucher.report.photos",
          defaultMessage: "Photos",
        })}
      >
        <FileUploadField
          surface="admin"
          id="voucher-report-photos"
          currentFiles={draft.photos}
          onFilesChange={(photos: File[]) => set({ photos })}
          onRemoveFile={(index: number) =>
            set({ photos: draft.photos.filter((_, i) => i !== index) })
          }
          accept="image/*"
          multiple
          showPreview
          compress
        />
      </AdminFieldGroup>
      <AdminTextArea
        label={formatMessage({
          id: "hub.garden.pool.voucher.report.note",
          defaultMessage: "Note (optional)",
        })}
        value={draft.note}
        onChange={(event) => set({ note: event.target.value })}
      />
    </div>
  );
}
