import type { Meta, StoryObj } from "@storybook/react";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import { PoolUsdcPayoutsCard } from "./PoolUsdcPayoutsCard";
import { storyPoolConsole } from "./poolStoryControllers";
import {
  STORY_USDC_TITLES,
  STORY_USDC_TRANSACTION,
  storyUsdcCandidate,
  storyUsdcPayouts,
  storyUsdcPlan,
} from "./poolStoryUsdcPayouts";

const owing = (over: Parameters<typeof storyUsdcPayouts>[0] = {}) =>
  storyPoolConsole({ usdcPayouts: storyUsdcPayouts(over) });

const meta: Meta<typeof PoolUsdcPayoutsCard> = {
  title: "Admin/Pool/PoolUsdcPayoutsCard",
  component: PoolUsdcPayoutsCard,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "Kept promises that still owe USDC from the garden's Safe, paid together in one Safe transaction. The chain sets which promises a payment covers (oldest first, up to the shares one transaction carries), so every owner of the Safe approves the same payment. Each promise shows who gets what; the card shows the total, the Safe's balance and how many signatures the next step takes. The payment's states are in PoolUsdcPaymentSteps.",
      },
    },
  },
  args: {
    tone: "garden",
    target: { gardenName: "Dignity", isProtocol: false },
    titleOf: (commitmentId: bigint) =>
      STORY_USDC_TITLES[commitmentId.toString()] ?? `Promise ${commitmentId}`,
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
type Story = StoryObj<typeof PoolUsdcPayoutsCard>;

/** A one-steward Safe: one signature pays the week's three promises. */
export const ReadyToPay: Story = {
  tags: ["storybook-ci"],
  args: { console: owing() },
  play: async ({ canvasElement, args }) => {
    const card = within(canvasElement);
    await expect(card.getByText("Week 48 compost run, Chioma and Ana")).toBeVisible();
    await expect(card.getByText("15 USDC")).toBeVisible();
    await expect(card.getByText("200 USDC")).toBeVisible();
    await expect(card.getByTestId("pool-usdc-payouts-signatures")).toHaveTextContent(
      "One signature from your account pays all 3 promises at once from the garden's Safe."
    );
    await userEvent.click(card.getByRole("button", { name: "Pay 3 Promises…" }));
    // The review opens with an enter transition; wait for it to settle.
    await waitFor(async () => expect(await screen.findByText("Review USDC Payment")).toBeVisible());
    await waitFor(() => expect(screen.getByText("Sponsored by Green Goods")).toBeVisible());
    await userEvent.click(screen.getByRole("button", { name: "Pay 15 USDC" }));
    await expect(args.console.usdcPayouts.pay).toHaveBeenCalledWith("pay", STORY_USDC_TRANSACTION);
  },
};

/** More owe than one payment carries, and two can't go in it: one unread, one too large. */
export const SomeWait: Story = {
  tags: ["storybook-ci"],
  args: {
    console: owing({
      plan: storyUsdcPlan({
        waiting: [storyUsdcCandidate(64n, 5_000_000n), storyUsdcCandidate(65n, 5_000_000n)],
        skipped: [
          { candidate: storyUsdcCandidate(66n, 90_000_000n), reason: "too-many-shares" },
          { candidate: storyUsdcCandidate(67n, 5_000_000n), reason: "unread" },
          { candidate: storyUsdcCandidate(68n, 5_000_000n), reason: "paid-elsewhere" },
        ],
      }),
    }),
  },
  play: async ({ canvasElement }) => {
    const card = within(canvasElement);
    await expect(card.getByText(/5 kept promises owe USDC/)).toBeVisible();
    await expect(card.getByText(/2 more promises wait for the next payment/)).toBeVisible();
    await expect(card.getByTestId("pool-usdc-payouts-skipped")).toHaveTextContent(
      /Owes more shares than one payment carries/
    );
  },
};

/** A newly kept promise is still being read; the card keeps its place. */
export const Reading: Story = {
  args: { console: owing({ plan: null, isReading: true, payment: null, balance: null }) },
};

/** The payment landed: the card ends on what was paid, with its transaction. */
export const Paid: Story = {
  tags: ["storybook-ci"],
  args: {
    console: owing({
      plan: storyUsdcPlan({ parts: [], total: 0n }),
      payment: null,
      sent: {
        status: "paid",
        promises: 3,
        total: 15_000_000n,
        transactionHash: `0x${"1".repeat(64)}`,
        garden: storyPoolConsole().garden,
      },
    }),
  },
  play: async ({ canvasElement }) => {
    const card = within(canvasElement);
    await expect(card.getByTestId("pool-usdc-payouts-status")).toHaveTextContent(
      "Paid 15 USDC for 3 promises from the garden's Safe."
    );
    await expect(card.getByRole("link", { name: "View Transaction" })).toBeVisible();
  },
};
