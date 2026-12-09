import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { PoolPayoutsCard } from "./PoolPayoutsCard";
import { storyPoolConsole } from "./poolStoryControllers";

const G = 10n ** 18n;
const idle = storyPoolConsole().payouts;
const titles: Record<string, string> = {
  "41": "Weekly beach cleanup, November",
  "42": "Seedling nursery shifts",
  "43": "Compost pickups for 120 homes",
};

const waiting = (overrides: Partial<typeof idle> = {}) =>
  storyPoolConsole({
    payouts: {
      ...idle,
      available: true,
      candidates: [41n, 42n, 43n].map((commitmentId) => ({
        commitmentId,
        metadataCID: null,
        kind: "CONTRIBUTOR_CONSIDERATION" as const,
        amount: 160_830n * G,
      })),
      ...overrides,
    },
  });

const meta: Meta<typeof PoolPayoutsCard> = {
  title: "Admin/Pool/PoolPayoutsCard",
  component: PoolPayoutsCard,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "Kept promises this garden still owes a G$ payout (PRD-1647): tick some or all, review the total and how many signatures it takes, and send them together. Each promise's own page keeps its delivery state afterwards.",
      },
    },
  },
  args: {
    tone: "garden",
    target: { gardenName: "Tech and Sun", isProtocol: false },
    titleOf: (commitmentId: bigint) => titles[commitmentId.toString()] ?? `Promise ${commitmentId}`,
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
type Story = StoryObj<typeof PoolPayoutsCard>;

export const Waiting: Story = {
  args: { console: waiting() },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/3 kept promises wait/)).toBeVisible();
  },
};

/** A run part way through: one signature sent, the next one with the wallet. */
export const Sending: Story = {
  args: {
    console: waiting({
      isPaying: true,
      run: {
        done: false,
        calls: [
          { commitmentIds: [41n, 42n], status: "sent", hash: `0x${"1".repeat(64)}` },
          { commitmentIds: [43n], status: "signing" },
        ],
      },
    }),
  },
};

/** The Safe couldn't cover the second call: what went out, why the rest wait, and that they are safe to pay again. */
export const StoppedPartWay: Story = {
  args: {
    console: waiting({
      run: {
        done: false,
        calls: [
          { commitmentIds: [41n, 42n], status: "sent", hash: `0x${"1".repeat(64)}` },
          { commitmentIds: [43n], status: "failed", blocker: "funding-over-limit" },
        ],
      },
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByTestId("pool-payouts-status")).toHaveTextContent(
      /more than the paying garden's Celo Safe can send/
    );
  },
};

export const StillConfirming: Story = {
  args: {
    console: waiting({
      run: {
        done: false,
        calls: [
          { commitmentIds: [41n], status: "sent", hash: `0x${"1".repeat(64)}` },
          { commitmentIds: [42n], status: "still-confirming", hash: `0x${"2".repeat(64)}` },
          { commitmentIds: [43n], status: "waiting" },
        ],
      },
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByTestId("pool-payouts-status")).toHaveTextContent(
      /the next payment may still go through/i
    );
    await expect(canvas.getByRole("checkbox", { name: "Select all" })).toBeDisabled();
    await expect(canvas.getByRole("link", { name: "Transaction 2" })).toBeVisible();
  },
};

/** A Safe wallet: the payment became a proposal its other signers still have to approve. */
export const ProposedToSafe: Story = {
  args: {
    console: waiting({
      run: {
        done: true,
        calls: [
          { commitmentIds: [41n, 42n, 43n], status: "proposed", hash: `0x${"2".repeat(64)}` },
        ],
      },
    }),
  },
};
