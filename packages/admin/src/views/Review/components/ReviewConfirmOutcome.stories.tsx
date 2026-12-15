import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { ConfirmOutcome } from "./ReviewConfirmOutcome";

const AT = Date.UTC(2026, 11, 16, 9, 30);

const meta: Meta<typeof ConfirmOutcome> = {
  title: "Admin/Review/ReviewConfirmOutcome",
  component: ConfirmOutcome,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "A Confirm row's outcome this visit, in place of its buttons: confirmed here with its time, queued on this device, still confirming, waiting for a Safe's signers, or settled elsewhere.",
      },
    },
  },
  decorators: [
    (Story) => (
      <div className="p-4" data-tone="review">
        <Story />
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof ConfirmOutcome>;

export const Confirmed: Story = {
  args: { state: { status: "confirmed", at: AT } },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("Confirmed")).toBeInTheDocument();
  },
};

export const StillConfirming: Story = {
  args: { state: { status: "still-confirming", at: AT } },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText(/confirming/i)).toBeInTheDocument();
  },
};

export const SafeSigners: Story = {
  args: { state: { status: "safe-signers", at: AT } },
};

export const Queued: Story = {
  args: { state: { status: "queued", at: AT } },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("Queued on this device")).toBeInTheDocument();
  },
};

export const Gone: Story = {
  args: { state: { status: "gone" } },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("No longer waiting")).toBeInTheDocument();
  },
};
