import type {
  RequestRewardAct,
  RequestRewardAvailability,
  RequestVoucherReward,
} from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import type { Address } from "@green-goods/shared/types/domain";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, within } from "storybook/test";
import { CommitmentRequestReward } from "./CommitmentRequestReward";

const meta: Meta<typeof CommitmentRequestReward> = {
  title: "Admin/Pool/CommitmentRequestReward",
  component: CommitmentRequestReward,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "A climate-course request's TSV reward in its inspector: attached by a steward, approved by the TSV approver and frozen by the request's creator before take-up; prepared, dispatched and read for arrival on Gnosis after completion. Each step's button shows only to the account that takes it; a step that can't go says why. Fictional accounts only.",
      },
    },
  },
  args: {
    isReading: false,
    readFailed: false,
    running: null,
    isOnline: true,
    onRun: fn(),
    onRecheck: fn(),
  },
  decorators: [
    (Story) => (
      <div className="max-w-xl p-4" data-tone="garden">
        <Story />
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof CommitmentRequestReward>;

const account = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as Address;
const ENTITLEMENT = `0x${"e".repeat(64)}` as const;
const TSV20 = 20_000_000n;

const base: RequestVoucherReward = {
  route: {
    sourceChainId: 42161,
    core: account(100),
    module: account(101),
    adapter: account(102),
    garden: account(103),
    voucher: {
      token: account(104),
      symbol: "TSV",
      decimals: 6,
      destinationChainId: 100,
      issuer: account(105),
      approver: account(0xa11ce),
    },
  },
  commitmentId: 7n,
  request: {
    state: "REQUESTED",
    creator: account(0xc0ffee),
    cycleId: 3n,
    metadataCID: "bafyrequest",
  },
  paused: false,
  feeReady: true,
  terms: null,
  creatorConsented: false,
  distribution: null,
  delivery: null,
};
const terms = (patch: Partial<NonNullable<RequestVoucherReward["terms"]>> = {}) => ({
  revision: 1n,
  totalUnits: TSV20,
  approved: false,
  frozen: false,
  reviewed: true,
  ...patch,
});
const fulfilled = { ...base.request, state: "FULFILLED" };
const sent = {
  id: ENTITLEMENT,
  kind: "voucher" as const,
  asset: { chainId: 100, token: account(104), symbol: "TSV", decimals: 6 },
  amount: TSV20,
  funder: account(105),
  shortOf: null,
  receipt: null,
  attempts: 1n,
  messageId: `0x${"c".repeat(64)}` as const,
};

const ok: RequestRewardAvailability = { ok: true };
const no = (reason: Extract<RequestRewardAvailability, { ok: false }>["reason"]) =>
  ({ ok: false, reason }) as const;
const availability = (
  patch: Partial<Record<RequestRewardAct, RequestRewardAvailability>>
): Record<RequestRewardAct, RequestRewardAvailability> => ({
  attach: no("not-steward"),
  approve: no("not-approver"),
  freeze: no("not-creator"),
  prepare: no("not-steward"),
  dispatch: no("not-steward"),
  ...patch,
});

/** A steward opens a new climate-course request: only Attach Reward is theirs to press. */
export const StewardAttaches: Story = {
  args: {
    reward: base,
    availability: availability({
      attach: ok,
      prepare: no("not-fulfilled"),
      dispatch: no("not-prepared"),
    }),
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Attach Reward" }));
    await expect(args.onRun).toHaveBeenCalledWith("attach");
    await expect(canvas.queryByRole("button", { name: "Approve Terms" })).toBeNull();
    await expect(
      canvas.getByText(/The TSV approver \(0x0000…11ce\) takes this step/)
    ).toBeVisible();
  },
};

/** The TSV approver sees the attached terms waiting on them. */
export const ApproverApproves: Story = {
  args: {
    reward: { ...base, terms: terms() },
    availability: availability({ approve: ok, attach: no("not-steward") }),
  },
};

/** The request's creator freezes the approved terms before anyone takes the request up. */
export const CreatorFreezes: Story = {
  args: {
    reward: { ...base, terms: terms({ approved: true }) },
    availability: availability({ freeze: ok, approve: no("approved") }),
  },
};

/** After completion a steward prepares the distribution. */
export const StewardPrepares: Story = {
  args: {
    reward: {
      ...base,
      request: fulfilled,
      terms: terms({ approved: true, frozen: true }),
      creatorConsented: true,
    },
    availability: availability({
      attach: no("frozen"),
      approve: no("frozen"),
      freeze: no("frozen"),
      prepare: ok,
      dispatch: no("not-prepared"),
    }),
  },
};

/** Dispatched, and Gnosis hasn't answered yet. */
export const OnTheWay: Story = {
  args: {
    reward: {
      ...base,
      request: fulfilled,
      terms: terms({ approved: true, frozen: true }),
      creatorConsented: true,
      distribution: { entitlement: ENTITLEMENT, state: "pending" },
      delivery: { ...sent, status: "on-the-way", receivedAt: null },
    },
    availability: availability({
      attach: no("frozen"),
      approve: no("frozen"),
      freeze: no("frozen"),
      prepare: no("prepared"),
      dispatch: no("on-the-way"),
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Sent. Waiting for Gnosis to answer.")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Check Again" })).toBeVisible();
  },
};

/** The reward arrived on Gnosis. */
export const Arrived: Story = {
  args: {
    reward: {
      ...base,
      request: fulfilled,
      terms: terms({ approved: true, frozen: true }),
      creatorConsented: true,
      distribution: { entitlement: ENTITLEMENT, state: "delivered" },
      delivery: { ...sent, status: "received", receivedAt: 1792862400 },
    },
    availability: availability({
      attach: no("frozen"),
      approve: no("frozen"),
      freeze: no("frozen"),
      prepare: no("prepared"),
      dispatch: no("delivered"),
    }),
  },
};

/** Gnosis couldn't pay it: the reserve's allowance ran short, and a steward can send it again. */
export const WaitingOnAllowance: Story = {
  args: {
    reward: {
      ...base,
      request: fulfilled,
      terms: terms({ approved: true, frozen: true }),
      creatorConsented: true,
      distribution: { entitlement: ENTITLEMENT, state: "failed" },
      delivery: { ...sent, status: "waiting", shortOf: "allowance", receivedAt: null },
    },
    availability: availability({
      attach: no("frozen"),
      approve: no("frozen"),
      freeze: no("frozen"),
      prepare: no("prepared"),
      dispatch: ok,
    }),
  },
};

export const Unreadable: Story = {
  args: { reward: null, availability: availability({}) },
};
