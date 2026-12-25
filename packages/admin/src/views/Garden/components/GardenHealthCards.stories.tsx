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
      pendingReviewCount: 2,
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Waiting on Review")).toBeVisible();
    await expect(canvas.getByText("Open Promises")).toBeVisible();
    await expect(canvas.getByText("14")).toBeVisible();
    await expect(canvas.getByText("2 to review, 1 past due")).toBeVisible();
  },
};

export const PendingReviewOnly: Story = {
  args: {
    ...Active.args,
    poolSummary: {
      status: "open",
      hasSeason: true,
      openCount: 8,
      pastDueCount: 0,
      keptCount: 10,
      pendingReviewCount: 3,
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("3 to review")).toBeVisible();
  },
};

export const ClaimsLoadingOrFailed: Story = {
  args: {
    ...Active.args,
    poolSummary: {
      status: "open",
      hasSeason: true,
      openCount: 14,
      pastDueCount: 1,
      keptCount: 21,
      pendingReviewCount: undefined,
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("1 past due")).toBeVisible();
    await expect(canvas.queryByText(/to review/i)).toBeNull();
  },
};
