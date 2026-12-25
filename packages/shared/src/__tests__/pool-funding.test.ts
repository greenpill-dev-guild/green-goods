import { describe, expect, it } from "vitest";

import {
  calculateEffectiveZodiacAllowance,
  calculateKnownTransferFeeBuffer,
  calculateUnknownSplitFeeBuffer,
  type PoolFundingCalculationInput,
  type PoolFundingDisbursement,
  type PoolFundingFeePolicy,
  type SettlementUnavailableReason,
  selectBatchTransferBlock,
  selectExceededTransferLimit,
  selectPoolFundingSnapshot,
  selectQueuedTransferBlock,
  selectTransferBlock,
} from "../modules/commitment-pooling/pool-funding";

const SAFE = "0x1111111111111111111111111111111111111111" as const;
const OTHER = "0x2222222222222222222222222222222222222222" as const;
const TOKEN = "0x3333333333333333333333333333333333333333" as const;

function disbursement(overrides: Partial<PoolFundingDisbursement> = {}): PoolFundingDisbursement {
  return {
    id: "42161-1",
    disbursementId: 1n,
    commitmentId: 10n,
    payoutPlanId: 3n,
    fundingId: null,
    kind: "CONTRIBUTOR_PAYOUT",
    source: SAFE,
    recipient: OTHER,
    amount: 100n,
    state: "QUEUED",
    executionKey: null,
    attempt: 1,
    ...overrides,
  };
}

function input(overrides: Partial<PoolFundingCalculationInput> = {}): PoolFundingCalculationInput {
  return {
    safe: SAFE,
    token: TOKEN,
    balance: { value: 1_000n, blockNumber: 50n, blockTimestamp: 2_000, readAt: 2_001 },
    ledgerReadAt: 2_000,
    ledgerFresh: true,
    ledgerAvailable: true,
    feePolicy: { maxFeeBps: 100, maxFeeAmount: 50n },
    feeQuotes: [],
    commitments: [],
    payoutPlans: [],
    fundings: [],
    disbursements: [],
    executions: [],
    commandExecutors: [],
    readiness: {
      accountConfigured: true,
      accountActive: true,
      routeConfigured: true,
      routeActive: true,
      routeMatches: true,
      sourcePaused: false,
      executorPaused: false,
      tokenPaused: false,
    },
    limits: {
      rolesAllowanceRemaining: 1_000n,
      periodAllowanceRemaining: 1_000n,
      maxTransferAmount: 500n,
      maxBatchAmount: 1_000n,
      batchSizeLimit: 20,
    },
    commandFeeReserve: { spendable: 10n, fee: 1n },
    nativeFeeBalance: 2n,
    acknowledgmentFeeReserveLow: false,
    ...overrides,
  };
}

describe("pool funding fee and allowance arithmetic", () => {
  it("applies sender-paid fee ceilings and conservative unknown-split rounding", () => {
    const policy = { maxFeeBps: 100, maxFeeAmount: 2n };
    expect(calculateKnownTransferFeeBuffer(999n, policy)).toBe(2n);
    expect(calculateUnknownSplitFeeBuffer(999n, policy)).toBe(9n);
  });

  it("matches Roles v2 interval refill and max-refill clamping", () => {
    expect(
      calculateEffectiveZodiacAllowance(
        { refill: 10n, maxRefill: 100n, period: 0n, timestamp: 100n, balance: 7n },
        1_000n
      )
    ).toBe(7n);
    expect(
      calculateEffectiveZodiacAllowance(
        { refill: 10n, maxRefill: 100n, period: 50n, timestamp: 100n, balance: 7n },
        149n
      )
    ).toBe(7n);
    expect(
      calculateEffectiveZodiacAllowance(
        { refill: 10n, maxRefill: 100n, period: 50n, timestamp: 100n, balance: 7n },
        260n
      )
    ).toBe(37n);
    expect(
      calculateEffectiveZodiacAllowance(
        { refill: 100n, maxRefill: 120n, period: 50n, timestamp: 100n, balance: 70n },
        260n
      )
    ).toBe(120n);
  });
});

describe("selectPoolFundingSnapshot", () => {
  it("never reports an unreadable balance as zero", () => {
    const snapshot = selectPoolFundingSnapshot(input({ balance: null }));
    expect(snapshot.balance).toBeNull();
    expect(snapshot.available).toBeNull();
    expect(snapshot.committed).toBeNull();
    expect(snapshot.fundingState).toBe("unavailable");
    expect(snapshot.fundingUnavailableReasons).toContain("balance_unreadable");
  });

  it("makes derived values unavailable while retaining a readable balance for a stale ledger", () => {
    const snapshot = selectPoolFundingSnapshot(input({ ledgerFresh: false }));
    expect(snapshot.balance?.value).toBe(1_000n);
    expect(snapshot.available).toBeNull();
    expect(snapshot.fundingUnavailableReasons).toContain("ledger_stale");
  });

  it("reserves finalized payout rows once without adding their child disbursements twice", () => {
    const child = disbursement();
    const snapshot = selectPoolFundingSnapshot(
      input({
        payoutPlans: [
          {
            id: "plan-3",
            payoutPlanId: 3n,
            commitmentId: 10n,
            finalized: true,
            payablePayoutCount: 1,
            rows: [
              { id: "row-1", amount: 100n, recipient: OTHER, disbursementId: 1n },
              { id: "row-2", amount: 50n, recipient: OTHER, disbursementId: null },
            ],
          },
        ],
        disbursements: [child],
      })
    );
    expect(snapshot.committed).toBe(150n);
    expect(snapshot.obligations).toHaveLength(1);
    expect(snapshot.available).toBe(849n);
  });

  it.each([
    "QUEUED",
    "FAILED",
    "DISPATCHED",
  ] as const)("keeps a %s finalized payout reserved", (state) => {
    const child = disbursement({ state, executionKey: state === "DISPATCHED" ? "0x1234" : null });
    const snapshot = selectPoolFundingSnapshot(
      input({
        payoutPlans: [
          {
            id: "plan-3",
            payoutPlanId: 3n,
            commitmentId: 10n,
            finalized: true,
            payablePayoutCount: 1,
            rows: [{ id: "row-1", amount: 100n, recipient: OTHER, disbursementId: 1n }],
          },
        ],
        disbursements: [child],
      })
    );
    expect(snapshot.committed).toBe(100n);
    if (state === "DISPATCHED") expect(snapshot.transit.dispatched).toBe(100n);
  });

  it("stops reserving a successful execution only after a newer balance block", () => {
    const child = disbursement({ state: "DISPATCHED", executionKey: "0x1234" });
    const base = {
      payoutPlans: [
        {
          id: "plan-3",
          payoutPlanId: 3n,
          commitmentId: 10n,
          finalized: true,
          payablePayoutCount: 1,
          rows: [{ id: "row-1", amount: 100n, recipient: OTHER, disbursementId: 1n }],
        },
      ],
      disbursements: [child],
      executions: [
        {
          executionKey: "0x1234" as const,
          status: "SUCCESS",
          createdAt: 2_000,
          acknowledgmentSent: false,
        },
      ],
    };
    expect(selectPoolFundingSnapshot(input(base)).committed).toBe(100n);
    const reflected = selectPoolFundingSnapshot(
      input({
        ...base,
        balance: { value: 900n, blockNumber: 51n, blockTimestamp: 2_001, readAt: 2_002 },
      })
    );
    expect(reflected.committed).toBe(0n);
    expect(reflected.transit.executedAwaitingConfirmation).toBe(100n);
  });

  it("uses the larger of open member funding and the finalized plan for one commitment", () => {
    const snapshot = selectPoolFundingSnapshot(
      input({
        payoutPlans: [
          {
            id: "plan-3",
            payoutPlanId: 3n,
            commitmentId: 10n,
            finalized: true,
            payablePayoutCount: 1,
            rows: [{ id: "row-1", amount: 80n, recipient: OTHER, disbursementId: null }],
          },
        ],
        fundings: [
          {
            id: "funding-4",
            fundingId: 4n,
            commitmentId: 10n,
            depositedAmount: 100n,
            state: "CONSUMED",
          },
        ],
      })
    );
    expect(snapshot.committed).toBe(100n);
  });

  it("does not count an accepted member-funded commitment as expected demand twice", () => {
    const snapshot = selectPoolFundingSnapshot(
      input({
        commitments: [
          {
            id: "commitment-10",
            commitmentId: 10n,
            state: "ACCEPTED",
            considerationRail: "CELO_SETTLEMENT",
            considerationAmount: 100n,
            considerationPaid: false,
          },
        ],
        fundings: [
          {
            id: "funding-4",
            fundingId: 4n,
            commitmentId: 10n,
            depositedAmount: 100n,
            state: "DEPOSIT_RECORDED",
          },
        ],
      })
    );
    expect(snapshot.committed).toBe(100n);
    expect(snapshot.expected).toBe(0n);
    expect(snapshot.obligations).toHaveLength(1);
  });

  it("releases consumed member funding after its linked payout is reflected in the Safe balance", () => {
    const child = disbursement({ state: "DISPATCHED", executionKey: "0x1234" });
    const snapshot = selectPoolFundingSnapshot(
      input({
        commitments: [
          {
            id: "commitment-10",
            commitmentId: 10n,
            state: "FULFILLED",
            considerationRail: "CELO_SETTLEMENT",
            considerationAmount: 100n,
            considerationPaid: false,
            consumedFundingId: 4n,
          },
        ],
        payoutPlans: [
          {
            id: "plan-3",
            payoutPlanId: 3n,
            commitmentId: 10n,
            finalized: true,
            payablePayoutCount: 1,
            rows: [{ id: "row-1", amount: 100n, recipient: OTHER, disbursementId: 1n }],
          },
        ],
        fundings: [
          {
            id: "funding-4",
            fundingId: 4n,
            commitmentId: 10n,
            depositedAmount: 100n,
            state: "CONSUMED",
          },
        ],
        disbursements: [child],
        executions: [
          {
            executionKey: "0x1234",
            status: "SUCCESS",
            createdAt: 1_999,
            acknowledgmentSent: false,
          },
        ],
      })
    );
    expect(snapshot.committed).toBe(0n);
  });

  it("reserves standalone funding, loan principal, and unlinked refunds by disbursement id", () => {
    const snapshot = selectPoolFundingSnapshot(
      input({
        disbursements: [
          disbursement({
            disbursementId: 1n,
            commitmentId: null,
            payoutPlanId: null,
            kind: "FUNDING",
            amount: 10n,
          }),
          disbursement({
            disbursementId: 2n,
            commitmentId: null,
            payoutPlanId: null,
            kind: "LOAN_PRINCIPAL",
            amount: 20n,
          }),
          disbursement({
            disbursementId: 3n,
            commitmentId: null,
            payoutPlanId: null,
            kind: "REFUND",
            amount: 30n,
          }),
        ],
      })
    );
    expect(snapshot.committed).toBe(60n);
    expect(snapshot.obligations).toHaveLength(3);
  });

  it("shows incoming Protocol funding without adding it to availability", () => {
    const snapshot = selectPoolFundingSnapshot(
      input({
        disbursements: [
          disbursement({
            commitmentId: null,
            payoutPlanId: null,
            source: OTHER,
            recipient: SAFE,
            kind: "FUNDING",
            amount: 200n,
          }),
        ],
      })
    );
    expect(snapshot.transit.incoming).toBe(200n);
    expect(snapshot.committed).toBe(0n);
    expect(snapshot.available).toBe(1_000n);
  });

  it("classifies insufficient, low, healthy, and no-demand from authorized and expected demand", () => {
    const expected = {
      id: "commitment-8",
      commitmentId: 8n,
      state: "ACCEPTED",
      considerationRail: "CELO_SETTLEMENT",
      considerationAmount: 100n,
      considerationPaid: false,
    };
    const authorized = disbursement({ commitmentId: null, payoutPlanId: null, amount: 100n });
    expect(
      selectPoolFundingSnapshot(
        input({
          balance: { value: 100n, blockNumber: 1n, blockTimestamp: 2_000, readAt: 2_001 },
          disbursements: [authorized],
        })
      ).fundingState
    ).toBe("insufficient");
    expect(
      selectPoolFundingSnapshot(
        input({
          balance: { value: 150n, blockNumber: 1n, blockTimestamp: 2_000, readAt: 2_001 },
          disbursements: [authorized],
          commitments: [expected],
        })
      ).fundingState
    ).toBe("low");
    expect(selectPoolFundingSnapshot(input({ commitments: [expected] })).fundingState).toBe(
      "healthy"
    );
    expect(selectPoolFundingSnapshot(input()).fundingState).toBe("no-demand");
  });

  it("keeps financial health separate from paused and exhausted settlement readiness", () => {
    const snapshot = selectPoolFundingSnapshot(
      input({
        readiness: {
          ...input().readiness,
          tokenPaused: true,
          executorPaused: true,
        },
        limits: { ...input().limits, rolesAllowanceRemaining: 0n },
      })
    );
    expect(snapshot.fundingState).toBe("no-demand");
    expect(snapshot.settlementReadiness).toBe("unavailable");
    expect(snapshot.settlementUnavailableReasons).toEqual(
      expect.arrayContaining(["executor_paused", "token_paused", "roles_allowance_exhausted"])
    );
  });

  // The module keeps its floor whole, so a reserve above the floor but short of one fee sends
  // nothing. TAS Hub's payouts stopped there on 18 December 2026: 0.000109 ETH over the floor
  // against a 0.000141 ETH fee.
  it.each([
    ["short of one fee", { spendable: 109_423n, fee: 140_934n }, true],
    ["at the module's floor", { spendable: 0n, fee: null }, true],
    ["exactly one fee", { spendable: 140_934n, fee: 140_934n }, false],
    ["with no quote to judge it by", { spendable: 1n, fee: null }, false],
    // Arbitrum refuses a send it can't pay for before anything is spent, so unread holds nothing.
    ["unread", null, false],
  ])("a cross-chain fee reserve %s", (_name, commandFeeReserve, low) => {
    const { settlementUnavailableReasons } = selectPoolFundingSnapshot(
      input({ commandFeeReserve })
    );
    expect(settlementUnavailableReasons.includes("command_reserve_low")).toBe(low);
  });

  it("reports transfer and batch cap breaches without subtracting either cap from liquidity", () => {
    const snapshot = selectPoolFundingSnapshot(
      input({
        disbursements: [
          disbursement({
            disbursementId: 1n,
            commitmentId: null,
            payoutPlanId: null,
            batchId: 9n,
            amount: 300n,
          }),
          disbursement({
            disbursementId: 2n,
            commitmentId: null,
            payoutPlanId: null,
            batchId: 9n,
            amount: 300n,
          }),
        ],
        limits: {
          ...input().limits,
          maxTransferAmount: 250n,
          maxBatchAmount: 500n,
        },
      })
    );
    expect(snapshot.settlementUnavailableReasons).toEqual(
      expect.arrayContaining(["transfer_cap_exceeded", "batch_cap_exceeded"])
    );
    expect(snapshot.available).toBe(394n);
  });

  it("checks transfer caps per payout instead of against the aggregate plan", () => {
    const snapshot = selectPoolFundingSnapshot(
      input({
        payoutPlans: [
          {
            id: "plan-3",
            payoutPlanId: 3n,
            commitmentId: 10n,
            finalized: true,
            payablePayoutCount: 1,
            rows: [
              { id: "row-1", amount: 300n, recipient: OTHER, disbursementId: null },
              { id: "row-2", amount: 300n, recipient: OTHER, disbursementId: null },
            ],
          },
        ],
        feeQuotes: [
          { id: "row-1", amount: 300n, fee: 0n, senderPays: true, recipient: OTHER },
          { id: "row-2", amount: 300n, fee: 0n, senderPays: true, recipient: OTHER },
        ],
        limits: { ...input().limits, maxTransferAmount: 500n },
      })
    );
    expect(snapshot.settlementUnavailableReasons).not.toContain("transfer_cap_exceeded");
  });

  it("checks pending commands against remaining Roles and period allowances", () => {
    const pending = disbursement({ commitmentId: null, payoutPlanId: null });
    const snapshot = selectPoolFundingSnapshot(
      input({
        disbursements: [pending],
        feeQuotes: [{ id: pending.id, amount: 100n, fee: 1n, senderPays: true, recipient: OTHER }],
        limits: {
          ...input().limits,
          rolesAllowanceRemaining: 50n,
          periodAllowanceRemaining: 100n,
        },
      })
    );
    expect(snapshot.settlementUnavailableReasons).toEqual(
      expect.arrayContaining(["roles_allowance_insufficient", "period_allowance_insufficient"])
    );
  });

  it("checks the live batch-size limit", () => {
    const first = disbursement({
      disbursementId: 1n,
      commitmentId: null,
      payoutPlanId: null,
      batchId: 9n,
    });
    const second = disbursement({
      id: "42161-2",
      disbursementId: 2n,
      commitmentId: null,
      payoutPlanId: null,
      batchId: 9n,
    });
    const snapshot = selectPoolFundingSnapshot(
      input({
        disbursements: [first, second],
        feeQuotes: [first, second].map((row) => ({
          id: row.id,
          amount: row.amount,
          fee: 0n,
          senderPays: true,
          recipient: row.recipient,
        })),
        limits: { ...input().limits, batchSizeLimit: 1 },
      })
    );
    expect(snapshot.settlementUnavailableReasons).toContain("batch_size_exceeded");
  });

  it.each([
    "maxTransferAmount",
    "maxBatchAmount",
    "batchSizeLimit",
  ] as const)("fails settlement readiness when %s is unreadable", (limit) => {
    const snapshot = selectPoolFundingSnapshot(
      input({ limits: { ...input().limits, [limit]: null } })
    );
    expect(snapshot.settlementReadiness).toBe("unavailable");
    expect(snapshot.settlementUnavailableReasons).toContain("caps_unreadable");
  });

  it("rejects receiver-paid, failed, and above-policy GoodDollar fee quotes", () => {
    const snapshot = selectPoolFundingSnapshot(
      input({
        feeQuotes: [
          { id: "a", amount: 100n, fee: 2n, senderPays: false, recipient: OTHER },
          { id: "b", amount: 100n, fee: null, senderPays: null, recipient: OTHER },
          { id: "c", amount: 100n, fee: 5n, senderPays: true, recipient: OTHER },
        ],
      })
    );
    expect(snapshot.settlementUnavailableReasons).toEqual(
      expect.arrayContaining(["receiver_paid_fee", "fee_quote_unavailable", "fee_policy_breach"])
    );
  });

  it("allows a zero-fee receiver-paid quote", () => {
    const pending = disbursement({ commitmentId: null, payoutPlanId: null });
    const snapshot = selectPoolFundingSnapshot(
      input({
        disbursements: [pending],
        feeQuotes: [
          { id: pending.id, amount: pending.amount, fee: 0n, senderPays: false, recipient: OTHER },
        ],
      })
    );
    expect(snapshot.settlementUnavailableReasons).not.toContain("receiver_paid_fee");
  });

  it("marks authorized underfunding as financially and operationally unavailable", () => {
    const pending = disbursement({ commitmentId: null, payoutPlanId: null });
    const snapshot = selectPoolFundingSnapshot(
      input({
        balance: { value: 50n, blockNumber: 50n, blockTimestamp: 2_000, readAt: 2_001 },
        disbursements: [pending],
        feeQuotes: [
          { id: pending.id, amount: pending.amount, fee: 0n, senderPays: true, recipient: OTHER },
        ],
      })
    );
    expect(snapshot.fundingState).toBe("insufficient");
    expect(snapshot.settlementReadiness).toBe("unavailable");
    expect(snapshot.settlementUnavailableReasons).toContain("insufficient_authorized_balance");
  });

  it.each([
    [true, "acknowledgment_reserve_low"],
    [null, "acknowledgment_reserve_unreadable"],
  ] as const)("reports acknowledgment reserve readiness when the live probe is %s", (low, reason) => {
    const snapshot = selectPoolFundingSnapshot(input({ acknowledgmentFeeReserveLow: low }));
    expect(snapshot.settlementUnavailableReasons).toContain(reason);
  });

  it("marks a confirmed row without a successful Celo execution as an inconsistent ledger", () => {
    const child = disbursement({ state: "CONFIRMED", executionKey: "0x1234" });
    const snapshot = selectPoolFundingSnapshot(
      input({
        payoutPlans: [
          {
            id: "plan-3",
            payoutPlanId: 3n,
            commitmentId: 10n,
            finalized: true,
            payablePayoutCount: 1,
            rows: [{ id: "row-1", amount: 100n, recipient: OTHER, disbursementId: 1n }],
          },
        ],
        disbursements: [child],
      })
    );
    expect(snapshot.available).toBeNull();
    expect(snapshot.fundingUnavailableReasons).toContain("ledger_inconsistent");
  });
});

describe("selectExceededTransferLimit", () => {
  /** A funding read whose four limits all sit at 1,000 unless a row says otherwise. */
  function fundingRead({
    cap = 1_000n,
    period = 1_000n,
    roles = 1_000n,
    balance = 1_000n,
    isError = false,
    hasStaleBalance = false,
    unread = false,
  }: {
    cap?: bigint | null;
    period?: bigint | null;
    roles?: bigint | null;
    balance?: bigint | null;
    isError?: boolean;
    hasStaleBalance?: boolean;
    unread?: boolean;
  }) {
    return {
      snapshot: unread
        ? null
        : {
            balance:
              balance === null
                ? null
                : { value: balance, blockNumber: 50n, blockTimestamp: 2_000, readAt: 2_001 },
            limits: {
              ...input().limits,
              maxTransferAmount: cap,
              periodAllowanceRemaining: period,
              rolesAllowanceRemaining: roles,
            },
          },
      isError,
      hasStaleBalance,
    };
  }

  /**
   * Queued transfer #8 of 900 and a whole read of it: every limit at 2,000, no fee,
   * a policy that allows any fee up to the amount, and nothing holding the Safe.
   */
  function queuedRead({
    quote = { fee: 0n, senderPays: true },
    limits = {},
    reasons = [],
    feePolicy = { maxFeeBps: 10_000, maxFeeAmount: 2_000n },
    recordedOnCelo = false,
    executorPaused = false,
    dispatched = recordedOnCelo,
    commandExecutor = { paused: executorPaused },
    indexAttempt = 0,
    indexState,
    batchId = null,
  }: {
    quote?: { fee: bigint | null; senderPays: boolean | null } | null;
    limits?: Parameters<typeof fundingRead>[0];
    reasons?: readonly SettlementUnavailableReason[];
    feePolicy?: PoolFundingFeePolicy | null;
    /** Celo has stored a failed execution of the transfer's current command. */
    recordedOnCelo?: boolean;
    executorPaused?: boolean | null;
    /** The transfer's command went out, so a send of it is a resend. */
    dispatched?: boolean;
    /** The executor that command was recorded for; null when the read couldn't show it. */
    commandExecutor?: { paused: boolean | null } | null;
    /** The attempt the index lists for the transfer. */
    indexAttempt?: number;
    /** The index row's state when it isn't the queued or dispatched one `dispatched` implies; it keeps its command. */
    indexState?: "QUEUED" | "FAILED";
    batchId?: bigint | null;
  }) {
    const read = fundingRead({
      cap: 2_000n,
      period: 2_000n,
      roles: 2_000n,
      balance: 2_000n,
      ...limits,
    });
    const executionKey = `0x${"cd".repeat(32)}` as const;
    return {
      ...read,
      snapshot: {
        ...read.snapshot!,
        disbursements: [
          {
            id: "42161-8",
            disbursementId: 8n,
            state: indexState ?? (dispatched ? "DISPATCHED" : "QUEUED"),
            executionKey: dispatched || indexState ? executionKey : null,
            attempt: indexAttempt,
            batchId,
          },
        ] as PoolFundingDisbursement[],
        executions: recordedOnCelo
          ? [{ executionKey, status: "FAILED", createdAt: 1, acknowledgmentSent: false }]
          : [],
        executorPaused,
        commandExecutors:
          dispatched && commandExecutor
            ? [{ executionKey, executor: null, paused: commandExecutor.paused }]
            : [],
        feeQuotes: quote ? [{ id: "42161-8", amount: 900n, recipient: null, ...quote }] : [],
        feePolicy,
        settlementUnavailableReasons: [...reasons],
      },
    };
  }

  it.each([
    ["lets an amount equal to every limit through", {}, 1_000n, null],
    ["names the per-transfer cap", { cap: 500n }, 501n, "transfer_cap"],
    ["names the period allowance", { period: 500n }, 501n, "period_allowance"],
    ["names the Safe allowance", { roles: 500n }, 501n, "roles_allowance"],
    ["names the Safe balance", { balance: 500n }, 501n, "balance"],
    ["names the smallest of several limits", { cap: 700n, balance: 300n }, 800n, "balance"],
    ["treats an exhausted allowance as read, not unread", { period: 0n }, 1n, "period_allowance"],
    [
      "ignores limits that were not read",
      { cap: null, period: null, roles: null, balance: null },
      5_000n,
      null,
    ],
    [
      "still applies a read limit beside an unread one",
      { cap: null, period: 500n },
      600n,
      "period_allowance",
    ],
    ["ignores a snapshot left by a failed refresh", { cap: 500n, isError: true }, 600n, null],
    [
      "ignores a stale balance and keeps the other limits",
      { cap: 700n, balance: 300n, hasStaleBalance: true },
      800n,
      "transfer_cap",
    ],
    ["passes before the first read", { unread: true }, 1n, null],
  ] as const)("%s", (_name, read, amount, expected) => {
    expect(selectExceededTransferLimit(fundingRead(read), amount)).toBe(expected);
  });

  // Celo refuses only after the CCIP fee is spent, so a send waits for a whole read.
  it.each([
    ["a whole read that fits", {}, 1_000n, null],
    ["a limit the amount is over", { cap: 500n }, 501n, "transfer_cap"],
    ["no read yet", { unread: true }, 1n, "limits_unread"],
    ["a snapshot left by a failed refresh", { isError: true }, 1n, "limits_unread"],
    ["a stale balance", { hasStaleBalance: true }, 1n, "limits_unread"],
    ["an unread balance", { balance: null }, 1n, "limits_unread"],
    ["an unread cap", { cap: null }, 1n, "limits_unread"],
    ["an unread period allowance", { period: null }, 1n, "limits_unread"],
    ["an unread Safe allowance", { roles: null }, 1n, "limits_unread"],
  ] as const)("selectTransferBlock: %s", (_name, read, amount, expected) => {
    expect(selectTransferBlock(fundingRead(read), amount)).toBe(expected);
  });

  // A dispatch spends the CCIP fee, so it also needs the transfer's own quote: Celo debits
  // the amount plus a sender-paid fee, and refuses one the receiver would pay.
  it.each([
    ["a quote with no fee", { fee: 0n, senderPays: false }, { cap: 1_000n }, null],
    ["a debit that just fits", { fee: 100n, senderPays: true }, { cap: 1_000n }, null],
    ["a fee over the cap", { fee: 101n, senderPays: true }, { cap: 1_000n }, "transfer_cap"],
    ["a fee over the balance", { fee: 101n, senderPays: true }, { balance: 1_000n }, "balance"],
    [
      "a fee over the period",
      { fee: 101n, senderPays: true },
      { period: 1_000n },
      "period_allowance",
    ],
    ["a fee beside the Safe allowance", { fee: 101n, senderPays: true }, { roles: 900n }, null],
    ["a receiver-paid fee", { fee: 1n, senderPays: false }, {}, "limits_unread"],
    ["an unread fee", { fee: null, senderPays: true }, {}, "limits_unread"],
    ["unread fee terms", { fee: 1n, senderPays: null }, {}, "limits_unread"],
    ["no quote", null, {}, "limits_unread"],
  ] as const)("selectQueuedTransferBlock: %s", (_name, quote, limits, expected) => {
    expect(
      selectQueuedTransferBlock(queuedRead({ quote, limits }), { disbursementId: 8n, amount: 900n })
    ).toBe(expected);
  });

  // Resending a batch resends every member: each must fit alone, and together they draw down the
  // same allowances and balance (PRD-1647).
  it("selectBatchTransferBlock: checks a batch's members alone and together", () => {
    const base = queuedRead({
      limits: { cap: 1_000n, period: 5_000n, roles: 5_000n, balance: 1_500n },
      batchId: 3n,
    });
    const [row] = base.snapshot.disbursements;
    const [quote] = base.snapshot.feeQuotes;
    const read = {
      ...base,
      snapshot: {
        ...base.snapshot,
        disbursements: [
          ...base.snapshot.disbursements,
          { ...row!, id: "42161-9", disbursementId: 9n },
        ],
        feeQuotes: [...base.snapshot.feeQuotes, { ...quote!, id: "42161-9" }],
      },
    };
    const member = (disbursementId: bigint, amount = 900n) => ({
      disbursementId,
      amount,
      batchId: 3n,
    });
    // Each 900 fits the 1,000 cap and the 1,500 balance alone; the two together don't.
    expect(selectBatchTransferBlock(read, [member(8n)])).toBeNull();
    expect(selectBatchTransferBlock(read, [member(8n), member(9n)])).toBe("balance");
    expect(selectBatchTransferBlock(read, [member(8n), member(9n, 1_100n)])).toBe("transfer_cap");
  });

  // Celo refuses these apart from any limit, and only after the CCIP fee is spent.
  it.each([
    ["an inactive route", { reasons: ["inactive_route"] }, "inactive_route"],
    ["a paused executor", { reasons: ["executor_paused"] }, "executor_paused"],
    ["a paused token", { reasons: ["token_paused"] }, "token_paused"],
    ["an empty fee reserve", { reasons: ["command_reserve_low"] }, "command_reserve_low"],
    ["an executor nobody could read", { reasons: ["executor_unreadable"] }, "executor_unreadable"],
    ["a token nobody could read", { reasons: ["token_unreadable"] }, "token_unreadable"],
    [
      "a pause ahead of a limit the amount is over",
      { reasons: ["token_paused"], limits: { cap: 500n } },
      "token_paused",
    ],
    [
      "a pause the read shows beside a limit it couldn't read",
      { reasons: ["executor_paused"], limits: { cap: null } },
      "executor_paused",
    ],
    [
      "an inactive route the read shows beside a stale balance",
      { reasons: ["inactive_route"], limits: { hasStaleBalance: true } },
      "inactive_route",
    ],
    [
      "nothing a snapshot kept from a failed refresh says, not even a pause",
      { reasons: ["token_paused"], limits: { isError: true } },
      "limits_unread",
    ],
    [
      "a fee over the policy's share of the amount",
      { quote: { fee: 10n, senderPays: true }, feePolicy: { maxFeeBps: 100, maxFeeAmount: 50n } },
      "fee_policy_breach",
    ],
    [
      "a fee over the policy's flat ceiling",
      { quote: { fee: 10n, senderPays: true }, feePolicy: { maxFeeBps: 10_000, maxFeeAmount: 9n } },
      "fee_policy_breach",
    ],
    [
      "a fee exactly at the policy",
      { quote: { fee: 9n, senderPays: true }, feePolicy: { maxFeeBps: 100, maxFeeAmount: 9n } },
      null,
    ],
    [
      "no fee under a policy that allows none",
      { feePolicy: { maxFeeBps: 0, maxFeeAmount: 0n } },
      null,
    ],
    ["an unread fee policy", { feePolicy: null }, "fee_policy_unavailable"],
    ["another transfer's fee over the policy", { reasons: ["fee_policy_breach"] }, null],
  ] as const)("selectQueuedTransferBlock holds %s", (_name, read, expected) => {
    expect(selectQueuedTransferBlock(queuedRead(read), { disbursementId: 8n, amount: 900n })).toBe(
      expected
    );
  });

  // Celo answers a command it already recorded without a preflight or a debit, so a
  // resend there only waits on the executor, which refuses every message while paused.
  it.each([
    [
      "a fee over the policy",
      { quote: { fee: 10n, senderPays: true }, feePolicy: { maxFeeBps: 100, maxFeeAmount: 50n } },
      null,
    ],
    ["an inactive route", { reasons: ["inactive_route"] }, null],
    ["a paused token", { reasons: ["token_paused"] }, null],
    ["a limit the amount is over", { limits: { cap: 500n } }, null],
    ["a limit nobody could read", { limits: { period: null } }, null],
    ["a paused executor", { executorPaused: true }, "executor_paused"],
    ["an executor nobody could read", { executorPaused: null }, "executor_unreadable"],
    ["a snapshot kept from a failed refresh", { limits: { isError: true } }, "limits_unread"],
  ] as const)("selectQueuedTransferBlock, for a command Celo already recorded: %s", (_name, read, expected) => {
    expect(
      selectQueuedTransferBlock(queuedRead({ ...read, recordedOnCelo: true }), {
        disbursementId: 8n,
        amount: 900n,
      })
    ).toBe(expected);
  });

  // During a route change's grace window a resend goes to the executor its command was
  // recorded for, which may not be the current one the Safe's readiness describes.
  it.each([
    [
      "a paused previous executor, while the current one runs",
      { commandExecutor: { paused: true } },
      "executor_paused",
    ],
    [
      "nothing for a paused current executor the command doesn't go to",
      { reasons: ["executor_paused"], executorPaused: true, commandExecutor: { paused: false } },
      null,
    ],
    [
      "a recorded executor nobody could read",
      { commandExecutor: { paused: null } },
      "executor_unreadable",
    ],
    [
      "a command whose executor the read couldn't show",
      { commandExecutor: null },
      "executor_unreadable",
    ],
  ] as const)("selectQueuedTransferBlock, for a resend, holds %s", (_name, read, expected) => {
    for (const recordedOnCelo of [false, true]) {
      expect(
        selectQueuedTransferBlock(queuedRead({ ...read, dispatched: true, recordedOnCelo }), {
          disbursementId: 8n,
          amount: 900n,
        })
      ).toBe(expected);
    }
  });

  // The reserve is priced for a new payout, on today's route; a resend pays for its own command.
  it("selectQueuedTransferBlock: never holds a resend on the price of a new payout", () => {
    for (const recordedOnCelo of [false, true]) {
      expect(
        selectQueuedTransferBlock(
          queuedRead({ reasons: ["command_reserve_low"], dispatched: true, recordedOnCelo }),
          { disbursementId: 8n, amount: 900n }
        )
      ).toBeNull();
    }
  });

  it("selectQueuedTransferBlock: holds a resend the caller's read shows requeued, until the index agrees", () => {
    // The index still lists the old command; the caller's read already has the transfer
    // queued, whose dispatch goes to the current executor, not the recorded one.
    const read = queuedRead({ dispatched: true, commandExecutor: { paused: false } });
    expect(
      selectQueuedTransferBlock(read, { disbursementId: 8n, amount: 900n, state: "QUEUED" })
    ).toBe("limits_unread");
    expect(
      selectQueuedTransferBlock(read, { disbursementId: 8n, amount: 900n, state: "DISPATCHED" })
    ).toBe(null);
  });

  it("selectQueuedTransferBlock: holds a resend the index is one attempt behind on, until it catches up", () => {
    // Attempt 1 failed on Celo, and the transfer was requeued and dispatched again from outside
    // the panel. The index still lists attempt 1, whose command Celo recorded, so the duplicate
    // branch would let the resend through; it carries attempt 2's command, which Celo hasn't
    // recorded, and could be refused after the CCIP fee is spent.
    const read = queuedRead({
      dispatched: true,
      recordedOnCelo: true,
      commandExecutor: { paused: false },
      indexAttempt: 0,
    });
    const send = (attempt: number) =>
      selectQueuedTransferBlock(read, {
        disbursementId: 8n,
        amount: 900n,
        state: "DISPATCHED",
        attempt,
      });
    expect(send(1)).toBe("limits_unread");
    expect(send(0)).toBe(null);
  });

  it("selectQueuedTransferBlock: holds a send while the index shows the last attempt failed and not yet its requeue", () => {
    // The index recorded Celo's failure of attempt 0 and keeps its command, which Celo recorded.
    // The chain has the transfer requeued at attempt 1, and maybe dispatched again: either send
    // carries a command Celo hasn't seen, so the recorded one can't vouch for it.
    const read = queuedRead({ recordedOnCelo: true, indexState: "FAILED", indexAttempt: 0 });
    for (const state of ["DISPATCHED", "QUEUED"]) {
      expect(
        selectQueuedTransferBlock(read, { disbursementId: 8n, amount: 900n, state, attempt: 1 })
      ).toBe("limits_unread");
    }
  });

  it("selectQueuedTransferBlock: checks a first dispatch in full even when an earlier command was recorded", () => {
    // A requeued transfer the index has caught up on still carries its old, recorded command.
    // A dispatch sends a new one, so it gets the preflight: here, a fee over the policy.
    const read = queuedRead({
      recordedOnCelo: true,
      indexState: "QUEUED",
      indexAttempt: 1,
      quote: { fee: 10n, senderPays: true },
      feePolicy: { maxFeeBps: 100, maxFeeAmount: 50n },
    });
    expect(
      selectQueuedTransferBlock(read, {
        disbursementId: 8n,
        amount: 900n,
        state: "QUEUED",
        attempt: 1,
      })
    ).toBe("fee_policy_breach");
  });

  it("selectQueuedTransferBlock: leaves batch members' attempts alone, since the index gives them the batch's", () => {
    // A disbursement requeued once and later batched is at attempt 1 on chain, while the index
    // copies the new batch's attempt 0 onto it. Comparing them would hold it for good.
    const read = queuedRead({ batchId: 3n, indexAttempt: 0 });
    expect(
      selectQueuedTransferBlock(read, {
        disbursementId: 8n,
        amount: 900n,
        state: "QUEUED",
        attempt: 1,
        batchId: 3n,
      })
    ).toBe(null);
  });

  it("selectQueuedTransferBlock: compares attempts for a transfer the chain shows out of its old batch", () => {
    // A requeue takes a transfer out of its batch on chain, but the index keeps the old batch id.
    // Batch membership comes from the caller's read, so a lagging row still gets compared.
    const read = queuedRead({
      dispatched: true,
      recordedOnCelo: true,
      commandExecutor: { paused: false },
      batchId: 3n,
      indexAttempt: 1,
    });
    expect(
      selectQueuedTransferBlock(read, {
        disbursementId: 8n,
        amount: 900n,
        state: "DISPATCHED",
        attempt: 2,
        batchId: null,
      })
    ).toBe("limits_unread");
  });

  it("selectQueuedTransferBlock: holds a transfer the read doesn't list", () => {
    const funding = queuedRead({});
    funding.snapshot.disbursements = [];
    expect(selectQueuedTransferBlock(funding, { disbursementId: 8n, amount: 1n })).toBe(
      "limits_unread"
    );
  });
});
