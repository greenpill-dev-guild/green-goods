import { forwardRef, type InputHTMLAttributes } from "react";
import { cn } from "../../utils/styles/cn";

export interface FormCheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  label: string;
  description?: string;
  error?: string;
}

/**
 * Shared form checkbox component with label, description, and error support.
 * Uses Green Goods design tokens for consistent theming across client and admin.
 *
 * @example
 * <FormCheckbox
 *   label="Accept terms"
 *   description="I agree to the terms and conditions"
 *   error={errors.terms?.message}
 *   {...register("terms")}
 * />
 */
export const FormCheckbox = forwardRef<HTMLInputElement, FormCheckboxProps>(
  ({ label, description, error, className, ...props }, ref) => (
    <div className={cn("flex flex-col gap-1", className)}>
      <label
        className={cn(
          "flex cursor-pointer items-start gap-3 rounded-lg border px-4 py-3 transition-all",
          props.checked
            ? "border-success-base bg-success-lighter"
            : "border-stroke-soft-200 bg-bg-white-0 hover:border-stroke-sub-300 hover:bg-bg-weak-50"
        )}
      >
        <input
          type="checkbox"
          ref={ref}
          className={cn(
            "mt-0.5 h-4 w-4 rounded border-stroke-sub-300",
            "text-success-base focus:ring-2 focus:ring-success-light focus:ring-offset-0",
            "disabled:opacity-50 disabled:cursor-not-allowed"
          )}
          {...props}
        />
        <div className="flex flex-col gap-0.5">
          <span
            className={cn(
              "text-sm font-medium",
              props.checked ? "text-success-dark" : "text-text-strong-950"
            )}
          >
            {label}
          </span>
          {description && <span className="text-xs text-text-sub-600">{description}</span>}
        </div>
      </label>
      {error && <p className="text-xs text-error-base">{error}</p>}
    </div>
  )
);

FormCheckbox.displayName = "FormCheckbox";
