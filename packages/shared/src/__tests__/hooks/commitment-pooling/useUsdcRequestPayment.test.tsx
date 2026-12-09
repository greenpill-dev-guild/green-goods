// TEST-QUALITY: allow-small-test-file - This React regression drives selection through a receipt read failure. The sender tests do not render hooks.
import { act, waitFor } from "@testing-library/react";
import { zeroAddress } from "viem";
import { expect, it, vi } from "vitest";
import { useRewardShares } from "../../../hooks/commitment-pooling/useRewardShares";
import { useUsdcRequestPayment } from "../../../hooks/commitment-pooling/useUsdcRequestReward";
import { readUsdcRequestReward } from "../../../modules/commitment-pooling/data-usdc-request";
import { readRewardSafePayment } from "../../../modules/commitment-pooling/reward-pay-send";
import { gardenRewardPayment } from "../../../modules/commitment-pooling/reward-payer";
import { hashRecognitionSnapshot } from "../../../modules/commitment-pooling/settlement";
import { previewUsdcRequest } from "../../../modules/commitment-pooling/usdc-request-preview";
import { commitmentFixture } from "../../test-utils/commitment-pooling-fixtures";
import { renderHookWithQueryClient } from "../../test-utils/query-client-render";

const paidBy = vi.hoisted(() => vi.fn());

vi.mock("../../../modules/commitment-pooling/data-usdc-request", () => ({
  readUsdcRequestReward: vi.fn(),
}));
vi.mock("../../../hooks/auth/usePrimaryAddress", () => ({
  usePrimaryAddress: () => null,
}));
vi.mock("../../../hooks/blockchain/useTransactionSender", () => ({
  useTransactionSender: () => null,
}));
vi.mock("../../../modules/commitment-pooling/reward-pay-send", () => ({
  readRewardSafePayment: vi.fn(async () => ({ status: "refused", refusal: "not-a-steward" })),
}));
vi.mock("../../../modules/commitment-pooling/reward-safe-chain", () => ({
  createRewardPayChain: () => ({ paidBy }),
}));

it("keeps an excluded share unchecked across a read failure and another steward paying the selection", async () => {
  const chainId = 42161;
  const payerGarden = "0xA2DF8Eb73444A3f3cf9b8E3749313C7471d7D5E3";
  const { safe, token } = gardenRewardPayment(chainId, payerGarden)!;
  const commitment = commitmentFixture({
    chainId,
    payerGarden,
    direction: "REQUEST",
    onchainState: "FULFILLED",
    counterpartyKind: "INDIVIDUAL",
    considerationRail: "ARBITRUM_EXTERNAL",
    considerationSource: safe,
    considerationToken: token,
    considerationAmount: 20_000_000n,
    considerationPaid: false,
  });
  const entries = [
    { contributor: "0x1111111111111111111111111111111111111111", recognitionWeightBps: 6000 },
    { contributor: "0x2222222222222222222222222222222222222222", recognitionWeightBps: 4000 },
  ] as const;
  const split = (paidId?: string) =>
    previewUsdcRequest({
      rewardVersion: 2,
      request: { ...commitment, considerationPaid: commitment.considerationPaid },
      entries,
      validatedRecognitionHash: hashRecognitionSnapshot({ ...commitment, entries }),
      paidBy: (id) => (paidId === id ? safe : zeroAddress),
    })!;
  const initial = split();
  const [twelve, eight] = initial.owed.map((row) => row.shareId);
  const reader = vi.mocked(readUsdcRequestReward).mockResolvedValue(initial);
  const { result } = renderHookWithQueryClient(() =>
    useUsdcRequestPayment({ commitment, contributors: [], rewardVersion: 2 })
  );
  await waitFor(() => expect(result.current.selectedIds).toEqual([twelve, eight]));
  act(() => result.current.select(twelve!, false));
  expect(result.current.selectedIds).toEqual([eight]);

  reader.mockRejectedValueOnce(new Error("receipt RPC unavailable"));
  await act(async () => {
    await result.current.read.refetch();
  });
  await waitFor(() => expect(result.current.read.readFailed).toBe(true));
  expect(result.current.selectedIds).toEqual([]);
  reader.mockResolvedValue(split(eight));
  await act(async () => {
    await result.current.read.refetch();
  });
  await waitFor(() => expect(result.current.read.reward?.remaining).toBe(12_000_000n));
  expect(result.current.selectedIds).toEqual([]);

  act(() => result.current.select(twelve!, true));
  expect(result.current.selectedIds).toEqual([twelve]);
});

it("rechecks mixed receipts after a failed read and prepares the remaining share", async () => {
  const chainId = 42161;
  const garden = "0xA2DF8Eb73444A3f3cf9b8E3749313C7471d7D5E3";
  const { safe, token } = gardenRewardPayment(chainId, garden)!;
  const twelve = "0x1111111111111111111111111111111111111111";
  const eight = "0x2222222222222222222222222222222222222222";
  const proposal = vi.mocked(readRewardSafePayment);
  proposal.mockClear();
  paidBy.mockReset().mockRejectedValue(new Error("Receipt RPC unavailable"));
  const { result } = renderHookWithQueryClient(() =>
    useRewardShares({
      chainId,
      commitmentId: 9n,
      garden,
      token,
      selectable: true,
      legs: [
        {
          rail: "garden-safe",
          chainId,
          token,
          symbol: "USDC",
          decimals: 6,
          amount: 20_000_000n,
          usdCentsAsSet: null,
        },
      ],
      recipients: [
        { recipient: twelve, weightBps: 6000 },
        { recipient: eight, weightBps: 4000 },
      ],
    })
  );
  await waitFor(() => expect(result.current.readFailed).toBe(true));
  expect(proposal).not.toHaveBeenCalled();

  const paidShare = result.current.shares.find((share) => share.recipient === eight)!;
  paidBy.mockImplementation((_payer, shareId: string) =>
    Promise.resolve(shareId === paidShare.shareId ? safe : zeroAddress)
  );
  act(() => result.current.recheckPayment());
  await waitFor(() => expect(result.current.remaining).toBe(12_000_000n));
  await waitFor(() =>
    expect(proposal).toHaveBeenCalledWith(
      expect.objectContaining({
        shown: [expect.objectContaining({ recipient: twelve, amount: 12_000_000n })],
      })
    )
  );
});
