import {
  REWARD_SAFE_TOP_UP_CHAIN_ID,
  resolveRewardSafeTopUpTarget,
} from "@green-goods/shared/commitment-pooling";
import type { Address } from "@green-goods/shared/types/domain";
import type { Meta, StoryObj } from "@storybook/react";
import { fn } from "storybook/test";
import { RewardSafeTopUpAmountStep } from "./RewardSafeTopUpAmountStep";

const REGISTERED_GARDEN = "0xA2DF8Eb73444A3f3cf9b8E3749313C7471d7D5E3" as Address;
const STEWARD = "0xf401f34378384713222d1d21f63359cc4e8a858a" as Address;
const RESOLVED = resolveRewardSafeTopUpTarget(REWARD_SAFE_TOP_UP_CHAIN_ID, REGISTERED_GARDEN);
if (RESOLVED.status !== "ready") throw new Error("Expected registered Arbitrum One Safe fixture");

const meta: Meta<typeof RewardSafeTopUpAmountStep> = {
  title: "Admin/Pool/RewardSafeTopUpAmountStep",
  component: RewardSafeTopUpAmountStep,
  tags: ["autodocs"],
  decorators: [
    (Story) => (
      <div className="max-w-lg p-4" data-tone="garden">
        <Story />
      </div>
    ),
  ],
  args: {
    rewardTarget: RESOLVED.target,
    account: STEWARD,
    isOnline: true,
    isWrongNetwork: false,
    walletChainId: 42161,
    safeBalanceText: "120 USDC",
    walletBalance: 500_000_000n,
    walletBalanceLoading: false,
    walletBalanceError: false,
    amountInput: "25",
    onAmountChange: fn(),
  },
};

export default meta;
type Story = StoryObj<typeof RewardSafeTopUpAmountStep>;

export const Default: Story = {};

export const InsufficientBalance: Story = {
  args: {
    amountInput: "600",
    fieldError: "Exceeds your wallet's USDC balance.",
  },
};

export const WrongNetwork: Story = {
  args: {
    walletChainId: 42220,
    isWrongNetwork: true,
  },
};
