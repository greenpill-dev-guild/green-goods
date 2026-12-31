import type { Database } from "bun:sqlite";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { REPORTING_SUPPORT_CONTACT } from "@green-goods/shared/modules/agent-reporting";
import { WORK_UPLOAD_POLICY_VERSION } from "@green-goods/shared/modules/work/upload-policy";
import type { GardenDirectory } from "./gardens";
import type { ReportingKeyring } from "./keyring";
import type { QuestionProfile } from "./questions";

/** Time and identity sources are injected so tests replay exact schedules and identifiers. */
export interface ReportingClock {
  now(): number;
}

export interface ReportingIds {
  id(): string;
  /** URL-safe secret with at least `bytes` of entropy. */
  token(bytes?: number): string;
  /** Human-typable numeric code. */
  code(digits: number): string;
}

export const systemClock: ReportingClock = { now: () => Date.now() };

export const randomIds: ReportingIds = {
  id: () => randomUUID(),
  token: (bytes = 24) => randomBytes(bytes).toString("base64url"),
  // randomInt draws uniformly; taking random bytes modulo a power of ten favours the low codes.
  code: (digits) =>
    randomInt(0, 10 ** digits)
      .toString()
      .padStart(digits, "0"),
};

/** Accepted defaults from technical brief sections 9 and 10; deployments may only shorten them. */
export interface ReportingSettings {
  chainId: number;
  noticeVersion: string;
  supportContact: string;
  browserOrigin: string;
  communityGarden?: `0x${string}`;
  preConsentRetentionMs: number;
  inactiveDraftRetentionMs: number;
  linkChallengeTtlMs: number;
  browserSessionTtlMs: number;
  /** How long an owner-signing attempt may wait for the browser's outcome before reconciling. */
  walletResponseWindowMs: number;
  recoveryTtlMs: number;
  conversationLeaseMs: number;
  maxEventAttempts: number;
  maxOutboxAttempts: number;
  choicePageSize: number;
}

export const DEFAULT_REPORTING_SETTINGS: Omit<ReportingSettings, "chainId" | "browserOrigin"> = {
  noticeVersion: WORK_UPLOAD_POLICY_VERSION,
  supportContact: REPORTING_SUPPORT_CONTACT,
  preConsentRetentionMs: 24 * 60 * 60 * 1000,
  inactiveDraftRetentionMs: 7 * 24 * 60 * 60 * 1000,
  linkChallengeTtlMs: 10 * 60 * 1000,
  browserSessionTtlMs: 15 * 60 * 1000,
  walletResponseWindowMs: 10 * 60 * 1000,
  recoveryTtlMs: 10 * 60 * 1000,
  conversationLeaseMs: 30 * 1000,
  maxEventAttempts: 5,
  maxOutboxAttempts: 6,
  choicePageSize: 10,
};

/** The durable core every reporting component shares. */
export interface ReportingCore {
  /** Worker scheduling is independent of operator pauses and optional voice processing. */
  readonly workerState?: "stopped" | "ready" | "draining";
  db: Database;
  keyring: ReportingKeyring;
  clock: ReportingClock;
  ids: ReportingIds;
  settings: ReportingSettings;
  /** How activities' fields are asked; the built-in profiles when left out. */
  questions?: readonly QuestionProfile[];
  /** Every garden that accepts chat reports, refreshed from the indexer by the worker. */
  gardens: GardenDirectory;
}
