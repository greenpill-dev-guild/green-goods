import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { STORY_CYCLES } from "../poolStoryPools";
import { SeedPoolNotice } from "./SeedPoolNotice";

const [season, campaign] = STORY_CYCLES;

const meta: Meta<typeof SeedPoolNotice> = {
  title: "Admin/Pool/SeedPoolNotice",
  component: SeedPoolNotice,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "Says what the pool can't take right now, above the wizard's first answer: nothing while it is closed, and only promises that run on their own while no season or campaign is open.",
      },
    },
  },
  args: { poolOpen: true, openCycles: { season: null, campaigns: [] } },
  decorators: [
    (Story) => (
      <div className="max-w-md p-4" data-tone="garden">
        <Story />
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof SeedPoolNotice>;

/** The pool is open, but every season and campaign is over or not started. */
export const NoOpenCycle: Story = {
  tags: ["storybook-ci"],
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText(/No season or campaign is open/)).toBeVisible();
  },
};

/** A closed pool takes nothing, so that is the one thing said. */
export const PoolNotOpen: Story = {
  tags: ["storybook-ci"],
  args: { poolOpen: false },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText(/The pool is not open/)).toBeVisible();
    await expect(within(canvasElement).queryByText(/No season or campaign/)).toBeNull();
  },
};

/** One open campaign is enough: nothing to say. */
export const CampaignOpen: Story = {
  tags: ["storybook-ci"],
  args: { openCycles: { season: null, campaigns: [campaign] } },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("status")).toBeNull();
    await expect(within(canvasElement).queryByText(/No season or campaign/)).toBeNull();
  },
};

/** An open season, the usual case: nothing to say. */
export const SeasonOpen: Story = { args: { openCycles: { season, campaigns: [] } } };
