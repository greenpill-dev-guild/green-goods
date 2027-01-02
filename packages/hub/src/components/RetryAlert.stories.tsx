import type { Meta, StoryObj } from "@storybook/react";
import { fn } from "storybook/test";
import { RetryAlert } from "./RetryAlert";

const meta: Meta<typeof RetryAlert> = {
  title: "Admin/Primitives/RetryAlert",
  component: RetryAlert,
  tags: ["autodocs"],
  args: { isRetrying: false, onRetry: fn() },
};

export default meta;
type Story = StoryObj<typeof RetryAlert>;

/** An earlier read is still shown under the notice. */
export const RefreshFailed: Story = {
  args: {
    variant: "info",
    title: "This hypercert could not be refreshed",
    children: "This is the last read, so recent changes may be missing.",
  },
};

/** Nothing could be read. */
export const NotLoaded: Story = {
  args: {
    variant: "error",
    children: "This hypercert could not be loaded. Check your connection and try again.",
  },
};

export const Retrying: Story = {
  args: { ...RefreshFailed.args, isRetrying: true },
};
