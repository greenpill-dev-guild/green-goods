import { createHash } from "node:crypto";
import {
  normalizeTelemetryAddress,
  TELEMETRY_UNKNOWN,
  type TelemetrySegmentation,
} from "@green-goods/shared/public-contracts";
import type {
  GardenJoinRequestedVia,
  GardenJoinRequestKind,
} from "@green-goods/shared/public-contracts/join-requests";
import {
  redactTelemetryString,
  sanitizeTelemetryContext,
} from "@green-goods/shared/telemetry-redaction";
import { PostHog } from "posthog-node";
import type { InboundMessage, OutboundResponse, Platform } from "../types";
import { createLogger } from "./logger";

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
  | "upload_sign_ended"
  | "report_stage_changed"
  | "reports_stuck_counted";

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
  captureException: (error: Error, distinctId: string, properties: Record<string, unknown>) => void;
  shutdown: () => void | Promise<void>;
}

export interface InitAgentAnalyticsOptions {
  apiKey?: string;
  enabled: boolean;
  /** The deployment environment and release the Agent reports (PRD-1560). */
  environment?: string;
  release?: string;
}

/**
 * What an event is about. The garden's public address and a Card Endow campaign's name go on the
 * event, so PostHog's test account filter, which lists the test gardens, applies to Agent events
 * too. The account is never sent.
 */
export interface AgentEventSubject {
  account?: string | null;
  garden?: string | null;
  /** A Card Endow campaign's name, which names no garden address (PRD-1601). */
  campaign?: string | null;
}

interface AgentSegmentationContext {
  environment: string;
  release: string;
}

const UNSEGMENTED: AgentSegmentationContext = {
  environment: TELEMETRY_UNKNOWN,
  release: TELEMETRY_UNKNOWN,
};

let client: AgentAnalyticsClient | null = null;
let context: AgentSegmentationContext = UNSEGMENTED;

function agentSegmentation(
  subject: AgentEventSubject = {}
): TelemetrySegmentation & { garden_address?: string; campaign?: string } {
  const garden = normalizeTelemetryAddress(subject.garden);
  const campaign = subject.campaign?.trim();
  return {
    environment: context.environment,
    app_surface: "agent",
    release: context.release,
    ...(garden ? { garden_address: garden } : {}),
    ...(campaign ? { campaign } : {}),
  };
}

export function initAgentAnalytics({
  apiKey,
  enabled,
  environment,
  release,
}: InitAgentAnalyticsOptions): void {
  context = {
    environment: environment?.trim() || TELEMETRY_UNKNOWN,
    release: release?.trim() || TELEMETRY_UNKNOWN,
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

type AgentExceptionContext = {
  source: string;
  surface: string;
  fatal?: boolean;
  route?: string;
  method?: string;
  platform?: string;
  contentType?: string;
  commandName?: string;
  durationMs?: number;
  status?: number;
  metadata?: Record<string, unknown>;
};

export function captureAgentException(error: unknown, report: AgentExceptionContext): void {
  if (!client) return;
  const { fatal = false, ...details } = report;
  // A handler error can include private message text. Keep its type and redacted
  // stack frames, while using the call site's source as the searchable message.
  const captured = new Error(redactTelemetryString(details.source));
  if (error instanceof Error) {
    captured.name = redactTelemetryString(error.name || "Error");
    const frames = error.stack
      ?.split("\n")
      .filter((line) => /^\s+at /.test(line))
      .join("\n");
    if (frames)
      captured.stack = `${captured.name}: ${captured.message}\n${redactTelemetryString(frames)}`;
  }

  try {
    client.captureException(captured, RUNTIME_DISTINCT_ID, {
      ...sanitizeTelemetryContext(details),
      ...agentSegmentation(),
      agent_error_fatal: fatal,
    });
  } catch (captureError) {
    log.warn({ err: captureError }, "PostHog exception capture failed");
  }
}

export function resetAgentAnalyticsForTests(): void {
  client = null;
  context = UNSEGMENTED;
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
  /** The App's attempt the upload belongs to, when its build sends one (PRD-1601). */
  attempt_id?: string;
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

/**
 * A report's publication or decision entered a stage (PRD-1508). Its ids are the Agent's own, and
 * nothing names the reporter, the chat or what was reported.
 */
export function trackReportStageChanged(
  properties: {
    operation_id: string;
    report_kind: string;
    stage: string;
    previous_stage: string | null;
    failure_code?: string;
  },
  garden?: string
): Promise<void> {
  return trackAgentEvent(
    "report_stage_changed",
    RUNTIME_DISTINCT_ID,
    { ...properties, schema_version: AGENT_ATTEMPT_SCHEMA_VERSION },
    { garden }
  );
}

/** The regular count of reports stuck in a stage they should pass (PRD-1508). */
export function trackReportsStuckCounted(properties: Record<string, number>): Promise<void> {
  return trackAgentEvent("reports_stuck_counted", RUNTIME_DISTINCT_ID, properties);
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
