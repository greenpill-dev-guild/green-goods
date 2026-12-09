import type { Meta, StoryObj } from "@storybook/react";
import { MemoryRouter } from "react-router-dom";
import { expect, within } from "storybook/test";
import { GardenStatusCard } from "./GardenStatusCard";

const meta: Meta<typeof GardenStatusCard> = {
  title: "Admin/Garden/GardenStatusCard",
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
    poolSummary: {
      status: "open",
      hasSeason: true,
      openCount: 14,
      pastDueCount: 1,
      keptCount: 21,
      seasonName: "Winter 2026",
      seasonKeptOfMade: { kept: 21, made: 30 },
    },
    openJoining: true,
    joinRequestsWaiting: 5,
    karmaStatus: "synced",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Garden Status")).toBeVisible();
    await expect(canvas.getByText("$18,400")).toBeVisible();
    await expect(canvas.getByText("Taking promises")).toBeVisible();
    await expect(canvas.getByText("Winter 2026, 21 of 30 kept.")).toBeVisible();
    await expect(canvas.getByText("Joining")).toBeVisible();
    await expect(canvas.getByText("Anyone can join this garden. 5 are waiting.")).toBeVisible();
    await expect(canvas.getByText("Karma GAP")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Open Promises" })).toBeVisible();
  },
};

export const DetailsLoading: Story = {
  args: {
    gardenId: "0x1111111111111111111111111111111111111111",
    treasuryBalance: "$18,400",
    endowmentPaused: false,
    canAccessCommunity: true,
    canManage: true,
    poolSummary: {
      status: "open",
      hasSeason: true,
      openCount: 14,
      pastDueCount: 1,
      keptCount: 21,
    },
    openJoining: true,
    karmaStatus: "synced",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Taking promises")).toBeVisible();
    await expect(canvas.queryByText(/of \d+ kept/i)).toBeNull();
    await expect(canvas.getByText("Anyone can join this garden.")).toBeVisible();
    await expect(canvas.queryByText(/waiting/i)).toBeNull();
  },
};

export const DepositsPaused: Story = {
  args: {
    gardenId: "0x1111111111111111111111111111111111111111",
    treasuryBalance: "$18,400",
    endowmentPaused: true,
    canAccessCommunity: true,
    canManage: true,
    openJoining: false,
    joinRequestsWaiting: 1,
    karmaStatus: "synced",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Deposits Paused")).toBeVisible();
    await expect(canvas.getByText("Invite Only")).toBeVisible();
    await expect(
      canvas.getByText("Stewards invite or approve new members. 1 is waiting.")
    ).toBeVisible();
  },
};
