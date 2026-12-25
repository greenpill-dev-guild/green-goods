import * as Popover from "@radix-ui/react-popover";
import { RiArrowLeftSLine, RiArrowRightSLine, RiCalendarLine } from "@remixicon/react";
import { forwardRef, type ReactNode, useCallback, useId, useMemo, useState } from "react";
import { type DateAfter, type DateBefore, DayPicker } from "react-day-picker";
import { cn } from "../../utils/styles/cn";

export interface DatePickerProps {
  /**
   * The selected day as Unix seconds. The picker shows the local calendar day of
   * this instant, so pass local midnight of the day to show.
   */
  value?: number | null;
  /** Receives local midnight of the picked day as Unix seconds, or null. */
  onChange?: (timestamp: number | null) => void;
  /** Placeholder text when no date is selected */
  placeholder?: string;
  /** Label for the input */
  label?: ReactNode;
  /** Helper text displayed below the input */
  helperText?: string;
  /** Error message to display */
  error?: string;
  /** Minimum selectable date as Unix timestamp (seconds) */
  minDate?: number | null;
  /** Maximum selectable date as Unix timestamp (seconds) */
  maxDate?: number | null;
  /** Whether the input is disabled */
  disabled?: boolean;
  /** Whether the field is required */
  required?: boolean;
  /**
   * On `surface="admin"`, reserve one 16px message line even when optional and
   * without a hint (DL-216). Ignored on `default` (installed app keeps two lines).
   */
  reserveMessage?: boolean;
  /** ID for the input element */
  id?: string;
  /** Additional class name for the trigger button */
  className?: string;
  /** Custom date formatter function */
  formatDate?: (date: Date) => string;
  /**
   * `default` is the 16px app field; `admin` rides the Hub field tier
   * (8px corner, 44px on touch widths and 40px from 640px; DL-030, DL-031).
   */
  surface?: "default" | "admin";
}

/**
 * Default date formatter - matches the format used in MetadataEditor
 */
function defaultFormatDate(date: Date): string {
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/**
 * Convert Unix timestamp (seconds) to Date object
 */
function timestampToDate(timestamp: number | null | undefined): Date | undefined {
  if (!timestamp || timestamp <= 0) return undefined;
  return new Date(timestamp * 1000);
}

/**
 * Convert Date object to Unix timestamp (seconds)
 */
function dateToTimestamp(date: Date | undefined): number | null {
  if (!date) return null;
  return Math.floor(date.getTime() / 1000);
}

/**
 * A date picker component using react-day-picker with Radix UI Popover.
 *
 * The trigger is a shared control (`gg-control gg-control-trigger`, like the
 * Select trigger), so it takes the surface's field corner and height and lines
 * up with the fields beside it; the label rides `gg-field-label` (DL-031).
 *
 * The picker works in local calendar days. A caller that persists a day as UTC
 * midnight has to cross that boundary on the way in and out, or the day shifts
 * for anyone away from UTC (`utils/calendar-date`).
 *
 * @example
 * <DatePicker
 *   label="Start Date"
 *   value={utcDayToPickerValue(draft.workTimeframeStart)}
 *   onChange={(picked) => onUpdate({ workTimeframeStart: pickerValueToUtcDay(picked) ?? 0 })}
 *   placeholder="Select start date"
 *   required
 * />
 */
export const DatePicker = forwardRef<HTMLButtonElement, DatePickerProps>(
  (
    {
      value,
      onChange,
      placeholder = "Select date",
      label,
      helperText,
      error,
      minDate,
      maxDate,
      disabled = false,
      required = false,
      reserveMessage = false,
      id,
      className,
      formatDate = defaultFormatDate,
      surface = "default",
    },
    ref
  ) => {
    const [open, setOpen] = useState(false);
    // The calendar popover is a dialog: the field's label names it, or the placeholder.
    const labelId = `${useId()}-label`;

    const selectedDate = useMemo(() => timestampToDate(value), [value]);
    const minDateObj = useMemo(() => timestampToDate(minDate), [minDate]);
    const maxDateObj = useMemo(() => timestampToDate(maxDate), [maxDate]);

    const handleSelect = useCallback(
      (date: Date | undefined) => {
        onChange?.(dateToTimestamp(date));
        setOpen(false);
      },
      [onChange]
    );

    const displayValue = selectedDate ? formatDate(selectedDate) : null;

    // Determine which dates should be disabled
    const disabledDays = useMemo(() => {
      const disabled: (DateBefore | DateAfter)[] = [];
      if (minDateObj) {
        disabled.push({ before: minDateObj });
      }
      if (maxDateObj) {
        disabled.push({ after: maxDateObj });
      }
      return disabled.length > 0 ? disabled : undefined;
    }, [minDateObj, maxDateObj]);

    return (
      <div className="flex flex-col gap-1" data-component="DatePicker">
        {label && (
          <label id={labelId} className="gg-field-label" htmlFor={id}>
            {label}
            {required && (
              <>
                <span className="ml-0.5 text-error-base" aria-hidden="true">
                  *
                </span>
                <span className="sr-only">Required</span>
              </>
            )}
          </label>
        )}

        {/*
          Always modal, deliberately. Every consumer renders inside an AdminDialog
          flow, and a non-modal popover portalled to document.body inherits that
          dialog's `pointer-events: none`, which is what made these calendars
          unclickable. A `modal` prop defaulting to false would put that bug one
          forgotten prop away; defaulting to true would just be dead config.
          Revisit if a standalone consumer appears — focus trap and scroll lock
          are heavier than a plain form field needs.
        */}
        <Popover.Root open={open} onOpenChange={setOpen} modal>
          <Popover.Trigger asChild>
            <button
              ref={ref}
              id={id}
              type="button"
              disabled={disabled}
              aria-haspopup="dialog"
              aria-expanded={open}
              aria-describedby={helperText || error ? `${id}-helper-text` : undefined}
              data-component="DatePickerTrigger"
              data-surface={surface}
              data-invalid={error ? "true" : undefined}
              data-placeholder={displayValue ? undefined : ""}
              className={cn("gg-control gg-control-trigger", className)}
            >
              <span>{displayValue || placeholder}</span>
              <RiCalendarLine
                className="h-4 w-4 flex-shrink-0 text-text-sub-600"
                aria-hidden="true"
              />
            </button>
          </Popover.Trigger>

          <Popover.Portal>
            <Popover.Content
              aria-labelledby={label ? labelId : undefined}
              aria-label={label ? undefined : placeholder}
              data-component="DatePickerPopover"
              align="start"
              sideOffset={4}
              // Inline, not a `z-*` utility: the popover portals to document.body and
              // has to clear a host dialog surface at `z-modal`, and the named z-index
              // scale has no step between `z-modal` and `z-toast`.
              style={{ zIndex: "calc(var(--z-modal) + 1)" }}
              className={cn(
                "rounded-xl border border-stroke-soft-200 bg-bg-white-0 p-3 shadow-lg",
                "data-[state=open]:animate-in data-[state=closed]:animate-out",
                "data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
                "data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95",
                "data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2"
              )}
            >
              <DayPicker
                mode="single"
                selected={selectedDate}
                onSelect={handleSelect}
                disabled={disabledDays}
                defaultMonth={selectedDate}
                showOutsideDays
                classNames={{
                  root: "w-fit",
                  months: "flex flex-col",
                  month: "space-y-3",
                  // Not a positioned box: the nav is laid across this same row
                  // and comes first in the DOM, so a positioned caption would
                  // paint over the arrows and take the pointer on their inner
                  // half.
                  month_caption: "flex justify-center items-center h-9",
                  caption_label: "text-sm font-semibold text-text-strong-950",
                  nav: "flex items-center gap-1 absolute inset-x-0 justify-between",
                  button_previous: cn(
                    "h-7 w-7 flex items-center justify-center rounded-lg",
                    "text-text-sub-600 hover:bg-bg-soft-200 hover:text-text-strong-950",
                    "transition focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-on-surface"
                  ),
                  button_next: cn(
                    "h-7 w-7 flex items-center justify-center rounded-lg",
                    "text-text-sub-600 hover:bg-bg-soft-200 hover:text-text-strong-950",
                    "transition focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-on-surface"
                  ),
                  month_grid: "w-full border-collapse",
                  weekdays: "flex",
                  weekday:
                    "w-9 h-9 flex items-center justify-center text-xs font-medium text-text-sub-600",
                  week: "flex mt-1",
                  day: cn(
                    "w-9 h-9 flex items-center justify-center text-sm rounded-lg",
                    "transition focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-on-surface"
                  ),
                  day_button: cn(
                    "w-full h-full flex items-center justify-center rounded-lg",
                    "hover:bg-bg-soft-200 [[data-selected]_&]:hover:bg-transparent transition cursor-pointer",
                    "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-on-surface focus-visible:ring-offset-2 focus-visible:ring-offset-bg-white-0"
                  ),
                  selected: cn(
                    "bg-primary-action text-primary-action-foreground font-semibold",
                    "hover:bg-primary-action-hover"
                  ),
                  today: "font-bold [&:not([data-selected])]:text-primary-on-surface",
                  outside: "text-text-disabled opacity-50",
                  disabled: "text-text-disabled opacity-30 cursor-not-allowed hover:bg-transparent",
                  hidden: "invisible",
                }}
                components={{
                  Chevron: ({ orientation }) =>
                    orientation === "left" ? (
                      <RiArrowLeftSLine className="h-4 w-4" />
                    ) : (
                      <RiArrowRightSLine className="h-4 w-4" />
                    ),
                }}
              />
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>

        {/* The shared message line. Installed app (`default`) always reserves two lines
            (DL-105); Hub (`admin`) reserves one 16px line only when hint or validation
            exists (DL-216). */}
        {surface !== "admin" || Boolean(error || helperText || required || reserveMessage) ? (
          <p
            id={`${id}-helper-text`}
            className="gg-field-help gg-field-message"
            data-invalid={error ? "true" : undefined}
          >
            {error || helperText}
          </p>
        ) : null}
      </div>
    );
  }
);

DatePicker.displayName = "DatePicker";
