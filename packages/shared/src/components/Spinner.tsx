import React from "react";
import { cn } from "../utils/styles/cn";

export interface SpinnerProps {
  size?: "sm" | "md" | "lg";
  className?: string;
  /** Screen reader label, already in the reader's language. The spinner has no copy of its own. */
  label: string;
}

const sizeClasses = {
  sm: "h-5 w-5 border-2",
  md: "h-8 w-8 border-3",
  lg: "h-10 w-10 border-3",
};

/**
 * Simple spinner component for loading states
 *
 * @example
 * <Spinner size="md" label="Loading..." />
 */
export const Spinner: React.FC<SpinnerProps> = ({ size = "md", className, label }) => {
  return (
    <>
      <div
        className={cn(
          "animate-spin rounded-full border-success-light border-t-primary-on-surface",
          sizeClasses[size],
          className
        )}
        role="status"
        aria-label={label}
      />
      <span className="sr-only">{label}</span>
    </>
  );
};
