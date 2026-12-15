import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, within } from "storybook/test";
import { PoolUsdcPaymentSteps } from "./PoolUsdcPaymentSteps";
import {
  STORY_USDC_CO_STEWARD,
  STORY_USDC_STEWARD,
  storyUsdcPayouts,
  storyUsdcReady,
} from "./poolStoryUsdcPayouts";

const meta: Meta<typeof PoolUsdcPaymentSteps> = {
  title: "Admin/Pool/PoolUsdcPaymentSteps",
  component: PoolUsdcPaymentSteps,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "Where the Safe's one payment of the listed promises stands for the steward reading it, and their next step: update the Safe's signers, approve, or pay. It says how many signatures a step takes before it is pressed; the press opens the review in PoolUsdcPayoutsCard.",
      },
    },
  },
  args: {
    usdc: storyUsdcPayouts(),
    isOnline: true,
    amountText: (amount: bigint) => `${Number(amount) / 1_000_000} USDC`,
    onReview: fn(),
    onSync: fn(),
    onTopUp: fn(),
  },
  decorators: [
    (Story) => (
      <div className="max-w-md p-4" data-tone="garden">
        <Story />
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof PoolUsdcPaymentSteps>;

/** A one-steward Safe: the steward's one signature pays. */
export const ReadyToPay: Story = {
  tags: ["storybook-ci"],
  play: async ({ canvasElement, args }) => {
    const steps = within(canvasElement);
    await expect(steps.getByTestId("pool-usdc-payouts-signatures")).toHaveTextContent(
      /One signature from your account pays all 3 promises/
    );
    await userEvent.click(steps.getByRole("button", { name: "Pay 3 Promises…" }));
    await expect(args.onReview).toHaveBeenCalledWith("pay");
  },
};

/** A Safe that still has two owners: this steward approves, and the next one pays. */
export const NeedsApprovals: Story = {
  tags: ["storybook-ci"],
  args: {
    usdc: storyUsdcPayouts({
      payment: storyUsdcReady(2, [STORY_USDC_STEWARD, STORY_USDC_CO_STEWARD]),
    }),
  },
  play: async ({ canvasElement, args }) => {
    const steps = within(canvasElement);
    await expect(steps.getByText("0 of 2 Safe owners have approved this payment.")).toBeVisible();
    await userEvent.click(steps.getByRole("button", { name: "Approve Payment…" }));
    await expect(args.onReview).toHaveBeenCalledWith("approve");
  },
};

/** This steward approved; the payment waits for another owner to press Pay. */
export const Approved: Story = {
  args: {
    usdc: storyUsdcPayouts({
      payment: {
        ...storyUsdcReady(2, [STORY_USDC_STEWARD, STORY_USDC_CO_STEWARD]),
        approvedBy: [STORY_USDC_STEWARD],
      },
    }),
  },
};

/** The steward has no seat on the Safe yet: one signature adds them before anything is paid. */
export const NeedsSignerUpdate: Story = {
  tags: ["storybook-ci"],
  args: { usdc: storyUsdcPayouts({ payment: storyUsdcReady(1, [STORY_USDC_CO_STEWARD]) }) },
  play: async ({ canvasElement, args }) => {
    const steps = within(canvasElement);
    await expect(
      steps.getByText("One signature from your account adds you as a signer of the garden's Safe.")
    ).toBeVisible();
    await userEvent.click(steps.getByRole("button", { name: "Update the Safe's Signers" }));
    await expect(args.onSync).toHaveBeenCalled();
    await expect(steps.queryByRole("button", { name: "Pay 3 Promises…" })).toBeNull();
  },
};

/** Someone who isn't a steward reads the card: nothing to press. */
export const NotSteward: Story = {
  args: { usdc: storyUsdcPayouts({ payment: { ...storyUsdcReady(), viewerWearsHat: false } }) },
};

/** The Safe holds less than the total: top it up before anything can be signed. */
export const BalanceShort: Story = {
  tags: ["storybook-ci"],
  args: {
    usdc: storyUsdcPayouts({
      balance: 4_000_000n,
      payment: { status: "refused", refusal: "insufficient-balance" },
    }),
  },
  play: async ({ canvasElement, args }) => {
    const steps = within(canvasElement);
    await expect(steps.getByText(/holds less than 15 USDC/)).toBeVisible();
    await userEvent.click(steps.getByRole("button", { name: "Top Up" }));
    await expect(args.onTopUp).toHaveBeenCalled();
    await expect(steps.queryByRole("button", { name: "Pay 3 Promises…" })).toBeNull();
  },
};

/** A share was paid from a promise's own page since the list was read. */
export const PaidSinceRead: Story = {
  args: { usdc: storyUsdcPayouts({ payment: { status: "refused", refusal: "already-paid" } }) },
};

/**
 * Just sent and not confirmed yet: the payment is held, so Pay isn't offered again, and Check Again
 * reads it afresh if it never lands.
 */
export const HeldAfterSending: Story = {
  tags: ["storybook-ci"],
  args: { usdc: storyUsdcPayouts({ payment: null }) },
  play: async ({ canvasElement, args }) => {
    const steps = within(canvasElement);
    await expect(steps.queryByRole("button", { name: "Pay 3 Promises…" })).toBeNull();
    await userEvent.click(steps.getByRole("button", { name: "Check Again" }));
    await expect(args.usdc.recheck).toHaveBeenCalled();
  },
};

/** The Safe's approvals couldn't be read: nothing can be signed until they are. */
export const ApprovalsUnreadable: Story = {
  args: { usdc: storyUsdcPayouts({ payment: null, paymentReadFailed: true }) },
};
