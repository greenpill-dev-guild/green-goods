import { Button } from "@green-goods/shared/components/Button";
import { RiUploadCloudLine } from "@remixicon/react";
import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import { AdminLinearProgress } from "../AdminLinearProgress";
import { ActionFlowShell } from "./ActionFlowShell";

function FormPreview({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-4">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="space-y-1.5">
          <div className="h-3 w-28 rounded bg-bg-weak" />
          <div className="h-10 w-full rounded-lg border border-stroke-soft bg-bg-white" />
        </div>
      ))}
    </div>
  );
}

function ProgressFooter({ busy, label }: { busy?: boolean; label?: string }) {
  return (
    <>
      <div className="min-w-0 flex-1" aria-live="polite">
        {busy ? (
          <div className="space-y-1.5">
            <AdminLinearProgress ariaLabel={label} />
            <p className="truncate type-body text-text-sub">{label}</p>
          </div>
        ) : null}
      </div>
      <div className="flex gap-2">
        <Button type="button" emphasis="tertiary" size="sm" disabled={busy} onClick={fn()}>
          Cancel
        </Button>
        <Button
          type="button"
          emphasis="primary"
          size="sm"
          loading={busy}
          disabled={busy}
          leadingIcon={<RiUploadCloudLine className="h-[18px] w-[18px]" aria-hidden="true" />}
          onClick={fn()}
        >
          Submit
        </Button>
      </div>
    </>
  );
}

const meta: Meta<typeof ActionFlowShell> = {
  title: "Admin/Shell/ActionFlowShell",
  component: ActionFlowShell,
  tags: ["autodocs"],
  decorators: [
    // Height-bounded box at the 1024px Flow dialog width (`max-w-5xl`, DL-215)
    // so the pinned header, step rail, step title, and footer behave as inside
    // `AdminDialog` (`variant="flow"`, 1024px wide and 85dvh tall on desktop).
    (Story) => (
      <div className="h-[640px] w-full max-w-5xl overflow-hidden rounded-xl border border-stroke-soft bg-bg-white">
        <Story />
      </div>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          'Shared chrome for admin action flows: pinned header (back-arrow + context + title), one scrolling body, and an optional pinned footer. Solid surfaces only — no glass — per the Controlled Chrome boundary. Renders inside AdminDialog (variant="flow", width from ADMIN_FLOW_DIALOG_CLASS), centered on desktop and full-width bottom-sheet on mobile; it is the only title bar in the flow.',
      },
    },
  },
};

export default meta;
type Story = StoryObj<typeof ActionFlowShell>;

// Configure phase: in-flow back-arrow + pinned footer with idle progress slot.
export const Configure: Story = {
  args: {
    title: "Submit Work",
    context: "Tech and Sun Hub",
    backLabel: "Back to action selection",
    onBack: fn(),
    layout: "dialog",
    children: <FormPreview rows={4} />,
    footer: <ProgressFooter />,
  },
};

// Execute: footer shows the linear progress bar + staged label; controls disabled.
export const Submitting: Story = {
  args: {
    ...Configure.args,
    children: <FormPreview rows={4} />,
    footer: <ProgressFooter busy label="Uploading photos…" />,
  },
};

// Qualify phase: no back-arrow (first phase), no footer — selection auto-advances.
export const QualifyPhase: Story = {
  args: {
    title: "Submit Work",
    context: "Tech and Sun Hub",
    layout: "dialog",
    children: (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="h-28 rounded-lg border border-stroke-soft bg-bg-white" />
        ))}
      </div>
    ),
  },
};

// Long body to exercise body-only scroll with pinned header + footer.
export const ScrollingBody: Story = {
  args: {
    ...Configure.args,
    children: <FormPreview rows={12} />,
    footer: <ProgressFooter />,
  },
};

// Mobile route layout: no reserved close-button space (route owns exit).
export const PageLayout: Story = {
  args: {
    ...Configure.args,
    layout: "page",
  },
};

const STEPS = [
  { id: "what", title: "What", description: "Cycle, direction, and promise details" },
  { id: "how-much", title: "How Much", description: "Units, reward, and copies" },
  { id: "who", title: "Who Confirms", description: "Proof rules and confirmers" },
  { id: "review", title: "Review", description: "Check everything before seeding" },
];

// Multi-step: labelled vertical step rail on the left (descriptions live here
// only), pinned 16px/600 step title above the scrolling fields, pinned footer.
export const TwoColumnRail: Story = {
  args: {
    title: "Seed Promises",
    context: "Tech and Sun Hub",
    steps: STEPS,
    currentStep: 1,
    stepTitle: "What",
    onStepClick: fn(),
    layout: "dialog",
    children: <FormPreview rows={6} />,
    footer: <ProgressFooter />,
  },
};

/** Pinned step title stays fixed while only the form fields scroll (DL-219). */
export const PinnedStepTitle: Story = {
  tags: ["storybook-ci"],
  args: {
    title: "Seed Promises",
    context: "Tech and Sun Hub",
    steps: STEPS,
    currentStep: 2,
    stepTitle: "How Much",
    onStepClick: fn(),
    layout: "dialog",
    children: <FormPreview rows={14} />,
    footer: <ProgressFooter />,
  },
  play: async ({ canvasElement }) => {
    const stepHeader = canvasElement.querySelector<HTMLElement>(
      '[data-region="action-flow-step-header"]'
    );
    const scrollBody = canvasElement.querySelector<HTMLElement>('[data-component="SheetBody"]');
    const footer = canvasElement.querySelector<HTMLElement>('[data-component="SheetFooter"]');
    await expect(stepHeader).not.toBeNull();
    await expect(scrollBody).not.toBeNull();
    await expect(footer).not.toBeNull();
    if (!stepHeader || !scrollBody || !footer) return;

    const heading = within(stepHeader).getByRole("heading", { level: 2, name: "How Much" });
    await expect(getComputedStyle(heading).fontSize).toBe("16px");
    await expect(getComputedStyle(heading).fontWeight).toBe("600");

    await expect(scrollBody.scrollHeight).toBeGreaterThan(scrollBody.clientHeight);
    const stepTopBefore = stepHeader.getBoundingClientRect().top;
    const footerTopBefore = footer.getBoundingClientRect().top;

    scrollBody.scrollTop = 300;
    await expect(scrollBody.scrollTop).toBeGreaterThan(0);
    await expect(stepHeader.getBoundingClientRect().top).toBe(stepTopBefore);
    await expect(footer.getBoundingClientRect().top).toBe(footerTopBefore);
  },
};

export const CompletionVisibility: Story = {
  tags: ["storybook-ci"],
  render: function CompletionExample() {
    const [complete, setComplete] = useState(false);
    return (
      <ActionFlowShell
        title="Submit Work"
        complete={complete}
        footer={
          <Button type="button" size="sm" onClick={() => setComplete(true)}>
            Complete submission
          </Button>
        }
      >
        <p role="status">{complete ? "Work submitted" : "Review your work"}</p>
        <FormPreview rows={20} />
      </ActionFlowShell>
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const scrollBody = canvasElement.querySelector<HTMLElement>('[data-component="SheetBody"]')!;
    scrollBody.scrollTop = scrollBody.scrollHeight;
    await expect(scrollBody.scrollTop).toBeGreaterThan(0);
    await userEvent.click(canvas.getByRole("button", { name: "Complete submission" }));
    await expect(scrollBody.scrollTop).toBe(0);
    await expect(canvas.getByRole("status")).toBeVisible();
    await expect(canvasElement.ownerDocument.activeElement).toBe(
      canvasElement.querySelector('[data-region="action-flow-body"]')
    );
  },
};
