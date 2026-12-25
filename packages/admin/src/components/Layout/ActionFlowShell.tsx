// Paradigm: Command Surface — solid surfaces only (no glass), pinned chrome,
// scroll body only. The single chrome for admin action flows.
import { SheetBody } from "@green-goods/shared/components/Canvas/SheetBody";
import { SheetFooter } from "@green-goods/shared/components/Canvas/SheetFooter";
import { IconButton } from "@green-goods/shared/components/IconButton";
import { cn } from "@green-goods/shared/utils/styles/cn";
import { RiArrowLeftLine } from "@remixicon/react";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { type ActionFlowStep, ActionFlowStepper } from "./ActionFlowStepper";
import { FlowStepHeader } from "./FlowStepHeader";

export interface ActionFlowShellProps {
  /** Sticky title (e.g. "Submit work"). */
  title: string;
  /**
   * Caps context line above the title (e.g. garden name). The focused dialog/
   * route is detached from the AppBar GardenChip, so naming its scope here is
   * allowed (Frontend Rule 17 — chrome is absent in this surface).
   */
  context?: ReactNode;
  /**
   * Multi-step model. When provided, the shell renders a compact horizontal
   * stepper in the header on mobile and a labelled vertical step-rail on desktop
   * (lg+). Omit for single-screen flows.
   */
  steps?: ActionFlowStep[];
  /** 1-indexed current step (1..steps.length). */
  currentStep?: number;
  /**
   * Pinned step title rendered above the scrolling fields at 16px/600 via
   * `FlowStepHeader` (DL-219), so the step list, step title, and footer stay
   * pinned while only the fields scroll.
   */
  stepTitle?: ReactNode;
  /** Move focus to the top of the body when navigating between steps. */
  focusBodyOnStepChange?: boolean;
  /**
   * Where the flow writes, for a flow with steps (PRD-1022 D11): at the foot of
   * the desktop step rail, and as one line under the stepper on narrow screens.
   * A flow without steps names its target at the top of its body instead.
   */
  target?: (placement: "rail" | "line") => ReactNode;
  /** Jump back to an already-completed step (1-indexed). */
  onStepClick?: (step: number) => void;
  /** The run finished: the stepper checks every step and marks none current. */
  complete?: boolean;
  /**
   * In-flow back (e.g. configure → qualify). When provided, a back-arrow renders
   * in the header. Omit it on the first phase so the only way out is the dialog
   * close / route back link the caller owns.
   */
  onBack?: () => void;
  /** Accessible label + tooltip for the back-arrow. Required when `onBack` is set. */
  backLabel?: string;
  /** Disables the back-arrow while protected work is in flight (media prep / tx). */
  backDisabled?: boolean;
  /**
   * "dialog" reserves header right padding for AdminDialog's own close button.
   * "page" assumes the route owns exit via its back link, so no reservation.
   */
  layout?: "dialog" | "page";
  /** Pinned footer (progress slot + actions). Omitted phases (e.g. qualify) pass none. */
  footer?: ReactNode;
  /** Scrollable body content. Rendered inside a centered reading column. */
  children: ReactNode;
  /** Override the reading-column max width (default `max-w-3xl`). */
  contentClassName?: string;
  /** Live status label for the body region (`aria-live`). */
  "aria-label"?: string;
}

/**
 * ActionFlowShell — the shared chrome for admin action flows (Submit Work,
 * Create Assessment, Create Hypercert). Renders a pinned header (back-arrow +
 * context + title), a body row (an optional desktop step-rail + a single
 * scrolling `SheetBody`), and an optional pinned footer (`SheetFooter`). Fills
 * its parent's height, so the footer pins whenever the parent is height-bounded —
 * true for the `AdminDialog` (`variant="flow"`) that hosts these flows.
 *
 * The stepper is owned here (not passed in) so the shell can render it both ways:
 * a compact horizontal row in the header on mobile, and a labelled vertical rail
 * on desktop that uses the width to show every step. Surfaces are solid; depth
 * comes from the hairline header border + rail divider + the `SheetFooter` raised
 * treatment, never glass — per the admin Controlled Chrome boundary.
 */
export function ActionFlowShell({
  title,
  context,
  steps,
  currentStep = 1,
  stepTitle,
  focusBodyOnStepChange = false,
  target,
  onStepClick,
  complete = false,
  onBack,
  backLabel,
  backDisabled = false,
  layout = "dialog",
  footer,
  children,
  contentClassName,
  "aria-label": ariaLabel,
}: ActionFlowShellProps) {
  const hasSteps = Boolean(steps && steps.length > 0);
  const bodyRef = useRef<HTMLDivElement>(null);
  const wasComplete = useRef(false);
  const previousStep = useRef(currentStep);
  useLayoutEffect(() => {
    if (
      (focusBodyOnStepChange && currentStep !== previousStep.current) ||
      (complete && !wasComplete.current)
    ) {
      const scrollBody = bodyRef.current?.parentElement;
      if (scrollBody) scrollBody.scrollTop = 0;
      bodyRef.current?.focus({ preventScroll: true });
    }
    wasComplete.current = complete;
    previousStep.current = currentStep;
  }, [complete, currentStep, focusBodyOnStepChange]);

  return (
    <div
      data-component="ActionFlowShell"
      data-layout={layout}
      // `h-full` + `flex-1` fill the height-bounded AdminDialog body (centered
      // card on desktop, full-width bottom-sheet on mobile) so the footer pins.
      className="flex h-full min-h-0 flex-1 flex-col bg-[rgb(var(--m3-surface))]"
    >
      <header
        data-region="action-flow-header"
        className={cn(
          "flex shrink-0 items-start gap-3 px-4 py-3 sm:px-6",
          "border-b border-stroke-soft",
          // Reserve room for the AdminDialog close button (top-right).
          layout === "dialog" && "pr-14"
        )}
      >
        {onBack ? (
          <IconButton
            size="lg"
            className="mt-0.5 flex-shrink-0"
            onClick={onBack}
            disabled={backDisabled}
            aria-label={backLabel ?? ""}
            title={backLabel ?? ""}
            icon={<RiArrowLeftLine />}
          />
        ) : null}

        <div className="min-w-0 flex-1">
          {context ? (
            <p
              data-region="action-flow-context"
              className="truncate type-label-sm text-text-soft"
              title={typeof context === "string" ? context : undefined}
            >
              {context}
            </p>
          ) : null}
          <h1 className="truncate type-title-lg font-semibold text-text-strong" title={title}>
            {title}
          </h1>
          {/* Mobile stepper — the desktop rail (below) takes over at lg. */}
          {hasSteps ? (
            <div className="mt-2.5 lg:hidden">
              <ActionFlowStepper
                steps={steps as ActionFlowStep[]}
                currentStep={currentStep}
                onStepClick={onStepClick}
                complete={complete}
                orientation="horizontal"
              />
              {target ? (
                <div data-region="action-flow-target" className="mt-2">
                  {target("line")}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* Desktop step-rail — labelled vertical stepper, only when there's room. */}
        {hasSteps ? (
          <aside
            data-region="action-flow-rail"
            className="hidden w-56 shrink-0 flex-col overflow-y-auto border-r border-stroke-soft px-5 py-6 lg:flex"
          >
            <ActionFlowStepper
              steps={steps as ActionFlowStep[]}
              currentStep={currentStep}
              onStepClick={onStepClick}
              complete={complete}
              orientation="vertical"
            />
            {target ? (
              <div
                data-region="action-flow-target"
                className="mt-auto border-t border-stroke-soft pt-4"
              >
                {target("rail")}
              </div>
            ) : null}
          </aside>
        ) : null}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {stepTitle ? (
            <div
              data-region="action-flow-step-header"
              className={cn(
                "mx-auto w-full shrink-0 px-4 pt-4 pb-2 sm:px-6",
                contentClassName ?? "max-w-3xl"
              )}
            >
              <FlowStepHeader title={stepTitle} />
            </div>
          ) : null}

          <SheetBody padded={false} className="min-w-0">
            <div
              ref={bodyRef}
              tabIndex={-1}
              data-region="action-flow-body"
              aria-label={ariaLabel}
              className={cn(
                "mx-auto w-full px-4 sm:px-6",
                stepTitle ? "pt-2 pb-4" : "py-4",
                contentClassName ?? "max-w-3xl"
              )}
            >
              {children}
            </div>
          </SheetBody>
        </div>
      </div>

      {footer ? (
        <SheetFooter style={{ paddingBottom: "calc(12px + env(safe-area-inset-bottom))" }}>
          {footer}
        </SheetFooter>
      ) : null}
    </div>
  );
}

ActionFlowShell.displayName = "ActionFlowShell";
