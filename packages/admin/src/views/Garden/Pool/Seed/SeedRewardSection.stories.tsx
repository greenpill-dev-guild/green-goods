import {
  COMMITMENT_COMPOSER_DEFAULTS,
  useCommitmentComposerForm,
} from "@green-goods/shared/hooks/commitment-pooling/useCommitmentComposerForm";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { usdcOnlyTermsFixture } from "../../../../../../shared/.storybook/usdcOnlyRewardFixture";
import { CommitmentUsdcReceiptList } from "../CommitmentDialog/CommitmentUsdcReceiptList";
import { STORY_PRICE_STATE } from "../poolStoryFixtures";
import { SeedRewardSection, type SeedRewardSectionProps } from "./SeedRewardSection";

/** The section reads and writes the real composer form, exactly as the flow does. */
function SeedRewardSectionWithForm(args: SeedRewardSectionProps) {
  const form = useCommitmentComposerForm(args.values);
  return <SeedRewardSection {...args} form={form} values={form.watch()} />;
}

const meta: Meta<typeof SeedRewardSection> = {
  title: "Admin/Pool/SeedRewardSection",
  component: SeedRewardSection,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "The reward, asked as a question (PRD-1022 D9, D13). Yes pays in G$ through the garden's settlement account and waits, with its reason, until that account is active. The steward types dollars; the field shows the G$ amount at today's rate, and that amount is fixed when the promises are created. When today's price can't be read, the field says why and waits.",
      },
    },
  },
  args: {
    values: { ...COMMITMENT_COMPOSER_DEFAULTS },
    busy: false,
    errorOf: () => undefined,
    settlementActive: true,
    usdcMatchAvailable: false,
    price: STORY_PRICE_STATE,
    count: 10,
  },
  render: (args) => <SeedRewardSectionWithForm {...args} />,
  decorators: [
    (Story) => (
      <div className="max-w-2xl p-4" data-tone="garden">
        <Story />
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof SeedRewardSection>;

export const NoReward: Story = {};

/** Review the Request's declared terms before anyone has earned a share. */
export const UsdcOnlyRequestTerms: Story = {
  tags: ["storybook-ci"],
  render: () => {
    const { leg, safe } = usdcOnlyTermsFixture();
    return (
      <CommitmentUsdcReceiptList
        summary={leg}
        safe={safe}
        symbol={leg.symbol}
        decimals={leg.decimals}
      />
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("20 USDC")).toBeVisible();
    await expect(canvas.getByText("Arbitrum One")).toBeVisible();
    await expect(canvas.getByText("Paying Safe")).toBeVisible();
    await expect(canvas.queryByText("Left to pay")).toBeNull();
    await expect(canvas.queryByText(/G\$|not paid yet|paid by the garden/)).toBeNull();
    await expect(canvas.queryByRole("button")).toBeNull();
    await expect(canvas.queryByRole("textbox")).toBeNull();
  },
};

/**
 * $5.00 for each of ten: about 38,866 G$ each, up to $50.00 if all are kept. Where the
 * reward payer isn't deployed, the reward is G$ only: no USDC match is offered (PRD-1556).
 */
export const FiveDollarsEach: Story = {
  tags: ["storybook-ci"],
  args: {
    values: {
      ...COMMITMENT_COMPOSER_DEFAULTS,
      considerationRail: "CELO_SETTLEMENT",
      considerationUsd: "5.00",
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("textbox", { name: /Amount for each/ })).toBeVisible();
    await expect(canvas.queryByText("Paid in")).toBeNull();
    await expect(canvas.queryByText("G$, matched in USDC")).toBeNull();
  },
};

/** Where the network can pay USDC, the steward may match the G$ with the same dollars in USDC. */
export const MatchedInUsdc: Story = {
  tags: ["storybook-ci"],
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("G$, matched in USDC")).toBeVisible();
  },
  args: {
    usdcMatchAvailable: true,
    values: { ...FiveDollarsEach.args!.values!, rewardMatchedUsdc: true },
  },
};

export const SinglePromise: Story = {
  args: { ...FiveDollarsEach.args, count: 1 },
};

/** Yes waits, with its reason, until the garden's settlement account is active. */
export const SettlementNotActive: Story = { args: { settlementActive: false } };

export const PriceOutOfDate: Story = {
  args: { ...FiveDollarsEach.args, price: { status: "unavailable", reason: "stale" } },
};

export const ReservePaused: Story = {
  args: { ...FiveDollarsEach.args, price: { status: "unavailable", reason: "paused" } },
};

export const ReadingPrice: Story = {
  args: { ...FiveDollarsEach.args, price: { status: "loading" } },
};

export const AmountMissing: Story = {
  args: {
    values: {
      ...COMMITMENT_COMPOSER_DEFAULTS,
      considerationRail: "CELO_SETTLEMENT",
      considerationUsd: "",
    },
    errorOf: (field) =>
      field === "considerationUsd"
        ? "Enter an amount in dollars above zero, like 5.00."
        : undefined,
  },
};
