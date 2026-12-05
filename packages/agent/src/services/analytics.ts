import { createHash } from "node:crypto";
import { PostHog } from "posthog-node";
import { createLogger } from "./logger";
import type { InboundMessage, OutboundResponse, Platform } from "../types";
import {
  classifyTestTraffic,
  normalizeTelemetryAddress,
  parseTestTrafficAddresses,
  TELEMETRY_UNKNOWN,
  type TelemetrySegmentation,
} from "@green-goods/shared/public-contracts";
import type {
  GardenJoinRequestedVia,
  GardenJoinRequestKind,
} from "@green-goods/shared/public-contracts/join-requests";

const log = createLogger("analytics");
const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";
const RUNTIME_DISTINCT_ID = "green-goods-agent-runtime";

export type AgentAnalyticsEvent =
  | "agent_runtime_started"
  | "agent_message_received"
  | "agent_message_handled"
  | "agent_message_failed"
  | "join_request_created"
  | "join_request_create_rejected"
  | "join_request_status_checked"
  | "join_request_resolved"
  | "join_request_withdrawn"
  | "join_request_expired"
  | "funding_intent_started"
  | "funding_intent_ended"
  | "upload_sign_ended";

type AgentAnalyticsProperties = Record<string, boolean | number | string | null | undefined>;

type GardenJoinRequestAnalyticsProperties = {
  count?: number;
  error_class?:
    | "already_member"
    | "already_steward"
    | "authentication_failed"
    | "invalid_request"
    | "open_joining"
    | "proof_replayed"
    | "queue_full"
    | "rate_limited"
    | "service_unavailable";
  is_counterfactual?: boolean;
  kind?: GardenJoinRequestKind;
  requested_via?: GardenJoinRequestedVia;
  resolution?: "declined" | "welcomed";
  retry?: boolean;
  /** The dependency a rejected create was waiting on when it failed. */
  stage?:
    | "signature_verification"
    | "open_joining_read"
    | "membership_read"
    | "steward_read"
    | "proof_claim"
    | "store_create";
  state?: "declined" | "none" | "pending" | "welcomed";
};

interface AgentAnalyticsClient {
  capture: (input: {
    distinctId: string;
    event: string;
    properties?: AgentAnalyticsProperties;
  }) => void | Promise<void>;
  shutdown: () => void | Promise<void>;
}

export interface InitAgentAnalyticsOptions {
  apiKey?: string;
  enabled: boolean;
  /** The deployment environment and release the Agent's Sentry reports carry (PRD-1560). */
  environment?: string;
  release?: string;
  /** Comma-separated test account and garden addresses, from the deployment's secrets. */
  testAccounts?: string;
  testGardens?: string;
  /** Comma-separated slugs of test Card Endow campaigns, which name no garden (PRD-1601). */
  testCampaigns?: string;
}

/** The account and garden an event is about, placed against the test records and never sent. */
export interface AgentEventSubject {
  account?: string | null;
  garden?: string | null;
  /** A Card Endow campaign's slug, which names no garden address (PRD-1601). */
  campaign?: string | null;
}

interface AgentSegmentationRecords {
  environment: string;
  release: string;
  testAccounts: ReadonlySet<string> | null;
  testGardens: ReadonlySet<string> | null;
  testCampaigns: ReadonlySet<string> | null;
}

const UNSEGMENTED: AgentSegmentationRecords = {
  environment: TELEMETRY_UNKNOWN,
  release: TELEMETRY_UNKNOWN,
  testAccounts: null,
  testGardens: null,
  testCampaigns: null,
};

const CAMPAIGN_SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** A campaign slug as the records keep it, or null for anything else. */
function campaignSlug(value: string | null | undefined): string | null {
  const slug = value?.trim().toLowerCase() ?? "";
  return CAMPAIGN_SLUG.test(slug) ? slug : null;
}

/**
 * The test campaigns, or null when unset or when any entry is not a slug: like the address lists,
 * a list that cannot all be read is treated as unset, so its own test traffic is never counted as
 * real.
 */
function parseTestCampaigns(value: string | undefined): ReadonlySet<string> | null {
  const entries = value?.split(",").filter((entry) => entry.trim() !== "") ?? [];
  if (entries.length === 0) return null;
  const slugs = entries.map(campaignSlug);
  return slugs.every((slug) => slug !== null) ? new Set(slugs as string[]) : null;
}

let client: AgentAnalyticsClient | null = null;
let records: AgentSegmentationRecords = UNSEGMENTED;

function agentSegmentation(subject: AgentEventSubject = {}): TelemetrySegmentation {
  return {
    environment: records.environment,
    app_surface: "agent",
    release: records.release,
    is_test_account: classifyTestTraffic(
      records.testAccounts,
      normalizeTelemetryAddress(subject.account)
    ),
    // A Card Endow funding names its campaign by slug where other events name a garden.
    is_test_garden: normalizeTelemetryAddress(subject.garden)
      ? classifyTestTraffic(records.testGardens, normalizeTelemetryAddress(subject.garden))
      : classifyTestTraffic(records.testCampaigns, campaignSlug(subject.campaign)),
  };
}

export function initAgentAnalytics({
  apiKey,
  enabled,
  environment,
  release,
  testAccounts,
  testGardens,
  testCampaigns,
}: InitAgentAnalyticsOptions): void {
  records = {
    environment: environment?.trim() || TELEMETRY_UNKNOWN,
    release: release?.trim() || TELEMETRY_UNKNOWN,
    testAccounts: parseTestTrafficAddresses(testAccounts),
    testGardens: parseTestTrafficAddresses(testGardens),
    testCampaigns: parseTestCampaigns(testCampaigns),
  };
  const trimmedKey = apiKey?.trim();
  if (!enabled || !trimmedKey) {
    client = null;
    return;
  }

  client = new PostHog(trimmedKey, {
    host: DEFAULT_POSTHOG_HOST,
  }) as AgentAnalyticsClient;
}

export function resetAgentAnalyticsForTests(): void {
  client = null;
  records = UNSEGMENTED;
}

export function hashAgentDistinctId(platform: Platform, platformId: string): string {
  const digest = createHash("sha256").update(`${platform}:${platformId}`).digest("hex");
  return `agent_user_${digest}`;
}

export function getMessageAnalyticsProperties(message: InboundMessage): AgentAnalyticsProperties {
  return {
    platform: message.platform,
    chat_type: message.chat.type,
    content_type: message.content.type,
    command_name:
      message.content.type === "command" ? message.content.name.toLowerCase() : undefined,
    has_thread: Boolean(message.chat.threadId),
    locale: message.locale,
  };
}

export async function trackAgentEvent(
  event: AgentAnalyticsEvent,
  distinctId: string,
  properties: AgentAnalyticsProperties = {},
  subject?: AgentEventSubject
): Promise<void> {
  if (!client) return;

  try {
    await Promise.resolve(
      client.capture({
        distinctId,
        event,
        properties: { ...properties, ...agentSegmentation(subject) },
      })
    );
  } catch (error) {
    log.warn({ err: error, event }, "PostHog capture failed");
  }
}

export async function trackAgentRuntimeStarted(input: {
  mode: string;
  chainId: number;
  nodeEnv: string;
}): Promise<void> {
  await trackAgentEvent("agent_runtime_started", RUNTIME_DISTINCT_ID, {
    mode: input.mode,
    chain_id: input.chainId,
    node_env: input.nodeEnv,
  });
}

export function trackGardenJoinRequestEvent(
  event: Extract<AgentAnalyticsEvent, `join_request_${string}`>,
  properties: GardenJoinRequestAnalyticsProperties,
  subject?: AgentEventSubject
): Promise<void> {
  return trackAgentEvent(event, RUNTIME_DISTINCT_ID, properties, subject);
}

/** How an Agent attempt settled, in the same words the App's send acts use (PRD-1561). */
export type FundingAttemptOutcome = "confirmed" | "failed" | "cancelled";

/** The attempt record's version, so a question can tell this shape from a later one. */
const AGENT_ATTEMPT_SCHEMA_VERSION = 1;

type FundingIntentAnalyticsProperties = {
  attempt_id: string;
  chain_id: number;
  destination_type: string;
  funding_intent: string;
  payment_method: string;
  source_route?: string;
  outcome?: FundingAttemptOutcome;
  funding_status?: string;
  failure_code?: string;
};

export function trackFundingIntentEvent(
  event: "funding_intent_started" | "funding_intent_ended",
  properties: FundingIntentAnalyticsProperties,
  subject: AgentEventSubject
): Promise<void> {
  return trackAgentEvent(
    event,
    RUNTIME_DISTINCT_ID,
    { ...properties, schema_version: AGENT_ATTEMPT_SCHEMA_VERSION },
    subject
  );
}

type UploadSignAnalyticsProperties = {
  outcome: "confirmed" | "failed";
  /** Why a request got no signed URL; absent when it got one. */
  reason?: "invalid_request" | "provider_unavailable";
  category?: string;
  mime_type?: string;
};

/** One upload signing request's outcome. */
export function trackUploadSignEnded(
  properties: UploadSignAnalyticsProperties,
  garden?: string
): Promise<void> {
  return trackAgentEvent(
    "upload_sign_ended",
    RUNTIME_DISTINCT_ID,
    { ...properties, schema_version: AGENT_ATTEMPT_SCHEMA_VERSION },
    { garden }
  );
}

export async function trackAgentMessageReceived(message: InboundMessage): Promise<void> {
  await trackAgentEvent(
    "agent_message_received",
    hashAgentDistinctId(message.platform, message.sender.platformId),
    getMessageAnalyticsProperties(message)
  );
}

export async function trackAgentMessageHandled(
  message: InboundMessage,
  input: { durationMs: number; responseHasButtons: boolean }
): Promise<void> {
  await trackAgentEvent(
    "agent_message_handled",
    hashAgentDistinctId(message.platform, message.sender.platformId),
    {
      ...getMessageAnalyticsProperties(message),
      duration_ms: input.durationMs,
      response_has_buttons: input.responseHasButtons,
    }
  );
}

export async function trackAgentMessageFailed(
  message: InboundMessage,
  error: unknown,
  input: { durationMs: number }
): Promise<void> {
  await trackAgentEvent(
    "agent_message_failed",
    hashAgentDistinctId(message.platform, message.sender.platformId),
    {
      ...getMessageAnalyticsProperties(message),
      duration_ms: input.durationMs,
      error_name: getSafeErrorName(error),
    }
  );
}

export async function shutdownAgentAnalytics(): Promise<void> {
  if (!client) return;

  try {
    await Promise.resolve(client.shutdown());
  } catch (error) {
    log.warn({ err: error }, "PostHog shutdown failed");
  } finally {
    client = null;
  }
}

function getSafeErrorName(error: unknown): string {
  if (error instanceof Error) return error.name || "Error";
  return typeof error;
}

export function responseHasButtons(response: OutboundResponse): boolean {
  return Boolean(response.buttons?.length);
}
