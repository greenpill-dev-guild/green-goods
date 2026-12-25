import type { AuthMode } from "../../types/auth";
import {
  EMAIL_ACCOUNT_PROFILE,
  type PasskeyAccountProfileId,
  type SmartAccountProfileId,
} from "../auth/account-profile";
import type { BatchRail } from "./batch-enablement";
import type { TransactionSender } from "./types";

/**
 * Which rail and Kernel account a session batches with. Kept apart from the enablement list,
 * which says what may batch, so a caller can read the session the same way whatever list it uses.
 *
 * @module modules/transactions/batch-account
 */

/** The rail a session batches on, or null when nobody is signed in to send. */
export function batchRailOf(authMode: AuthMode | undefined): BatchRail | null {
  if (authMode === "passkey" || authMode === "openfort") return "passkey";
  return authMode === "wallet" ? "wallet" : null;
}

/**
 * The Kernel account a passkey-rail session signs with. An email session has no passkey profile
 * of its own, so it reads as the email account; a wallet or no session has none.
 */
export function smartAccountProfileOf(
  authMode: AuthMode | undefined,
  passkeyProfile: PasskeyAccountProfileId | null | undefined
): SmartAccountProfileId | null {
  if (authMode === "openfort") return EMAIL_ACCOUNT_PROFILE;
  return authMode === "passkey" ? (passkeyProfile ?? null) : null;
}

/**
 * The Kernel account a sender batches as. A smart-account sender carries its own: an email
 * sign-in's sender reports `authMode` "passkey" while the session has no passkey profile, so the
 * session alone cannot name it. Only a sender with no `accountProfile` field at all falls back to
 * the session's passkey profile. One that says null does not know its account, and it refuses to
 * batch, so a hook reading the session instead would promise a batch the sender then refuses. A
 * wallet or no sender has none.
 */
export function senderAccountProfile(
  sender: Pick<TransactionSender, "authMode" | "accountProfile"> | null | undefined,
  passkeyProfile: PasskeyAccountProfileId | null | undefined
): SmartAccountProfileId | null {
  if (sender?.authMode !== "passkey") return null;
  if ("accountProfile" in sender) return sender.accountProfile ?? null;
  return passkeyProfile ?? null;
}
