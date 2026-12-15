/**
 * Paying several kept promises' USDC together
 *
 * A garden pays each kept promise's USDC part from its Safe on the promise's chain, split the way
 * the promise's G$ payout plan pays (`reward-payer`). A week of kept promises would take a
 * signature each; this pays several in one Safe transaction (`reward-pay-send`), from the Hub's
 * Pool tab.
 *
 * Which promises a payment covers is never a free choice. A Safe records approvals by the hash of
 * the exact transaction, and nothing is kept off chain, so every owner has to build the same one
 * from what the chain says. A payment is therefore every owed share of the oldest kept promises
 * that owe any, in promise order, up to a cap of shares per transaction: the cap keeps a passkey's
 * sponsored call inside the bundler's limits. The promises after it wait for the next payment, and
 * a promise that owes more shares than the cap is paid from its own page.
 *
 * Two kinds of promise pay USDC from the Safe: a reward part beside the G$ reward, split as its
 * G$ payout plan pays, and a USDC-only Request, whose USDC is the Request's own consideration split
 * by its validated recognition roster. Both are listed and paid together.
 *
 * Pure except `readUsdcPayoutEntry` and `usdcPayoutStillMatches`, which take their reads as
 * arguments.
 *
 * @module modules/commitment-pooling/reward-pay-bulk
 */

import type { Hex } from "viem";
import type { Address } from "../../types/domain";
import { isZeroAddress } from "../../utils/blockchain/address";
import { type CommitmentMetadataV1, isResolvableMetadataCID } from "./metadata";
import { type RewardLeg, promiseRewardLegsOf } from "./reward-legs";
import { previewUsdcRequestTerms } from "./usdc-request-preview";
import {
  type RewardPayerShare,
  type RewardPaymentPart,
  type RewardShareRecipient,
  rewardLegShares,
  rewardPayerShareId,
  rewardSharesOwed,
} from "./reward-payer";
import type { CommitmentReadModel } from "./types-core";

/**
 * Shares one Safe transaction pays. A passkey's payment is one sponsored call, which the bundler
 * refuses past 16M gas (about 730k of it its own) or 90 KB. `ArbitrumRewardSafeBulkPay.t.sol` runs
 * this many shares through the published Safe, gate, USDC and payer on an Arbitrum One fork, at the
 * worst case of every share paying a gardener who has never held USDC, and fails if the payment
 * uses more than 6M gas or 12 KB of calldata: half the G$ payouts' passkey budget. Measured
 * 14 December 2026: about 63k gas a share on 190k for the Safe, so forty shares took 2.71M gas and
 * 8.6 KB, and eighty took 5.25M and 16.3 KB.
 */
export const REWARD_SHARES_PER_SAFE_TRANSACTION = 40;

/** A kept promise this garden pays USDC for from its Safe, before anything is read from the chain. */
export interface UsdcPayoutCandidate {
  commitmentId: bigint;
  metadataCID: string | null;
  /** The promise's USDC parts on the chain, in the garden's reward token. The pilot declares one. */
  legs: RewardLeg[];
  /** The Request itself when its USDC is its own consideration (USDC-only); null for a reward part. */
  request: CommitmentReadModel | null;
}

/** What a USDC-only Request still owes, read as its own page reads it; null when it can't be offered. */
type UsdcRequestPayout = {
  shares: readonly RewardPayerShare[];
  owed: readonly RewardPayerShare[];
  remaining: bigint | null;
  needsReconciliation: boolean;
} | null;

/** The share as the payer names it, without the read's own fields. */
const payerShare = (share: RewardPayerShare): RewardPayerShare => ({
  promiseChainId: share.promiseChainId,
  promiseModule: share.promiseModule,
  commitmentId: share.commitmentId,
  token: share.token,
  recipient: share.recipient,
  amount: share.amount,
});

/**
 * The garden's kept promises with a USDC part its Safe pays, oldest first. Whether any share is
 * still owed is read per promise (`readUsdcPayoutEntry`). A promise whose words haven't been read
 * has no known USDC part, so it is left out until they are.
 */
export function selectUsdcPayoutCandidates(input: {
  chainId: number;
  garden: Address;
  /** The token the garden's Safe pays in on this chain. */
  token: Address;
  commitments: readonly CommitmentReadModel[];
  metadataByCID: ReadonlyMap<string, CommitmentMetadataV1>;
}): UsdcPayoutCandidate[] {
  const garden = input.garden.toLowerCase();
  const token = input.token.toLowerCase();
  return input.commitments
    .flatMap((commitment): UsdcPayoutCandidate[] => {
      if (
        commitment.onchainState !== "FULFILLED" ||
        commitment.chainId !== input.chainId ||
        commitment.payerGarden?.toLowerCase() !== garden ||
        !isResolvableMetadataCID(commitment.metadataCID)
      ) {
        return [];
      }
      const metadata = input.metadataByCID.get(commitment.metadataCID.trim());
      if (!metadata) return [];
      if (metadata.rewardVersion === 2) {
        const terms =
          commitment.counterpartyKind === "INDIVIDUAL"
            ? previewUsdcRequestTerms({ rewardVersion: 2, request: commitment })
            : null;
        return terms && terms.leg.token.toLowerCase() === token
          ? [
              {
                commitmentId: commitment.commitmentId,
                metadataCID: commitment.metadataCID,
                legs: [terms.leg],
                request: commitment,
              },
            ]
          : [];
      }
      const legs = (promiseRewardLegsOf(commitment, metadata)?.legs ?? []).filter(
        (leg) =>
          leg.rail === "garden-safe" &&
          leg.chainId === input.chainId &&
          leg.token.toLowerCase() === token &&
          leg.amount > 0n
      );
      return legs.length > 0
        ? [
            {
              commitmentId: commitment.commitmentId,
              metadataCID: commitment.metadataCID,
              legs,
              request: null,
            },
          ]
        : [];
    })
    .sort((a, b) => (a.commitmentId < b.commitmentId ? -1 : 1));
}

/** One candidate as the chain says now. */
export type UsdcPayoutEntry =
  | {
      candidate: UsdcPayoutCandidate;
      status: "owed";
      /** Every share of the promise's USDC part. */
      partShares: RewardPayerShare[];
      /** The shares still owed, in the part's own order. */
      owed: RewardPayerShare[];
    }
  /** Every share is paid, or the only ones left are owed to the paying Safe itself. */
  | { candidate: UsdcPayoutCandidate; status: "nothing-owed" }
  /** No finalized G$ payout plan yet, so nobody's share is fixed. */
  | { candidate: UsdcPayoutCandidate; status: "waits-for-plan" }
  /** The plan gives nobody a share, or a garden that took it up has no Safe here to receive it. */
  | { candidate: UsdcPayoutCandidate; status: "no-recipients" }
  /** A USDC-only Request recorded as paid while some share has no receipt: its own page settles it. */
  | { candidate: UsdcPayoutCandidate; status: "paid-elsewhere" }
  | { candidate: UsdcPayoutCandidate; status: "unread" };

/** A promise's shares, as `useRewardShares` computes them for its own page. */
function sharesOf(
  chainId: number,
  promiseModule: Address,
  candidate: UsdcPayoutCandidate,
  recipients: readonly RewardShareRecipient[]
): RewardPayerShare[] {
  return candidate.legs.flatMap((leg) =>
    rewardLegShares({
      promiseChainId: chainId,
      promiseModule,
      commitmentId: candidate.commitmentId,
      leg,
      recipients,
    })
  );
}

/**
 * What one candidate owes now: a reward part's split from its G$ payout plan, or a USDC-only
 * Request's from its validated recognition roster, then the payer's paid record. A Request whose
 * roster isn't validated yet waits, as a part whose G$ plan isn't finalized does.
 */
export async function readUsdcPayoutEntry(input: {
  chainId: number;
  /** The pooling module that holds the promise, as every share names it. */
  promiseModule: Address;
  safe: Address;
  candidate: UsdcPayoutCandidate;
  readRecipients: (
    commitmentId: bigint
  ) => Promise<{ finalized: boolean; recipients: RewardShareRecipient[] } | null>;
  paidBy: (shareId: Hex) => Promise<Address>;
  readRequest: (request: CommitmentReadModel) => Promise<UsdcRequestPayout>;
}): Promise<UsdcPayoutEntry> {
  const { candidate } = input;
  if (candidate.request) {
    const payout = await input.readRequest(candidate.request);
    if (!payout) return { candidate, status: "waits-for-plan" };
    if (payout.needsReconciliation) return { candidate, status: "paid-elsewhere" };
    if (payout.remaining === null) return { candidate, status: "unread" };
    return payout.owed.length > 0
      ? {
          candidate,
          status: "owed",
          partShares: payout.shares.map(payerShare),
          owed: payout.owed.map(payerShare),
        }
      : { candidate, status: "nothing-owed" };
  }
  const plan = await input.readRecipients(candidate.commitmentId);
  if (!plan?.finalized) return { candidate, status: "waits-for-plan" };
  const partShares = sharesOf(input.chainId, input.promiseModule, candidate, plan.recipients);
  if (partShares.length === 0) return { candidate, status: "no-recipients" };
  const paid = await Promise.all(
    partShares.map((share) => input.paidBy(rewardPayerShareId(share)))
  );
  const owed = rewardSharesOwed(
    partShares.map((share, index) => {
      const who = paid[index] as Address;
      return { share, recipient: share.recipient, paidBy: isZeroAddress(who) ? null : who };
    }),
    input.safe
  ).map((entry) => entry.share);
  return owed.length > 0
    ? { candidate, status: "owed", partShares, owed }
    : { candidate, status: "nothing-owed" };
}

/** Why an owed or unread promise is left out of the payment. */
type UsdcPayoutSkipReason =
  | "too-many-shares"
  | "waits-for-plan"
  | "no-recipients"
  | "paid-elsewhere"
  | "unread";

/** One promise the payment pays: the part `reward-pay-send` takes, with the candidate it came from. */
export interface UsdcPayoutPart extends RewardPaymentPart {
  candidate: UsdcPayoutCandidate;
}

export interface UsdcPayoutPlan {
  /** The promises one Safe transaction pays, oldest first, with every owed share of each. */
  parts: UsdcPayoutPart[];
  total: bigint;
  /** The ids of every share it pays, sorted: what every owner's transaction is built from. */
  shareIds: Hex[];
  /** Promises that owe shares but wait for a later payment, because this one is full. */
  waiting: UsdcPayoutCandidate[];
  skipped: { candidate: UsdcPayoutCandidate; reason: UsdcPayoutSkipReason }[];
}

/**
 * The one payment every owner builds from the same reads: the oldest owing promises whose owed
 * shares fit the cap together. It stops at the first promise that doesn't fit, so the ones after
 * it wait too and the next payment starts there. A promise that owes more than the cap on its own
 * is paid from its own page, and the plan goes on past it.
 */
export function planUsdcPayout(
  entries: readonly UsdcPayoutEntry[],
  sharesPerTransaction: number = REWARD_SHARES_PER_SAFE_TRANSACTION
): UsdcPayoutPlan {
  const limit = Math.max(1, Math.floor(sharesPerTransaction));
  const plan: UsdcPayoutPlan = { parts: [], total: 0n, shareIds: [], waiting: [], skipped: [] };
  let count = 0;
  let full = false;
  const ordered = [...entries].sort((a, b) =>
    a.candidate.commitmentId < b.candidate.commitmentId ? -1 : 1
  );
  for (const entry of ordered) {
    if (entry.status === "nothing-owed") continue;
    if (entry.status !== "owed") {
      plan.skipped.push({ candidate: entry.candidate, reason: entry.status });
      continue;
    }
    if (entry.owed.length > limit) {
      plan.skipped.push({ candidate: entry.candidate, reason: "too-many-shares" });
      continue;
    }
    if (full || count + entry.owed.length > limit) {
      full = true;
      plan.waiting.push(entry.candidate);
      continue;
    }
    count += entry.owed.length;
    plan.parts.push({
      candidate: entry.candidate,
      commitmentId: entry.candidate.commitmentId,
      partShares: entry.partShares,
      shown: entry.owed,
    });
  }
  const shares = plan.parts.flatMap((part) => part.shown);
  plan.total = shares.reduce((sum, share) => sum + share.amount, 0n);
  plan.shareIds = shares.map(rewardPayerShareId).sort();
  return plan;
}

/** A plan the steward should see: promises it pays, or ones left out they can act on. */
export function usdcPayoutNeedsAttention(plan: UsdcPayoutPlan | null): boolean {
  const actionable: UsdcPayoutSkipReason[] = ["unread", "too-many-shares", "paid-elsewhere"];
  return Boolean(
    plan?.parts.length || plan?.skipped.some((skip) => actionable.includes(skip.reason))
  );
}

/**
 * Whether every promise in a payment still splits the way it did when the payment was built: each
 * reward part's plan still finalized with its shares unchanged, and each USDC-only Request still
 * validated and owing exactly those shares. Read just before a signature, as each is checked from
 * its own page.
 */
export async function usdcPayoutStillMatches(input: {
  chainId: number;
  promiseModule: Address;
  parts: readonly UsdcPayoutPart[];
  readRecipients: (
    commitmentId: bigint
  ) => Promise<{ finalized: boolean; recipients: RewardShareRecipient[] } | null>;
  readRequest: (request: CommitmentReadModel) => Promise<UsdcRequestPayout>;
}): Promise<boolean> {
  const ids = (shares: readonly RewardPayerShare[]) =>
    shares.map(rewardPayerShareId).sort().join(",");
  const checks = await Promise.all(
    input.parts.map(async (part) => {
      if (part.candidate.request) {
        const payout = await input.readRequest(part.candidate.request);
        return Boolean(
          payout &&
            payout.remaining !== null &&
            !payout.needsReconciliation &&
            ids(payout.owed) === ids(part.shown)
        );
      }
      const plan = await input.readRecipients(part.commitmentId);
      if (!plan?.finalized) return false;
      return (
        ids(sharesOf(input.chainId, input.promiseModule, part.candidate, plan.recipients)) ===
        ids(part.partShares)
      );
    })
  );
  return checks.every(Boolean);
}
