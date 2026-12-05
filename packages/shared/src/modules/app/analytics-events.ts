/**
 * Analytics Events Module
 *
 * Centralized definitions for all product funnel events.
 * Uses a generic tracker factory to reduce boilerplate.
 *
 * Event Naming Convention:
 * - snake_case for event names
 * - {domain}_{action}_{outcome} pattern
 * - e.g., auth_passkey_register_started, work_submission_success
 *
 * @module modules/app/analytics-events
 */

import type { AuthMode } from "../../types/auth";
import type { Address } from "../../types/domain";
import type { GardenRole } from "../../utils/blockchain/garden-roles";
import { track, type TrackOptions } from "./posthog";

// TRACKER FACTORY

export type { AuthMode } from "../../types/auth";
type MemberType = GardenRole;
export type AuthPasskeySource = "server" | "local_cache" | "restore" | "unknown";
export type AuthPasskeyOutcome = "started" | "success" | "failed";
export type AuthPasskeyReason =
  | "address_mismatch"
  | "cancelled"
  | "credential_not_found"
  | "legacy_fallback"
  | "passkey_server_disabled"
  | "recovery_context_taken"
  | "server_unavailable"
  | "unsupported_context"
  | "verification_failed"
  | "unknown";

/**
 * Converts camelCase object keys to snake_case for PostHog
 */
function toSnakeCase(obj: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    const snakeKey = key.replace(/([A-Z])/g, "_$1").toLowerCase();
    result[snakeKey] = value;
  }
  return result;
}

/**
 * Creates a typed tracking function that automatically converts keys to snake_case
 */
export function createTracker<T extends Record<string, unknown>>(
  eventName: string,
  options?: TrackOptions
) {
  return (props: T) => track(eventName, toSnakeCase(props), options);
}

// EVENT NAMES

export const ANALYTICS_EVENTS = {
  // Auth
  AUTH_PASSKEY_REGISTER_STARTED: "auth_passkey_register_started",
  AUTH_PASSKEY_REGISTER_SUCCESS: "auth_passkey_register_success",
  AUTH_PASSKEY_REGISTER_FAILED: "auth_passkey_register_failed",
  AUTH_PASSKEY_LOGIN_STARTED: "auth_passkey_login_started",
  AUTH_PASSKEY_LOGIN_SUCCESS: "auth_passkey_login_success",
  AUTH_PASSKEY_LOGIN_FAILED: "auth_passkey_login_failed",
  AUTH_WALLET_CONNECT_STARTED: "auth_wallet_connect_started",
  AUTH_WALLET_CONNECT_SUCCESS: "auth_wallet_connect_success",
  AUTH_WALLET_CONNECT_FAILED: "auth_wallet_connect_failed",
  AUTH_SESSION_RESTORED: "auth_session_restored",
  AUTH_SWITCH_METHOD: "auth_switch_method",

  // Garden Join
  GARDEN_JOIN_STARTED: "garden_join_started",
  GARDEN_JOIN_SUCCESS: "garden_join_success",
  GARDEN_JOIN_FAILED: "garden_join_failed",
  GARDEN_JOIN_CANCELLED: "garden_join_cancelled",
  GARDEN_JOIN_ALREADY_MEMBER: "garden_join_already_member",

  // Work Submission
  WORK_SUBMISSION_STARTED: "work_submission_started",
  WORK_SUBMISSION_QUEUED: "work_submission_queued",
  WORK_SUBMISSION_SUCCESS: "work_submission_success",
  WORK_SUBMISSION_FAILED: "work_submission_failed",
  WORK_SUBMISSION_CANCELLED: "work_submission_cancelled",
  WORK_SUBMISSION_OFFLINE: "work_submission_offline",
  WORK_SUBMISSION_STOPPED: "work_submission_stopped",
  WORK_WALLET_REQUEST_STARTED: "work_wallet_request_started",
  WORK_WALLET_REQUEST_EXPIRED: "work_wallet_request_expired",
  WORK_WALLET_REQUEST_FAILED: "work_wallet_request_failed",

  // Work Approval
  WORK_APPROVAL_STARTED: "work_approval_started",
  WORK_APPROVAL_SUCCESS: "work_approval_success",
  WORK_APPROVAL_FAILED: "work_approval_failed",
  WORK_APPROVAL_LIFECYCLE: "work_approval_lifecycle",
  WORK_APPROVAL_PRESENTATION_FAILED: "work_approval_presentation_failed",
  WORK_REJECTION_SUCCESS: "work_rejection_success",

  // Admin: Garden Management
  ADMIN_GARDEN_CREATE_STARTED: "admin_garden_create_started",
  ADMIN_GARDEN_CREATE_SUCCESS: "admin_garden_create_success",
  ADMIN_GARDEN_CREATE_FAILED: "admin_garden_create_failed",
  ADMIN_GARDEN_UPDATE_SUCCESS: "admin_garden_update_success",
  ADMIN_ASSESSMENT_CREATE_STARTED: "admin_assessment_create_started",
  ADMIN_ASSESSMENT_CREATE_SUCCESS: "admin_assessment_create_success",
  ADMIN_ASSESSMENT_CREATE_FAILED: "admin_assessment_create_failed",

  // Admin: Member Management
  ADMIN_MEMBER_ADD_STARTED: "admin_member_add_started",
  ADMIN_MEMBER_ADD_SUCCESS: "admin_member_add_success",
  ADMIN_MEMBER_ADD_FAILED: "admin_member_add_failed",
  ADMIN_MEMBER_REMOVE_STARTED: "admin_member_remove_started",
  ADMIN_MEMBER_REMOVE_SUCCESS: "admin_member_remove_success",
  ADMIN_MEMBER_REMOVE_FAILED: "admin_member_remove_failed",

  // Admin: Deployment
  ADMIN_DEPLOY_STARTED: "admin_deploy_started",
  ADMIN_DEPLOY_SUCCESS: "admin_deploy_success",
  ADMIN_DEPLOY_FAILED: "admin_deploy_failed",
  ADMIN_CONTRACT_VERIFY_STARTED: "admin_contract_verify_started",
  ADMIN_CONTRACT_VERIFY_SUCCESS: "admin_contract_verify_success",
  ADMIN_CONTRACT_VERIFY_FAILED: "admin_contract_verify_failed",

  // Admin: Action Management
  ADMIN_ACTION_CREATE_STARTED: "admin_action_create_started",
  ADMIN_ACTION_CREATE_SUCCESS: "admin_action_create_success",
  ADMIN_ACTION_CREATE_FAILED: "admin_action_create_failed",
  ADMIN_ACTION_UPDATE_SUCCESS: "admin_action_update_success",

  // Admin: Harvest distribution
  ADMIN_HARVEST_DISTRIBUTION_STARTED: "admin_harvest_distribution_started",
  ADMIN_HARVEST_DISTRIBUTION_HARVEST: "admin_harvest_distribution_harvest",
  ADMIN_HARVEST_DISTRIBUTION_OUTCOME: "admin_harvest_distribution_outcome",
} as const;

// AUTH TRACKING

type AuthPasskeyTelemetry = {
  source: AuthPasskeySource;
  outcome: AuthPasskeyOutcome;
  reason?: AuthPasskeyReason;
  passkeyServerEnabled?: boolean;
  hasLocalCredential?: boolean;
};

export const trackAuthPasskeyRegisterStarted = createTracker<AuthPasskeyTelemetry>(
  ANALYTICS_EVENTS.AUTH_PASSKEY_REGISTER_STARTED
);

export const trackAuthPasskeyRegisterSuccess = createTracker<AuthPasskeyTelemetry>(
  ANALYTICS_EVENTS.AUTH_PASSKEY_REGISTER_SUCCESS
);

export const trackAuthPasskeyRegisterFailed = createTracker<AuthPasskeyTelemetry>(
  ANALYTICS_EVENTS.AUTH_PASSKEY_REGISTER_FAILED
);

export const trackAuthPasskeyLoginStarted = createTracker<AuthPasskeyTelemetry>(
  ANALYTICS_EVENTS.AUTH_PASSKEY_LOGIN_STARTED
);

export const trackAuthPasskeyLoginSuccess = createTracker<AuthPasskeyTelemetry>(
  ANALYTICS_EVENTS.AUTH_PASSKEY_LOGIN_SUCCESS
);

export const trackAuthPasskeyLoginFailed = createTracker<AuthPasskeyTelemetry>(
  ANALYTICS_EVENTS.AUTH_PASSKEY_LOGIN_FAILED
);

// Wallet sign-in trackers live in authWalletConnectAnalytics, beside the restore ones.

export const trackAuthSessionRestored = createTracker<AuthPasskeyTelemetry>(
  ANALYTICS_EVENTS.AUTH_SESSION_RESTORED
);

export const trackAuthSwitchMethod = createTracker<{
  from: "passkey" | "wallet";
  to: "passkey" | "wallet";
}>(ANALYTICS_EVENTS.AUTH_SWITCH_METHOD);

// GARDEN JOIN TRACKING

/** One join press: its start and its one ending share the send act's `attempt_id` (PRD-1561). */
type GardenJoinAttempt = { gardenAddress: string; authMode: AuthMode; attemptId: string };

export const trackGardenJoinStarted = createTracker<GardenJoinAttempt & { gardenName?: string }>(
  ANALYTICS_EVENTS.GARDEN_JOIN_STARTED
);

export const trackGardenJoinSuccess = createTracker<
  GardenJoinAttempt & { gardenName?: string; txHash: string }
>(ANALYTICS_EVENTS.GARDEN_JOIN_SUCCESS);

/**
 * Genuine failures only — telemetry carries the parsed error family, never the
 * raw message (viem embeds the signer address). A declined prompt is an abort,
 * not a breakage: it emits `trackGardenJoinCancelled` and stays out of the
 * funnel, mirroring the `garden_join_already_member` precedent.
 */
export const trackGardenJoinFailed = createTracker<
  GardenJoinAttempt & { error: string; parsedErrorFamily: string }
>(ANALYTICS_EVENTS.GARDEN_JOIN_FAILED);

export const trackGardenJoinCancelled = createTracker<GardenJoinAttempt>(
  ANALYTICS_EVENTS.GARDEN_JOIN_CANCELLED
);

export const trackGardenJoinAlreadyMember = createTracker<
  Pick<GardenJoinAttempt, "gardenAddress" | "attemptId">
>(ANALYTICS_EVENTS.GARDEN_JOIN_ALREADY_MEMBER);

// WORK SUBMISSION TRACKING

const workSubmissionTrackerOptions = { includeSessionId: false };

type WorkSubmissionPhase =
  | "media"
  | "details"
  | "review"
  | "upload"
  | "transaction"
  | "sync"
  | "wallet_request"
  | "success"
  | "unknown";

/**
 * One press of an act (PRD-1601): every event of that press carries its `attempt_id`, an automatic
 * retry keeps it, and a press after an ending gets a new one whose start names the press before
 * in `retry_of_attempt_id`.
 */
type AttemptMetadata = {
  attemptId?: string;
};

type WorkTrackingSafeMetadata = AttemptMetadata & {
  /** The garden the Submit started for: a public contract address. */
  gardenAddress?: Address;
  workSubmissionJourneyId?: string;
  authMode: AuthMode;
  chainId?: number;
  actionUID?: number;
  imageCount?: number;
  submissionPhase?: WorkSubmissionPhase;
  parsedErrorFamily?: string;
};

export const trackWorkSubmissionStarted = createTracker<
  WorkTrackingSafeMetadata & { actionTitle?: string; retryOfAttemptId?: string }
>(ANALYTICS_EVENTS.WORK_SUBMISSION_STARTED, workSubmissionTrackerOptions);

/** A Submit whose send is on record but not confirmed yet: no success or failure (PRD-1495). */
export const trackWorkSubmissionQueued = createTracker<
  WorkTrackingSafeMetadata & { status: "awaiting-confirmation"; reason?: "connection-unconfirmed" }
>(ANALYTICS_EVENTS.WORK_SUBMISSION_QUEUED, workSubmissionTrackerOptions);

export const trackWorkSubmissionSuccess = createTracker<
  WorkTrackingSafeMetadata & { txHash?: string; wasOffline: boolean }
>(ANALYTICS_EVENTS.WORK_SUBMISSION_SUCCESS, workSubmissionTrackerOptions);

export const trackWorkSubmissionFailed = createTracker<
  WorkTrackingSafeMetadata & { error: string }
>(ANALYTICS_EVENTS.WORK_SUBMISSION_FAILED, workSubmissionTrackerOptions);

/**
 * A Submit a step before admission stopped, such as a promise take-up that did not go: nothing was
 * admitted or sent, and that step's own records say why. Not a failure of the Submit (PRD-1508).
 */
export const trackWorkSubmissionStopped = createTracker<
  WorkTrackingSafeMetadata & { reason: "before_admission" }
>(ANALYTICS_EVENTS.WORK_SUBMISSION_STOPPED, workSubmissionTrackerOptions);

/** A Submit declined at the Terms or the wallet's signature: never a failure (PRD-1561). */
export const trackWorkSubmissionCancelled = createTracker<
  WorkTrackingSafeMetadata & { reason: "terms_declined" | "flow_left" | "signature_declined" }
>(ANALYTICS_EVENTS.WORK_SUBMISSION_CANCELLED, workSubmissionTrackerOptions);

export const trackWorkWalletRequestStarted = createTracker<WorkTrackingSafeMetadata>(
  ANALYTICS_EVENTS.WORK_WALLET_REQUEST_STARTED,
  workSubmissionTrackerOptions
);

export const trackWorkWalletRequestExpired = createTracker<WorkTrackingSafeMetadata>(
  ANALYTICS_EVENTS.WORK_WALLET_REQUEST_EXPIRED,
  workSubmissionTrackerOptions
);

export const trackWorkWalletRequestFailed = createTracker<WorkTrackingSafeMetadata>(
  ANALYTICS_EVENTS.WORK_WALLET_REQUEST_FAILED,
  workSubmissionTrackerOptions
);

/** A Submit the queue keeps to send later: saved, not sent, so not a success (PRD-1495). */
export const trackWorkSubmissionOffline = createTracker<
  WorkTrackingSafeMetadata & { reason: "offline" | "connection-unconfirmed" | "not-sent" }
>(ANALYTICS_EVENTS.WORK_SUBMISSION_OFFLINE, workSubmissionTrackerOptions);

// WORK APPROVAL TRACKING

export const trackWorkApprovalStarted = createTracker<
  AttemptMetadata & {
    workUID: string;
    gardenAddress: string;
    approved: boolean;
    authMode: AuthMode;
    retryOfAttemptId?: string;
  }
>(ANALYTICS_EVENTS.WORK_APPROVAL_STARTED);

export const trackWorkApprovalSuccess = createTracker<
  AttemptMetadata & {
    workUID: string;
    gardenAddress: string;
    txHash: string;
    authMode: AuthMode;
  }
>(ANALYTICS_EVENTS.WORK_APPROVAL_SUCCESS);

export const trackWorkRejectionSuccess = createTracker<
  AttemptMetadata & {
    workUID: string;
    gardenAddress: string;
    txHash: string;
    authMode: AuthMode;
  }
>(ANALYTICS_EVENTS.WORK_REJECTION_SUCCESS);

export const trackWorkApprovalFailed = createTracker<
  AttemptMetadata & {
    workUID: string;
    gardenAddress: string;
    error: string;
    authMode: AuthMode;
  }
>(ANALYTICS_EVENTS.WORK_APPROVAL_FAILED);

export const trackWorkApprovalLifecycle = createTracker<{
  attemptId?: string;
  approved: boolean;
  authMode: AuthMode;
  stage: "handoff" | "broadcast" | "confirmed" | "indexing" | "completed" | "cancelled";
  reason?: "receipt-timeout" | "indexer-delay" | "presentation-failed";
}>(ANALYTICS_EVENTS.WORK_APPROVAL_LIFECYCLE);

export const trackWorkApprovalPresentationFailed = createTracker<{
  approved: boolean;
  failureReason: "detail-resolution" | "inspector-close";
  resolutionStatus: "loading" | "resolved" | "temporarily-absent" | "not-found" | "error";
}>(ANALYTICS_EVENTS.WORK_APPROVAL_PRESENTATION_FAILED, {
  anonymizeIdentity: true,
  includeSessionId: false,
});

// WALLET SUBMISSION TIMING

export function trackWalletSubmissionTiming(props: {
  gardenAddress: string;
  actionUID: number;
  totalTimeMs: number;
  imageCount: number;
}) {
  const timingBucket =
    props.totalTimeMs < 5000
      ? "fast"
      : props.totalTimeMs < 10000
        ? "normal"
        : props.totalTimeMs < 20000
          ? "slow"
          : "very_slow";

  track("wallet_submission_timing", {
    ...toSnakeCase(props),
    timing_bucket: timingBucket,
  });
}

// ADMIN: GARDEN MANAGEMENT

export const trackAdminGardenCreateStarted = createTracker<{
  gardenName: string;
  chainId: number;
}>(ANALYTICS_EVENTS.ADMIN_GARDEN_CREATE_STARTED);

export const trackAdminGardenCreateSuccess = createTracker<{
  gardenName: string;
  gardenAddress: string;
  chainId: number;
  txHash: string;
}>(ANALYTICS_EVENTS.ADMIN_GARDEN_CREATE_SUCCESS);

export const trackAdminGardenCreateFailed = createTracker<{
  gardenName: string;
  chainId: number;
  error: string;
}>(ANALYTICS_EVENTS.ADMIN_GARDEN_CREATE_FAILED);

export const trackAdminAssessmentCreateStarted = createTracker<{
  gardenId: string;
  assessmentType: string;
  chainId: number;
}>(ANALYTICS_EVENTS.ADMIN_ASSESSMENT_CREATE_STARTED);

export const trackAdminAssessmentCreateSuccess = createTracker<{
  gardenId: string;
  assessmentType: string;
  chainId: number;
  attestationUid: string;
}>(ANALYTICS_EVENTS.ADMIN_ASSESSMENT_CREATE_SUCCESS);

export const trackAdminAssessmentCreateFailed = createTracker<{
  gardenId: string;
  assessmentType: string;
  chainId: number;
  error: string;
}>(ANALYTICS_EVENTS.ADMIN_ASSESSMENT_CREATE_FAILED);

// ADMIN: MEMBER MANAGEMENT

export const trackAdminMemberAddStarted = createTracker<{
  gardenAddress: string;
  memberType: MemberType;
  targetAddress: string;
}>(ANALYTICS_EVENTS.ADMIN_MEMBER_ADD_STARTED);

export const trackAdminMemberAddSuccess = createTracker<{
  gardenAddress: string;
  memberType: MemberType;
  targetAddress: string;
  txHash: string;
}>(ANALYTICS_EVENTS.ADMIN_MEMBER_ADD_SUCCESS);

export const trackAdminMemberAddFailed = createTracker<{
  gardenAddress: string;
  memberType: MemberType;
  targetAddress: string;
  error: string;
}>(ANALYTICS_EVENTS.ADMIN_MEMBER_ADD_FAILED);

export const trackAdminMemberRemoveStarted = createTracker<{
  gardenAddress: string;
  memberType: MemberType;
  targetAddress: string;
}>(ANALYTICS_EVENTS.ADMIN_MEMBER_REMOVE_STARTED);

export const trackAdminMemberRemoveSuccess = createTracker<{
  gardenAddress: string;
  memberType: MemberType;
  targetAddress: string;
  txHash: string;
}>(ANALYTICS_EVENTS.ADMIN_MEMBER_REMOVE_SUCCESS);

export const trackAdminMemberRemoveFailed = createTracker<{
  gardenAddress: string;
  memberType: MemberType;
  targetAddress: string;
  error: string;
}>(ANALYTICS_EVENTS.ADMIN_MEMBER_REMOVE_FAILED);

// ADMIN: DEPLOYMENT

export const trackAdminDeployStarted = createTracker<{ chainId: number; contractType: string }>(
  ANALYTICS_EVENTS.ADMIN_DEPLOY_STARTED
);

export const trackAdminDeploySuccess = createTracker<{
  chainId: number;
  contractType: string;
  contractAddress: string;
  txHash: string;
}>(ANALYTICS_EVENTS.ADMIN_DEPLOY_SUCCESS);

export const trackAdminDeployFailed = createTracker<{
  chainId: number;
  contractType: string;
  error: string;
}>(ANALYTICS_EVENTS.ADMIN_DEPLOY_FAILED);

// ADMIN: ACTION MANAGEMENT

export const trackAdminActionCreateStarted = createTracker<{
  gardenAddress: string;
  chainId: number;
  actionTitle: string;
  actionSlug: string;
  actionDomain: number;
}>(ANALYTICS_EVENTS.ADMIN_ACTION_CREATE_STARTED);

export const trackAdminActionCreateSuccess = createTracker<{
  gardenAddress: string;
  chainId: number;
  actionTitle: string;
  actionSlug: string;
  actionDomain: number;
  txHash: string;
}>(ANALYTICS_EVENTS.ADMIN_ACTION_CREATE_SUCCESS);

export const trackAdminActionCreateFailed = createTracker<{
  gardenAddress: string;
  chainId: number;
  actionTitle: string;
  actionSlug: string;
  actionDomain: number;
  /**
   * Parsed contract-error family (`parseContractError(...).name`), never the
   * raw error message — raw strings can embed user content. Mirrors the
   * work-submission telemetry shape.
   */
  error: string;
  parsedErrorFamily: string;
}>(ANALYTICS_EVENTS.ADMIN_ACTION_CREATE_FAILED);
