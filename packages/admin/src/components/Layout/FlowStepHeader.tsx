import type { ReactNode } from "react";

export interface FlowStepHeaderProps {
  /** Step title — rendered as the flow body's h2 at 16px/600 (`type-title-md`). */
  title: ReactNode;
  /**
   * Accepted for existing callers and not rendered: step descriptions live in
   * the desktop step list (`ActionFlowStepper`), not above the fields (DL-219).
   */
  description?: ReactNode;
}

/**
 * FlowStepHeader — the pinned 16px/600 step title above an action-flow step's
 * scrolling fields (Seed Promises, Submit Work, Create Assessment, Create
 * Hypercert; DL-219, superseding DL-063). Renders the step title only; step
 * descriptions stay in the step list.
 */
export function FlowStepHeader({ title }: FlowStepHeaderProps) {
  return (
    <div data-component="FlowStepHeader">
      <h2 className="type-title-md font-semibold text-text-strong">{title}</h2>
    </div>
  );
}

FlowStepHeader.displayName = "FlowStepHeader";
