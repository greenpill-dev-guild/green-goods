import type { Meta, StoryObj } from "@storybook/react";
import { STORY_NOW } from "../poolStoryActors";
import { storyPoolFunding } from "../poolStoryControllers";
import {
  STORY_BENEFICIARY_SAFE,
  storyCommitmentSettlement,
  storySettlementDisbursement,
  storySettlementPlan,
} from "../poolStorySettlement";
import { CommitmentSettlement } from "./CommitmentSettlement";

const meta: Meta<typeof CommitmentSettlement> = {
  title: "Admin/Pool/CommitmentSettlement",
  component: CommitmentSettlement,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "The G$ payout for one fulfilled, priced commitment: who pays whom how much, the settlement module's own sequence with its current step, the one act it accepts next behind a review, and every child disbursement with the acts its state still allows.",
      },
    },
  },
  args: { tone: "garden" },
  decorators: [
    (Story) => (
      <div className="max-w-xl p-4" data-tone="garden">
        <Story />
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof CommitmentSettlement>;

export const ReadyToCreatePlan: Story = {
  args: { settlement: storyCommitmentSettlement() },
};

export const PlanDraft: Story = {
  args: {
    settlement: storyCommitmentSettlement({
      chain: { payoutPlanId: 7n, plan: storySettlementPlan() },
    }),
  },
};

export const ReadyToPrepare: Story = {
  args: {
    settlement: storyCommitmentSettlement({
      chain: {
        payoutPlanId: 7n,
        plan: storySettlementPlan({ finalized: true, status: "PENDING" }),
      },
    }),
  },
};

export const QueuedForDispatch: Story = {
  args: {
    settlement: storyCommitmentSettlement({
      chain: {
        payoutPlanId: 7n,
        plan: storySettlementPlan({
          finalized: true,
          status: "PENDING",
          beneficiaryDisbursementId: 40n,
          preparedPayoutCount: 1,
        }),
        disbursements: [storySettlementDisbursement()],
      },
    }),
  },
};

const SENT_KEY = `0x${"ab".repeat(32)}` as const;
const SENT_MESSAGE = `0x${"ef".repeat(32)}` as const;
const sentPlan = () =>
  storySettlementPlan({
    finalized: true,
    status: "PENDING",
    beneficiaryDisbursementId: 40n,
    preparedPayoutCount: 1,
  });
const sentPayout = (secondsAgo: number) =>
  storySettlementDisbursement({
    state: "DISPATCHED",
    attempt: 1,
    dispatchedAt: Number(STORY_NOW) - secondsAgo,
    acknowledgmentPending: true,
    executionKey: SENT_KEY,
    commandMessageId: SENT_MESSAGE,
  });

/** The module's fee reserve can't pay to send this, so the step says why instead of failing in the wallet. */
export const HeldByFeeReserve: Story = {
  args: {
    settlement: storyCommitmentSettlement({
      chain: { payoutPlanId: 7n, plan: sentPlan(), disbursements: [storySettlementDisbursement()] },
      transferBlock: () => "command_reserve_low",
      funding: storyPoolFunding({
        snapshot: {
          ...storyPoolFunding().snapshot!,
          settlementReadiness: "unavailable",
          settlementUnavailableReasons: ["command_reserve_low"],
        },
      }),
    }),
  },
};

/** PRD-1648: sent five minutes ago and on its way. Processing, never "Blocked", and no Resend. */
export const InTransitToCelo: Story = {
  args: {
    settlement: storyCommitmentSettlement({
      chain: { payoutPlanId: 7n, plan: sentPlan(), disbursements: [sentPayout(300)] },
    }),
  },
};

/** Celo paid it; the confirmation is on its way back. Links to the CCIP message and Celo. */
export const PaidOnCeloConfirming: Story = {
  args: {
    settlement: storyCommitmentSettlement({
      chain: { payoutPlanId: 7n, plan: sentPlan(), disbursements: [sentPayout(1_800)] },
      celoExecution: () => ({
        status: "SUCCESS",
        executedAt: Number(STORY_NOW) - 900,
        txHash: `0x${"12".repeat(32)}`,
        acknowledgmentSent: true,
      }),
    }),
  },
};

/** Celo has had no record for hours: Resend shows, with why it can't pay twice. */
export const StuckResendOffered: Story = {
  args: {
    settlement: storyCommitmentSettlement({
      chain: { payoutPlanId: 7n, plan: sentPlan(), disbursements: [sentPayout(4 * 60 * 60)] },
    }),
  },
};

/** PRD-1647: once the module takes one-call payments, the whole payout is one Pay. */
export const PayInOneCall: Story = {
  args: {
    settlement: storyCommitmentSettlement({
      payInOneCall: true,
      paymentLines: [
        { recipient: STORY_BENEFICIARY_SAFE, amount: 250n * 10n ** 18n, queued: null },
      ],
      paymentFee: { sponsored: false, wei: 120_000_000_000_000n, unavailable: false },
    }),
  },
};

export const Complete: Story = {
  args: {
    settlement: storyCommitmentSettlement({
      chain: {
        payoutPlanId: 7n,
        plan: storySettlementPlan({
          finalized: true,
          status: "COMPLETE",
          beneficiaryDisbursementId: 40n,
          preparedPayoutCount: 1,
          confirmedPayoutCount: 1,
        }),
        disbursements: [storySettlementDisbursement({ state: "CONFIRMED", attempt: 1 })],
      },
    }),
  },
};

export const MemberPayoutBlockedByDeliveryGate: Story = {
  args: {
    settlement: storyCommitmentSettlement({
      chain: {
        kind: "CONTRIBUTOR_CONSIDERATION",
        payoutPlanId: 8n,
        plan: storySettlementPlan({
          payoutPlanId: 8n,
          payoutKind: "CONTRIBUTOR_CONSIDERATION",
          finalized: true,
          status: "PENDING",
          beneficiaryGarden: null,
          beneficiaryRecipient: null,
          beneficiaryAmount: 0n,
          contributorPayoutTotal: 250n * 10n ** 18n,
        }),
        rows: [
          {
            contributor: "0x1111111111111111111111111111111111111111",
            recipient: "0x1111111111111111111111111111111111111111",
            amount: 250n * 10n ** 18n,
            recognitionWeightBps: 10_000,
            paymentWeightBps: 10_000,
            disbursementId: null,
          },
        ],
        gardenerDeliveryEnabled: false,
      },
    }),
  },
};

export const MissingRole: Story = {
  args: {
    settlement: storyCommitmentSettlement({
      authority: {
        isPayerSteward: false,
        canDispatchOrRetry: false,
        canRequeueOrCancel: false,
        resolved: true,
      },
    }),
  },
};

export const Ineligible: Story = {
  args: {
    settlement: storyCommitmentSettlement({
      eligibility: { eligible: false, kind: null, blockers: ["no-celo-consideration"] },
    }),
  },
};
