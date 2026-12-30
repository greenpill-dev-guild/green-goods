import type { OutcomeRequest } from "../../modules/agent-reporting/api-contract";
import { CeremonyError } from "../../modules/agent-reporting/ceremony-client";

/**
 * What one tab remembers about its own ceremony, in session storage only: which access session it
 * opened, and an outcome it could not deliver yet. Neither is a credential; the session cookie is
 * HttpOnly and the CSRF token lives in memory. Storage may be unavailable, so every access is
 * best effort and the page still works without it.
 */
export interface StoredCeremony {
  accessId?: string;
  /**
   * Left when the person chooses an account on this page's account step: the one connected at
   * that moment, which they let go of, or null when none was and they went on to connect or
   * create one. When a different account signs in than the last one on this device, the app
   * remounts every screen (`useIdentityChangeReset`); this brings the page back to its account
   * step instead of its start. It is read once and then gone, and only an account connected when
   * the page mounts, other than the one let go, continues the page.
   */
  accountChoice?: {
    from: string | null;
    /** A passkey was chosen, which also signs the account step: the page proves once it is back. */
    prove?: boolean;
  };
  pendingReport?: { operationId: string; request: OutcomeRequest };
  pendingGrant?: {
    grantId: string;
    version: number;
    policyDigest: `0x${string}`;
    enableReference: `0x${string}`;
  };
  /** Public outcome only; owner enable signatures are never persisted or sent to the Agent. */
  pendingGrantActivation?: {
    grantId: string;
    policyDigest: `0x${string}`;
    request: OutcomeRequest;
  };
}

const key = (requestId: string) => `gg-agent-reporting:${requestId}`;

export function readCeremony(requestId: string): StoredCeremony | null {
  try {
    const raw = window.sessionStorage.getItem(key(requestId));
    return raw ? (JSON.parse(raw) as StoredCeremony) : null;
  } catch {
    return null;
  }
}

export function writeCeremony(requestId: string, value: StoredCeremony): void {
  try {
    window.sessionStorage.setItem(key(requestId), JSON.stringify(value));
  } catch {
    // Without storage a refresh starts over; the Agent's watchdog still reconciles the send.
  }
}

export function clearCeremony(requestId: string): void {
  try {
    window.sessionStorage.removeItem(key(requestId));
  } catch {
    // Nothing stored.
  }
}

/** Keep an undelivered report through transient failures, but never past its access session. */
export function handleAccessLoadFailure(requestId: string, accessId: string, error: unknown): void {
  const current = readCeremony(requestId);
  if (current?.accessId !== accessId) return;
  if (
    !current.pendingReport ||
    (error instanceof CeremonyError && error.code === "access_required")
  )
    clearCeremony(requestId);
}

/** Failures the ceremony pages explain, in the person's terms rather than API codes. */
export type CeremonyFailure =
  | "expired"
  | "not_yours"
  | "changed"
  | "paused"
  | "rate_limited"
  | "unsupported"
  | "offline"
  | "declined"
  | "wrong_account"
  | "envelope_mismatch"
  | "outcome_unknown"
  | "unknown";

export function ceremonyFailure(error: unknown): CeremonyFailure {
  if (!(error instanceof CeremonyError)) return "unknown";
  switch (error.code) {
    case "access_required":
    case "unavailable":
      return "expired";
    case "forbidden":
      return "not_yours";
    case "stale_revision":
    case "conflict":
      return "changed";
    case "paused":
      return "paused";
    case "rate_limited":
      return "rate_limited";
    case "unsupported_scope":
      return "unsupported";
    case "network":
    case "dependency_unavailable":
      return "offline";
    case "outcome_unknown":
      return "outcome_unknown";
    default:
      return "unknown";
  }
}

/**
 * Whether the Agent read a reported outcome and will never take it, however often it is sent.
 * Any other failure (no connection, a dependency down, a rate limit, an ended session, a reply
 * that is not the Agent's) says nothing about the outcome, so it is worth sending again.
 */
export function refusesOutcomeForGood(error: unknown): boolean {
  if (!(error instanceof CeremonyError)) return false;
  switch (error.code) {
    case "conflict":
    case "forbidden":
    case "invalid_request":
    case "stale_revision":
    case "unavailable":
    case "unsupported_scope":
      return true;
    default:
      return false;
  }
}
