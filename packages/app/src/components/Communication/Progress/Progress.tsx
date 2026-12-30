import { cn } from "@green-goods/shared/utils/styles/cn";
import { RiCheckFill, RiTimeLine } from "@remixicon/react";
import { useIntl } from "react-intl";
import { pwaStatusStyles } from "@/components/Pwa/statusStyles";

interface FormProgressProps {
  currentStep: number;
  className?: string;
  /** Each step's name, shown under its marker. */
  steps: string[];
  /**
   * Set when the current step waits on someone else, as a booking waits on its issuer: localized
   * words a screen reader hears after the step's name. Its marker shows a clock on the neutral
   * fill instead of the green number, so a green marker always means the step is the reader's.
   */
  waiting?: string;
}

/**
 * A flow's steps in its top bar: a numbered marker per step with the step's name
 * under it, joined by lines that fill as steps complete. Submit Work, proof and
 * compose share it, so every flow names its steps (D6).
 *
 * Compact columns keep the names centred while leaving the back button its own
 * tap area (DL-132). Connectors span the marker gaps.
 */
export const FormProgress = ({ currentStep, steps, waiting, className }: FormProgressProps) => {
  const { formatMessage } = useIntl();
  return (
    <ol
      aria-label={formatMessage({ id: "app.form.progress.label" })}
      className={cn(
        "grid w-full auto-cols-[minmax(0,3rem)] grid-flow-col justify-center",
        className
      )}
    >
      {steps.map((step, index) => {
        const isCurrentStep = currentStep === index + 1;
        const isCompletedStep = currentStep > index + 1;
        const isWaitingStep = isCurrentStep && Boolean(waiting);
        return (
          <li
            key={step}
            aria-current={isCurrentStep ? "step" : undefined}
            className="flex flex-col items-center"
          >
            {/* The marker's row is as tall as the top bar's back button, so the
                marker and its line centre on the button and the name hangs
                below. The 4px left under the marker is its gap to the name. */}
            <span className="relative grid h-8 w-full place-items-center">
              {index > 0 ? (
                // From 4px past the previous marker to 4px before this one.
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute top-1/2 left-[calc(-50%_+_1rem)] right-[calc(50%_+_1rem)] h-px",
                    isCompletedStep || isCurrentStep
                      ? pwaStatusStyles.success.progress
                      : pwaStatusStyles.neutral.progress
                  )}
                />
              ) : null}
              <span
                className={cn(
                  "relative grid h-6 w-6 place-items-center rounded-full border border-stroke-soft-200 text-xs font-medium transition-[color,border-color,background-color] duration-[var(--spring-effects-fast-duration)] ease-[var(--spring-effects-fast-easing)]",
                  // A finished step steps back: a light marker and a tick, so the
                  // one filled marker is the step you are on.
                  isCompletedStep && cn(pwaStatusStyles.success.surface, "border-0"),
                  isCurrentStep &&
                    cn(
                      isWaitingStep ? pwaStatusStyles.neutral.badge : pwaStatusStyles.primary.badge,
                      "border-0 font-semibold"
                    )
                )}
              >
                {isCompletedStep ? (
                  <RiCheckFill
                    aria-hidden="true"
                    className={cn("w-3 h-3", pwaStatusStyles.success.text)}
                  />
                ) : isWaitingStep ? (
                  <RiTimeLine aria-hidden="true" className="h-3 w-3" />
                ) : (
                  <span
                    aria-hidden="true"
                    className={cn(!isCurrentStep && pwaStatusStyles.neutral.foreground)}
                  >
                    {index + 1}
                  </span>
                )}
              </span>
            </span>
            <span
              className={cn(
                "max-w-full text-center text-[11px] leading-[12px]",
                isCurrentStep
                  ? "font-semibold text-text-strong-950"
                  : "font-medium text-text-sub-600"
              )}
            >
              {step}
              {/* The tick is hidden from a screen reader, so a done step says so here. */}
              {isCompletedStep ? (
                <span className="sr-only">, {formatMessage({ id: "app.form.progress.done" })}</span>
              ) : null}
              {isWaitingStep ? <span className="sr-only">, {waiting}</span> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
};
