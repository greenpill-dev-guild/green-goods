import { decodeFunctionData, type Hex, parseAbi, slice, sliceHex } from "viem";
import { describe, expect, it, vi } from "vitest";
import {
  planUsdcPayout,
  readUsdcPayoutEntry,
  selectUsdcPayoutCandidates,
  type UsdcPayoutCandidate,
  usdcPayoutNeedsAttention,
  usdcPayoutStillMatches,
} from "../modules/commitment-pooling/reward-pay-bulk";
import {
  readRewardSafePayment,
  sendRewardSharePayment,
} from "../modules/commitment-pooling/reward-pay-send";
import {
  gardenRewardPayment,
  REWARD_PAYER_ABI,
  type RewardPayerShare,
  rewardPayerShareId,
  rewardPaymentShares,
} from "../modules/commitment-pooling/reward-payer";
import type { CommitmentMetadataV1 } from "../modules/commitment-pooling/metadata";
import type { RewardPayChain } from "../modules/commitment-pooling/reward-safe-chain";
import type { TransactionSender } from "../modules/transactions/types";
import type { Address } from "../types/domain";
import { commitmentFixture } from "./test-utils/commitment-pooling-fixtures";

const MODULE = "0x6BB5b0fd70b6771B0E955Fef37f8Bd2ce911470a" as Address;
const USDC = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831" as Address;
const OTHER = "0x9999999999999999999999999999999999999999" as Address;
const A = "0x1111111111111111111111111111111111111111" as Address;
const B = "0x2222222222222222222222222222222222222222" as Address;
const PAYER = "0x4444444444444444444444444444444444444444" as Address;
const SAFE = "0x5afe5afe5afe5afe5afe5afe5afe5afe5afe5afe" as Address;
const OWNER = "0x5555555555555555555555555555555555555555" as Address;
const GATE = "0x6a7e6a7e6a7e6a7e6a7e6a7e6a7e6a7e6a7e6a7e" as Address;
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const HASH = `0x${"cd".repeat(32)}` as Hex;

const share = (commitmentId: bigint, recipient: Address, amount: bigint, token = USDC) =>
  ({
    promiseChainId: 42161,
    promiseModule: MODULE,
    commitmentId,
    token,
    recipient,
    amount,
  }) as const;
const part = (commitmentId: bigint, ...shares: RewardPayerShare[]) => ({
  commitmentId,
  partShares: shares,
  shown: shares,
});

/** A one-steward Safe on a fake chain; `paid` names the shares the payer records as paid. */
function setup(read: { balance?: bigint; paid?: readonly Hex[] } = {}) {
  let executed = false;
  const chain = {
    balance: vi.fn(async () => read.balance ?? 100_000_000n),
    paidBy: vi.fn(async (_payer: Address, shareId: Hex) =>
      executed || (read.paid ?? []).includes(shareId) ? SAFE : ZERO
    ),
    safeState: vi.fn(async () => ({ owners: [OWNER], threshold: 1n, nonce: 3n })),
    safeTransactionHash: vi.fn(
      async (_safe: Address, _tx: { to: Address; data: Hex; operation: number; nonce: bigint }) =>
        HASH
    ),
    approvedHash: vi.fn(async () => false),
    gateState: vi.fn(async (_gate: Address, accounts: readonly Address[]) => ({
      safe: SAFE,
      valid: accounts.map(() => true),
    })),
    wearsHat: vi.fn(async () => true),
  } satisfies RewardPayChain;
  const sendContractCall = vi.fn(async (call: { functionName: string }) => {
    if (call.functionName === "execTransaction") executed = true;
    return { hash: "0xabc" as Hex };
  });
  const sender = { sendContractCall } as unknown as TransactionSender;
  const base = { chain, chainId: 42161, payer: PAYER, safe: SAFE, gate: GATE, signerHat: 7n };
  const payment = { ...base, sender, account: OWNER, intent: "pay" } as const;
  const pay = (parts: ReturnType<typeof part>[], expectedTransactionHash = HASH) =>
    sendRewardSharePayment({ ...payment, expectedTransactionHash, parts });
  const readPayment = (parts: ReturnType<typeof part>[]) =>
    readRewardSafePayment({ ...base, viewer: OWNER, parts });
  return { chain, sendContractCall, pay, readPayment, payment };
}

/** The shares `payAll` was built with, read back from the Safe transaction's MultiSend bytes. */
function paidShares(data: Hex) {
  const packed = decodeFunctionData({
    abi: parseAbi(["function multiSend(bytes transactions)"]),
    data,
  }).args[0] as Hex;
  const approveLength = Number(BigInt(sliceHex(packed, 53, 85)));
  const at = 85 + approveLength;
  const length = Number(BigInt(sliceHex(packed, at + 53, at + 85)));
  const payAll = decodeFunctionData({
    abi: REWARD_PAYER_ABI,
    data: slice(packed, at + 85, at + 85 + length),
  });
  return payAll.args[0] as unknown as readonly { commitmentId: bigint; recipient: Address }[];
}

describe("paying several promises' shares in one Safe transaction", () => {
  const first = part(31n, share(31n, A, 5_000_000n));
  const second = part(33n, share(33n, A, 3_000_000n), share(33n, B, 2_000_000n));

  it("pays every listed promise at once, built in promise order whatever order they come in", async () => {
    const { chain, pay, readPayment } = setup();
    const ready = await readPayment([second, first]);
    expect(ready).toMatchObject({ status: "ready", total: 10_000_000n });
    await readPayment([first, second]);
    const [[, built], [, again]] = chain.safeTransactionHash.mock.calls as unknown as [
      [Address, { data: Hex }],
      [Address, { data: Hex }],
    ];
    expect(again.data).toBe(built.data);
    expect(paidShares(built.data).map((paid) => [paid.commitmentId, paid.recipient])).toEqual([
      [31n, A],
      [33n, A],
      [33n, B],
    ]);
    expect(await pay([second, first])).toMatchObject({
      status: "paid",
      shareIds: [...first.shown, ...second.shown].map(rewardPayerShareId),
    });
  });

  it("refuses an unreviewed batch and a new proposal for the same shares", async () => {
    const { chain, sendContractCall, payment, pay, readPayment } = setup();
    const parts = [first, second];
    const changed = { status: "refused-before-asking", refusal: "approvals-changed" };
    // @ts-expect-error A batch must identify the proposal that was reviewed.
    await expect(sendRewardSharePayment({ ...payment, parts })).resolves.toEqual(changed);
    const review = await readPayment(parts);
    if (review.status !== "ready") throw new Error(review.refusal);
    chain.safeTransactionHash.mockResolvedValueOnce(`0x${"ef".repeat(32)}`);
    await expect(pay(parts, review.transaction.hash)).resolves.toEqual(changed);
    expect(sendContractCall).not.toHaveBeenCalled();
  });

  it("refuses a reordered retry once the payer records the batch", async () => {
    const { pay, sendContractCall } = setup();
    expect(await pay([first, second])).toMatchObject({ status: "paid" });
    expect(await pay([second, first])).toEqual({
      status: "refused-before-asking",
      refusal: "already-paid",
    });
    expect(sendContractCall).toHaveBeenCalledOnce();
  });

  it("asks for nothing when tokens are mixed, a share was paid since the read, or the Safe is short", async () => {
    const mixed = setup();
    expect(await mixed.pay([first, part(34n, share(34n, B, 1n, OTHER))])).toEqual({
      status: "refused-before-asking",
      refusal: "mixed-tokens",
    });
    // Another steward paid one of the second promise's shares from its own page in between.
    const paidMeanwhile = setup({ paid: [rewardPayerShareId(second.shown[1]!)] });
    expect(await paidMeanwhile.pay([first, second])).toEqual({
      status: "refused-before-asking",
      refusal: "already-paid",
    });
    const short = setup({ balance: 9_999_999n });
    expect(await short.pay([first, second])).toEqual({
      status: "refused-before-asking",
      refusal: "insufficient-balance",
    });
    for (const run of [mixed, paidMeanwhile, short]) {
      expect(run.sendContractCall).not.toHaveBeenCalled();
    }
  });

  it("refuses parts that name another promise's shares, or one promise twice", async () => {
    expect(() => rewardPaymentShares([part(31n, share(33n, A, 1n))])).toThrow(/another promise/);
    expect(() => rewardPaymentShares([first, first])).toThrow(/listed twice/);
    const { pay, sendContractCall } = setup();
    expect(await pay([first, first])).toEqual({
      status: "refused-before-asking",
      refusal: "unreadable",
    });
    expect(sendContractCall).not.toHaveBeenCalled();
  });
});

describe("which kept promises one payment covers", () => {
  const GARDEN = "0xA2DF8Eb73444A3f3cf9b8E3749313C7471d7D5E3" as Address;
  /** A promise's words declaring a USDC part paid from the garden's Safe on Arbitrum. */
  const words = (amount: string) =>
    ({
      version: 1,
      title: "Garden work",
      rewardLegs: [{ version: 2, chainId: 42161, token: USDC.toLowerCase(), amount }],
    }) as CommitmentMetadataV1;
  const kept = (
    commitmentId: bigint,
    metadataCID: string,
    over: Parameters<typeof commitmentFixture>[0] = {}
  ) =>
    commitmentFixture({
      chainId: 42161,
      commitmentId,
      metadataCID,
      payerGarden: GARDEN,
      onchainState: "FULFILLED",
      considerationRail: "CELO_SETTLEMENT",
      considerationAmount: 10n ** 18n,
      ...over,
    });

  /** A USDC-only Request: its USDC is its own consideration, held by the garden's Safe. */
  const usdcOnly = (commitmentId: bigint, amount: bigint) => {
    const reward = gardenRewardPayment(42161, GARDEN);
    if (!reward) throw new Error("Tech and Sun has a reward Safe on Arbitrum One");
    return kept(commitmentId, "cid-request", {
      direction: "REQUEST",
      counterpartyKind: "INDIVIDUAL",
      considerationRail: "ARBITRUM_EXTERNAL",
      considerationSource: reward.safe,
      considerationToken: reward.token,
      considerationAmount: amount,
    });
  };

  it("offers this garden's kept promises with a USDC part or USDC-only Request, oldest first", () => {
    const metadata = new Map([
      ["cid-a", words("5000000")],
      ["cid-b", words("4000000")],
      ["cid-request", { version: 1, title: "Week 48", rewardVersion: 2 } as CommitmentMetadataV1],
    ]);
    const candidates = selectUsdcPayoutCandidates({
      chainId: 42161,
      garden: GARDEN,
      token: USDC,
      metadataByCID: metadata,
      commitments: [
        kept(9n, "cid-b"),
        kept(4n, "cid-a"),
        kept(5n, "cid-a", { onchainState: "ACCEPTED" }),
        kept(6n, "cid-a", { payerGarden: A }),
        kept(7n, "cid-unread"),
        usdcOnly(11n, 7_000_000n),
      ],
    });
    expect(
      candidates.map((entry) => [entry.commitmentId, entry.legs[0]?.amount, Boolean(entry.request)])
    ).toEqual([
      [4n, 5_000_000n, false],
      [9n, 4_000_000n, false],
      [11n, 7_000_000n, true],
    ]);
  });

  const candidate = (commitmentId: bigint, amount: bigint): UsdcPayoutCandidate => ({
    commitmentId,
    metadataCID: null,
    legs: [
      {
        rail: "garden-safe",
        chainId: 42161,
        token: USDC,
        symbol: "USDC",
        decimals: 6,
        amount,
        usdCentsAsSet: null,
      },
    ],
    request: null,
  });
  const people = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      recipient: `0x${(index + 1).toString(16).padStart(40, "0")}` as Address,
      weightBps: 1,
    }));

  it("pays every owed share of the oldest promises that fit the cap; the rest wait", async () => {
    const plans: Record<string, { finalized: boolean; recipients: ReturnType<typeof people> }> = {
      "1": { finalized: false, recipients: people(1) },
      "2": { finalized: true, recipients: people(2) },
      "3": { finalized: true, recipients: people(5) },
      "4": { finalized: true, recipients: people(1) },
      "5": { finalized: true, recipients: people(1) },
      "6": { finalized: true, recipients: people(1) },
    };
    const paid = new Set<Hex>();
    const read = (id: bigint) =>
      readUsdcPayoutEntry({
        chainId: 42161,
        promiseModule: MODULE,
        safe: SAFE,
        candidate: candidate(id, 6_000_000n),
        readRecipients: async (commitmentId) => plans[commitmentId.toString()] ?? null,
        paidBy: async (shareId) => (paid.has(shareId) ? SAFE : ZERO),
        readRequest: async () => null,
      });
    // Promise 6's one share was paid from its own page.
    const sixth = await read(6n);
    if (sixth.status !== "owed") throw new Error("promise 6 should owe before it is paid");
    paid.add(rewardPayerShareId(sixth.owed[0]!));

    const entries = await Promise.all([6n, 5n, 4n, 3n, 2n, 1n].map(read));
    expect(entries.map((entry) => entry.status)).toEqual([
      "nothing-owed",
      "owed",
      "owed",
      "owed",
      "owed",
      "waits-for-plan",
    ]);
    const plan = planUsdcPayout(entries, 3);
    // 2 (two shares) and 4 (one) fill three; 3 owes five on its own; 5 waits for the next payment.
    expect(plan.parts.map((entry) => entry.commitmentId)).toEqual([2n, 4n]);
    expect(plan.total).toBe(12_000_000n);
    expect(plan.shareIds).toEqual(
      plan.parts.flatMap((entry) => entry.shown.map(rewardPayerShareId)).sort()
    );
    expect(plan.waiting.map((entry) => entry.commitmentId)).toEqual([5n]);
    expect(plan.skipped.map((skip) => [skip.candidate.commitmentId, skip.reason])).toEqual([
      [1n, "waits-for-plan"],
      [3n, "too-many-shares"],
    ]);
    // The card stays for what a steward can act on, not for promises still waiting for a split.
    expect(usdcPayoutNeedsAttention(plan)).toBe(true);
    expect(usdcPayoutNeedsAttention(planUsdcPayout([entries[5]!]))).toBe(false);
    const settle = { candidate: candidate(9n, 1n), status: "paid-elsewhere" as const };
    expect(usdcPayoutNeedsAttention(planUsdcPayout([settle]))).toBe(true);

    // Before signing, every listed promise's split is read again.
    const recheck = (recipients: typeof plans) =>
      usdcPayoutStillMatches({
        chainId: 42161,
        promiseModule: MODULE,
        parts: plan.parts,
        readRecipients: async (commitmentId) => recipients[commitmentId.toString()] ?? null,
        readRequest: async () => null,
      });
    expect(await recheck(plans)).toBe(true);
    expect(await recheck({ ...plans, "4": { finalized: true, recipients: people(2) } })).toBe(
      false
    );
  });

  it("reads a USDC-only Request as its own page does, and reads it again before signing", async () => {
    const request = usdcOnly(11n, 7_000_000n);
    const candidate11: UsdcPayoutCandidate = { ...candidate(11n, 7_000_000n), request };
    const shares = [share(11n, A, 4_200_000n), share(11n, B, 2_800_000n)];
    const payout = (owed: RewardPayerShare[], over = {}) => ({
      shares,
      owed,
      remaining: owed.reduce((sum, entry) => sum + entry.amount, 0n),
      needsReconciliation: false,
      ...over,
    });
    const read = (result: ReturnType<typeof payout> | null) =>
      readUsdcPayoutEntry({
        chainId: 42161,
        promiseModule: MODULE,
        safe: SAFE,
        candidate: candidate11,
        readRecipients: async () => null,
        paidBy: async () => ZERO,
        readRequest: async (asked) => (asked === request ? result : null),
      });
    // A's share was paid from the Request's own page; B's is still owed.
    const entry = await read(payout([shares[1]!]));
    expect(entry).toMatchObject({ status: "owed", partShares: shares, owed: [shares[1]] });
    // Not validated yet it waits; recorded as paid without every receipt, its own page settles it.
    expect((await read(null)).status).toBe("waits-for-plan");
    expect((await read(payout([], { remaining: null }))).status).toBe("unread");
    expect((await read(payout([shares[1]!], { needsReconciliation: true }))).status).toBe(
      "paid-elsewhere"
    );
    expect((await read(payout([]))).status).toBe("nothing-owed");

    const plan = planUsdcPayout([entry]);
    const recheck = (fresh: ReturnType<typeof payout> | null) =>
      usdcPayoutStillMatches({
        chainId: 42161,
        promiseModule: MODULE,
        parts: plan.parts,
        readRecipients: async () => null,
        readRequest: async () => fresh,
      });
    expect(await recheck(payout([shares[1]!]))).toBe(true);
    // Paid elsewhere since the read, or no longer validated: nothing is signed.
    expect(await recheck(payout([]))).toBe(false);
    expect(await recheck(null)).toBe(false);
  });
});
