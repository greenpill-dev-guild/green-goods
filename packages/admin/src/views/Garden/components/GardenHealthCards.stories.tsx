import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, within } from "storybook/test";
import { daysAgo } from "../../../../../shared/.storybook/fixtures";
import { GardenHealthStatStrip } from "./GardenHealthCards";

const meta: Meta<typeof GardenHealthStatStrip> = {
  title: "Admin/Garden/GardenHealthCards",
  component: GardenHealthStatStrip,
  tags: ["autodocs", "storybook-ci"],
  parameters: { layout: "padded" },
};

export default meta;
type Story = StoryObj<typeof GardenHealthStatStrip>;

export const Active: Story = {
  args: {
    selectedRange: "30d",
    onSelectRange: fn(),
    gardenHealthLabel: "Healthy",
    gardenerCount: 50,
    memberCount: 62,
    approvedInRangeCount: 128,
    impactVelocityDelta: 12,
    pendingWorkCount: 3,
    oldestPendingAt: daysAgo(2) * 1000,
    poolSummary: {
      status: "open",
      hasSeason: true,
      openCount: 14,
      pastDueCount: 1,
      keptCount: 21,
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Waiting on Review")).toBeVisible();
    await expect(canvas.getByText("Open Promises")).toBeVisible();
    await expect(canvas.getByText("14")).toBeVisible();
  },
};
