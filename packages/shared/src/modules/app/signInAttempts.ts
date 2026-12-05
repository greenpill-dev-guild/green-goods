/**
 * One sign-in family over the passkey and wallet events (PRD-1601): `sign_in_started` at the
 * press, then one ending. `sign_in_succeeded` means the application session began, not that a
 * wallet connected, and a session restored without a press records nothing. A press that creates
 * an account is one sign-in with `is_new_account: true`. The events go under the device's own
 * anonymous id, which PostHog joins to the person when the session identifies them.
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
  /** The last failure seen while the press may still get in, as in a wallet chooser. */
  lastFailure?: string;
  startedAt: number;
}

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

/** A sign-in press: a new attempt, naming the press before it when that one did not get in. */
export function beginSignIn(
  method: SignInMethod,
  options: { byRegistration?: boolean } = {}
): void {
  const retryOf = lastUnsuccessful?.attemptId ?? pending?.attemptId ?? null;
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

/** A failure the person can still recover from within the same press; its ending names it. */
export function noteSignInFailure(method: SignInMethod, reason: string): void {
  if (pending?.method === method) pending.lastFailure = reason;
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
  const reason = options.reason ?? pending.lastFailure;
  record(outcome === "cancelled" ? "sign_in_cancelled" : "sign_in_failed", {
    attempt_id: pending.attemptId,
    method,
    is_new_account: pending.newAccount,
    duration_ms: Date.now() - pending.startedAt,
    ...(reason ? { reason } : {}),
  });
  lastUnsuccessful = { ...pending, endedAt: Date.now() };
  pending = null;
}

/**
 * The application session began: the pending press succeeded. A restored session has no press
 * and records none. A wallet press that ended moments ago succeeded late; a question reads the
 * latest ending per attempt.
 */
export function completeSignIn(): void {
  const now = Date.now();
  const late =
    !pending &&
    lastUnsuccessful?.method === "wallet" &&
    now - lastUnsuccessful.endedAt <= LATE_WALLET_SUCCESS_MS
      ? lastUnsuccessful
      : null;
  const press = pending ?? late;
  if (!press) return;
  record("sign_in_succeeded", {
    attempt_id: press.attemptId,
    method: press.method,
    is_new_account: press.newAccount,
    duration_ms: now - press.startedAt,
    ...(late ? { late: true } : {}),
  });
  pending = null;
  lastUnsuccessful = null;
}
