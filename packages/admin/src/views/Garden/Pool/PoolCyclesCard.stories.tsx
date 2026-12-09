import { DEFAULT_CHAIN_ID } from "@green-goods/shared/config/default-chain";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, within } from "storybook/test";
import { PoolCyclesCard } from "./PoolCyclesCard";
import { STORY_NOW } from "./poolStoryActors";
import { storyCycle, storyPool, storyPoolConsole } from "./poolStoryFixtures";

const noop = () => undefined;

const meta: Meta<typeof PoolCyclesCard> = {
  title: "Admin/Pool/PoolCyclesCard",
  component: PoolCyclesCard,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "The cycles console: the one season as the card's header, the campaigns beside it as peers, the finished cycles below. Each cycle offers the next step in its life: End once nothing in it is live (and until then, how many commitments hold it open), Archive once it is reconciled, Cancel while it is empty.",
      },
    },
  },
  args: {
    onStartSeason: noop,
    onOpenSeason: noop,
    onStartCampaign: noop,
    onOpenCampaign: noop,
    onCancelCycle: noop,
    onEndCycle: noop,
    onArchiveCycle: noop,
  },
  decorators: [
    (Story) => (
      <div className="max-w-2xl p-4" data-tone="garden">
        <Story />
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof PoolCyclesCard>;

/** Live commitments hold the season and the campaign open, and each says how many. */
export const OpenSeasonWithCampaigns: Story = {
  args: { console: storyPoolConsole() },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText(/3 promises are still live\./)
    ).toBeInTheDocument();
  },
};

/** Everything in the season and the campaign has finished: both can end. */
export const ReadyToEnd: Story = {
  args: {
    console: storyPoolConsole({
      cycles: [
        storyCycle({ liveCommitmentCount: 0n }),
        storyCycle({
          id: `${DEFAULT_CHAIN_ID}-13`,
          cycleId: 13n,
          cycleType: "CAMPAIGN",
          metadataCID: "bafy-campaign",
          liveCommitmentCount: 0n,
        }),
      ],
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "End Season…" })).toBeInTheDocument();
    await userEvent.click(within(canvas.getByTestId("pool-cycle-13")).getByRole("button"));
    const dialog = within(document.body).getByRole("dialog", { name: "Campaigns" });
    await expect(
      within(dialog).getByRole("button", { name: /End Campaign…/i })
    ).toBeInTheDocument();
  },
};

/**
 * The season is past its end date and nobody has ended it: it reads Ended, as the app reads it
 * (DL-162), and says beside End Season why it needs ending (PRD-1397).
 */
export const EndedSeasonNeedsEnding: Story = {
  args: {
    console: storyPoolConsole({
      cycles: [storyCycle({ liveCommitmentCount: 0n, endTime: STORY_NOW - 3n * 86_400n })],
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Ended")).toBeInTheDocument();
    await expect(canvas.getByText(/New promises can still land in it/)).toBeInTheDocument();
    await expect(canvas.getByRole("button", { name: "End Season…" })).toBeInTheDocument();
  },
};

/** The season ended and is reconciled: a new one can start, and it can be archived. */
export const ReconciledSeason: Story = {
  args: {
    console: storyPoolConsole({
      pool: storyPool({ openSeasonCycleId: null, openCampaignIds: [] }),
      cycles: [
        storyCycle({ state: "RECONCILED", liveCommitmentCount: 0n }),
        storyCycle({
          id: `${DEFAULT_CHAIN_ID}-11`,
          cycleId: 11n,
          state: "COMPOSTED",
          metadataCID: "bafy-last-season",
          liveCommitmentCount: 0n,
        }),
      ],
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Show All 2" }));
    const dialog = within(document.body).getByRole("dialog", { name: "Campaigns" });
    await expect(
      within(within(dialog).getByTestId("pool-dialog-cycle-12")).getByRole("button", {
        name: /Archive…/i,
      })
    ).toBeInTheDocument();
    await expect(
      within(within(dialog).getByTestId("pool-dialog-cycle-11")).queryByRole("button")
    ).not.toBeInTheDocument();
  },
};

export const SeededSeason: Story = {
  args: {
    console: storyPoolConsole({
      pool: storyPool({ state: "READY", openSeasonCycleId: null, openCampaignIds: [] }),
      cycles: [storyCycle({ state: "SEEDED", liveCommitmentCount: 0n })],
      commitments: [],
      claims: [],
    }),
  },
};

export const NoSeason: Story = {
  args: {
    console: storyPoolConsole({
      pool: storyPool({
        state: "READY",
        openSeasonCycleId: null,
        openCampaignIds: [],
        nonTerminalCycleCount: 0n,
      }),
      cycles: [],
      commitments: [],
      claims: [],
    }),
  },
};

export const Paused: Story = {
  args: { console: storyPoolConsole({ pool: storyPool({ state: "PAUSED" }) }) },
};

export const Documentation: Story = {
  args: {
    console: storyPoolConsole({
      pool: storyPool({ openCampaignIds: [] }),
      cycles: [
        storyCycle({ startTime: 1790856000n, endTime: 1796040000n, commitmentsAccepted: 6n }),
      ],
      cycleNames: new Map([["12", { status: "resolved", name: "Autumn Planting" }]]),
    }),
  },
};
