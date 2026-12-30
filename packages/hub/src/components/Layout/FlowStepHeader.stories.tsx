import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { FlowStepHeader } from "./FlowStepHeader";

const meta = {
  title: "Admin/Shell/FlowStepHeader",
  component: FlowStepHeader,
  tags: ["autodocs"],
  args: {
    title: "What",
    description: "Step descriptions stay in the desktop step list, not here.",
  },
  decorators: [
    (Story) => (
      <div className="max-w-xl rounded-xl border border-stroke-soft bg-bg-white p-4">
        <Story />
      </div>
    ),
  ],
  parameters: {
    docs: {
      description: {
        component:
          "Pinned step title above an action-flow step's scrolling fields (DL-219): renders " +
          "the step title only at 16px/600 (`type-title-md font-semibold`). Step descriptions " +
          "stay in the desktop step list (`ActionFlowStepper`), and the flow-level h1 lives in " +
          "`ActionFlowShell`'s header.",
      },
    },
  },
} satisfies Meta<typeof FlowStepHeader>;

export default meta;
type Story = StoryObj<typeof meta>;

export const TitleOnly: Story = {
  tags: ["storybook-ci"],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const heading = canvas.getByRole("heading", { level: 2, name: "What" });
    await expect(heading).toHaveClass("type-title-md", "font-semibold");
    const style = getComputedStyle(heading);
    await expect(style.fontSize).toBe("16px");
    await expect(style.fontWeight).toBe("600");
    await expect(
      canvas.queryByText("Step descriptions stay in the desktop step list, not here.")
    ).toBeNull();
  },
};

export const LongContent: Story = {
  args: {
    title: "Document tree planting, harvests, and land stewardship across the whole season",
  },
};
