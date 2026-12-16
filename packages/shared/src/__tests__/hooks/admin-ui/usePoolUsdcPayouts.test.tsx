// TEST-QUALITY: allow-small-test-file - The module tests cover the plan and the Safe payment; this one drives the hook that joins them, which moves funds.
import { act, waitFor } from "@testing-library/react";
import { type Hex, zeroAddress } from "viem";
import { expect, it, vi } from "vitest";
import { commitmentPoolingKeys } from "../../../config/query-keys/commitment-pooling";
import { usePoolUsdcPayouts } from "../../../hooks/admin-ui/pool/usePoolUsdcPayouts";
import type { CommitmentMetadataV1 } from "../../../modules/commitment-pooling/metadata";
import {
  readRewardSafePayment,
  sendRewardSharePayment,
} from "../../../modules/commitment-pooling/reward-pay-send";
import { gardenRewardPayment } from "../../../modules/commitment-pooling/reward-payer";
import type { Address } from "../../../types/domain";
import { commitmentFixture } from "../../test-utils/commitment-pooling-fixtures";
import { createTestQueryClient } from "../../test-utils/query-client";
import { renderHookWithQueryClient } from "../../test-utils/query-client-render";

const { STEWARD } = vi.hoisted(() => ({
  STEWARD: "0x5555555555555555555555555555555555555555" as const,
}));
const HASH = `0x${"cd".repeat(32)}` as Hex;

vi.mock("../../../hooks/auth/usePrimaryAddress", () => ({ usePrimaryAddress: () => STEWARD }));
vi.mock("../../../hooks/blockchain/useTransactionSender", () => ({
  useTransactionSender: () => ({ authMode: "passkey" }),
}));
vi.mock("../../../hooks/commitment-pooling/useRewardSafeBalance", () => ({
  useRewardSafeBalance: () => ({ balance: 50_000_000n, refetch: async () => undefined }),
}));
vi.mock("../../../modules/commitment-pooling/reward-safe-chain", () => ({
  createRewardPayChain: () => ({ paidBy: async () => zeroAddress }),
}));
vi.mock("../../../modules/commitment-pooling/data-settlement-chain", () => ({
  readPayoutShareRecipients: async ({ commitmentId }: { commitmentId: bigint }) => ({
    finalized: true,
    recipients: [
      {
        recipient: commitmentId === 4n ? "0x1111111111111111111111111111111111111111" : STEWARD,
        weightBps: 10_000,
      },
    ],
  }),
}));
vi.mock("../../../modules/commitment-pooling/reward-pay-send", () => ({
  readRewardSafePayment: vi.fn(async () => ({
    status: "ready",
    transaction: { hash: `0x${"cd".repeat(32)}` },
    owners: ["0x5555555555555555555555555555555555555555"],
    threshold: 1,
    approvedBy: [],
    staleSigners: [],
    viewerWearsHat: true,
  })),
  sendRewardSharePayment: vi.fn(async () => ({
    status: "paid",
    transactionHash: `0x${"1".repeat(64)}`,
    shareIds: [],
  })),
}));

it("pays the planned promises in one reviewed payment, then reads each one again", async () => {
  const chainId = 42161;
  const garden = "0xA2DF8Eb73444A3f3cf9b8E3749313C7471d7D5E3" as Address;
  const reward = gardenRewardPayment(chainId, garden);
  if (!reward) throw new Error("Tech and Sun has a reward Safe on Arbitrum One");
  const words = (amount: string) =>
    ({
      version: 1,
      title: "Garden work",
      rewardLegs: [{ version: 2, chainId, token: reward.token.toLowerCase(), amount }],
    }) as CommitmentMetadataV1;
  const kept = (commitmentId: bigint, metadataCID: string) =>
    commitmentFixture({
      chainId,
      commitmentId,
      metadataCID,
      payerGarden: garden,
      onchainState: "FULFILLED",
      considerationRail: "CELO_SETTLEMENT",
      considerationAmount: 10n ** 18n,
    });
  const commitments = [kept(9n, "cid-b"), kept(4n, "cid-a")];
  const metadataByCID = new Map([
    ["cid-a", words("5000000")],
    ["cid-b", words("4000000")],
  ]);
  const queryClient = createTestQueryClient();
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  const { result, rerender } = renderHookWithQueryClient(
    ({ metadataLoading }: { metadataLoading: boolean }) =>
      usePoolUsdcPayouts({ chainId, garden, commitments, metadataByCID, metadataLoading }),
    { queryClient, initialProps: { metadataLoading: true } }
  );
  // While any promise's words are loading, no owner plans a payment from a partial list.
  expect(result.current.plan).toBeNull();
  rerender({ metadataLoading: false });

  await waitFor(() => expect(result.current.payment?.status).toBe("ready"));
  expect(result.current.available).toBe(true);
  expect(result.current.plan?.parts.map((part) => part.commitmentId)).toEqual([4n, 9n]);
  expect(result.current.plan?.total).toBe(9_000_000n);
  expect(vi.mocked(readRewardSafePayment)).toHaveBeenCalledWith(
    expect.objectContaining({ viewer: STEWARD, parts: result.current.plan?.parts })
  );

  const reads = vi.mocked(readRewardSafePayment).mock.calls.length;
  await act(async () => {
    expect(await result.current.pay("pay", HASH)).toMatchObject({ status: "paid" });
  });
  // The payment just sent isn't read again: it would read as already paid and offer Pay twice.
  expect(vi.mocked(readRewardSafePayment)).toHaveBeenCalledTimes(reads);
  expect(result.current.payment).toBeNull();
  // Check Again releases the hold and reads the payment afresh, for one that never lands.
  act(() => result.current.recheck());
  await waitFor(() => expect(vi.mocked(readRewardSafePayment)).toHaveBeenCalledTimes(reads + 1));
  await waitFor(() => expect(result.current.payment?.status).toBe("ready"));
  expect(vi.mocked(sendRewardSharePayment)).toHaveBeenCalledWith(
    expect.objectContaining({
      intent: "pay",
      account: STEWARD,
      expectedTransactionHash: HASH,
      verifySelection: expect.any(Function),
    })
  );
  expect(result.current.sent).toMatchObject({ status: "paid", promises: 2, total: 9_000_000n });
  expect(result.current.sponsored).toBe(true);
  // Each paid promise's own page reads its shares again.
  for (const commitmentId of [4n, 9n]) {
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: commitmentPoolingKeys.rewardShares(chainId, commitmentId, "").slice(0, -1),
    });
  }

  // Rechecking after an unconfirmed payment clears the stale unconfirmed banner.
  vi.mocked(sendRewardSharePayment).mockResolvedValueOnce({
    status: "unconfirmed",
    transactionHash: HASH,
    shareIds: [],
  });
  await act(async () => {
    expect(await result.current.pay("pay", HASH)).toMatchObject({ status: "unconfirmed" });
  });
  expect(result.current.sent?.status).toBe("unconfirmed");
  act(() => result.current.recheck());
  expect(result.current.sent).toBeNull();
});
