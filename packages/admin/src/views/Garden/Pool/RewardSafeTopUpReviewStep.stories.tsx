import {
  REWARD_SAFE_TOP_UP_CHAIN_ID,
  resolveRewardSafeTopUpTarget,
  rewardSafeTxExplorerUrl,
} from "@green-goods/shared/commitment-pooling";
import type { Address } from "@green-goods/shared/types/domain";
import type { Meta, StoryObj } from "@storybook/react";
import type { Hex } from "viem";
import { RewardSafeTopUpReviewStep } from "./RewardSafeTopUpReviewStep";

const REGISTERED_GARDEN = "0xA2DF8Eb73444A3f3cf9b8E3749313C7471d7D5E3" as Address;
const STEWARD = "0xf401f34378384713222d1d21f63359cc4e8a858a" as Address;
const TX_HASH = `0x${"e5".repeat(32)}` as Hex;
const RESOLVED = resolveRewardSafeTopUpTarget(REWARD_SAFE_TOP_UP_CHAIN_ID, REGISTERED_GARDEN);
if (RESOLVED.status !== "ready") throw new Error("Expected registered Arbitrum One Safe fixture");

const meta: Meta<typeof RewardSafeTopUpReviewStep> = {
  title: "Admin/Pool/RewardSafeTopUpReviewStep",
  component: RewardSafeTopUpReviewStep,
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
    amount: 50_000_000n,
    amountText: "50",
    safeBalance: 120_000_000n,
    isOnline: true,
    isWrongNetwork: false,
    walletChainId: 42161,
    txState: { status: "idle" },
  },
};

export default meta;
type Story = StoryObj<typeof RewardSafeTopUpReviewStep>;

export const Default: Story = {};

export const Declined: Story = {
  args: {
    txState: {
      status: "declined",
      amount: 50_000_000n,
      title: "Signature declined",
      message: "You declined the request in your wallet. Nothing was sent.",
    },
  },
};

export const Reverted: Story = {
  args: {
    txState: {
      status: "reverted",
      amount: 50_000_000n,
      transactionHash: TX_HASH,
      explorerUrl: rewardSafeTxExplorerUrl(TX_HASH, REWARD_SAFE_TOP_UP_CHAIN_ID),
      title: "Transaction reverted",
      message: "ERC20: transfer amount exceeds balance",
    },
  },
};
