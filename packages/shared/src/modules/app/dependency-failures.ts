/**
 * Failed reads from services we do not run: the public EAS index, the hosted indexer, the Gardens
 * subgraph and the Hypercerts API.
 *
 * When one of them is slow or down, every visitor's every read fails, and each retry used to land
 * as its own app error. A failed read is now reported as `dependency_failed`, at warning level and
 * grouped by service and host, at most once per tab and endpoint every half hour (PRD-594). The
 * first failure of an endpoint on a page also leaves one breadcrumb, which an app error that
 * follows carries.
 *
 * @module modules/app/dependency-failures
 */

import { addBreadcrumb } from "./error-breadcrumbs";
import { captureExternalError } from "./external-error-reporters";
import { track } from "./posthog";
import { redactSentryString } from "./sentry-redaction";
import { isTelemetryReady } from "./telemetry-sink";

const IS_DEV = import.meta.env.DEV;

/** The outside services the App and the Hub read from. */
export type Dependency = "eas" | "indexer" | "gardens-subgraph" | "hypercerts";

export interface DependencyFailure {
  dependency: Dependency;
  /** The service's URL. Only its host is reported: a path can carry an API key. */
  url: string;
  operationName?: string;
  error: Error;
  /** How long the read was allowed before it gave up, when it timed out. */
  timeoutMs?: number;
}

/** About one PostHog session: an outage that returns later in a long-open tab reports again. */
const REPORT_AGAIN_AFTER_MS = 30 * 60_000;
const REPORTED_KEY = "gg_dependency_failures_reported";

// This page only: endpoints already in its breadcrumbs, and reports made before telemetry was
// connected, which are not marked for the tab because the transport may not have taken them.
const breadcrumbed = new Set<string>();
const reportedBeforeConnected = new Set<string>();
const reportedWithoutStorage = new Map<string, number>();

function hostOf(url: string): string {
  try {
    return new URL(url).host || "unknown";
  } catch {
    return "unknown";
  }
}

function sessionStore(): Storage | undefined {
  try {
    return typeof sessionStorage === "undefined" ? undefined : sessionStorage;
  } catch {
    return undefined;
  }
}

function readMarks(storage: Storage | undefined): Map<string, number> {
  if (!storage) return reportedWithoutStorage;
  try {
    const parsed: unknown = JSON.parse(storage.getItem(REPORTED_KEY) ?? "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return new Map();
    return new Map(
      Object.entries(parsed).filter((entry): entry is [string, number] => {
        return typeof entry[1] === "number";
      })
    );
  } catch {
    return new Map();
  }
}

function writeMarks(storage: Storage | undefined, marks: Map<string, number>): void {
  if (!storage) return;
  try {
    storage.setItem(REPORTED_KEY, JSON.stringify(Object.fromEntries(marks)));
  } catch {
    // A full or blocked store only means a later failure may report again.
  }
}

/** True when this failure should be reported; marks the endpoint as reported if so. */
function shouldReport(key: string): boolean {
  const now = Date.now();
  const storage = sessionStore();
  const marks = readMarks(storage);
  const reportedAt = marks.get(key);
  if (reportedAt !== undefined && now - reportedAt < REPORT_AGAIN_AFTER_MS) return false;

  if (!isTelemetryReady()) {
    if (reportedBeforeConnected.has(key)) return false;
    reportedBeforeConnected.add(key);
    return true;
  }
  marks.set(key, now);
  writeMarks(storage, marks);
  return true;
}

/** Reports a failed outside read, unless its endpoint was reported recently. */
export function reportDependencyFailure(failure: DependencyFailure): void {
  const { dependency, url, operationName, error, timeoutMs } = failure;
  const endpoint = hostOf(url);
  const key = `${dependency}:${endpoint}`;
  const isTimeout = timeoutMs !== undefined;

  if (!breadcrumbed.has(key)) {
    breadcrumbed.add(key);
    addBreadcrumb("dependency_failed", {
      dependency,
      endpoint,
      operation_name: operationName,
      is_timeout: isTimeout,
    });
  }

  if (!shouldReport(key)) return;

  const fingerprint = `dependency::${dependency}::${endpoint}`;
  // A rejected request's message holds the whole request and response; the first part says why.
  const message = redactSentryString(error.message.split("\n")[0]?.slice(0, 200) ?? "");
  const properties: Record<string, unknown> = {
    dependency,
    endpoint,
    operation_name: operationName,
    is_timeout: isTimeout,
    timeout_ms: timeoutMs,
    error_type: error.name || "Error",
    error_message: message,
    error_fingerprint: fingerprint,
  };

  const reported = new Error(message);
  reported.name = error.name || "Error";
  captureExternalError(reported, {
    severity: "warning",
    category: "dependency",
    source: "GQLClient.query",
    userAction: operationName ? `executing ${operationName} query` : "executing GraphQL query",
    recoverable: true,
    isOffline: false,
    fingerprint,
    metadata: properties,
  });

  if (IS_DEV) return;
  track("dependency_failed", properties);
}
