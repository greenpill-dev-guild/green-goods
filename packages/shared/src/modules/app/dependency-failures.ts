/**
 * Failed reads from services we do not run: the public EAS index and the hosted indexer.
 *
 * When one of them is slow or down, every visitor's every read fails, and each retry used to
 * land as its own app error. A failed read is reported once per browser session and endpoint,
 * as `dependency_failed` at warning level, so the error questions keep showing our own defects
 * (PRD-594). Later failures of the same endpoint leave only a breadcrumb, which an app error that
 * follows still carries.
 *
 * @module modules/app/dependency-failures
 */

import { addBreadcrumb } from "./error-breadcrumbs";
import { captureExternalError } from "./external-error-reporters";
import { track } from "./posthog";
import { redactSentryString } from "./sentry-redaction";

const IS_DEV = import.meta.env.DEV;

/** The outside services the App and the Hub read from. */
export type Dependency = "eas" | "indexer";

export interface DependencyFailure {
  dependency: Dependency;
  /** The service's URL. Only its host and path are reported. */
  url: string;
  operationName?: string;
  error: Error;
  /** How long the read was allowed before it gave up, when it timed out. */
  timeoutMs?: number;
}

const REPORTED_KEY = "gg_dependency_failures_reported";
const reportedWithoutStorage = new Set<string>();

/** Host and path only: no query string or credentials reach a report. */
function endpointOf(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname}`;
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

/** Marks the endpoint as reported for this session; false when it already was. */
function firstForSession(key: string): boolean {
  const storage = sessionStore();
  if (!storage) {
    if (reportedWithoutStorage.has(key)) return false;
    reportedWithoutStorage.add(key);
    return true;
  }
  try {
    const parsed: unknown = JSON.parse(storage.getItem(REPORTED_KEY) ?? "[]");
    const reported = Array.isArray(parsed) ? parsed.filter((k) => typeof k === "string") : [];
    if (reported.includes(key)) return false;
    storage.setItem(REPORTED_KEY, JSON.stringify([...reported, key]));
    return true;
  } catch {
    if (reportedWithoutStorage.has(key)) return false;
    reportedWithoutStorage.add(key);
    return true;
  }
}

/** Reports a failed outside read the first time its endpoint fails this session. */
export function reportDependencyFailure(failure: DependencyFailure): void {
  const { dependency, url, operationName, error, timeoutMs } = failure;
  const endpoint = endpointOf(url);
  const isTimeout = timeoutMs !== undefined;

  addBreadcrumb("dependency_failed", {
    dependency,
    endpoint,
    operation_name: operationName,
    is_timeout: isTimeout,
  });

  if (!firstForSession(`${dependency}:${endpoint}`)) return;

  const fingerprint = `dependency::${dependency}::${endpoint}`;
  const properties: Record<string, unknown> = {
    dependency,
    endpoint,
    operation_name: operationName,
    is_timeout: isTimeout,
    timeout_ms: timeoutMs,
    error_type: error.name || "Error",
    error_message: redactSentryString(error.message),
    error_fingerprint: fingerprint,
  };

  const reported = new Error(redactSentryString(error.message));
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
