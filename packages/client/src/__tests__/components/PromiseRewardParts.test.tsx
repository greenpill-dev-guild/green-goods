/**
 * Where a kept promise's USDC part stands, row by row, as its reader sees it: the
 * garden's Safe pays every share, a steward's own included, and nothing reads as
 * paid or owed until the plan and payer reads have answered.
 */

import type { RewardLeg, RewardShareState } from "@green-goods/shared/commitment-pooling";
import type { Address } from "@green-goods/shared/types/domain";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders, screen } from "../test-utils";

const mocks = vi.hoisted(() => ({
  shares: [] as RewardShareState[],
  isReading: false,
  enabled: undefined as boolean | undefined,
}));

vi.mock("@green-goods/shared/commitment-pooling", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@green-goods/shared/commitment-pooling")>()),
  usePromiseRewardShares: (input: { enabled?: boolean }) => {
    mocks.enabled = input.enabled;
    return { shares: mocks.shares, isReading: mocks.isReading, readFailed: false };
  },
  useRewardShareTransaction: () => ({ data: undefined }),
}));

const { PromiseRewardParts } = await import("../../components/Features/Commitments/PromiseReward");

const USDC = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831" as Address;
const STEWARD = "0x1111111111111111111111111111111111111111" as Address;
const GARDENER = "0x2222222222222222222222222222222222222222" as Address;
const SAFE = "0x5afe5afe5afe5afe5afe5afe5afe5afe5afe5afe" as Address;
const LEG: RewardLeg = {
  rail: "garden-safe",
  chainId: 42161,
  token: USDC,
  symbol: "USDC",
  decimals: 6,
  amount: 20_000_000n,
  usdCentsAsSet: 2_000n,
};
const share = (recipient: Address, amount: bigint, paidBy: Address | null | undefined) =>
  ({
    promiseChainId: 42161,
    promiseModule: "0x6BB5b0fd70b6771B0E955Fef37f8Bd2ce911470a",
    commitmentId: 19n,
    token: USDC,
    recipient,
    amount,
    shareId: `0x${recipient.slice(2).padEnd(64, "0")}`,
    paidBy,
  }) as RewardShareState;

describe("PromiseRewardParts", () => {
  it.each([
    {
      reader: "a steward the split pays, before the Safe pays them",
      viewer: STEWARD,
      shares: [share(STEWARD, 12_000_000n, null), share(GARDENER, 8_000_000n, SAFE)],
      isReading: false,
      text: "12 USDC on Arbitrum One, not paid yet",
    },
    {
      reader: "the gardener the Safe paid",
      viewer: GARDENER,
      shares: [share(STEWARD, 12_000_000n, null), share(GARDENER, 8_000_000n, SAFE)],
      isReading: false,
      text: "8 USDC on Arbitrum One, paid",
    },
    {
      reader: "anyone else, only once every share is paid",
      viewer: null,
      shares: [share(STEWARD, 12_000_000n, SAFE), share(GARDENER, 8_000_000n, SAFE)],
      isReading: false,
      text: "20 USDC on Arbitrum One, paid",
    },
    {
      // A read paused offline is neither loading nor failed, and still says nothing.
      reader: "the gardener, while a read hasn't answered",
      viewer: GARDENER,
      shares: [],
      isReading: true,
      text: "20 USDC on Arbitrum One",
    },
  ])("reads the USDC part for $reader", ({ viewer, shares, isReading, text }) => {
    mocks.shares = shares;
    mocks.isReading = isReading;
    renderWithProviders(
      <PromiseRewardParts
        reward={{ wei: 0n, centsAsSet: null, others: [LEG] }}
        chainId={42161}
        commitmentId={19n}
        viewer={viewer}
        payout="paid"
      />
    );
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  // A promise that ended unkept, or one past its due date, will never pay, so its USDC part names
  // the amount alone, as the G$ reward does (PRD-1370), and its shares aren't read.
  it("names the USDC part's amount alone on a promise that will never be kept", () => {
    mocks.shares = [share(STEWARD, 12_000_000n, null), share(GARDENER, 8_000_000n, null)];
    mocks.isReading = false;
    renderWithProviders(
      <PromiseRewardParts
        reward={{ wei: 0n, centsAsSet: null, others: [LEG] }}
        chainId={42161}
        commitmentId={19n}
        viewer={null}
        payout="unstated"
      />
    );
    expect(screen.getByText("20 USDC on Arbitrum One")).toBeInTheDocument();
    expect(screen.queryByText(/not paid yet/)).toBeNull();
    expect(mocks.enabled).toBe(false);
  });

  // Once kept, the G$ row claims nothing until the whole payout arrives: a reader's own share may
  // already have been delivered, and "not paid yet" would be wrong for them.
  it.each([
    { payout: "afterKept" as const, text: "160,000 G$ on Celo, after it's kept" },
    { payout: "notPaidYet" as const, text: "160,000 G$ on Celo" },
    { payout: "paid" as const, text: "160,000 G$ on Celo, paid" },
  ])("reads the G$ part when the payout is $payout", ({ payout, text }) => {
    mocks.shares = [];
    mocks.isReading = false;
    renderWithProviders(
      <PromiseRewardParts
        reward={{ wei: 160_000n * 10n ** 18n, centsAsSet: null, others: [LEG] }}
        chainId={42161}
        commitmentId={19n}
        viewer={null}
        payout={payout}
      />
    );
    expect(screen.getByText(text)).toBeInTheDocument();
  });
});
