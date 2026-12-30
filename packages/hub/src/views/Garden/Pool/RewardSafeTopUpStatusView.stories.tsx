import {
  REWARD_SAFE_TOP_UP_CHAIN_ID,
  resolveRewardSafeTopUpTarget,
  rewardSafeTxExplorerUrl,
} from "@green-goods/shared/commitment-pooling";
import type { Address } from "@green-goods/shared/types/domain";
import type { Meta, StoryObj } from "@storybook/react";
import type { Hex } from "viem";
import { RewardSafeTopUpStatusView } from "./RewardSafeTopUpStatusView";

const REGISTERED_GARDEN = "0xA2DF8Eb73444A3f3cf9b8E3749313C7471d7D5E3" as Address;
const STEWARD = "0xf401f34378384713222d1d21f63359cc4e8a858a" as Address;
const TX_HASH = `0x${"f6".repeat(32)}` as Hex;
const EXPLORER_URL = rewardSafeTxExplorerUrl(TX_HASH, REWARD_SAFE_TOP_UP_CHAIN_ID);
const RESOLVED = resolveRewardSafeTopUpTarget(REWARD_SAFE_TOP_UP_CHAIN_ID, REGISTERED_GARDEN);
if (RESOLVED.status !== "ready") throw new Error("Expected registered Arbitrum One Safe fixture");

const meta: Meta<typeof RewardSafeTopUpStatusView> = {
  title: "Admin/Pool/RewardSafeTopUpStatusView",
  component: RewardSafeTopUpStatusView,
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
    amountText: "50",
    safeBalanceText: "170 USDC",
    safeBalanceFetching: false,
    txState: { status: "waiting-wallet", amount: 50_000_000n },
  },
};

export default meta;
type Story = StoryObj<typeof RewardSafeTopUpStatusView>;

export const WaitingForWallet: Story = {};

export const Unconfirmed: Story = {
  args: {
    txState: {
      status: "unconfirmed",
      amount: 50_000_000n,
      transactionHash: TX_HASH,
      explorerUrl: EXPLORER_URL,
    },
  },
};

export const Confirmed: Story = {
  args: {
    txState: {
      status: "confirmed",
      amount: 50_000_000n,
      transactionHash: TX_HASH,
      explorerUrl: EXPLORER_URL,
    },
  },
};
