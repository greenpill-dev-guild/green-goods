import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { PoolRefreshAlert } from "./PoolRefreshAlert";

const meta: Meta<typeof PoolRefreshAlert> = {
  title: "Admin/Pool/PoolRefreshAlert",
  component: PoolRefreshAlert,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "A refresh that failed while an earlier read is still on screen (PRD-1648). The promise or pool stays, the note says when it was read, and it tries again on its own; a failed read never replaces what was already shown.",
      },
    },
  },
  args: { onRetry: () => undefined },
  decorators: [
    (Story) => (
      <div className="max-w-xl p-4" data-tone="garden">
        <Story />
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof PoolRefreshAlert>;

export const PromiseRefreshFailed: Story = {
  args: { subject: "promise", readAt: Date.UTC(2026, 11, 2, 21, 5) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/Couldn.t refresh this promise/)).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Read Again" })).toBeVisible();
  },
};

export const PoolRefreshFailed: Story = {
  args: { subject: "pool", readAt: Date.UTC(2026, 11, 2, 21, 5) },
};

/** Before any read time is known, it says it shows the last read. */
export const ReadTimeUnknown: Story = {
  args: { subject: "promise", readAt: 0 },
};
