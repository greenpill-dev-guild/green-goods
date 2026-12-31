/**
 * Paying a promise's Safe-paid shares
 *
 * The paying garden holds a reward's USDC in its Safe on the promise's chain and
 * pays the shares from that Safe through the reward payer (PRD-1556). A garden's
 * own account never holds it, and no steward pays from their own wallet. The
 * payment is one Safe transaction: through MultiSendCallOnly it approves the
 * payer for exactly the shares' total and pays every share in the same call, so
 * nothing is left approved and the shares land together or not at all. One transaction can pay
 * several kept promises' parts (`reward-pay-bulk`): each promise is checked as if it were paid
 * alone, and they land together or not at all.
 *
 * The Safe's owners approve that transaction on chain, each from their own
 * account (`approveHash`), and the owner whose approval completes the threshold
 * runs it (`execTransaction`), their own call standing in for their approval.
 * Nothing is kept off chain: every owner builds the same transaction from what
 * is still owed and the Safe's next nonce, so the approvals so far are read back
 * from the Safe. A share paid, or another Safe transaction run, in the meantime
 * changes the transaction, and its approvals start again.
 *
 * The Safe's signers are the garden's stewards, kept so by its Hats Signer Gate:
 * only an owner who wears the garden's steward hat counts, and a steward brings
 * the signers up to date first (`reward-safe-sync`). The chain reads live in
 * `reward-safe-chain`.
 *
 * Before anything is asked, a fresh read has to show that the part still owes
 * exactly the shares the steward was shown, that the Safe holds their total and
 * that the steward is one of its current signers: the payer refuses a paid share
 * and the token an amount the Safe doesn't hold, so either would only cost a
 * signature.
 *
 * @module modules/commitment-pooling/reward-pay-send
 */

import {
  type Abi,
  concat,
  encodeFunctionData,
  encodePacked,
  type Hex,
  pad,
  parseAbi,
  size,
  zeroAddress,
} from "viem";
import { logger } from "../app/logger";
import type { Address } from "../../types/domain";
import { ERC20_ALLOWANCE_ABI } from "../../utils/blockchain/abis/erc20";
import { isZeroAddress } from "../../utils/blockchain/address";
import type { TransactionSender } from "../transactions/types";
import { isSponsorshipRefusedError } from "../../utils/errors/sponsorship-refusal";
import { mayStillLand } from "../../utils/errors/tx-error-classifier";
import { missOfSend } from "./creation-send";
import {
  REWARD_PAYER_ABI,
  type RewardPayerShare,
  type RewardPaymentPart,
  rewardPayerShareId,
  rewardPaymentShares,
  rewardSharesOwed,
} from "./reward-payer";
import { REWARD_SAFE_ABI, type RewardPayChain } from "./reward-safe-chain";
import type { SeedCopyMiss } from "./seed-sets";

/**
 * Safe's MultiSendCallOnly 1.4.1, the batching target a garden Safe runs the payment through. It
 * makes calls only, never a delegatecall of its own, so the Safe runs nothing but the two calls.
 */
export const REWARD_SAFE_MULTI_SEND = "0x9641d764fc13c8B624c04430C7356C1C7C8102e2" as Address;

const MULTI_SEND_ABI = parseAbi(["function multiSend(bytes transactions) payable"]);

/** A Safe operation that runs its target's code as the Safe: here, only MultiSendCallOnly. */
const DELEGATECALL = 1;

/** Why a payment wasn't asked for, read before any signature. */
type RewardPayRefusal =
  | "invalid-intent"
  | "no-shares"
  | "mixed-tokens"
  /** A share is owed to the Safe itself, which the payer refuses. */
  | "self-payment"
  /** A share was paid since the list was read: what is owed has changed. */
  | "already-paid"
  | "insufficient-balance"
  /** The account asking doesn't wear the garden's steward hat, so the gate won't count them. */
  | "not-a-steward"
  /**
   * The Safe's signers need bringing up to date first: an owner no longer wears the steward hat,
   * or the steward asking has no seat yet.
   */
  | "needs-sync"
  /**
   * The Safe's approvals moved since the owner read them, so the step they pressed (approve, or
   * run the payment) is no longer the one their signature would take.
   */
  | "approvals-changed"
  /** A read before asking failed, so nothing was asked for. */
  | "unreadable";

/** The one Safe transaction that pays a part's owed shares, as every owner builds it. */
interface RewardSafeTransaction {
  safe: Address;
  to: Address;
  data: Hex;
  operation: typeof DELEGATECALL;
  nonce: bigint;
  /** The hash the Safe records approvals under. */
  hash: Hex;
}

/** Where a garden Safe's payment of the owed shares stands, read afresh. */
export type RewardSafePaymentRead =
  | {
      status: "ready";
      transaction: RewardSafeTransaction;
      owners: Address[];
      threshold: number;
      /** The current signers who have approved this exact transaction on chain. */
      approvedBy: Address[];
      /** Owners who no longer wear the steward hat; the gate removes them on anyone's call. */
      staleSigners: Address[];
      /** Whether the account reading wears the garden's steward hat; null with no account. */
      viewerWearsHat: boolean | null;
      total: bigint;
      shareIds: Hex[];
    }
  | { status: "refused"; refusal: RewardPayRefusal };

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * The shares a payment covers: one promise's part, or several promises' parts paid in one Safe
 * transaction. Every owner has to build the same transaction, so several parts are paid in promise
 * order whatever order they come in.
 */
type RewardPaymentShares =
  | {
      /** Every share of the part being paid, so a fresh read can tell which are still owed. */
      partShares: readonly RewardPayerShare[];
      /** The shares the steward was shown as owed. */
      shown: readonly RewardPayerShare[];
    }
  | { parts: readonly RewardPaymentPart[] };

const paymentSharesOf = (input: RewardPaymentShares) =>
  "parts" in input ? rewardPaymentShares(input.parts) : input;

/** Approve the payer for exactly `total` and pay every share, as MultiSendCallOnly's packed calls. */
function paymentCalldata(
  payer: Address,
  token: Address,
  total: bigint,
  shares: readonly RewardPayerShare[]
): Hex {
  const approve = encodeFunctionData({
    abi: ERC20_ALLOWANCE_ABI as unknown as Abi,
    functionName: "approve",
    args: [payer, total],
  });
  const payAll = encodeFunctionData({
    abi: REWARD_PAYER_ABI,
    functionName: "payAll",
    args: [
      shares.map((share) => ({
        promiseChainId: BigInt(share.promiseChainId),
        promiseModule: share.promiseModule,
        commitmentId: share.commitmentId,
        token: share.token,
        recipient: share.recipient,
        amount: share.amount,
      })),
    ],
  });
  const packed = ([to, data]: readonly [Address, Hex]) =>
    encodePacked(
      ["uint8", "address", "uint256", "uint256", "bytes"],
      [0, to, 0n, BigInt(size(data)), data]
    );
  return encodeFunctionData({
    abi: MULTI_SEND_ABI,
    functionName: "multiSend",
    args: [concat([packed([token, approve]), packed([payer, payAll])])],
  });
}

/**
 * Where the Safe's payment of the shown shares stands, read before asking and for the Hub's
 * view. The shares must be in one token and owed to someone other than the Safe. Read afresh,
 * every part must still owe exactly them, and the Safe must hold their total.
 */
export async function readRewardSafePayment(
  input: {
    chain: RewardPayChain;
    payer: Address;
    safe: Address;
    /** The Safe's Hats Signer Gate, and the steward hat it counts. */
    gate: Address;
    signerHat: bigint;
    /** The account reading, whose steward hat is read too. */
    viewer?: Address | null;
  } & RewardPaymentShares
): Promise<RewardSafePaymentRead> {
  const { chain, payer, safe, gate, signerHat } = input;
  const { partShares, shown } = paymentSharesOf(input);
  const viewer = input.viewer ?? null;
  const [first] = shown;
  if (!first) return { status: "refused", refusal: "no-shares" };
  const token = first.token;
  if (partShares.some((share) => !same(share.token, token))) {
    return { status: "refused", refusal: "mixed-tokens" };
  }
  // The payer refuses a payment to the payer itself, and payAll would take every share with it.
  if (shown.some((share) => same(share.recipient, safe))) {
    return { status: "refused", refusal: "self-payment" };
  }
  const paidBy = await Promise.all(
    partShares.map((share) => chain.paidBy(payer, rewardPayerShareId(share)))
  );
  const owed = rewardSharesOwed(
    partShares.map((share, index) => {
      const who = paidBy[index] as Address;
      return { ...share, paidBy: isZeroAddress(who) ? null : who };
    }),
    safe
  );
  const ids = (shares: readonly RewardPayerShare[]) =>
    shares.map(rewardPayerShareId).sort().join(",");
  if (ids(owed) !== ids(shown)) return { status: "refused", refusal: "already-paid" };
  const total = shown.reduce((sum, share) => sum + share.amount, 0n);
  const [balance, state] = await Promise.all([chain.balance(token, safe), chain.safeState(safe)]);
  if (balance < total) return { status: "refused", refusal: "insufficient-balance" };
  const threshold = Number(state.threshold);
  if (!Number.isSafeInteger(threshold) || threshold < 1 || threshold > state.owners.length) {
    return { status: "refused", refusal: "unreadable" };
  }
  const data = paymentCalldata(payer, token, total, shown);
  const hash = await chain.safeTransactionHash(safe, {
    to: REWARD_SAFE_MULTI_SEND,
    data,
    operation: DELEGATECALL,
    nonce: state.nonce,
  });
  const [approved, gated, viewerWearsHat] = await Promise.all([
    Promise.all(state.owners.map((owner) => chain.approvedHash(safe, owner, hash))),
    chain.gateState(gate, state.owners),
    viewer ? chain.wearsHat(gate, viewer, signerHat) : Promise.resolve(null),
  ]);
  // The record must name the gate that guards this Safe, or nothing here can be trusted.
  if (!same(gated.safe, safe)) return { status: "refused", refusal: "unreadable" };
  // The gate holds a seat itself until its first steward claims one; it is never a stale signer.
  const valid = (index: number) => gated.valid[index] === true;
  return {
    status: "ready",
    transaction: {
      safe,
      to: REWARD_SAFE_MULTI_SEND,
      data,
      operation: DELEGATECALL,
      nonce: state.nonce,
      hash,
    },
    owners: state.owners,
    threshold,
    approvedBy: state.owners.filter((_, index) => approved[index] && valid(index)),
    staleSigners: state.owners.filter((owner, index) => !valid(index) && !same(owner, gate)),
    viewerWearsHat,
    total,
    shareIds: shown.map(rewardPayerShareId),
  };
}

/**
 * The approvals `execTransaction` reads, one per signer in ascending address order: an owner who
 * approved the hash on chain, or the owner running it, each named with Safe's pre-approved form
 * (the owner as `r`, no `s`, and `v` of 1).
 */
export function preApprovedSignatures(signers: readonly Address[]): Hex {
  const ordered = [...signers].sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1));
  const none: Hex = pad("0x", { size: 32 });
  return concat(
    ordered.map((owner): Hex => concat([pad(owner as Hex, { size: 32 }), none, "0x01"]))
  );
}

export type RewardPayStep = "approving" | "paying" | "confirming";

/**
 * Whether the payer records every share as paid by the Safe. A confirmed receipt says the Safe's
 * transaction ran, not that the shares moved: a Safe that sets safeTxGas or gasPrice confirms a
 * batch that failed inside it. This payment sets both to 0, so Safe 1.4.1 reverts the whole
 * transaction instead (GS013), and the payer's record is still read before anything reads as paid.
 * A read that fails leaves the payment unconfirmed, never paid.
 */
async function recordedAsPaidBy(
  chain: RewardPayChain,
  payer: Address,
  shareIds: readonly Hex[],
  safe: Address
): Promise<boolean> {
  try {
    const paidBy = await Promise.all(shareIds.map((shareId) => chain.paidBy(payer, shareId)));
    return paidBy.every((by) => same(by, safe));
  } catch (error) {
    logger.warn("Reward payment confirmed but its shares could not be read back", { error });
    return false;
  }
}

export type RewardPayOutcome =
  | { status: "paid"; transactionHash: Hex; shareIds: Hex[] }
  /** It went out but nobody can confirm it ran yet: it may still pay, and never twice. */
  | { status: "unconfirmed"; transactionHash: Hex | null; shareIds: Hex[] }
  /** This owner's approval went out; the payment waits for the Safe's other owners. */
  | { status: "approved"; approvals: number; threshold: number; confirmed: boolean }
  /** This owner had already approved; the payment waits for the Safe's other owners. */
  | { status: "awaiting-owners"; approvals: number; threshold: number }
  | { status: "refused-before-asking"; refusal: RewardPayRefusal }
  /** The gas sponsor turned the passkey's approval or payment down: nothing went out. */
  | { status: "unsponsored" }
  /** The approval or the payment didn't go through. */
  | { status: "not-paid"; miss: SeedCopyMiss };

/** A passkey's send that its gas sponsor refused before anything went out. */
export function unsponsored(sender: TransactionSender, error: unknown, crossed: boolean): boolean {
  return !crossed && sender.supportsSponsorship === true && isSponsorshipRefusedError(error);
}

/**
 * One owner's step towards paying the shown shares from the garden's Safe: their approval of the
 * payment, or, when theirs completes the threshold, the payment itself. The shares are one
 * promise's part, or several promises' parts paid together in one Safe transaction.
 */
export async function sendRewardSharePayment(
  input: {
    sender: TransactionSender;
    chain: RewardPayChain;
    chainId: number;
    payer: Address;
    safe: Address;
    gate: Address;
    signerHat: bigint;
    /** The owner asking, from their own account. */
    account: Address;
    /** The step the owner pressed: their approval, or running the payment their call completes. */
    intent: "approve" | "pay";
    /**
     * Checked after the fresh read and before any signature: an independently selected payout's
     * full Request against its current receipts, or every listed promise's split read again.
     */
    verifySelection?: () => Promise<boolean>;
    /** The proposal the owner reviewed. A changed Safe nonce invalidates that review. */
    expectedTransactionHash: Hex;
    /** Told as the payment moves. Report-only. */
    onStep?: (step: RewardPayStep) => void;
  } & RewardPaymentShares
): Promise<RewardPayOutcome> {
  const { sender, chainId, safe, account, intent, expectedTransactionHash } = input;
  if (intent !== "approve" && intent !== "pay") {
    return { status: "refused-before-asking", refusal: "invalid-intent" };
  }
  let read: RewardSafePaymentRead;
  try {
    read = await readRewardSafePayment({ ...input, viewer: account });
    if (read.status === "ready" && input.verifySelection && !(await input.verifySelection())) {
      return { status: "refused-before-asking", refusal: "unreadable" };
    }
  } catch (error) {
    logger.warn("Reward share payment reads failed before asking", { error, chainId });
    return { status: "refused-before-asking", refusal: "unreadable" };
  }
  if (read.status === "refused") return { status: "refused-before-asking", refusal: read.refusal };
  if (!read.viewerWearsHat) return { status: "refused-before-asking", refusal: "not-a-steward" };
  if (read.staleSigners.length > 0 || !read.owners.some((owner) => same(owner, account))) {
    return { status: "refused-before-asking", refusal: "needs-sync" };
  }
  const { transaction, threshold, shareIds } = read;
  if (!expectedTransactionHash || transaction.hash !== expectedTransactionHash) {
    return { status: "refused-before-asking", refusal: "approvals-changed" };
  }
  const others = read.approvedBy.filter((owner) => !same(owner, account));
  const completes = others.length + 1 >= threshold;
  if (intent !== (completes ? "pay" : "approve")) {
    return { status: "refused-before-asking", refusal: "approvals-changed" };
  }
  const step = (next: RewardPayStep) => {
    try {
      input.onStep?.(next);
    } catch {
      // A progress report never decides a payment.
    }
  };

  if (!completes) {
    if (read.approvedBy.some((owner) => same(owner, account))) {
      return { status: "awaiting-owners", approvals: read.approvedBy.length, threshold };
    }
    step("approving");
    let crossed = false;
    try {
      const approval = await sender.sendContractCall(
        {
          address: safe,
          account,
          abi: REWARD_SAFE_ABI as unknown as Abi,
          functionName: "approveHash",
          args: [transaction.hash],
          chainId,
        },
        { onBeforeBroadcast: async () => void (crossed = true) }
      );
      return {
        status: "approved",
        approvals: others.length + 1,
        threshold,
        confirmed: approval.confirmation !== "pending",
      };
    } catch (error) {
      if (crossed && mayStillLand(error)) {
        return { status: "approved", approvals: others.length + 1, threshold, confirmed: false };
      }
      if (unsponsored(sender, error, crossed)) return { status: "unsponsored" };
      return { status: "not-paid", miss: missOfSend(error, !crossed) };
    }
  }

  // This owner's call completes the threshold: it runs the payment, counting as their approval.
  step("paying");
  let crossed = false;
  try {
    const payment = await sender.sendContractCall(
      {
        address: safe,
        account,
        abi: REWARD_SAFE_ABI as unknown as Abi,
        functionName: "execTransaction",
        args: [
          transaction.to,
          0n,
          transaction.data,
          transaction.operation,
          0n,
          0n,
          0n,
          zeroAddress,
          zeroAddress,
          preApprovedSignatures([account, ...others.slice(0, threshold - 1)]),
        ],
        chainId,
      },
      {
        onBeforeBroadcast: async () => void (crossed = true),
        onBroadcast: async () => step("confirming"),
      }
    );
    const transactionHash = payment.hash as Hex;
    if (payment.confirmation === "pending")
      return { status: "unconfirmed", transactionHash, shareIds };
    return (await recordedAsPaidBy(input.chain, input.payer, shareIds, safe))
      ? { status: "paid", transactionHash, shareIds }
      : { status: "unconfirmed", transactionHash, shareIds };
  } catch (error) {
    // A payment past its receipt wait went out and may still land: it reads as unconfirmed,
    // never as failed. The payer would refuse a second payment of the same shares anyway.
    if (crossed && mayStillLand(error)) {
      const hash = (error as { hash?: unknown }).hash;
      return {
        status: "unconfirmed",
        transactionHash: typeof hash === "string" && hash.startsWith("0x") ? (hash as Hex) : null,
        shareIds,
      };
    }
    if (unsponsored(sender, error, crossed)) return { status: "unsponsored" };
    return { status: "not-paid", miss: missOfSend(error, !crossed) };
  }
}
