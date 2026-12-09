import {
  REWARD_SAFE_TOP_UP_CHAIN_ID,
  resolveRewardSafeTopUpTarget,
} from "@green-goods/shared/commitment-pooling";
import type { Address } from "@green-goods/shared/types/domain";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, within } from "storybook/test";
import { PoolRewardSafeSection } from "./PoolRewardSafeSection";

const REGISTERED_GARDEN = "0xA2DF8Eb73444A3f3cf9b8E3749313C7471d7D5E3" as Address;
const RESOLVED = resolveRewardSafeTopUpTarget(REWARD_SAFE_TOP_UP_CHAIN_ID, REGISTERED_GARDEN);
if (RESOLVED.status !== "ready") throw new Error("Expected registered Arbitrum One Safe fixture");

const meta: Meta<typeof PoolRewardSafeSection> = {
  title: "Admin/Pool/PoolRewardSafeSection",
  component: PoolRewardSafeSection,
  tags: ["autodocs"],
  decorators: [
    (Story) => (
      <div className="max-w-lg p-4" data-tone="garden">
        <Story />
      </div>
    ),
  ],
  args: {
    rewardSafe: {
      target: RESOLVED.target,
      unavailableReason: null,
      hasRegisteredSafe: true,
      balance: 120_000_000n,
      isLoading: false,
      isFetching: false,
      isError: false,
      refetch: fn(async () => undefined),
    },
    onTopUp: fn(),
  },
};

export default meta;
type Story = StoryObj<typeof PoolRewardSafeSection>;

export const Registered: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("120 USDC")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Top Up" }));
    await expect(args.onTopUp).toHaveBeenCalledTimes(1);
  },
};

export const NoRegisteredSafe: Story = {
  args: {
    rewardSafe: {
      target: null,
      unavailableReason: "no-registered-safe",
      hasRegisteredSafe: false,
      balance: null,
      isLoading: false,
      isFetching: false,
      isError: false,
      refetch: fn(async () => undefined),
    },
  },
};
