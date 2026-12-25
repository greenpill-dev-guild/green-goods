import { TextInput } from "@green-goods/shared/components/Form/ControlPrimitives";
import { cn } from "@green-goods/shared/utils/styles/cn";
import * as React from "react";
import { useId } from "react";

export interface AdminInlineFieldProps {
  /** Visible field label, rendered above the input (the shared field title). */
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Fired on Enter while the input is focused. */
  onSubmit?: () => void;
  placeholder?: string;
  error?: string;
  hint?: string;
  disabled?: boolean;
  required?: boolean;
  /** Reserve one 16px message line even when optional and without a hint (DL-216). */
  reserveMessage?: boolean;
  id?: string;
  name?: string;
  type?: string;
  inputMode?: React.ComponentPropsWithoutRef<"input">["inputMode"];
  /** The trailing submit control — typically a shared `<Button size="sm">` (32dp). */
  action: React.ReactNode;
  className?: string;
  inputProps?: React.ComponentPropsWithoutRef<"input">;
}

/**
 * AdminInlineField — compact single-value entry paired with an inline action.
 *
 * A 32dp field (DL-011 compact metric) for "enter one short value and submit"
 * rows (register a hypercert / action id, add a strategy address). It takes
 * the {@link AdminTextField} anatomy on a smaller box: the label above, then
 * Shared's `TextInput` on the admin surface (DL-116), held to the same 32dp
 * axis as its paired `Button size="sm"`, reading as one group, then the
 * message line.
 *
 * Label and supporting text are the family's: the shared field title and
 * message line (`gg-field-label`, `gg-field-message`), the same error color
 * (`--m3-error`) and `role="alert"`, so an inline field's error never looks
 * like a different design system. The message line reserves the Hub's
 * message lines, so a validation message never nudges the button row.
 */
export function AdminInlineField({
  label,
  value,
  onChange,
  onSubmit,
  placeholder,
  error,
  hint,
  disabled,
  required,
  reserveMessage = false,
  id: idProp,
  name,
  type = "text",
  inputMode,
  action,
  className,
  inputProps,
}: AdminInlineFieldProps) {
  const autoId = useId();
  const inputId = idProp ?? autoId;
  const hasError = Boolean(error);
  const supportingText = error ?? hint;
  const showMessageLine = Boolean(supportingText || required || reserveMessage);

  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <label
        htmlFor={inputId}
        className={cn(
          "gg-field-label",
          hasError && "[color:rgb(var(--m3-error))]",
          disabled && "[color:rgb(var(--m3-on-surface)/0.38)]"
        )}
      >
        {label}
        {/* Visual-only marker — aria-required announces the state. */}
        {required ? <span aria-hidden="true">{"\u00a0*"}</span> : null}
      </label>
      <div className="flex items-center gap-2" data-component="AdminInlineField">
        <TextInput
          {...inputProps}
          surface="admin"
          id={inputId}
          name={name}
          type={type}
          inputMode={inputMode}
          value={value}
          disabled={disabled}
          required={required}
          placeholder={placeholder}
          aria-invalid={hasError}
          aria-required={required}
          aria-describedby={supportingText ? `${inputId}-helper-text` : undefined}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && onSubmit && !disabled) {
              e.preventDefault();
              onSubmit();
            }
            inputProps?.onKeyDown?.(e);
          }}
          // The shared field held to the 32px button's axis, so the row aligns
          // (DL-011 compact metric); the control draws its outline, focus ring
          // and error itself.
          className="h-8 min-h-8 min-w-0 flex-1"
        />
        {action}
      </div>
      {/* The family's message line: reserved only when hint or validation exists (DL-216). */}
      {showMessageLine ? (
        <p
          id={`${inputId}-helper-text`}
          role={hasError ? "alert" : undefined}
          className={cn(
            "gg-field-help gg-field-message",
            hasError ? "[color:rgb(var(--m3-error))]" : "[color:rgb(var(--m3-on-surface-variant))]",
            disabled && "[color:rgb(var(--m3-on-surface)/0.38)]"
          )}
        >
          {supportingText}
        </p>
      ) : null}
    </div>
  );
}

AdminInlineField.displayName = "AdminInlineField";
