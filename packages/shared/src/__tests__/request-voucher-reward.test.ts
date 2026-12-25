import { encodeFunctionData, keccak256, stringToBytes } from "viem";
import { describe, expect, it, vi } from "vitest";
import { readRequestVoucherReward } from "../modules/commitment-pooling/request-voucher-reward-read";
import {
  REQUEST_REWARD_RECOGNITION_POLICY,
  requestRecognitionEntries,
  requestRewardAvailability,
  requestRewardCall,
  type RequestRewardRoute,
  type RequestVoucherReward,
} from "../modules/commitment-pooling/request-voucher-reward";
import type { ServiceChainRead } from "../modules/commitment-pooling/service-access-chain";
import { hashRecognitionSnapshot } from "../modules/commitment-pooling/settlement";
import type { GraphQLReader } from "../modules/data/graphql-client";

vi.mock("../modules/data/graphql-client", () => ({
  greenGoodsIndexer: { query: vi.fn().mockResolvedValue({ data: {} }) },
}));

const a = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as const;
const STEWARD = a(1);
const APPROVER = a(2);
const CREATOR = a(3);
const ISSUER = a(4);
const TOKEN = a(5);
const OTHER = a(6);
const ENTITLEMENT = `0x${"e".repeat(64)}` as const;
const PAYLOAD = `0x${"b".repeat(64)}` as const;
const MESSAGE = `0x${"c".repeat(64)}` as const;
const TERMS_HASH = `0x${"d".repeat(64)}` as const;
const ZERO_HASH = `0x${"0".repeat(64)}` as const;

const route: RequestRewardRoute = {
  sourceChainId: 42161,
  core: a(100),
  module: a(101),
  adapter: a(102),
  garden: a(103),
  voucher: {
    token: TOKEN,
    symbol: "TSV",
    decimals: 6,
    destinationChainId: 100,
    issuer: ISSUER,
    approver: APPROVER,
  },
};
const TSV20 = 20_000_000n;

function reward(patch: Partial<RequestVoucherReward> = {}): RequestVoucherReward {
  return {
    route,
    commitmentId: 7n,
    request: { state: "REQUESTED", creator: CREATOR, cycleId: 3n, metadataCID: "bafyrequest" },
    paused: false,
    feeReady: true,
    terms: null,
    creatorConsented: false,
    distribution: null,
    delivery: null,
    ...patch,
  };
}
const terms = (patch: Partial<NonNullable<RequestVoucherReward["terms"]>> = {}) => ({
  revision: 1n,
  totalUnits: TSV20,
  approved: false,
  frozen: false,
  reviewed: true,
  ...patch,
});
const steward = { account: STEWARD, isSteward: true };
const approver = { account: APPROVER, isSteward: false };
const creator = { account: CREATOR, isSteward: false };

describe("request reward act availability", () => {
  it.each([
    ["a steward attaches before take-up", reward(), "attach", steward, 0, { ok: true }],
    [
      "only a steward attaches",
      reward(),
      "attach",
      creator,
      0,
      { ok: false, reason: "not-steward" },
    ],
    [
      "no reward is attached after take-up",
      reward({ request: { ...reward().request, state: "ACCEPTED" } }),
      "attach",
      steward,
      0,
      { ok: false, reason: "taken-up" },
    ],
    [
      "frozen terms can't be replaced",
      reward({ terms: terms({ approved: true, frozen: true }) }),
      "attach",
      steward,
      0,
      { ok: false, reason: "frozen" },
    ],
    [
      "a paused module refuses every act",
      reward({ paused: true }),
      "attach",
      steward,
      0,
      { ok: false, reason: "paused" },
    ],
    [
      "the approver approves attached terms",
      reward({ terms: terms() }),
      "approve",
      approver,
      0,
      { ok: true },
    ],
    [
      "a steward can't approve",
      reward({ terms: terms() }),
      "approve",
      steward,
      0,
      { ok: false, reason: "not-approver" },
    ],
    [
      "nothing to approve before attaching",
      reward(),
      "approve",
      approver,
      0,
      { ok: false, reason: "no-terms" },
    ],
    [
      "approval happens once per revision",
      reward({ terms: terms({ approved: true }) }),
      "approve",
      approver,
      0,
      { ok: false, reason: "approved" },
    ],
    [
      "terms for another voucher aren't approved",
      reward({ terms: terms({ reviewed: false }) }),
      "approve",
      approver,
      0,
      { ok: false, reason: "not-reviewed" },
    ],
    [
      "the creator freezes approved terms",
      reward({ terms: terms({ approved: true }) }),
      "freeze",
      creator,
      0,
      { ok: true },
    ],
    [
      "freezing waits for approval",
      reward({ terms: terms() }),
      "freeze",
      creator,
      0,
      { ok: false, reason: "needs-approval" },
    ],
    [
      "only the creator freezes",
      reward({ terms: terms({ approved: true }) }),
      "freeze",
      steward,
      0,
      { ok: false, reason: "not-creator" },
    ],
    [
      "a steward prepares a completed request's distribution",
      reward({
        request: { ...reward().request, state: "FULFILLED" },
        terms: terms({ approved: true, frozen: true }),
      }),
      "prepare",
      steward,
      2,
      { ok: true },
    ],
    [
      "preparing waits for completion",
      reward({ terms: terms({ approved: true, frozen: true }) }),
      "prepare",
      steward,
      2,
      { ok: false, reason: "not-fulfilled" },
    ],
    [
      "preparing needs recognized contributors",
      reward({
        request: { ...reward().request, state: "FULFILLED" },
        terms: terms({ approved: true, frozen: true }),
      }),
      "prepare",
      steward,
      0,
      { ok: false, reason: "no-recognition" },
    ],
    [
      "unfrozen terms pay nothing",
      reward({
        request: { ...reward().request, state: "FULFILLED" },
        terms: terms({ approved: true }),
      }),
      "prepare",
      steward,
      2,
      { ok: false, reason: "not-frozen" },
    ],
    [
      "a prepared distribution is dispatched",
      reward({ distribution: { entitlement: ENTITLEMENT, state: "prepared" } }),
      "dispatch",
      steward,
      0,
      { ok: true },
    ],
    [
      "a failed delivery is dispatched again",
      reward({ distribution: { entitlement: ENTITLEMENT, state: "failed" } }),
      "dispatch",
      steward,
      0,
      { ok: true },
    ],
    [
      "nothing to dispatch before preparing",
      reward(),
      "dispatch",
      steward,
      0,
      { ok: false, reason: "not-prepared" },
    ],
    [
      "a sent distribution waits for Gnosis",
      reward({ distribution: { entitlement: ENTITLEMENT, state: "pending" } }),
      "dispatch",
      steward,
      0,
      { ok: false, reason: "on-the-way" },
    ],
    [
      "a delivered distribution isn't sent again",
      reward({ distribution: { entitlement: ENTITLEMENT, state: "delivered" } }),
      "dispatch",
      steward,
      0,
      { ok: false, reason: "delivered" },
    ],
    [
      "dispatch waits for the module's fee floor",
      reward({ feeReady: false, distribution: { entitlement: ENTITLEMENT, state: "prepared" } }),
      "dispatch",
      steward,
      0,
      { ok: false, reason: "no-fee-floor" },
    ],
  ] as const)("%s", (_name, state, act, viewer, recognized, expected) => {
    expect(requestRewardAvailability(state, act, viewer, recognized)).toEqual(expected);
  });
});

describe("request reward calls", () => {
  const encode = (call: ReturnType<typeof requestRewardCall>) =>
    encodeFunctionData({ abi: call.abi, functionName: call.functionName, args: call.args });
  const base = { account: STEWARD, chainId: 42161, address: route.module, value: 0n };

  it("attaches 20 TSV under the reviewed issuer, approver and the request's own terms", () => {
    const call = requestRewardCall(reward(), "attach", STEWARD);
    expect(call).toMatchObject({ ...base, functionName: "registerTerms" });
    expect(call.args).toEqual([
      7n,
      {
        issuer: ISSUER,
        issuerAuthority: APPROVER,
        token: TOKEN,
        totalUnits: TSV20,
        allocationPolicy: REQUEST_REWARD_RECOGNITION_POLICY,
        serviceTermsRef: keccak256(stringToBytes("bafyrequest")),
        season: 3n,
      },
    ]);
    expect(REQUEST_REWARD_RECOGNITION_POLICY).toBe(
      keccak256(stringToBytes("GREEN_GOODS_CANONICAL_RECOGNITION_V1"))
    );
    expect(() => encode(call)).not.toThrow();
  });

  it("approves and freezes the exact revision read", () => {
    const state = reward({ terms: terms({ revision: 4n }) });
    const approve = requestRewardCall(state, "approve", APPROVER);
    const freeze = requestRewardCall(state, "freeze", CREATOR);
    expect(approve).toMatchObject({
      account: APPROVER,
      functionName: "approveTerms",
      args: [7n, 4n],
    });
    expect(freeze).toMatchObject({
      account: CREATOR,
      functionName: "consentTerms",
      args: [7n, 4n],
    });
    expect(() => encode(approve)).not.toThrow();
    expect(() => encode(freeze)).not.toThrow();
  });

  it("prepares from the sorted recognition vector and its canonical hash", () => {
    const entries = requestRecognitionEntries([
      {
        contributor: OTHER,
        active: true,
        approvedWorkCredits: 1,
        evidenceCredits: 0,
        recognitionWeightBps: 4000,
      },
      {
        contributor: CREATOR,
        active: true,
        approvedWorkCredits: 0,
        evidenceCredits: 1,
        recognitionWeightBps: 6000,
      },
      {
        contributor: a(9),
        active: false,
        approvedWorkCredits: 2,
        evidenceCredits: 0,
        recognitionWeightBps: 0,
      },
      {
        contributor: a(10),
        active: true,
        approvedWorkCredits: 0,
        evidenceCredits: 0,
        recognitionWeightBps: 0,
      },
    ]);
    expect(entries.map((e) => e.contributor)).toEqual([CREATOR, OTHER]);
    const call = requestRewardCall(reward(), "prepare", STEWARD, entries);
    expect(call).toMatchObject({ ...base, functionName: "prepareDistribution" });
    expect(call.args).toEqual([
      7n,
      entries,
      hashRecognitionSnapshot({ chainId: 42161, commitmentId: 7n, entries }),
    ]);
    expect(() => encode(call)).not.toThrow();
  });

  it("dispatches the prepared entitlement with no attached value", () => {
    const call = requestRewardCall(
      reward({ distribution: { entitlement: ENTITLEMENT, state: "prepared" } }),
      "dispatch",
      STEWARD
    );
    expect(call).toMatchObject({ ...base, functionName: "dispatch", args: [ENTITLEMENT] });
    expect(() => encode(call)).not.toThrow();
  });
});

describe("request reward read after dispatch", () => {
  function chain(destination: "none" | "delivered") {
    return vi.fn<ServiceChainRead>(async ({ functionName }) => {
      switch (functionName) {
        case "getCommitment":
          return { state: 5, creator: CREATOR, cycleId: 3n, metadataCID: "bafyrequest" };
        case "getEarnedVoucherBinding":
          return {
            module: route.module,
            revision: 1n,
            termsHash: TERMS_HASH,
            acceptedRevision: 1n,
            acceptedTermsHash: TERMS_HASH,
            acceptedCounterparty: OTHER,
          };
        case "getTerms":
          return {
            revision: 1n,
            agreed: {
              issuer: ISSUER,
              issuerAuthority: APPROVER,
              token: TOKEN,
              totalUnits: TSV20,
              allocationPolicy: REQUEST_REWARD_RECOGNITION_POLICY,
              serviceTermsRef: TERMS_HASH,
              season: 3n,
            },
            termsHash: TERMS_HASH,
            issuerApproved: true,
            frozen: true,
          };
        case "paused":
          return false;
        case "feeReserveMinimum":
          return 1n;
        case "consentRevision":
          return 1n;
        case "distributionOfCommitment":
          return ENTITLEMENT;
        case "getDistribution":
          return {
            commitmentId: 7n,
            payloadHash: PAYLOAD,
            state: 2,
            resultSequence: 0n,
            resultHash: ZERO_HASH,
            failureHash: ZERO_HASH,
            lastMessageId: MESSAGE,
          };
        case "getExecutionResult":
          return {
            payloadHash: PAYLOAD,
            sequence: destination === "none" ? 0n : 1n,
            success: destination === "delivered",
            acknowledgmentSequence: 0n,
            failureHash: ZERO_HASH,
            acknowledgmentMessageId: ZERO_HASH,
            acknowledgmentFailureHash: ZERO_HASH,
          };
      }
      throw new Error(`Unexpected read ${functionName}`);
    });
  }
  const reader: GraphQLReader = {
    query: vi.fn().mockResolvedValue({
      data: {
        VoucherDistributionCommand: [
          {
            id: `100-${route.adapter}-${ENTITLEMENT}`,
            chainId: 100,
            moduleAddress: route.adapter,
            entitlementId: ENTITLEMENT,
            payloadHash: PAYLOAD,
            recordedSeen: true,
            delivered: true,
            latestSequence: "1",
          },
        ],
        VoucherDistributionAttempt: [
          {
            id: `100-${route.adapter}-${ENTITLEMENT}-1`,
            chainId: 100,
            moduleAddress: route.adapter,
            entitlementId: ENTITLEMENT,
            commandEntityId: `100-${route.adapter}-${ENTITLEMENT}`,
            sequence: "1",
            success: true,
            timestamp: 1792862400,
          },
        ],
      },
    }),
  };

  it("says a dispatched reward hasn't arrived while Gnosis has no result", async () => {
    const read = await readRequestVoucherReward({ route, commitmentId: 7n }, chain("none"), reader);
    expect(read.distribution).toEqual({ entitlement: ENTITLEMENT, state: "pending" });
    expect(read.delivery).toMatchObject({ status: "on-the-way", receivedAt: null });
    expect(read.terms).toMatchObject({ approved: true, frozen: true, reviewed: true });
    expect(read.creatorConsented).toBe(true);
  });

  it("says when the reward arrived on Gnosis", async () => {
    const read = await readRequestVoucherReward(
      { route, commitmentId: 7n },
      chain("delivered"),
      reader
    );
    expect(read.delivery).toMatchObject({ status: "received", receivedAt: 1792862400 });
  });

  it("refuses a reward bound to another module", async () => {
    const base = chain("none");
    const read = vi.fn<ServiceChainRead>(async (input) =>
      input.functionName === "getEarnedVoucherBinding"
        ? { ...((await base(input)) as object), module: OTHER }
        : base(input)
    );
    await expect(
      readRequestVoucherReward({ route, commitmentId: 7n }, read, reader)
    ).rejects.toThrow("outside the reviewed reward module");
  });
});
