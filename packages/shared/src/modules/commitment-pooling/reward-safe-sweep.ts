/**
 * Moving a retired reward Safe's USDC to the garden's current Safe
 *
 * A Hats Signer Gate is locked, so a garden whose signing rule changed got a new Safe, and the
 * chain's record retires the old one (`getGardenRetiredRewardSafes`). Nothing pays from or tops up
 * a retired Safe; the garden's stewards move what it still holds to the current one.
 *
 * The move is one Safe transaction from the retired Safe: a plain call of the token's
 * `transfer(current Safe, whole balance)`. A steward first brings the retired Safe's signers up to
 * date from their own account (`reward-safe-sync`), so a former steward's seat never blocks it,
 * then runs the transfer with their own call standing in for their approval. A retired Safe keeps
 * the rule it was made with: one seated steward signs alone, and on the earlier rule two seats
 * need both, so a steward whose call doesn't complete the threshold approves it on chain instead
 * and another runs it. A steward never takes a seat while another current steward holds one: on
 * the earlier rule that seat would make the move need both of them, so the seated steward moves
 * it. Every steward builds the same transaction from the Safe's balance and next nonce, so the
 * approvals so far are read back from the Safe.
 *
 * @module modules/commitment-pooling/reward-safe-sweep
 */

import { type Abi, encodeFunctionData, type Hex, zeroAddress } from "viem";
import { logger } from "../app/logger";
import type { Address } from "../../types/domain";
import { ERC20_TRANSFER_ABI } from "../../utils/blockchain/abis/erc20";
import type { GardenRewardSafe } from "../../utils/blockchain/contracts";
import { mayStillLand } from "../../utils/errors/tx-error-classifier";
import type { TransactionSender } from "../transactions/types";
import { missOfSend } from "./creation-send";
import { preApprovedSignatures, unsponsored } from "./reward-pay-send";
import { REWARD_SAFE_ABI, type RewardPayChain } from "./reward-safe-chain";
import { type RewardSafeSyncOutcome, sendRewardSafeSync } from "./reward-safe-sync";
import type { SeedCopyMiss } from "./seed-sets";

/** A plain call from the Safe: the transfer runs as the Safe, never as delegated code. */
const CALL = 0;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Why a move wasn't asked for, read before any signature. */
type RewardSafeSweepRefusal =
  | "invalid-intent"
  /** The retired Safe holds none of the token. */
  | "nothing-to-move"
  /** The record names the retired Safe as the garden's current Safe too. */
  | "same-safe"
  /** The account asking doesn't wear the garden's steward hat, so the gate won't count them. */
  | "not-a-steward"
  /** The balance changed since the steward was shown it: read again before moving. */
  | "balance-changed"
  /** Approvals or threshold changed (e.g. after removing stale signers): check again before moving. */
  | "approvals-changed"
  /** The signers still aren't current after the update, so the move would be refused. */
  | "needs-sync"
  /**
   * Another current steward already holds a seat, and this steward has none: a seat for them
   * could raise the earlier Safe's threshold, so the seated steward moves it.
   */
  | "another-steward-seated"
  /** A read before asking failed, so nothing was asked for. */
  | "unreadable";

/** Where a retired Safe's move to the current Safe stands, read afresh. */
export type RewardSafeSweepRead =
  | {
      status: "ready";
      transaction: { safe: Address; to: Address; data: Hex; nonce: bigint; hash: Hex };
      /** The retired Safe's whole balance, which the move sends. */
      amount: bigint;
      owners: Address[];
      threshold: number;
      /** The current signers who have approved this exact move on chain. */
      approvedBy: Address[];
      /** Owners who no longer wear the steward hat; the gate removes them on anyone's call. */
      staleSigners: Address[];
      /** Owners the gate still counts: the current stewards who hold a seat. */
      seatedStewards: Address[];
      /** Whether the account reading wears the garden's steward hat; null with no account. */
      viewerWearsHat: boolean | null;
    }
  | { status: "refused"; refusal: "nothing-to-move" | "same-safe" | "unreadable" };

/**
 * The move of a retired Safe's whole token balance to the garden's current Safe, as every steward
 * builds it, with the approvals it has so far.
 */
export async function readRewardSafeSweep(input: {
  chain: RewardPayChain;
  retired: GardenRewardSafe;
  /** The garden's current Safe, which receives the balance. */
  destination: Address;
  token: Address;
  viewer?: Address | null;
}): Promise<RewardSafeSweepRead> {
  const { chain, retired, destination, token } = input;
  const viewer = input.viewer ?? null;
  if (same(retired.safe, destination)) return { status: "refused", refusal: "same-safe" };
  const [amount, state] = await Promise.all([
    chain.balance(token, retired.safe),
    chain.safeState(retired.safe),
  ]);
  if (amount === 0n) return { status: "refused", refusal: "nothing-to-move" };
  const threshold = Number(state.threshold);
  if (!Number.isSafeInteger(threshold) || threshold < 1 || threshold > state.owners.length) {
    return { status: "refused", refusal: "unreadable" };
  }
  const data = encodeFunctionData({
    abi: ERC20_TRANSFER_ABI as unknown as Abi,
    functionName: "transfer",
    args: [destination, amount],
  });
  const hash = await chain.safeTransactionHash(retired.safe, {
    to: token,
    data,
    operation: CALL,
    nonce: state.nonce,
  });
  const [approved, gated, viewerWearsHat] = await Promise.all([
    Promise.all(state.owners.map((owner) => chain.approvedHash(retired.safe, owner, hash))),
    chain.gateState(retired.gate, state.owners),
    viewer ? chain.wearsHat(retired.gate, viewer, retired.signerHat) : Promise.resolve(null),
  ]);
  // The record must name the gate that guards this Safe, or nothing here can be trusted.
  if (!same(gated.safe, retired.safe)) return { status: "refused", refusal: "unreadable" };
  // The gate holds a seat itself until its first steward claims one; it is never a stale signer.
  const valid = (index: number) => gated.valid[index] === true;
  return {
    status: "ready",
    transaction: { safe: retired.safe, to: token, data, nonce: state.nonce, hash },
    amount,
    owners: state.owners,
    threshold,
    approvedBy: state.owners.filter((_, index) => approved[index] && valid(index)),
    staleSigners: state.owners.filter(
      (owner, index) => !valid(index) && !same(owner, retired.gate)
    ),
    seatedStewards: state.owners.filter((_, index) => valid(index)),
    viewerWearsHat,
  };
}

/** Whether another current steward holds a seat while this steward has none, so they move it. */
export function rewardSafeSweepSeatedElsewhere(
  read: Extract<RewardSafeSweepRead, { status: "ready" }>,
  account: Address
): boolean {
  return (
    !read.owners.some((owner) => same(owner, account)) &&
    read.seatedStewards.some((owner) => !same(owner, account))
  );
}

/** Whether a steward's move first needs the retired Safe's signers brought up to date. */
export function rewardSafeSweepNeedsSync(
  read: Extract<RewardSafeSweepRead, { status: "ready" }>,
  account: Address
): boolean {
  return read.staleSigners.length > 0 || !read.owners.some((owner) => same(owner, account));
}

export type RewardSafeSweepStep = "updating-signers" | "approving" | "moving" | "confirming";

export type RewardSafeSweepOutcome =
  | { status: "moved"; transactionHash: Hex; amount: bigint }
  /** It went out but nobody can confirm it ran yet: it may still move the balance. */
  | { status: "unconfirmed"; transactionHash: Hex | null; amount: bigint }
  /** This steward's approval went out; the move waits for another seated steward. */
  | { status: "approved"; approvals: number; threshold: number; confirmed: boolean }
  /** This steward had already approved; the move waits for another seated steward. */
  | { status: "awaiting-owners"; approvals: number; threshold: number }
  /** The signer update went out but hasn't landed yet: move once it has. */
  | { status: "signers-pending" }
  /** The signer update that comes first didn't go through, so nothing was moved. */
  | { status: "signers-not-updated"; sync: Exclude<RewardSafeSyncOutcome, { status: "synced" }> }
  | { status: "refused-before-asking"; refusal: RewardSafeSweepRefusal }
  /** The gas sponsor turned the passkey's approval or move down: nothing went out. */
  | { status: "unsponsored" }
  /** The approval or the move didn't go through. */
  | { status: "not-moved"; miss: SeedCopyMiss };

/**
 * One steward's step towards moving a retired Safe's whole balance to the garden's current Safe:
 * the signer update if it is due, then their approval of the move or, when theirs completes the
 * retired Safe's threshold, the move itself. Every step reads again before asking.
 */
export async function sendRewardSafeSweep(input: {
  sender: TransactionSender;
  chain: RewardPayChain;
  chainId: number;
  retired: GardenRewardSafe;
  destination: Address;
  token: Address;
  /** The steward asking, from their own account. */
  account: Address;
  /** The amount the steward was shown; a different balance now asks them to read again. */
  expectedAmount: bigint;
  expectedTransactionHash: Hex;
  /** Whether the steward pressed Approve or Move; if signers/threshold changed, refuse instead of silently switching. */
  intent: "approve" | "move";
  /** Told as the move goes. Report-only. */
  onStep?: (step: RewardSafeSweepStep) => void;
}): Promise<RewardSafeSweepOutcome> {
  const { sender, chain, chainId, retired, account, intent } = input;
  if (intent !== "approve" && intent !== "move") {
    return { status: "refused-before-asking", refusal: "invalid-intent" };
  }
  const step = (next: RewardSafeSweepStep) => {
    try {
      input.onStep?.(next);
    } catch {
      // A progress report never decides a move.
    }
  };
  const read = async (): Promise<RewardSafeSweepRead | null> => {
    try {
      return await readRewardSafeSweep({ ...input, viewer: account });
    } catch (error) {
      logger.warn("Reward Safe move reads failed before asking", { error, chainId });
      return null;
    }
  };

  let current = await read();
  if (!current) return { status: "refused-before-asking", refusal: "unreadable" };
  if (current.status === "refused") {
    return { status: "refused-before-asking", refusal: current.refusal };
  }
  if (!current.viewerWearsHat) return { status: "refused-before-asking", refusal: "not-a-steward" };
  if (current.amount !== input.expectedAmount) {
    return { status: "refused-before-asking", refusal: "balance-changed" };
  }
  if (rewardSafeSweepSeatedElsewhere(current, account)) {
    return { status: "refused-before-asking", refusal: "another-steward-seated" };
  }
  if (current.transaction.hash !== input.expectedTransactionHash) {
    return { status: "refused-before-asking", refusal: "approvals-changed" };
  }
  if (rewardSafeSweepNeedsSync(current, account)) {
    step("updating-signers");
    const sync = await sendRewardSafeSync({
      sender,
      chain,
      chainId,
      safe: retired.safe,
      gate: retired.gate,
      signerHat: retired.signerHat,
      account,
    });
    if (sync.status !== "synced") return { status: "signers-not-updated", sync };
    if (!sync.confirmed) return { status: "signers-pending" };
    current = await read();
    if (!current) return { status: "refused-before-asking", refusal: "unreadable" };
    if (current.status === "refused") {
      return { status: "refused-before-asking", refusal: current.refusal };
    }
    // Claiming a seat can outlast the steward's authority to use it.
    if (!current.viewerWearsHat)
      return { status: "refused-before-asking", refusal: "not-a-steward" };
    if (current.amount !== input.expectedAmount) {
      return { status: "refused-before-asking", refusal: "balance-changed" };
    }
    if (current.transaction.hash !== input.expectedTransactionHash) {
      return { status: "refused-before-asking", refusal: "approvals-changed" };
    }
    if (rewardSafeSweepNeedsSync(current, account)) {
      return { status: "refused-before-asking", refusal: "needs-sync" };
    }
  }

  const { transaction, threshold, amount } = current;
  const others = current.approvedBy.filter((owner) => !same(owner, account));
  const completes = others.length + 1 >= threshold;
  if (intent !== (completes ? "move" : "approve")) {
    return { status: "refused-before-asking", refusal: "approvals-changed" };
  }
  if (!completes) {
    if (current.approvedBy.some((owner) => same(owner, account))) {
      return { status: "awaiting-owners", approvals: current.approvedBy.length, threshold };
    }
    step("approving");
    let crossed = false;
    try {
      const approval = await sender.sendContractCall(
        {
          address: retired.safe,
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
      return { status: "not-moved", miss: missOfSend(error, !crossed) };
    }
  }

  // This steward's call completes the threshold: it runs the move, counting as their approval.
  step("moving");
  let crossed = false;
  try {
    const sent = await sender.sendContractCall(
      {
        address: retired.safe,
        account,
        abi: REWARD_SAFE_ABI as unknown as Abi,
        functionName: "execTransaction",
        args: [
          transaction.to,
          0n,
          transaction.data,
          CALL,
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
    const transactionHash = sent.hash as Hex;
    // With safeTxGas and gasPrice at 0, Safe 1.4.1 reverts the whole transaction when the
    // transfer fails (GS013), so a confirmed receipt means the balance moved.
    return sent.confirmation === "pending"
      ? { status: "unconfirmed", transactionHash, amount }
      : { status: "moved", transactionHash, amount };
  } catch (error) {
    if (crossed && mayStillLand(error)) {
      const hash = (error as { hash?: unknown }).hash;
      return {
        status: "unconfirmed",
        transactionHash: typeof hash === "string" && hash.startsWith("0x") ? (hash as Hex) : null,
        amount,
      };
    }
    if (unsponsored(sender, error, crossed)) return { status: "unsponsored" };
    return { status: "not-moved", miss: missOfSend(error, !crossed) };
  }
}
