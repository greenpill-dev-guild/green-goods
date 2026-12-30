/**
 * @vitest-environment happy-dom
 */

import { describe, expect, it, vi } from "vitest";
import { ActionFlowShell } from "@/components/Layout/ActionFlowShell";
import { FlowStepHeader } from "@/components/Layout/FlowStepHeader";
import { fireEvent, render, screen, within } from "../test-utils";

describe("FlowStepHeader (DL-219)", () => {
  it("renders the step title only at 16px/600 and omits step descriptions", () => {
    render(<FlowStepHeader title="What" description="Cycle, direction, and promise details" />);

    const heading = screen.getByRole("heading", { level: 2, name: "What" });
    expect(heading).toHaveClass("type-title-md", "font-semibold");
    expect(screen.queryByText("Cycle, direction, and promise details")).toBeNull();
  });
});

describe("ActionFlowShell (DL-219)", () => {
  it("pins the 16px/600 step title outside the scrolling SheetBody while keeping descriptions in the step list", () => {
    const { container } = render(
      <ActionFlowShell
        title="Seed Promises"
        steps={[
          { id: "what", title: "What", description: "Cycle and promise details" },
          { id: "review", title: "Review", description: "Confirm before sending" },
        ]}
        currentStep={1}
        stepTitle="What"
        footer={<button type="button">Continue</button>}
      >
        <div data-testid="flow-fields">Fields</div>
      </ActionFlowShell>
    );

    const stepHeader = container.querySelector<HTMLElement>(
      '[data-region="action-flow-step-header"]'
    );
    const sheetBody = container.querySelector<HTMLElement>('[data-component="SheetBody"]');
    const rail = container.querySelector<HTMLElement>('[data-region="action-flow-rail"]');

    expect(stepHeader).not.toBeNull();
    expect(sheetBody).not.toBeNull();
    expect(rail).not.toBeNull();
    expect(stepHeader).toHaveClass("shrink-0");
    // Step title is pinned above the scroller, not inside SheetBody.
    expect(sheetBody?.contains(stepHeader)).toBe(false);
    expect(
      within(stepHeader as HTMLElement).getByRole("heading", { level: 2, name: "What" })
    ).toHaveClass("type-title-md", "font-semibold");
    // Only the fields live inside the scroller.
    expect(sheetBody?.contains(screen.getByTestId("flow-fields"))).toBe(true);
    // Step descriptions stay in the vertical step rail.
    expect(within(rail as HTMLElement).getByText("Cycle and promise details")).toBeInTheDocument();
  });

  it("omits the pinned step header and steppers on single-screen flows", () => {
    const { container } = render(
      <ActionFlowShell title="Quick Action" layout="page">
        <div data-testid="single-screen-fields">Single screen</div>
      </ActionFlowShell>
    );

    expect(container.querySelector('[data-region="action-flow-step-header"]')).toBeNull();
    expect(container.querySelector('[data-region="action-flow-rail"]')).toBeNull();
    expect(container.querySelector('[data-region="action-flow-body"]')).toHaveClass("py-4");
    expect(screen.getByTestId("single-screen-fields")).toBeInTheDocument();
  });

  it("renders target in both line and rail slots and forwards back button clicks", () => {
    const onBack = vi.fn();
    const { container } = render(
      <ActionFlowShell
        title="Submit Work"
        context="Watershed Garden"
        steps={[
          { id: "details", title: "Details" },
          { id: "review", title: "Review" },
        ]}
        currentStep={1}
        target={(placement) => <span data-testid={`target-${placement}`}>{placement}</span>}
        onBack={onBack}
        backLabel="Back to previous phase"
      >
        <div>Body</div>
      </ActionFlowShell>
    );

    expect(screen.getByTestId("target-line")).toBeInTheDocument();
    expect(screen.getByTestId("target-rail")).toBeInTheDocument();
    expect(container.querySelector('[data-region="action-flow-context"]')).toHaveTextContent(
      "Watershed Garden"
    );

    fireEvent.click(screen.getByRole("button", { name: "Back to previous phase" }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
