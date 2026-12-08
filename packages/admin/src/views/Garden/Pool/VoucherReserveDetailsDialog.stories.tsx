import type { Meta, StoryObj } from "@storybook/react";
import { expect, screen, waitFor, within } from "storybook/test";
import { VoucherReserveDetailsDialog } from "./VoucherReserveDetailsDialog";
import { STORY_TECH_AND_SUN_SAFE, STORY_TECH_AND_SUN_SHORT } from "./poolStoryVouchers";

const noop = () => undefined;

const meta: Meta<typeof VoucherReserveDetailsDialog> = {
  title: "Admin/Pool/VoucherReserveDetailsDialog",
  component: VoucherReserveDetailsDialog,
  tags: ["autodocs", "storybook-ci"],
  args: {
    open: true,
    onOpenChange: noop,
    reserve: STORY_TECH_AND_SUN_SHORT.reserve!,
    safe: STORY_TECH_AND_SUN_SAFE,
    awardAvailable: false,
    disabled: false,
    onRaiseAllowance: noop,
    onAward: noop,
  },
};

export default meta;
type Story = StoryObj<typeof VoucherReserveDetailsDialog>;

export const Default: Story = {
  play: async () => {
    const dialog = await screen.findByRole("dialog", { name: "Reserve Details" });
    await waitFor(() => expect(dialog).toBeVisible());
    await expect(within(dialog).getByText("Issuer cap")).toBeVisible();
  },
};
