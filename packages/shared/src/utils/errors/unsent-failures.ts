/**
 * Failures the app raises itself before anything reaches the chain: the queue
 * already holds an earlier version of the act, the wallet is on another
 * network or has not answered, the phone is offline, a send that needs a
 * connection had none, a garden the act needs could not be read, a jar review
 * no longer matches the jar, or a vault did not say how much can be withdrawn.
 * Their words are the app's own, never a contract's, so each names the
 * translated copy its reader should see.
 *
 * @module utils/errors/unsent-failures
 */

import type { ParsedContractError } from "./contract-errors";
import { JarReviewChangedError, jarReviewChangedFailure } from "./hats-cookie-jar-errors";
import { wrongWalletNetwork } from "./wallet-network-refusal";

/**
 * A send refused before anything left the device, because the connection is
 * offline or unconfirmed, where nothing is kept to send later (the admin
 * Hub's Submit Work). Read before any "offline" in a message is: here
 * nothing is saved to sync.
 */
export class ConnectionNeededError extends Error {
  constructor() {
    super("connection-needed: nothing was sent");
    this.name = "ConnectionNeededError";
  }
}

/**
 * An act refused before it started because what it needs from the garden could not be read from
 * the chain. The garden may be fine: the read never got an answer, so trying again may work.
 */
export class GardenUnreadableError extends Error {
  constructor(options?: { cause?: unknown }) {
    super("garden-unreadable: nothing was sent", options);
    this.name = "GardenUnreadableError";
  }
}

/**
 * A vault withdrawal refused before the wallet was asked, because the vault did
 * not answer how much can be withdrawn. Unlike a vault that answers 0, nothing
 * is known to be wrong with the vault, so the person is told to try again.
 */
export const WITHDRAWAL_CHECK_FAILED_TITLE_KEY = "app.errors.vault.withdrawalUnchecked.title";
export const WITHDRAWAL_CHECK_FAILED_MESSAGE_KEY = "app.errors.vault.withdrawalUnchecked.message";

export class WithdrawalCheckFailedError extends Error {
  constructor(options?: { cause?: unknown }) {
    super(
      "We couldn't check what you can withdraw. Nothing was sent. Try again in a moment.",
      options
    );
    this.name = "WithdrawalCheckFailedError";
  }
}

/** How the queue reports an act it did not try because the wallet has not answered. */
export const WALLET_RECONNECT_REQUIRED = "wallet-reconnect-required";

/**
 * An act that needs the wallet, refused before it started because the wallet
 * account's wallet has not answered (PRD-1499). `asked` says whether a prompt
 * already asked the person to reconnect, so the act's own error can stay quiet.
 */
export class WalletReconnectRequiredError extends Error {
  constructor(readonly asked: boolean) {
    super(`${WALLET_RECONNECT_REQUIRED}: nothing was sent`);
    this.name = "WalletReconnectRequiredError";
  }
}

/**
 * Whether an act failed only because the wallet has not answered and the
 * reconnect prompt already asked, so its own error can stay quiet. Follows the
 * causes an act wraps its failures in.
 */
export function wasAskedToReconnect(error: unknown): boolean {
  let current = error;
  for (let depth = 0; current instanceof Error && depth < 5; depth++) {
    if (current instanceof WalletReconnectRequiredError) return current.asked;
    current = current.cause;
  }
  return false;
}

/**
 * How the queue refuses a second, different act behind an identity it already
 * holds. The code names the queue ("offline job"), not the phone's connection.
 */
const QUEUE_IDENTITY_CONFLICT = "offline_job_identity_conflict:";

/**
 * The queue's refusal, a send that needed a connection, an act refused because
 * the wallet has not answered or the garden could not be read, an out-of-date
 * jar review, a vault withdrawal that could not be checked, or a wallet-network
 * failure, read before any single word in its message ("offline",
 * "connection", "rejected") is taken for something else. Null for every other
 * error.
 */
export function parseUnsentFailure(error: unknown, message: string): ParsedContractError | null {
  if (error instanceof ConnectionNeededError) return connectionNeededFailure(message);
  if (error instanceof WalletReconnectRequiredError) {
    return {
      raw: message,
      name: "WalletReconnectRequired",
      message: "Nothing was sent. Reconnect your wallet, then try again.",
      titleKey: "app.wallet.reconnect.needed.title",
      messageKey: "app.wallet.reconnect.needed.message",
      isKnown: true,
      recoverable: true,
      suggestedAction: "check-wallet",
    };
  }
  if (error instanceof GardenUnreadableError) {
    return {
      raw: message,
      name: "GardenUnreadable",
      message: "Nothing was sent. We couldn't read this garden. Try again in a moment.",
      titleKey: "app.errors.gardenUnreadable.title",
      messageKey: "app.errors.gardenUnreadable.message",
      isKnown: true,
      recoverable: true,
      suggestedAction: "retry",
    };
  }
  if (error instanceof JarReviewChangedError) return jarReviewChangedFailure(error);
  if (error instanceof WithdrawalCheckFailedError) {
    return {
      raw: message,
      name: "WithdrawalCheckFailed",
      message: error.message,
      titleKey: WITHDRAWAL_CHECK_FAILED_TITLE_KEY,
      messageKey: WITHDRAWAL_CHECK_FAILED_MESSAGE_KEY,
      isKnown: true,
      recoverable: true,
      suggestedAction: "retry",
    };
  }
  if (message.includes(QUEUE_IDENTITY_CONFLICT)) {
    return {
      raw: message,
      name: "EarlierVersionQueued",
      message: "An earlier version of this is still on this phone. Send it or discard it first.",
      titleKey: "app.errors.queue.earlierVersion.title",
      messageKey: "app.errors.queue.earlierVersion.message",
      isKnown: true,
      // The same press is refused again while the earlier version is queued.
      recoverable: false,
    };
  }

  const wrongNetwork = wrongWalletNetwork(error);
  if (!wrongNetwork) return null;
  const { network } = wrongNetwork;
  return {
    raw: message,
    name: "WalletOnAnotherNetwork",
    message: network
      ? `Your wallet needs to be on ${network} for this. Switch it there, then try again.`
      : "Your wallet is on a different network than this needs. Switch networks in your wallet, then try again.",
    titleKey: "app.errors.wallet.wrongNetwork.title",
    messageKey: network
      ? "app.errors.wallet.wrongNetwork.message"
      : "app.errors.wallet.wrongNetwork.messageUnnamed",
    ...(network ? { messageValues: { network } } : {}),
    isKnown: true,
    recoverable: true,
    suggestedAction: "check-wallet",
  };
}

/**
 * A send that needed a connection and had none, so nothing was sent. Where no
 * queue keeps the work, this replaces the offline copy's promise to sync.
 */
export function connectionNeededFailure(raw: string): ParsedContractError {
  return {
    raw,
    name: "ConnectionNeeded",
    message: "Nothing was sent. Check your connection, then try again.",
    titleKey: "app.errors.connectionNeeded.title",
    messageKey: "app.errors.connectionNeeded.message",
    isKnown: true,
    recoverable: true,
    suggestedAction: "retry",
  };
}

/** The phone has no connection. */
export function offlineFailure(raw: string): ParsedContractError {
  return {
    raw,
    name: "Offline",
    message: "You're offline. Your work is saved and will sync when you reconnect.",
    titleKey: "app.errors.offline.title",
    messageKey: "app.errors.offline.message",
    isKnown: true,
    recoverable: true,
    suggestedAction: "retry",
  };
}
