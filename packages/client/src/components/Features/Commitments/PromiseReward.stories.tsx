import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import { queryKeys } from "@green-goods/shared/config/query-keys/registry";
import type { CommitmentMetadataV1 } from "@green-goods/shared/modules/commitment-pooling/metadata";
import type { GoodDollarPriceState } from "@green-goods/shared/modules/wallet/good-dollar-price";
import { getChain } from "@green-goods/shared/utils/blockchain/contracts";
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
  PromiseRewardPartFact,
  PromiseRewardParts,
  PromiseRewardRow,
  promisePayoutOf,
  promiseRewardOf,
  promiseRewardText,
} from "./PromiseReward";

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
}

/** The reward row as a promise's facts draw it, from the record and its metadata. */
function RewardLine({ metadata, goodDollars, derivedState, parts = false }: RewardLineProps) {
  const intl = useIntl();
  const client = useQueryClient();
  // The promise's G$ payout plan isn't finalized yet, as a read of the chain would say: no split,
  // so no USDC share is paid or owed. A story never reads the live chain.
  useState(() =>
    client.setQueryData(queryKeys.commitmentPooling.rewardShareRecipients(42161, 19n), {
      finalized: false,
      recipients: [],
    })
  );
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
    payout,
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
  const { leg, shares, remaining, needsReconciliation } = usdcOnlyRewardFixture(scenario);
  const tokenAmount = (amount: bigint) =>
    formatMessage(
      { id: "app.commitment.reward.tokenAmount" },
      { amount: formatTokenAmount(amount, leg.decimals, leg.decimals, locale), symbol: leg.symbol }
    );
  const network = getChain(leg.chainId)?.name ?? String(leg.chainId);
  const remainingText = needsReconciliation
    ? formatMessage({ id: "app.commitment.reward.receiptsDisagree" })
    : remaining !== null
      ? tokenAmount(remaining)
      : null;
  return (
    <FactList>
      <PromiseRewardRow text={tokenAmount(leg.amount)} />
      {shares.map((share) => (
        <PromiseRewardPartFact
          key={share.shareId}
          recipient={share.recipient}
          leg={leg}
          amount={share.amount}
          network={network}
          state={share.paidBy === undefined ? "unknown" : share.paidBy ? "paid" : "notPaidYet"}
        />
      ))}
      {remainingText !== null ? (
        <FactRow
          label={formatMessage({ id: "app.commitment.reward.remaining" })}
          value={remainingText}
        />
      ) : null}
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
