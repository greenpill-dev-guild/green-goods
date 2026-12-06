import { describe, expect, it } from "vitest";

import type { PoolFundingDisbursement } from "../modules/commitment-pooling/pool-funding";
import {
  type BulkPayoutCandidate,
  type BulkPayoutEntry,
  planBulkPayouts,
  selectBulkPayoutCandidates,
  selectRecognitionEntries,
} from "../modules/commitment-pooling/settlement-bulk";
import type { Address } from "../types/domain";
import { commitmentFixture, contributorFixture } from "./test-utils/commitment-pooling-fixtures";

const GARDEN = "0xf401f34378384713222d1d21f63359cc4e8a858a" as Address;
const OTHER = "0xf7b892886998dae960d64a9db488336684f137a0" as Address;
const MARIA = "0x1111111111111111111111111111111111111111" as Address;
const JOAO = "0x2222222222222222222222222222222222222222" as Address;
const G = 10n ** 18n;

function kept(commitmentId: bigint, overrides = {}) {
  return commitmentFixture({
    commitmentId,
    onchainState: "FULFILLED",
    state: "FULFILLED",
    direction: "OFFER",
    counterpartyKind: "INDIVIDUAL",
    considerationRail: "CELO_SETTLEMENT",
    considerationAmount: 160n * G,
    payerGarden: GARDEN,
    ...overrides,
  });
}

function transfer(commitmentId: bigint, state: string, batchId: bigint | null = null) {
  return { commitmentId, state, batchId } as unknown as PoolFundingDisbursement;
}

describe("bulk payout candidates (PRD-1647)", () => {
  it("lists the garden's kept, G$-priced promises it pays and hasn't sent", () => {
    const candidates = selectBulkPayoutCandidates({
      garden: GARDEN,
      commitments: [
        kept(1n),
        kept(2n, { onchainState: "ACCEPTED", state: "ACCEPTED" }),
        kept(3n, { considerationRail: "NONE" }),
        kept(4n, { payerGarden: OTHER }),
        kept(5n, { considerationAmount: 0n }),
        kept(6n, { direction: "REQUEST", counterpartyKind: "GARDEN" }),
      ],
      disbursements: [],
    });
    expect(candidates.map((entry) => entry.commitmentId)).toEqual([1n, 6n]);
    expect(candidates[0]).toMatchObject({ kind: "CONTRIBUTOR_CONSIDERATION", amount: 160n * G });
    expect(candidates[1]?.kind).toBe("GARDEN_BENEFICIARY");
  });

  it("leaves a promise with anything past the queue to its own page, and keeps one only queued", () => {
    const candidates = selectBulkPayoutCandidates({
      garden: GARDEN,
      commitments: [kept(1n), kept(2n), kept(3n), kept(4n), kept(5n)],
      disbursements: [
        transfer(1n, "QUEUED"),
        transfer(2n, "DISPATCHED"),
        transfer(3n, "FAILED"),
        transfer(4n, "QUEUED", 3n),
      ],
    });
    expect(candidates.map((entry) => entry.commitmentId)).toEqual([1n, 5n]);
  });

  it("leaves out a contributor plan finalized with nothing payable, but not a beneficiary plan", () => {
    const zeroRow = { id: "row", amount: 0n, recipient: MARIA, disbursementId: null };
    const candidates = selectBulkPayoutCandidates({
      garden: GARDEN,
      commitments: [
        kept(1n),
        kept(2n),
        kept(3n, { direction: "REQUEST", counterpartyKind: "GARDEN" }),
      ],
      disbursements: [],
      payoutPlans: [
        // The garden kept the whole amount, so the module completed the plan at finalization.
        { commitmentId: 1n, finalized: true, rows: [zeroRow] },
        { commitmentId: 2n, finalized: false, rows: [zeroRow] },
        // A beneficiary plan carries no contributor rows and still has its payout to send.
        { commitmentId: 3n, finalized: true, rows: [] },
      ] as never,
    });
    expect(candidates.map((entry) => entry.commitmentId)).toEqual([2n, 3n]);
  });

  it("offers nothing while the paying Safe's transfers are unread, and hides what this visit sent", () => {
    expect(
      selectBulkPayoutCandidates({ garden: GARDEN, commitments: [kept(1n)], disbursements: null })
    ).toEqual([]);
    expect(
      selectBulkPayoutCandidates({
        garden: GARDEN,
        commitments: [kept(1n), kept(2n)],
        disbursements: [],
        sent: new Set(["1"]),
      }).map((entry) => entry.commitmentId)
    ).toEqual([2n]);
  });

  it("hands over the active roster in the ascending order the module validates", () => {
    expect(
      selectRecognitionEntries({
        contributors: [
          contributorFixture({ contributor: JOAO, recognitionWeightBps: 4000 }),
          contributorFixture({ contributor: MARIA, recognitionWeightBps: 6000 }),
          contributorFixture({
            contributor: "0x3333333333333333333333333333333333333333" as Address,
            active: false,
            recognitionWeightBps: 0,
          }),
        ],
      })
    ).toEqual([
      { contributor: MARIA, recognitionWeightBps: 6000 },
      { contributor: JOAO, recognitionWeightBps: 4000 },
    ]);
  });
});

function candidate(commitmentId: bigint): BulkPayoutCandidate {
  return { commitmentId, metadataCID: null, kind: "CONTRIBUTOR_CONSIDERATION", amount: 160n * G };
}

function entry(commitmentId: bigint, payouts: number): BulkPayoutEntry {
  return {
    candidate: candidate(commitmentId),
    payment: {} as BulkPayoutEntry["payment"],
    lines: Array.from({ length: payouts }, () => ({
      recipient: MARIA,
      amount: 10n * G,
      queued: null,
    })),
  };
}

const idsOf = (calls: BulkPayoutEntry[][]) =>
  calls.map((call) => call.map((item) => item.candidate.commitmentId));

describe("bulk payout plan (PRD-1647)", () => {
  it("fills each call by payouts, in order, and never splits a promise", () => {
    const plan = planBulkPayouts([entry(1n, 2), entry(2n, 2), entry(3n, 1), entry(4n, 3)], 5);
    expect(idsOf(plan.calls)).toEqual([[1n, 2n, 3n], [4n]]);
    expect(plan.skipped).toEqual([]);
  });

  it("leaves out what one call can't carry, what has nothing to send and what wasn't read", () => {
    const plan = planBulkPayouts(
      [entry(1n, 6), entry(2n, 0), { candidate: candidate(3n), unread: true }, entry(4n, 1)],
      5
    );
    expect(idsOf(plan.calls)).toEqual([[4n]]);
    expect(
      plan.skipped.map((skip) => [skip.candidate.commitmentId, skip.reason, skip.payouts])
    ).toEqual([
      [1n, "too-many-payouts", 6],
      [2n, "nothing-to-pay", 0],
      [3n, "unread", 0],
    ]);
  });
});
