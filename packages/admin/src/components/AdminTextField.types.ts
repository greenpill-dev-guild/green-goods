import type * as React from "react";
import type { ComponentType } from "react";

/** Props of the M3 field family in `AdminTextField.tsx`, kept apart from its anatomy. */

export type AdminTextFieldControl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

interface AdminTextFieldCommonProps {
  label: string;
  value?: string;
  defaultValue?: string;
  error?: string;
  /**
   * The hint on the message line. Usually text; a node when the hint holds
   * more than a string, such as a live status that names an address.
   */
  helperText?: React.ReactNode;
  required?: boolean;
  disabled?: boolean;
  leadingIcon?: ComponentType<{ className?: string }>;
  trailingIcon?: ComponentType<{ className?: string }>;
  name?: string;
  id?: string;
  placeholder?: string;
  className?: string;
  /**
   * A button that acts on what the field holds (Add, Remove, Use Max), in the
   * control's own row and centred on it at every field height, with the
   * message line running under both. A button laid beside the whole field
   * instead lines up with the label, the control and the reserved message line
   * together, and lands low.
   */
  action?: React.ReactNode;
  /**
   * Reserve one 16px message line even when optional and without a hint or
   * counter, for a validated field that can show an error (DL-216). Fields
   * with `helperText`, `showCount` + `maxLength`, `required`, or `error`
   * reserve the line automatically.
   */
  reserveMessage?: boolean;
  /**
   * Count the text toward the control's own `maxLength`, shown as M3's
   * "324 / 420" at the end of the supporting row. Without a `maxLength` there
   * is nothing to count toward, and no counter shows. Past the limit the field
   * shows an error saying how to bring the text back under it.
   */
  showCount?: boolean;
  /**
   * With `showCount`, count UTF-8 bytes rather than characters, for text a
   * contract measures in bytes: an accented letter counts as two. The text is
   * counted trimmed, as it is sent. `maxLength` still stops the characters at
   * that number, which never cuts text that fits the bytes, but typing can now
   * pass the limit, so the error says why.
   */
  countBytes?: boolean;
}

export interface AdminTextFieldProps extends AdminTextFieldCommonProps {
  onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onBlur?: (e: React.FocusEvent<HTMLInputElement>) => void;
  type?: string;
  inputProps?: React.ComponentPropsWithoutRef<"input">;
}

/** A text area is many lines tall, so it takes no inline action. */
export interface AdminTextAreaProps extends Omit<AdminTextFieldCommonProps, "action"> {
  onChange?: (e: React.ChangeEvent<HTMLTextAreaElement>) => void;
  onBlur?: (e: React.FocusEvent<HTMLTextAreaElement>) => void;
  /** Visible text rows before scrolling; the field is vertically resizable. */
  rows?: number;
  textareaProps?: React.ComponentPropsWithoutRef<"textarea"> & {
    [key: `data-${string}`]: string | undefined;
  };
}

/** Shared's `NativeSelect` draws the chevron, so a select takes no trailing icon. */
export interface AdminSelectProps
  extends Omit<AdminTextFieldCommonProps, "showCount" | "countBytes" | "trailingIcon"> {
  onChange?: (e: React.ChangeEvent<HTMLSelectElement>) => void;
  onBlur?: (e: React.FocusEvent<HTMLSelectElement>) => void;
  /** The `<option>` elements. An empty-value option acts as the placeholder row. */
  children: React.ReactNode;
  selectProps?: React.ComponentPropsWithoutRef<"select"> & {
    [key: `data-${string}`]: string | undefined;
  };
}

// Internal shape the base renders from. The public wrappers narrow the
// handler/ref types back to their concrete control element.
export interface AdminTextFieldBaseProps extends AdminTextFieldCommonProps {
  multiline?: boolean;
  select?: boolean;
  rows?: number;
  type?: string;
  onChange?: (e: React.ChangeEvent<AdminTextFieldControl>) => void;
  onBlur?: (e: React.FocusEvent<AdminTextFieldControl>) => void;
  controlProps?: Record<string, unknown>;
}
