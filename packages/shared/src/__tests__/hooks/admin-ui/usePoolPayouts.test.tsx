/** @vitest-environment happy-dom */

import { act, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { usePoolPayouts } from "../../../hooks/admin-ui/pool/usePoolPayouts";
import type { PoolFundingSnapshot } from "../../../modules/commitment-pooling/pool-funding";
import { BatchConfirmationPendingError } from "../../../modules/transactions/batch-types";
import {
  ReceiptWaitLimitError,
  TransactionConfirmationPendingError,
} from "../../../modules/transactions/types";
import type { Address } from "../../../types/domain";
import {
  commitmentDetailFixture,
  commitmentFixture,
  contributorFixture,
} from "../../test-utils/commitment-pooling-fixtures";
import { MOCK_ADDRESSES } from "../../test-utils/mock-factories";
import { renderHookWithProviders } from "../../test-utils/render-helpers";

const GARDEN = "0xf401f34378384713222d1d21f63359cc4e8a858a" as Address;
const MARIA = "0x1111111111111111111111111111111111111111" as Address;
const G = 10n ** 18n;

const mocks = vi.hoisted(() => ({
  support: "supported" as "supported" | "unsupported" | undefined,
  authMode: "wallet" as "wallet" | "passkey",
  mutateAsync: vi.fn(),
  /** The module's settlement state per promise; none has a plan unless a test says so. */
  plans: new Map<bigint, { amount: bigint }>(),
}));

vi.mock("../../../hooks/commitment-pooling/useSettlement", () => ({
  useSettlementPaymentsSupport: () => mocks.support,
  useSettlementMutation: () => ({ mutateAsync: mocks.mutateAsync, isPending: false }),
}));
vi.mock("../../../hooks/blockchain/useTransactionSender", () => ({
  useTransactionSender: () => ({ authMode: mocks.authMode }),
}));
vi.mock("../../../modules/commitment-pooling/data-settlement-chain", () => ({
  readCommitmentSettlementChainState: async (input: { commitmentId: bigint }) => {
    const recorded = mocks.plans.get(input.commitmentId);
    return {
      kind: "CONTRIBUTOR_CONSIDERATION",
      plan: recorded ? { declaredAmount: recorded.amount, finalized: true } : null,
      rows: recorded
        ? [{ contributor: MARIA, recipient: MARIA, amount: recorded.amount, disbursementId: null }]
        : [],
      disbursements: [],
      beneficiaryAccount: null,
    };
  },
}));
vi.mock("../../../modules/commitment-pooling/data-commitments", () => ({
  getCommitmentDetail: async (_chainId: number, commitmentId: bigint) =>
    commitmentDetailFixture({
      contributors: [
        contributorFixture({ commitmentId, contributor: MARIA, recognitionWeightBps: 10_000 }),
      ],
    }),
}));

const safe = {
  balance: { value: 100_000n * G, blockNumber: 1n, blockTimestamp: 1, readAt: 1 },
  limits: {
    maxTransferAmount: 1_000n * G,
    periodAllowanceRemaining: 100_000n * G,
    rolesAllowanceRemaining: 100_000n * G,
  },
  disbursements: [],
  executions: [],
  settlementUnavailableReasons: [],
} as unknown as PoolFundingSnapshot;

function kept(count: number) {
  return Array.from({ length: count }, (_, index) =>
    commitmentFixture({
      commitmentId: BigInt(index + 1),
      onchainState: "FULFILLED",
      state: "FULFILLED",
      direction: "OFFER",
      counterpartyKind: "INDIVIDUAL",
      considerationRail: "CELO_SETTLEMENT",
      considerationAmount: 160n * G,
      payerGarden: GARDEN,
    })
  );
}

/** Prepares the ticked promises as the review does, then pays the plan as Send Payouts does. */
async function payAll(result: { current: ReturnType<typeof usePoolPayouts> }) {
  const plan = await result.current.prepare(
    result.current.candidates.map((entry) => entry.commitmentId)
  );
  return result.current.pay(plan);
}

function render(count: number) {
  const funding = {
    snapshot: safe,
    isError: false,
    refetch: async () => ({ data: safe, isError: false }),
  };
  const commitments = kept(count);
  return renderHookWithProviders(() =>
    usePoolPayouts({ chainId: 42161, garden: GARDEN, commitments, funding })
  );
}

describe("usePoolPayouts (PRD-1647)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.support = "supported";
    mocks.authMode = "wallet";
    mocks.plans.clear();
    let call = 0;
    mocks.mutateAsync.mockImplementation(async () => ({
      hash: `0x${(++call).toString(16).padStart(64, "0")}`,
      sponsored: false,
    }));
  });

  it("pays twenty promises from a wallet in two signatures, one call each", async () => {
    const { result } = render(20);
    await waitFor(() => expect(result.current.available).toBe(true));
    expect(result.current.perCall).toBe(10);

    await act(async () => {
      await payAll(result);
    });
    expect(mocks.mutateAsync).toHaveBeenCalledTimes(2);
    const first = mocks.mutateAsync.mock.calls[0]?.[0];
    expect(first.action).toBe("payCommitments");
    expect(first.payments).toHaveLength(10);
    expect(first.payments[0].recognitionEntries).toEqual([
      { contributor: MARIA, recognitionWeightBps: 10_000 },
    ]);
    expect(result.current.run?.done).toBe(true);
    expect(result.current.run?.calls.map((call) => call.status)).toEqual(["sent", "sent"]);
    // What this visit sent leaves the list before the index catches up.
    expect(result.current.candidates).toEqual([]);
  });

  it("sends a passkey's payouts in smaller sponsored calls", async () => {
    mocks.authMode = "passkey";
    const { result } = render(20);
    await waitFor(() => expect(result.current.available).toBe(true));
    expect(result.current.sponsored).toBe(true);
    await act(async () => {
      await payAll(result);
    });
    expect(mocks.mutateAsync.mock.calls.map((call) => call[0].payments.length)).toEqual([
      5, 5, 5, 5,
    ]);
  });

  it("stops at the first failed signature and keeps the rest waiting", async () => {
    mocks.mutateAsync
      .mockResolvedValueOnce({ hash: `0x${"1".padStart(64, "0")}`, sponsored: false })
      .mockRejectedValueOnce(new Error("User rejected the request"));
    const { result } = render(25);
    await waitFor(() => expect(result.current.available).toBe(true));
    await act(async () => {
      await payAll(result);
    });
    expect(mocks.mutateAsync).toHaveBeenCalledTimes(2);
    expect(result.current.run?.calls.map((call) => call.status)).toEqual([
      "sent",
      "failed",
      "waiting",
    ]);
    expect(result.current.candidates).toHaveLength(15);
  });

  const pendingHash = `0x${"2".repeat(64)}` as const;

  it.each([
    {
      scenario: "a wallet receipt timeout",
      authMode: "wallet",
      error: new ReceiptWaitLimitError(120_000, { hash: pendingHash }),
    },
    {
      scenario: "a wallet receipt RPC failure",
      authMode: "wallet",
      error: new TransactionConfirmationPendingError({
        hash: pendingHash,
        sponsored: false,
        confirmation: "pending",
      }),
    },
    {
      scenario: "a passkey send the bundler never answered",
      authMode: "passkey",
      error: new TransactionConfirmationPendingError({
        hash: pendingHash,
        sponsored: true,
        confirmation: "pending",
        broadcastReference: { kind: "user-operation", hash: pendingHash, chainId: 42161 },
      }),
    },
    {
      scenario: "an unconfirmed passkey batch",
      authMode: "passkey",
      error: new BatchConfirmationPendingError({
        status: "unresolved",
        reference: {
          kind: "user-operation",
          hash: pendingHash,
          chainId: 42161,
          account: MOCK_ADDRESSES.deployer,
        },
        receipts: [],
        sponsored: true,
      }),
    },
  ] as const)("holds a payout and the remaining calls after $scenario", async ({
    authMode,
    error,
  }) => {
    mocks.authMode = authMode;
    mocks.mutateAsync
      .mockResolvedValueOnce({ hash: `0x${"1".repeat(64)}`, sponsored: false })
      .mockRejectedValueOnce(error);
    const { result } = render(25);
    await waitFor(() => expect(result.current.available).toBe(true));
    const plan = await result.current.prepare(
      result.current.candidates.map((entry) => entry.commitmentId)
    );

    await act(async () => {
      await result.current.pay(plan);
    });

    const calls = result.current.run?.calls ?? [];
    expect(calls.slice(0, 3).map((call) => call.status)).toEqual([
      "sent",
      "still-confirming",
      "waiting",
    ]);
    expect(calls[1]?.hash).toBe(authMode === "wallet" ? pendingHash : undefined);
    expect(result.current.run?.done).toBe(false);
    expect(result.current.isPaying).toBe(false);

    await act(async () => {
      await result.current.pay(plan);
    });
    expect(mocks.mutateAsync).toHaveBeenCalledTimes(2);
  });

  it("counts what earlier calls in the run sent against the Safe's allowance", async () => {
    // 160 G$ per promise: the first call of ten (1,600) fits a 2,000 allowance, the second doesn't.
    const tight = {
      ...safe,
      limits: { ...safe.limits, periodAllowanceRemaining: 2_000n * G },
    } as PoolFundingSnapshot;
    const funding = {
      snapshot: tight,
      isError: false,
      refetch: async () => ({ data: tight, isError: false }),
    };
    const commitments = kept(20);
    const { result } = renderHookWithProviders(() =>
      usePoolPayouts({ chainId: 42161, garden: GARDEN, commitments, funding })
    );
    await waitFor(() => expect(result.current.available).toBe(true));
    await act(async () => {
      await payAll(result);
    });
    expect(mocks.mutateAsync).toHaveBeenCalledTimes(1);
    expect(result.current.run?.calls.map((call) => call.status)).toEqual(["sent", "failed"]);
    // The card says why: the Safe held it before any signature was asked for.
    expect(result.current.run?.calls[1]?.blocker).toBe("funding-over-limit");
  });

  it("checks the Safe's limits against a plan's recorded split, not the default one", async () => {
    // The default split would send 160 G$; the plan already on chain sends 1,200 G$ to one
    // gardener, over the 1,000 G$ per-transfer cap.
    mocks.plans.set(1n, { amount: 1_200n * G });
    const { result } = render(1);
    await waitFor(() => expect(result.current.available).toBe(true));
    let plan: Awaited<ReturnType<typeof result.current.prepare>> | undefined;
    await act(async () => {
      plan = await result.current.prepare([1n]);
    });
    expect(plan?.calls[0]?.[0]?.lines.map((line) => line.amount)).toEqual([1_200n * G]);
    await act(async () => {
      if (plan) await result.current.pay(plan);
    });
    expect(mocks.mutateAsync).not.toHaveBeenCalled();
    expect(result.current.run?.calls[0]?.blocker).toBe("funding-over-limit");
  });

  it("reports a Safe's proposal as proposed, not as sent", async () => {
    mocks.mutateAsync.mockResolvedValue({
      hash: `0x${"a".repeat(64)}`,
      sponsored: false,
      confirmation: "pending",
    });
    const { result } = render(3);
    await waitFor(() => expect(result.current.available).toBe(true));
    await act(async () => {
      await payAll(result);
    });
    expect(result.current.run?.calls.map((call) => call.status)).toEqual(["proposed"]);
    // Proposed once this visit, never twice.
    expect(result.current.candidates).toEqual([]);
  });

  it("leaves out a promise whose finalized plan has nothing left to send", async () => {
    const settled = {
      ...safe,
      payoutPlans: [
        {
          id: "plan-1",
          payoutPlanId: 7n,
          commitmentId: 1n,
          finalized: true,
          payablePayoutCount: 0,
          rows: [{ id: "row-1", amount: 0n, recipient: MARIA, disbursementId: null }],
        },
      ],
    } as PoolFundingSnapshot;
    const funding = {
      snapshot: settled,
      isError: false,
      refetch: async () => ({ data: settled, isError: false }),
    };
    const commitments = kept(2);
    const { result } = renderHookWithProviders(() =>
      usePoolPayouts({ chainId: 42161, garden: GARDEN, commitments, funding })
    );
    await waitFor(() => expect(result.current.available).toBe(true));
    expect(result.current.candidates.map((entry) => entry.commitmentId)).toEqual([2n]);
  });

  it("offers nothing until the deployed module takes one-call payments", async () => {
    mocks.support = "unsupported";
    const { result } = render(3);
    expect(result.current.available).toBe(false);
  });
});
