import { describe, expect, it } from "vitest";
import { zeroAddress } from "viem";
import {
  previewUsdcRequest,
  previewUsdcRequestTerms,
} from "../modules/commitment-pooling/usdc-request-preview";
import { rewardPayerShareId } from "../modules/commitment-pooling/reward-payer";
import { hashRecognitionSnapshot } from "../modules/commitment-pooling/settlement";
import { getNetworkContracts } from "../utils/blockchain/contracts";

const first = "0x1111111111111111111111111111111111111111" as const;
const second = "0x2222222222222222222222222222222222222222" as const;
const request = {
  chainId: 42161,
  commitmentId: 19n,
  direction: "REQUEST",
  onchainState: "FULFILLED",
  counterpartyKind: "INDIVIDUAL",
  payerGarden: "0xA2DF8Eb73444A3f3cf9b8E3749313C7471d7D5E3",
  considerationRail: "ARBITRUM_EXTERNAL",
  considerationSource: "0x6877f57988DA56D64C85d3B14D0a4425e1532Cc8",
  considerationToken: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
  considerationAmount: 20_000_000n,
  considerationPaid: false,
} as const;
const entries = [
  { contributor: first, recognitionWeightBps: 6_000 },
  { contributor: second, recognitionWeightBps: 4_000 },
] as const;
const preview = {
  rewardVersion: 2,
  request,
  entries,
  validatedRecognitionHash: hashRecognitionSnapshot({ ...request, entries }),
  paidBy: () => zeroAddress,
};

describe("USDC-only Request preview", () => {
  it("reads the declared per-Request amount before there are recipients or payment records", () => {
    const {
      commitmentId: _id,
      onchainState: _state,
      counterpartyKind: _kind,
      ...declared
    } = request;
    const terms = previewUsdcRequestTerms({ rewardVersion: 2, request: declared });
    expect(terms).toEqual({
      safe: request.considerationSource,
      leg: {
        rail: "garden-safe",
        chainId: 42161,
        token: request.considerationToken,
        symbol: "USDC",
        decimals: 6,
        amount: 20_000_000n,
        usdCentsAsSet: null,
      },
    });
  });

  it("splits the declared USDC amount without a G$ leg or Celo plan", () => {
    const result = previewUsdcRequest(preview);
    expect(result?.leg).toMatchObject({
      symbol: "USDC",
      rail: "garden-safe",
      amount: 20_000_000n,
      usdCentsAsSet: null,
    });
    expect(result?.shares.map((share) => [share.recipient, share.amount])).toEqual([
      [first, 12_000_000n],
      [second, 8_000_000n],
    ]);
    expect(result?.remaining).toBe(20_000_000n);
  });

  it("retains the same share IDs and removes only the delivered share from the remaining amount", () => {
    const paidId = rewardPayerShareId({
      promiseChainId: 42161,
      promiseModule: getNetworkContracts(42161).commitmentPoolingModule,
      commitmentId: request.commitmentId,
      token: request.considerationToken,
      recipient: second,
      amount: 8_000_000n,
    });
    const partial = previewUsdcRequest({
      ...preview,
      paidBy: (id) => (id === paidId ? request.considerationSource : zeroAddress),
    });
    expect(partial?.shares.map((share) => share.paidBy)).toEqual([
      null,
      request.considerationSource,
    ]);
    expect(partial?.owed.map((share) => share.recipient)).toEqual([first]);
    expect(partial?.remaining).toBe(12_000_000n);
    expect(previewUsdcRequest({ ...preview, paidBy: () => undefined })).toMatchObject({
      remaining: null,
      owed: [],
    });
  });

  it("withholds a single share when external payment is recorded without a matching receipt", () => {
    const single = [{ contributor: first, recognitionWeightBps: 10_000 }];
    const input = {
      ...preview,
      request: { ...request, considerationPaid: true },
      entries: single,
      validatedRecognitionHash: hashRecognitionSnapshot({ ...request, entries: single }),
    };
    expect(previewUsdcRequest(input)).toMatchObject({
      shares: [{ amount: 20_000_000n, paidBy: undefined }],
      owed: [],
      remaining: null,
      needsReconciliation: true,
    });
    expect(
      previewUsdcRequest({ ...input, paidBy: () => request.considerationSource })
    ).toMatchObject({
      shares: [{ paidBy: request.considerationSource }],
      owed: [],
      remaining: 0n,
      needsReconciliation: false,
    });
  });

  it("withholds an unpaid balance when the external payment flag is unavailable", () => {
    expect(
      previewUsdcRequest({ ...preview, request: { ...request, considerationPaid: undefined } })
    ).toMatchObject({
      owed: [],
      remaining: null,
      needsReconciliation: false,
    });
  });

  it("requires explicit versioned USDC terms, the recorded Safe and the verified Request split", () => {
    expect(previewUsdcRequest({ ...preview, rewardVersion: 1 })).toBeNull();
    expect(previewUsdcRequest({ ...preview, validatedRecognitionHash: null })).toBeNull();
    expect(previewUsdcRequest({ ...preview, entries: entries.slice(0, 1) })).toBeNull();
    for (const change of [
      { direction: "OFFER" },
      { counterpartyKind: "GARDEN" },
      { onchainState: "ACCEPTED" },
      { chainId: 42220 },
      { payerGarden: first },
      { considerationSource: first },
      { considerationToken: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1" },
      { considerationRail: "NONE" },
      { considerationAmount: 0n },
    ] as const) {
      expect(previewUsdcRequest({ ...preview, request: { ...request, ...change } })).toBeNull();
    }
  });
});
