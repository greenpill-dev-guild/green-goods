import { FactList } from "@green-goods/shared/components/Cards/FactRow";
import { queryKeys } from "@green-goods/shared/config/query-keys/registry";
import type { CommitmentMetadataV1 } from "@green-goods/shared/modules/commitment-pooling/metadata";
import type { GoodDollarPriceState } from "@green-goods/shared/modules/wallet/good-dollar-price";
import { formatTokenAmount } from "@green-goods/shared/utils/blockchain/vaults";
import type { Meta, StoryObj } from "@storybook/react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useIntl } from "react-intl";
import { expect, within } from "storybook/test";
import {
  type UsdcReceiptScenario,
  usdcOnlyRewardFixture,
} from "../../../../../shared/.storybook/usdcOnlyRewardFixture";
import {
  PromiseRewardParts,
  PromiseRewardRow,
  promisePayoutOf,
  promiseRewardOf,
  promiseRewardText,
  rewardLinePayout,
} from "./PromiseReward";

import { UsdcRequestReceiptRows } from "./UsdcRequestReceipts";

const G = 10n ** 18n;
/** $20.00 set at Create, which became 160,000 G$. */
const SET_WEI = 160_000n * G;
const G_DOLLAR_REWARD: CommitmentMetadataV1["reward"] = {
  version: 1,
  usdCents: "2000",
  goodDollarWei: SET_WEI.toString(),
};
/** The same $20.00 again in USDC on Arbitrum, paid from the garden's Safe (PRD-1556). */
const USDC_LEG = {
  version: 1 as const,
  chainId: 42161,
  token: "0xaf88d065e77c8cc2239327c5edb3a432268e5831",
  amount: "20000000",
  usdCents: "2000",
};
const NO_PRICE: GoodDollarPriceState = { status: "unavailable", reason: "missing" };

interface RewardLineProps {
  metadata: Pick<CommitmentMetadataV1, "reward" | "rewardLegs" | "rewardLegsUnreadable">;
  /** Whether the promise has a G$ part on chain. */
  goodDollars: boolean;
  derivedState: "ACCEPTED" | "FULFILLED" | "CANCELLED" | "EXPIRED";
  /** Show each part on its own row, as the promise page does. */
  parts?: boolean;
  mixedShareState?: "unpaid" | "partly-paid";
}

/** The reward row as a promise's facts draw it, from the record and its metadata. */
function RewardLine({
  metadata,
  goodDollars,
  derivedState,
  parts = false,
  mixedShareState,
}: RewardLineProps) {
  const intl = useIntl();
  const client = useQueryClient();
  useState(() => {
    const keys = queryKeys.commitmentPooling;
    if (!mixedShareState) {
      client.setQueryData(keys.rewardShareRecipients(42161, 19n), {
        finalized: false,
        recipients: [],
      });
      return;
    }
    const { shares } = usdcOnlyRewardFixture(mixedShareState);
    client.setQueryData(keys.rewardShareRecipients(42161, 19n), {
      finalized: true,
      recipients: shares.map((share) => ({
        recipient: share.recipient,
        weightBps: share.amount === 12_000_000n ? 6000 : 4000,
      })),
    });
    client.setQueryData(
      keys.rewardShares(42161, 19n, shares.map((share) => share.shareId).join(",")),
      shares.map((share) => share.paidBy ?? "0x0000000000000000000000000000000000000000")
    );
    for (const share of shares) {
      if (share.paidBy)
        client.setQueryData(keys.rewardShareTransaction(42161, share.shareId), null);
    }
  });
  const reward = promiseRewardOf(
    goodDollars
      ? { chainId: 42161, considerationRail: "CELO_SETTLEMENT", considerationAmount: SET_WEI }
      : { chainId: 42161, considerationRail: "NONE", considerationAmount: 0n },
    metadata
  );
  const payout = promisePayoutOf({ derivedState, considerationPaid: false });
  const text = promiseRewardText({
    intl,
    rewards: reward ? [reward] : [],
    price: NO_PRICE,
    payout: mixedShareState ? rewardLinePayout(reward ?? undefined, payout) : payout,
  });
  return (
    <FactList>
      {text ? <PromiseRewardRow text={text} /> : null}
      {text && parts && reward ? (
        <PromiseRewardParts
          reward={reward}
          chainId={42161}
          commitmentId={19n}
          viewer={null}
          payout={payout}
        />
      ) : null}
    </FactList>
  );
}

/**
 * A promise's reward among its facts. A G$-only reward reads as it always has. A
 * reward with a USDC part paid from the garden's Safe reads as one total, paid in
 * both tokens. When part of a reward can't be shown, the row says so.
 */
const meta: Meta<typeof RewardLine> = {
  title: "Client/Commitments/PromiseReward",
  component: RewardLine,
  tags: ["autodocs", "storybook-ci"],
  globals: { viewport: { value: "mobile" } },
  args: { metadata: { reward: G_DOLLAR_REWARD }, goodDollars: true, derivedState: "ACCEPTED" },
};

export default meta;
type Story = StoryObj<typeof RewardLine>;

/** A promise that ended unkept shows its reward as the amount alone (PRD-1370). */
export const EndedPromise: Story = {
  args: { derivedState: "CANCELLED" },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("$20.00")).toBeVisible();
    await expect(within(canvasElement).queryByText(/after it’s kept|after it's kept/)).toBeNull();
  },
};

export const GoodDollarsOnly: Story = {
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText("$20.00, paid in G$ after it's kept")
    ).toBeVisible();
  },
};

export const GoodDollarsAndUsdc: Story = {
  args: { metadata: { reward: G_DOLLAR_REWARD, rewardLegs: [USDC_LEG] } },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText("$40.00, paid in G$ and USDC after it's kept")
    ).toBeVisible();
  },
};

/** On the promise page, each part on its own row with its network and where it stands. */
export const PartsOnThePromisePage: Story = {
  args: {
    metadata: { reward: G_DOLLAR_REWARD, rewardLegs: [USDC_LEG] },
    derivedState: "FULFILLED",
    parts: true,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("160,000 G$ on Celo")).toBeVisible();
    await expect(canvas.getByText("20 USDC on Arbitrum One, not paid yet")).toBeVisible();
  },
};

export const MixedRewardAfterPartialPayment: Story = {
  args: {
    metadata: {
      reward: G_DOLLAR_REWARD,
      rewardLegs: [
        {
          version: 2,
          chainId: USDC_LEG.chainId,
          token: USDC_LEG.token,
          amount: USDC_LEG.amount,
        },
      ],
    },
    derivedState: "FULFILLED",
    parts: true,
    mixedShareState: "partly-paid",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("160,000 G$ on Celo")).toBeVisible();
    await expect(canvas.getByText("8 USDC on Arbitrum One, paid")).toBeVisible();
    await expect(canvas.getByText("12 USDC on Arbitrum One, not paid yet")).toBeVisible();
    await expect(canvas.getByText("12 USDC")).toBeVisible();
  },
};

/** A USDC part whose G$ part an Edit Reward removed has no plan to split it, and says so. */
export const UsdcLeftWithoutGoodDollars: Story = {
  args: {
    metadata: { reward: G_DOLLAR_REWARD, rewardLegs: [USDC_LEG] },
    goodDollars: false,
    derivedState: "FULFILLED",
  },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("This reward can't be shown here")).toBeVisible();
  },
};

export const PartCantBeShown: Story = {
  args: { metadata: { reward: G_DOLLAR_REWARD, rewardLegsUnreadable: true } },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByText(
        "$20.00, paid in G$ after it's kept. Part of this reward can't be shown here"
      )
    ).toBeVisible();
  },
};

/** Both gardeners' receipt rows together, using the same frozen split as the Hub. */
function UsdcOnlyReward({ scenario }: { scenario: UsdcReceiptScenario }) {
  const { formatMessage, locale } = useIntl();
  const reward = usdcOnlyRewardFixture(scenario);
  const { leg } = reward;
  const queryClient = useQueryClient();
  useState(() => {
    for (const share of reward.shares) {
      if (share.paidBy)
        queryClient.setQueryData(
          queryKeys.commitmentPooling.rewardShareTransaction(leg.chainId, share.shareId),
          null
        );
    }
  });
  const tokenAmount = (amount: bigint) =>
    formatMessage(
      { id: "app.commitment.reward.tokenAmount" },
      { amount: formatTokenAmount(amount, leg.decimals, leg.decimals, locale), symbol: leg.symbol }
    );
  return (
    <FactList>
      <PromiseRewardRow text={tokenAmount(leg.amount)} />
      <UsdcRequestReceiptRows reward={reward} />
    </FactList>
  );
}

export const UsdcOnlySplit: Story = {
  render: () => <UsdcOnlyReward scenario="unpaid" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getAllByText("20 USDC")).toHaveLength(2);
    await expect(canvas.getByText("12 USDC on Arbitrum One, not paid yet")).toBeVisible();
    await expect(canvas.getByText("8 USDC on Arbitrum One, not paid yet")).toBeVisible();
  },
};

export const UsdcOnlyPartlyPaid: Story = {
  render: () => <UsdcOnlyReward scenario="partly-paid" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("20 USDC")).toBeVisible();
    await expect(canvas.getByText("12 USDC on Arbitrum One, not paid yet")).toBeVisible();
    await expect(canvas.getByText("8 USDC on Arbitrum One, paid")).toBeVisible();
    await expect(
      canvas.getByText("Left to pay").closest("dt")?.nextElementSibling
    ).toHaveTextContent("12 USDC");
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};

export const UsdcOnlyReceiptsDisagree: Story = {
  render: () => <UsdcOnlyReward scenario="receipts-disagree" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("20 USDC")).toBeVisible();
    await expect(canvas.getByText("8 USDC on Arbitrum One, paid")).toBeVisible();
    await expect(canvas.getByText("12 USDC on Arbitrum One")).toBeVisible();
    await expect(
      canvas.getByText("Left to pay").closest("dt")?.nextElementSibling
    ).toHaveTextContent(
      "Unknown. The promise is marked paid, but some shares have no confirmed receipt."
    );
    await expect(canvas.queryByText(/not paid yet/)).toBeNull();
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};
