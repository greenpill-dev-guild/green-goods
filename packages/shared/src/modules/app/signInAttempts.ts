/**
 * One sign-in family over the passkey and wallet events (PRD-1601): `sign_in_started` at the
 * press, then one ending. `sign_in_succeeded` means the application session began, not that a
 * wallet connected, and a session restored without a press records nothing. A press that creates
 * an account is one sign-in with `is_new_account: true`. A session credits only a press of its own
 * method, so an email (Openfort) or embedded sign-in never ends a passkey or wallet press as a
 * success. The events go under the device's own anonymous id, which PostHog joins to the person
 * when the session identifies them.
 *
 * @module modules/app/signInAttempts
 */

import { track } from "./posthog";
import { newAttemptId } from "./sendActAnalytics";

export type SignInMethod = "passkey" | "wallet";

interface PendingSignIn {
  attemptId: string;
  method: SignInMethod;
  newAccount: boolean;
  /** Started by creating an account rather than by a sign-in press. */
  byRegistration: boolean;
  startedAt: number;
}

/**
 * Why a press ended because the person moved on: they pressed again before this one got in, or
 * got in another way. Both are their choice, so both are cancellations.
 */
type MovedOnReason = "pressed_again" | "another_way";

const OPTIONS = { includeSessionId: false };
const SCHEMA_VERSION = 1;

let pending: PendingSignIn | null = null;
/** The last press that ended without a session, which the next press retries. */
let lastUnsuccessful: (PendingSignIn & { endedAt: number }) | null = null;

/**
 * A wallet chooser can close while a phone's wallet app still connects: a session that begins
 * this soon after a wallet press ended without one is that press's late success.
 */
const LATE_WALLET_SUCCESS_MS = 5 * 60_000;

function record(event: string, properties: Record<string, unknown>): void {
  try {
    track(event, { ...properties, schema_version: SCHEMA_VERSION }, OPTIONS);
  } catch {
    // Telemetry is best effort: it never changes a sign-in.
  }
}

function recordEnding(
  press: PendingSignIn,
  outcome: "failed" | "cancelled",
  reason: string | undefined
): void {
  record(outcome === "cancelled" ? "sign_in_cancelled" : "sign_in_failed", {
    attempt_id: press.attemptId,
    method: press.method,
    is_new_account: press.newAccount,
    duration_ms: Date.now() - press.startedAt,
    ...(reason ? { reason } : {}),
  });
  lastUnsuccessful = { ...press, endedAt: Date.now() };
}

/** A press still waiting when the person moved on ends then, so every press has one ending. */
function endLeftover(reason: MovedOnReason): void {
  if (!pending) return;
  recordEnding(pending, "cancelled", reason);
  pending = null;
}

/** Whether a press of this method is waiting for its ending. */
export function isSignInPending(method: SignInMethod): boolean {
  return pending?.method === method;
}

/** A sign-in press: a new attempt, naming the press before it when that one did not get in. */
export function beginSignIn(
  method: SignInMethod,
  options: { byRegistration?: boolean } = {}
): void {
  endLeftover("pressed_again");
  const retryOf = lastUnsuccessful?.attemptId ?? null;
  const byRegistration = Boolean(options.byRegistration);
  pending = {
    attemptId: newAttemptId(),
    method,
    newAccount: byRegistration,
    byRegistration,
    startedAt: Date.now(),
  };
  record("sign_in_started", {
    attempt_id: pending.attemptId,
    method,
    ...(byRegistration ? { is_new_account: true } : {}),
    ...(retryOf ? { retry_of_attempt_id: retryOf } : {}),
  });
}

/** The press is creating an account: it stays one sign-in, now a new account's. */
export function markSignInNewAccount(method: SignInMethod): void {
  if (pending?.method === method) pending.newAccount = true;
  else beginSignIn(method, { byRegistration: true });
}

/**
 * The press ended without a session. A cancellation is the person's choice, never a failure. A
 * registration's failure ends only a press that registration started: inside a sign-in press,
 * that press's own ending follows.
 */
export function endSignInWithout(
  method: SignInMethod,
  outcome: "failed" | "cancelled",
  options: { reason?: string; fromRegistration?: boolean } = {}
): void {
  if (!pending || pending.method !== method) return;
  if (options.fromRegistration && !pending.byRegistration) return;
  recordEnding(pending, outcome, options.reason);
  pending = null;
}

/**
 * The application session began, by `method` (null for a way in this family does not cover, such
 * as an email code). The pending press of that method succeeded; a press of another method ends
 * as the person getting in another way. A restored session has no press and records none. A
 * wallet press that ended moments ago succeeded late; a question reads the latest ending per
 * attempt. The session starts the next sign-in afresh, with no press to name as retried.
 */
export function completeSignIn(method: SignInMethod | null): void {
  const now = Date.now();
  const press = method !== null && pending?.method === method ? pending : null;
  if (!press) endLeftover("another_way");
  const late =
    !press &&
    method === "wallet" &&
    lastUnsuccessful?.method === "wallet" &&
    now - lastUnsuccessful.endedAt <= LATE_WALLET_SUCCESS_MS
      ? lastUnsuccessful
      : null;
  const credited = press ?? late;
  if (credited) {
    record("sign_in_succeeded", {
      attempt_id: credited.attemptId,
      method: credited.method,
      is_new_account: credited.newAccount,
      duration_ms: now - credited.startedAt,
      ...(late ? { late: true } : {}),
    });
  }
  pending = null;
  lastUnsuccessful = null;
}

/** Signing out forgets the presses, so the next person's first press names none as retried. */
export function forgetSignInAttempts(): void {
  pending = null;
  lastUnsuccessful = null;
}
