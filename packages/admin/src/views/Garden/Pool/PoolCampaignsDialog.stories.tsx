import type { Meta, StoryObj } from "@storybook/react";
import { expect, screen, waitFor, within } from "storybook/test";
import { PoolCampaignsDialog } from "./PoolCampaignsDialog";
import { storyPoolConsole } from "./poolStoryControllers";
import { STORY_CYCLES } from "./poolStoryFixtures";

const noop = () => undefined;

const meta: Meta<typeof PoolCampaignsDialog> = {
  title: "Admin/Pool/PoolCampaignsDialog",
  component: PoolCampaignsDialog,
  tags: ["autodocs", "storybook-ci"],
  args: {
    open: true,
    onOpenChange: noop,
    console: storyPoolConsole({
      cycles: [
        ...STORY_CYCLES,
        {
          ...STORY_CYCLES[0]!,
          id: "42161-10",
          cycleId: 10n,
          cycleType: "SEASON",
          state: "RECONCILED",
          liveCommitmentCount: 0n,
        },
      ],
    }),
    onOpenCampaign: noop,
    onCancelCycle: noop,
    onEndCycle: noop,
    onArchiveCycle: noop,
  },
};

export default meta;
type Story = StoryObj<typeof PoolCampaignsDialog>;

export const Default: Story = {
  play: async () => {
    const dialog = await screen.findByRole("dialog", { name: "Campaigns" });
    await waitFor(() => expect(dialog).toBeVisible());
    await expect(within(dialog).getByRole("button", { name: /Archive/i })).toBeVisible();
  },
};
