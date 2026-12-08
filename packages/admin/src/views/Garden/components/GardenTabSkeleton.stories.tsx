import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { GardenTabSkeleton } from "./GardenTabSkeleton";

const meta: Meta<typeof GardenTabSkeleton> = {
  title: "Admin/Garden/GardenTabSkeleton",
  component: GardenTabSkeleton,
  tags: ["autodocs", "storybook-ci"],
  parameters: {
    layout: "padded",
  },
};

export default meta;
type Story = StoryObj<typeof GardenTabSkeleton>;

export const Health: Story = {
  args: { tab: "health" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("status")).toHaveTextContent("Loading Health");
  },
};

export const Promises: Story = {
  args: { tab: "promises" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("status")).toHaveTextContent("Loading Promises");
  },
};

export const Activity: Story = {
  args: { tab: "activity" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("status")).toHaveTextContent("Loading Activity");
  },
};

export const Impact: Story = {
  args: { tab: "impact" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("status")).toHaveTextContent("Loading Impact");
  },
};
