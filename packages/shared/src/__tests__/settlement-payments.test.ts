import { describe, expect, it } from "vitest";

import type { CommitmentSettlementChainState } from "../modules/commitment-pooling/data-settlement-chain";
import { selectPaymentTransferBlock } from "../modules/commitment-pooling/pool-funding";
import { hashRecognitionSnapshot } from "../modules/commitment-pooling/settlement";
import {
  buildCommitmentPayment,
  selectPaymentFundingBlock,
  selectPaymentLines,
} from "../modules/commitment-pooling/settlement-payments";
import {
  type SettlementCeloExecution,
  type SettlementChainDisbursement,
  type SettlementChainPlan,
  type SettlementWorkflowInput,
  selectSettlementWorkflow,
} from "../modules/commitment-pooling/settlement-workflow";
import type { Address } from "../types/domain";

const VIEWER = "0x04d60647836bca09c37b379550038bdaafd82503" as Address;
const MARIA = "0x1111111111111111111111111111111111111111" as Address;
const JOAO = "0x2222222222222222222222222222222222222222" as Address;
const KEY = `0x${"cd".repeat(32)}` as `0x${string}`;
const NOW = 1_756_000_000;
const G = 10n ** 18n;

function plan(overrides: Partial<SettlementChainPlan> = {}): SettlementChainPlan {
  return {
    payoutPlanId: 7n,
    payoutKind: "CONTRIBUTOR_CONSIDERATION",
    status: "PENDING",
    finalized: true,
    source: VIEWER,
    token: VIEWER,
    declaredAmount: 100n * G,
    gardenRetainedAmount: 0n,
    contributorPayoutTotal: 100n * G,
    beneficiaryGarden: null,
    beneficiaryRecipient: null,
    beneficiaryAmount: 0n,
    beneficiaryDisbursementId: null,
    payablePayoutCount: 1,
    preparedPayoutCount: 1,
    confirmedPayoutCount: 0,
    failedPayoutCount: 0,
    cancelledPayoutCount: 0,
    ...overrides,
  };
}

function payout(overrides: Partial<SettlementChainDisbursement> = {}): SettlementChainDisbursement {
  return {
    disbursementId: 40n,
    kind: "CONTRIBUTOR_CONSIDERATION",
    contributor: MARIA,
    recipient: MARIA,
    amount: 100n * G,
    state: "QUEUED",
    batchId: null,
    attempt: 0,
    failureCode: null,
    cancelledFromState: null,
    dispatchedAt: null,
    acknowledgmentPending: false,
    executionKey: null,
    commandMessageId: null,
    ...overrides,
  };
}

function sent(dispatchedAt: number, overrides: Partial<SettlementChainDisbursement> = {}) {
  return payout({
    state: "DISPATCHED",
    dispatchedAt,
    acknowledgmentPending: true,
    executionKey: KEY,
    commandMessageId: `0x${"ef".repeat(32)}`,
    ...overrides,
  });
}

function input(overrides: Partial<SettlementWorkflowInput> = {}): SettlementWorkflowInput {
  return {
    kind: "CONTRIBUTOR_CONSIDERATION",
    plan: null,
    rows: [],
    disbursements: [],
    gardenerDeliveryEnabled: true,
    sourcePaused: false,
    payerAccountActive: true,
    beneficiaryAccountActive: null,
    recognitionReady: true,
    authority: {
      viewer: VIEWER,
      isPayerSteward: true,
      canDispatchOrRetry: true,
      canRequeueOrCancel: true,
    },
    isOnline: true,
    chainRead: "ready",
    isActing: false,
    proposalPending: false,
    transferBlock: () => null,
    celoExecution: () => null,
    payInOneCall: true,
    paymentBlock: null,
    now: NOW,
    ...overrides,
  };
}

const paidOnCelo: SettlementCeloExecution = {
  status: "SUCCESS",
  executedAt: NOW - 600,
  txHash: `0x${"12".repeat(32)}`,
  acknowledgmentSent: true,
};

describe("one-call payment workflow (PRD-1647)", () => {
  it("offers one Pay for a kept commitment with no plan yet: no plan, finalize, prepare or dispatch steps", () => {
    const workflow = selectSettlementWorkflow(input());
    expect(workflow.steps.map((step) => step.id)).toEqual(["pay", "acknowledgement"]);
    expect(workflow.nextAction).toEqual({ kind: "pay" });
    expect(workflow.blockers).toEqual([]);
  });

  it("resumes a plan the step-by-step path left half done with the same one Pay", () => {
    const unfinalized = selectSettlementWorkflow(input({ plan: plan({ finalized: false }) }));
    expect(unfinalized.nextAction).toEqual({ kind: "pay" });
    const queued = selectSettlementWorkflow(input({ plan: plan(), disbursements: [payout()] }));
    expect(queued.nextAction).toEqual({ kind: "pay" });
    // A one-call payout dispatches what it queues; its rows offer no dispatch of their own.
    expect(queued.disbursements[0]?.actions.dispatch).toBe(false);
  });

  it("is pending, never blocked, while the payment is signing or confirming", () => {
    const workflow = selectSettlementWorkflow(input({ isActing: true }));
    expect(workflow.steps[0]).toEqual({ id: "pay", status: "pending", blockers: [] });
    expect(workflow.nextAction).toBeNull();
    expect(workflow.blockers).toEqual([]);
  });

  it("names every real blocker the steps it runs would meet", () => {
    const workflow = selectSettlementWorkflow(
      input({
        recognitionReady: false,
        gardenerDeliveryEnabled: false,
        sourcePaused: true,
        paymentBlock: "balance",
        authority: {
          viewer: VIEWER,
          isPayerSteward: false,
          canDispatchOrRetry: false,
          canRequeueOrCancel: false,
        },
      })
    );
    expect(workflow.steps[0]?.status).toBe("current");
    expect(workflow.blockers).toEqual([
      "missing-payer-steward",
      "source-paused",
      "gardener-delivery-disabled",
      "recognition-unready",
      "funding-over-limit",
    ]);
    expect(workflow.nextAction).toBeNull();
  });

  it("is done once the payout went out, and waits on Celo without anything to press", () => {
    const workflow = selectSettlementWorkflow(
      input({ plan: plan(), disbursements: [sent(NOW - 300)] })
    );
    expect(workflow.steps.map((step) => step.status)).toEqual(["done", "pending"]);
    expect(workflow.nextAction).toBeNull();
    expect(workflow.disbursements[0]?.display).toBe("in-transit");
  });

  it("leaves a verified failure to a deliberate requeue, then pays it again", () => {
    const failed = selectSettlementWorkflow(
      input({
        plan: plan({ status: "FAILED", failedPayoutCount: 1 }),
        disbursements: [payout({ state: "FAILED", failureCode: 2 })],
      })
    );
    expect(failed.nextAction).toBeNull();
    expect(failed.disbursements[0]?.actions).toMatchObject({ requeue: true, retry: false });

    const requeued = selectSettlementWorkflow(
      input({ plan: plan(), disbursements: [payout({ attempt: 1 })] })
    );
    expect(requeued.nextAction).toEqual({ kind: "pay" });
  });

  it("is complete for a plan with nothing payable", () => {
    const workflow = selectSettlementWorkflow(
      input({ plan: plan({ payablePayoutCount: 0, preparedPayoutCount: 0 }) })
    );
    expect(workflow.complete).toBe(true);
    expect(workflow.nextAction).toBeNull();
  });
});

describe("delivery states and Resend (PRD-1648)", () => {
  const view = (overrides: Partial<SettlementWorkflowInput>) =>
    selectSettlementWorkflow(input({ plan: plan(), ...overrides })).disbursements[0]!;

  it("tells in transit, paid on Celo, refused on Celo, late and unread apart", () => {
    expect(view({ disbursements: [sent(NOW - 300)] }).display).toBe("in-transit");
    expect(
      view({ disbursements: [sent(NOW - 300)], celoExecution: () => paidOnCelo }).display
    ).toBe("executed-confirming");
    expect(
      view({
        disbursements: [sent(NOW - 300)],
        celoExecution: () => ({ ...paidOnCelo, status: "FAILED" }),
      }).display
    ).toBe("refused-confirming");
    // An index that hasn't caught up is late, never failed.
    expect(view({ disbursements: [sent(NOW - 2 * 60 * 60)] }).display).toBe("delivery-delayed");
    expect(view({ disbursements: [sent(NOW - 300)], celoExecution: () => undefined }).display).toBe(
      "status-unknown"
    );
    expect(view({ disbursements: [payout({ state: "CONFIRMED" })] }).display).toBe("confirmed");
  });

  it("never offers Resend while the first send may still land or its outcome is unknown", () => {
    const soon = view({ disbursements: [sent(NOW - 2 * 60 * 60)] });
    expect(soon.resendReason).toBe("in-flight");
    expect(soon.actions.retry).toBe(false);

    const unread = view({
      disbursements: [sent(NOW - 6 * 60 * 60)],
      celoExecution: () => undefined,
    });
    expect(unread.resendReason).toBe("celo-unread");
    expect(unread.actions.retry).toBe(false);

    // Celo already ran it: a resend would only cost a fee, and the answer is on its way.
    const ran = view({ disbursements: [sent(NOW - 6 * 60 * 60)], celoExecution: () => paidOnCelo });
    expect(ran.resendReason).toBe("celo-ran");
    expect(ran.actions.retry).toBe(false);
  });

  it("offers Resend only once Celo has had no record for hours, when it cannot pay twice", () => {
    const stuck = view({ disbursements: [sent(NOW - 4 * 60 * 60)] });
    expect(stuck.resendReason).toBe("no-celo-record");
    expect(stuck.actions.retry).toBe(true);
    // The paying Safe still has to show it can send before the fee is spent.
    const held = view({ disbursements: [sent(NOW - 4 * 60 * 60)], transferBlock: () => "balance" });
    expect(held.actions.retry).toBe(false);
    expect(held.retryBlocker).toBe("funding-over-limit");
  });

  it("keeps the payout's trail ids for its links", () => {
    const shown = view({ disbursements: [sent(NOW - 300)], celoExecution: () => paidOnCelo });
    expect(shown.disbursement.commandMessageId).toMatch(/^0x(ef){32}$/);
    expect(shown.celo?.txHash).toBe(paidOnCelo.txHash);
  });
});

describe("payment lines and the call they build", () => {
  const chain = (overrides: Partial<CommitmentSettlementChainState>) =>
    ({
      kind: "CONTRIBUTOR_CONSIDERATION",
      payoutPlanId: null,
      plan: null,
      rows: [],
      disbursements: [],
      beneficiaryAccount: null,
      ...overrides,
    }) as unknown as CommitmentSettlementChainState;

  it("splits the declared amount by recognition before a plan exists, as the module will", () => {
    const lines = selectPaymentLines({
      chain: chain({}),
      kind: "CONTRIBUTOR_CONSIDERATION",
      declaredAmount: 100n * G,
      recognitionEntries: [
        { contributor: MARIA, recognitionWeightBps: 7000 },
        { contributor: JOAO, recognitionWeightBps: 3000 },
      ],
    });
    expect(lines).toEqual([
      { recipient: MARIA, amount: 70n * G, queued: null },
      { recipient: JOAO, amount: 30n * G, queued: null },
    ]);
  });

  it("leaves out a payout already sent or batched", () => {
    const lines = selectPaymentLines({
      chain: chain({
        plan: plan({ payablePayoutCount: 2 }),
        rows: [
          {
            contributor: MARIA,
            recipient: MARIA,
            amount: 70n * G,
            recognitionWeightBps: 7000,
            paymentWeightBps: 7000,
            disbursementId: 40n,
          },
          {
            contributor: JOAO,
            recipient: JOAO,
            amount: 30n * G,
            recognitionWeightBps: 3000,
            paymentWeightBps: 3000,
            disbursementId: 41n,
          },
        ],
        disbursements: [sent(NOW - 300), payout({ disbursementId: 41n, recipient: JOAO })],
      }),
      kind: "CONTRIBUTOR_CONSIDERATION",
      declaredAmount: 100n * G,
      recognitionEntries: [],
    });
    expect(lines).toEqual([
      { recipient: JOAO, amount: 30n * G, queued: { disbursementId: 41n, attempt: 0 } },
    ]);
  });

  it("builds the default-split payment with the recognition hash the module checks", () => {
    const entries = [{ contributor: MARIA, recognitionWeightBps: 10_000 }];
    const payment = buildCommitmentPayment({
      chainId: 42161,
      commitmentId: 9n,
      kind: "CONTRIBUTOR_CONSIDERATION",
      recognitionEntries: entries,
    });
    expect(payment).toEqual({
      commitmentId: 9n,
      recognitionEntries: entries,
      recognitionSnapshotHash: hashRecognitionSnapshot({
        chainId: 42161,
        commitmentId: 9n,
        entries,
      }),
      payouts: [],
      gardenRetainedAmount: 0n,
      reasonCID: "",
    });
    const beneficiary = buildCommitmentPayment({
      chainId: 42161,
      commitmentId: 9n,
      kind: "GARDEN_BENEFICIARY",
      recognitionEntries: entries,
    });
    expect(beneficiary.recognitionEntries).toEqual([]);
    expect(beneficiary.recognitionSnapshotHash).toBe(`0x${"0".repeat(64)}`);
  });
});

describe("the paying Safe's limits for a payment not queued yet", () => {
  const funding = (overrides: Record<string, unknown> = {}) => ({
    isError: false,
    hasStaleBalance: false,
    snapshot: {
      balance: { value: 1_000n * G },
      limits: {
        maxTransferAmount: 100n * G,
        periodAllowanceRemaining: 500n * G,
        rolesAllowanceRemaining: 500n * G,
      },
      settlementUnavailableReasons: [],
      ...overrides,
    },
  });

  it("checks each payout against the per-transfer cap and their total against the rest", () => {
    // Three payouts under the cap each, together under every other limit.
    expect(selectPaymentTransferBlock(funding() as never, [90n * G, 90n * G, 90n * G])).toBeNull();
    expect(selectPaymentTransferBlock(funding() as never, [120n * G])).toBe("transfer_cap");
    expect(
      selectPaymentTransferBlock(funding() as never, [
        100n * G,
        100n * G,
        100n * G,
        100n * G,
        100n * G,
        100n * G,
      ])
    ).toBe("period_allowance");
  });

  it("holds a payment it can't read, and names what Celo would refuse first", () => {
    expect(selectPaymentTransferBlock({ ...funding(), snapshot: null } as never, [1n])).toBe(
      "limits_unread"
    );
    expect(
      selectPaymentTransferBlock(
        funding({ settlementUnavailableReasons: ["executor_paused"] }) as never,
        [1n]
      )
    ).toBe("executor_paused");
  });

  it("holds a payout already queued whose fee Celo's policy refuses, as a dispatch would", () => {
    const line = { recipient: MARIA, amount: 90n * G, queued: { disbursementId: 40n, attempt: 0 } };
    const read = funding({
      disbursements: [
        { id: "42161-40", disbursementId: 40n, state: "QUEUED", executionKey: null, attempt: 0 },
      ],
      executions: [],
      commandExecutors: [],
      executorPaused: false,
      feeQuotes: [
        { id: "42161-40", amount: 90n * G, recipient: null, fee: 2n * G, senderPays: true },
      ],
      feePolicy: { maxFeeBps: 100, maxFeeAmount: G },
    });
    expect(selectPaymentFundingBlock(read as never, [line])).toBe("fee_policy_breach");
    // A payout not prepared yet has no quote, so only the limits apply.
    expect(selectPaymentFundingBlock(read as never, [{ ...line, queued: null }])).toBeNull();
  });

  it("counts queued payouts' quoted fees in the total the balance must cover", () => {
    // Two queued 500 G$ payouts, each with a 10 G$ sender-paid fee: 510 G$ each fits alone, but
    // the 1,015 G$ balance can't cover the 1,020 G$ Celo debits for both.
    const lines = [40n, 41n].map((disbursementId) => ({
      recipient: MARIA,
      amount: 500n * G,
      queued: { disbursementId, attempt: 0 },
    }));
    const read = funding({
      balance: { value: 1_015n * G },
      limits: {
        maxTransferAmount: 1_000n * G,
        periodAllowanceRemaining: 5_000n * G,
        rolesAllowanceRemaining: 5_000n * G,
      },
      disbursements: [40n, 41n].map((disbursementId) => ({
        id: `42161-${disbursementId}`,
        disbursementId,
        state: "QUEUED",
        executionKey: null,
        attempt: 0,
      })),
      executions: [],
      commandExecutors: [],
      executorPaused: false,
      feeQuotes: [40n, 41n].map((disbursementId) => ({
        id: `42161-${disbursementId}`,
        amount: 500n * G,
        recipient: null,
        fee: 10n * G,
        senderPays: true,
      })),
      feePolicy: { maxFeeBps: 1_000, maxFeeAmount: 50n * G },
    });
    expect(selectPaymentFundingBlock(read as never, lines.slice(0, 1))).toBeNull();
    expect(selectPaymentFundingBlock(read as never, lines)).toBe("balance");
  });

  it("counts payouts already sent that Celo hasn't run yet, from any earlier visit", () => {
    // 600 G$ left this Safe's queue earlier and hasn't been debited on Celo: a new 500 G$ payout
    // fits the 1,000 G$ balance alone, but not beside it.
    const line = { recipient: MARIA, amount: 500n * G, queued: null };
    const read = (dispatched: bigint) =>
      funding({
        balance: { value: 1_000n * G },
        limits: {
          maxTransferAmount: 1_000n * G,
          periodAllowanceRemaining: 5_000n * G,
          rolesAllowanceRemaining: 5_000n * G,
        },
        transit: { dispatched, executedAwaitingConfirmation: 0n, incoming: 0n },
      });
    expect(selectPaymentFundingBlock(read(0n) as never, [line])).toBeNull();
    expect(selectPaymentFundingBlock(read(600n * G) as never, [line])).toBe("balance");
  });
});
