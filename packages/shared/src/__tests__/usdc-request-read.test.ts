import { describe, expect, it, vi } from "vitest";
import { zeroAddress, type Address } from "viem";
import { readUsdcRequestReward } from "../modules/commitment-pooling/data-usdc-request";
import type { readSettlementFunction } from "../modules/commitment-pooling/data-settlement-chain";
import { hashRecognitionSnapshot } from "../modules/commitment-pooling/settlement";
import { gardenRewardPayment } from "../modules/commitment-pooling/reward-payer";

const garden = "0xA2DF8Eb73444A3f3cf9b8E3749313C7471d7D5E3";
const payment = gardenRewardPayment(42161, garden)!;
const commitment = {
  chainId: 42161,
  commitmentId: 19n,
  metadataCID: "test-request-cid",
  direction: "REQUEST",
  payerGarden: garden,
  considerationRail: "ARBITRUM_EXTERNAL",
  considerationSource: payment.safe,
  considerationToken: payment.token,
  considerationAmount: 20_000_000n,
} as const;
const entries = [
  { contributor: "0x1111111111111111111111111111111111111111", recognitionWeightBps: 6000 },
  { contributor: "0x2222222222222222222222222222222222222222", recognitionWeightBps: 4000 },
] as const;
const input = { commitment, rewardVersion: 2, entries };
const actual = {
  metadataCID: commitment.metadataCID,
  direction: 1,
  state: 5,
  counterpartyKind: 1,
  contributorsFrozen: true,
  eligibleContributorCount: 2,
  payerGarden: garden,
  considerationPaid: false,
  consideration: { rail: 1, source: payment.safe, token: payment.token, amount: 20_000_000n },
};
function chain(
  record: Record<string, unknown> = actual,
  canonicalHash = hashRecognitionSnapshot({ ...commitment, entries }),
  paid = new Map<unknown, Address>()
) {
  return vi.fn<typeof readSettlementFunction>(async ({ functionName, args }) => {
    if (functionName === "getCommitment") return record;
    if (functionName === "validateRecognitionSnapshot") return canonicalHash;
    if (functionName === "paidBy") return paid.get(args?.[0]) ?? zeroAddress;
    throw new Error(`unexpected read: ${functionName}`);
  });
}

describe("readUsdcRequestReward", () => {
  it("uses verified frozen recognition without a G$ plan and reconciles individual deliveries", async () => {
    const paid = new Map<unknown, Address>();
    const rpc = chain(actual, undefined, paid);
    const before = await readUsdcRequestReward(input, rpc);
    expect(before?.owed.map((row) => row.amount)).toEqual([12_000_000n, 8_000_000n]);
    expect(rpc.mock.calls.map(([call]) => call.functionName)).toEqual([
      "getCommitment",
      "validateRecognitionSnapshot",
      "paidBy",
      "paidBy",
    ]);
    paid.set(before!.shares[1]!.shareId, payment.safe);
    const partial = await readUsdcRequestReward(input, rpc);
    expect(partial?.remaining).toBe(12_000_000n);
    expect(partial?.owed.map((row) => row.recipient)).toEqual([entries[0].contributor]);
  });
  it("requires reconciliation when an external payment overlaps an individual delivery", async () => {
    const before = await readUsdcRequestReward(input, chain());
    const paid = new Map([[before!.shares[1]!.shareId, payment.safe]]);
    const conflict = await readUsdcRequestReward(
      input,
      chain({ ...actual, considerationPaid: true }, undefined, paid)
    );
    expect(conflict).toMatchObject({ remaining: null, owed: [], needsReconciliation: true });
    expect(conflict?.shares[1]?.paidBy).toBe(payment.safe);
  });
  it("keeps a confirmed recipient visible and blocks payment when another receipt read fails", async () => {
    const rpc = chain();
    const split = await readUsdcRequestReward(input, rpc);
    const paidId = split!.shares[1]!.shareId;
    const read: typeof readSettlementFunction = async (call) => {
      if (call.functionName !== "paidBy") return rpc(call);
      if (call.args?.[0] === paidId) return payment.safe;
      throw new Error("receipt unavailable");
    };
    const reward = await readUsdcRequestReward(input, read);
    expect(reward?.shares.map((row) => row.paidBy)).toEqual([undefined, payment.safe]);
    expect(reward).toMatchObject({ remaining: null, owed: [], needsReconciliation: false });
  });
  it("blocks stale terms, mutable or incomplete recognition, and mismatched canonical results before reading receipts", async () => {
    for (const patch of [
      { metadataCID: "other" },
      { state: 3 },
      { counterpartyKind: 0 },
      { contributorsFrozen: false },
      { eligibleContributorCount: 3 },
      { consideration: { ...actual.consideration, amount: 19_000_000n } },
    ]) {
      const rpc = chain({ ...actual, ...patch });
      expect(await readUsdcRequestReward(input, rpc)).toBeNull();
      expect(rpc).toHaveBeenCalledTimes(1);
    }
    const wrong = chain(actual, "0xdead");
    expect(await readUsdcRequestReward(input, wrong)).toBeNull();
    expect(wrong).toHaveBeenCalledTimes(2);
    expect(await readUsdcRequestReward({ ...input, rewardVersion: undefined }, wrong)).toBeNull();
    expect(wrong).toHaveBeenCalledTimes(2);
  });
});
