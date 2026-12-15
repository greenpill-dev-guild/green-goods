/**
 * How a confirmation pass reads to whoever pressed for it: where each promise's
 * confirmation stands, how many signatures several take before the press, and
 * whether a bundle itself went wrong so the next pass asks once per promise.
 * The sending is `confirm-send`'s.
 *
 * @module modules/commitment-pooling/confirm-progress
 */

import type { Address } from "../../types/domain";
import type { CreationSendMode } from "./creation-send";
import type { SeedCopyMiss } from "./seed-sets";

/** Confirmations per wallet approval. */
export const CONFIRMATION_BUNDLE_SIZE = 10;

/**
 * How many times the wallet asks to confirm `count` promises: once per bundle of ten where the
 * sender bundles and nothing says to go one by one, otherwise once per promise.
 */
export function confirmationSignatures(
  count: number,
  mode: CreationSendMode | null,
  oneByOne = false
): number {
  if (count <= 0) return 0;
  return mode === "bundle" && !oneByOne ? Math.ceil(count / CONFIRMATION_BUNDLE_SIZE) : count;
}

/** One promise to confirm, from the reader's own account. */
export interface ConfirmationRequest {
  commitmentId: bigint;
  /** The garden whose membership the queue checks before it sends. */
  gardenAddress: Address;
  /** The chain takes the reader by account, so no garden role is waited for. */
  membershipNotRequired?: boolean;
}

/**
 * Where one promise's confirmation stands. `later` stays queued on this device:
 * not sent yet, or sent with its receipt still to come (`txHash`), or proposed
 * to a Safe whose signers have still to approve it (`awaiting`). `not-sent` says
 * why in `miss`, as a set's copies do.
 */
type ConfirmationStatus =
  | "waiting"
  | "preparing"
  | "wallet"
  | "confirming"
  | "confirmed"
  | "later"
  | "not-sent";

export interface ConfirmationProgress {
  commitmentId: bigint;
  status: ConfirmationStatus;
  miss?: SeedCopyMiss;
  /** What a send that went out still waits for besides its receipt. */
  awaiting?: "safe-signers";
  /** The transaction that carried it, once known. */
  txHash: string | null;
  /**
   * The request carrying it went out, though its hash may not be known: an accepted bundle whose
   * receipt didn't come in time is still on its way, not waiting here to be sent.
   */
  wentOut?: boolean;
  /** Its job in the queue, while it has one. */
  jobId: string | null;
  /** Its call was in a bundle's one request, so the bundle's answer is its answer. */
  bundled?: boolean;
}

/**
 * Whether a bundle itself was refused or past its ceilings, so the next pass should ask once per
 * promise. A promise the queue turned down before anything was asked says nothing about bundles.
 */
export function bundleWentWrong(progress: readonly ConfirmationProgress[]): boolean {
  return progress.some(
    ({ bundled, miss }) => bundled === true && (miss === "refused" || miss === "over-ceilings")
  );
}
