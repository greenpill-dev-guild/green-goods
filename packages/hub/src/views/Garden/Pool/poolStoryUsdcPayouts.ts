/**
 * USDC payout story fixtures: a week of a garden's kept promises that still owe USDC from its Safe,
 * the one payment that pays them, and where that payment stands for the steward reading it.
 */

import type { PoolConsoleController } from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import type { Address } from "@green-goods/shared/types/domain";
import { fn } from "storybook/test";
import { storyPoolConsole } from "./poolStoryControllers";

type UsdcPayouts = PoolConsoleController["usdcPayouts"];
type Plan = NonNullable<UsdcPayouts["plan"]>;

const USDC = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831" as Address;
const MODULE = "0x6BB5b0fd70b6771B0E955Fef37f8Bd2ce911470a" as Address;
const SAFE = "0x5afe00000000000000000000000000000000d16e" as Address;
export const STORY_USDC_STEWARD = "0x5e1f000000000000000000000000000000000001" as Address;
export const STORY_USDC_CO_STEWARD = "0x5e1f000000000000000000000000000000000002" as Address;
/** The Safe transaction the steward reviews; a press is bound to it. */
export const STORY_USDC_TRANSACTION = `0x${"ab".repeat(32)}` as const;
const ANA = "0xa1a0000000000000000000000000000000000001" as Address;
const BEN = "0xb3e0000000000000000000000000000000000002" as Address;
const CHIOMA = "0xc410000000000000000000000000000000000003" as Address;

export const STORY_USDC_TITLES: Record<string, string> = {
  "61": "Week 48 garden work, Ana",
  "62": "Week 48 garden work, Ben",
  "63": "Week 48 compost run, Chioma and Ana",
  "64": "Week 49 garden work, Ana",
  "65": "Week 49 garden work, Ben",
  "66": "Seedling nursery, every gardener",
  "67": "Week 49 compost run",
  "68": "Week 47 garden work, Chioma",
};

export const storyUsdcCandidate = (commitmentId: bigint, amount: bigint) => ({
  commitmentId,
  metadataCID: null,
  legs: [
    {
      rail: "garden-safe" as const,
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

const part = (commitmentId: bigint, payees: [Address, bigint][]) => {
  const shares = payees.map(([recipient, amount]) => ({
    promiseChainId: 42161,
    promiseModule: MODULE,
    commitmentId,
    token: USDC,
    recipient,
    amount,
  }));
  const total = shares.reduce((sum, share) => sum + share.amount, 0n);
  return {
    candidate: storyUsdcCandidate(commitmentId, total),
    commitmentId,
    partShares: shares,
    shown: shares,
  };
};

/** Week 48's three kept promises, 15 USDC between three gardeners. */
export const storyUsdcPlan = (over: Partial<Plan> = {}): Plan => ({
  parts: [
    part(61n, [[ANA, 5_000_000n]]),
    part(62n, [[BEN, 5_000_000n]]),
    part(63n, [
      [ANA, 2_500_000n],
      [CHIOMA, 2_500_000n],
    ]),
  ],
  total: 15_000_000n,
  shareIds: [],
  waiting: [],
  skipped: [],
  ...over,
});

/** The Safe's payment, ready to approve or pay; one steward by default. */
export const storyUsdcReady = (threshold = 1, owners: Address[] = [STORY_USDC_STEWARD]) => ({
  status: "ready" as const,
  transaction: {
    safe: SAFE,
    to: "0x9641d764fc13c8B624c04430C7356C1C7C8102e2" as Address,
    data: "0x" as const,
    operation: 1 as const,
    nonce: 4n,
    hash: STORY_USDC_TRANSACTION,
  },
  owners,
  threshold,
  approvedBy: [],
  staleSigners: [],
  viewerWearsHat: true,
  total: 15_000_000n,
  shareIds: [],
});

/** The console's USDC payouts with week 48 owed and the steward able to pay it. */
export function storyUsdcPayouts(over: Partial<UsdcPayouts> = {}): UsdcPayouts {
  return {
    ...storyPoolConsole().usdcPayouts,
    available: true,
    safe: SAFE,
    plan: storyUsdcPlan(),
    balance: 200_000_000n,
    payment: storyUsdcReady(),
    account: STORY_USDC_STEWARD,
    sponsored: true,
    recheck: fn(),
    pay: fn(async () => ({
      status: "paid" as const,
      transactionHash: `0x${"1".repeat(64)}` as const,
      shareIds: [],
    })),
    ...over,
  };
}
