import type { Meta, StoryObj } from "@storybook/react";
import { expect, screen, waitFor, within } from "storybook/test";
import { PoolDetailsDialog } from "./PoolDetailsDialog";
import { storyPoolConsole } from "./poolStoryControllers";

const noop = () => undefined;

const meta: Meta<typeof PoolDetailsDialog> = {
  title: "Admin/Pool/PoolDetailsDialog",
  component: PoolDetailsDialog,
  tags: ["autodocs", "storybook-ci"],
  args: {
    open: true,
    onOpenChange: noop,
    console: storyPoolConsole(),
    onEditSettings: noop,
    onPause: noop,
    onClosePool: noop,
    onCompostPool: noop,
    onReopenPool: noop,
    onReviewLive: noop,
    onOpenFundingDetails: noop,
  },
};

export default meta;
type Story = StoryObj<typeof PoolDetailsDialog>;

export const Default: Story = {
  play: async () => {
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(dialog).toBeVisible());
    await expect(within(dialog).getByText("How This Pool Works")).toBeVisible();
    await expect(within(dialog).getByRole("button", { name: "Edit Pool" })).toBeVisible();
  },
};
