import type { Meta, StoryObj } from "@storybook/react";
import { MemoryRouter } from "react-router-dom";
import { expect, within } from "storybook/test";
import { GardenStatusCard } from "./GardenHealthCards";

const meta: Meta<typeof GardenStatusCard> = {
  title: "Admin/Garden/GardenHealthCards",
  component: GardenStatusCard,
  tags: ["autodocs", "storybook-ci"],
  decorators: [
    (Story) => (
      <MemoryRouter>
        <div className="max-w-sm">
          <Story />
        </div>
      </MemoryRouter>
    ),
  ],
  parameters: { layout: "padded" },
};

export default meta;
type Story = StoryObj<typeof GardenStatusCard>;

export const Active: Story = {
  args: {
    gardenId: "0x1111111111111111111111111111111111111111",
    treasuryBalance: "$18,400",
    endowmentPaused: false,
    canAccessCommunity: true,
    canManage: true,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Garden Status")).toBeVisible();
    await expect(canvas.getByText("$18,400")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Open Promises" })).toBeVisible();
  },
};

export const DepositsPaused: Story = {
  args: {
    gardenId: "0x1111111111111111111111111111111111111111",
    treasuryBalance: "$18,400",
    endowmentPaused: true,
    canAccessCommunity: true,
    canManage: true,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Deposits Paused")).toBeVisible();
  },
};
