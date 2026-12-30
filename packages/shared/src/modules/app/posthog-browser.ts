import { type CaptureResult, posthog } from "posthog-js";
import { flushCrashReports } from "./crash-reports";
import { classifyExternalError, externalErrorTags } from "./external-errors";
import { getAppContext, restoreExceptionTopLevelProps, track } from "./posthog";
import {
  isReportingCeremonyPath,
  isReportingReplayPath,
  redactPrivatePaths,
} from "./private-paths";
import { getTelemetrySegmentation } from "./telemetry-context";
import { redactTelemetryString } from "./telemetry-redaction";
import { registerTelemetrySink, type UncaughtErrorSource } from "./telemetry-sink";
import { setEnsRegistrationEnabled } from "../ens/registration-rollout";
import { ENS_REGISTRATION_FLAG } from "../../public-contracts/ens-registration-flag";

const POSTHOG_API_HOST = "https://us.i.posthog.com";
const EXTENSION_TAB_ERROR = /^No tab with id: \d+\.$/;
// When a navigation interrupts an in-flight view transition, the browser skips it and rejects
// its `ready` promise with an AbortError. react-router never handles that promise, so it lands
// as an unhandled rejection even though the route still commits. posthog-js stores the
// DOMException name as a value prefix ("AbortError: ..."). Anchoring on it keeps other skip
// reasons visible, such as a duplicate view-transition-name, which engines word almost the same
// way but raise as InvalidStateError. The alternatives match Chromium, WebKit, and Gecko.
const SKIPPED_TRANSITION_ERROR = /^AbortError: .*(?:transition was skipped|view ?transition)/i;
let initializedKey: string | null = null;

type ExceptionEntry = {
  mechanism?: { handled?: unknown; synthetic?: unknown };
  stacktrace?: { frames?: unknown };
  value?: unknown;
};

type ExceptionFrame = { abs_path?: unknown; filename?: unknown } | null;

/** Drop extension-owned exceptions while preserving frameless application failures. */
export function dropExtensionExceptions(event: CaptureResult | null): CaptureResult | null {
  if (!event || event.event !== "$exception" || !event.properties) return event;

  const list = event.properties.$exception_list;
  if (!Array.isArray(list)) return event;

  const entries = list as ExceptionEntry[];
  const frames = entries.flatMap((entry) =>
    Array.isArray(entry?.stacktrace?.frames) ? entry.stacktrace.frames : []
  );
  const hasExtensionFrame = frames.some((frame) => {
    const filename = (frame as { filename?: unknown } | null)?.filename;
    return typeof filename === "string" && filename.includes("extension://");
  });
  if (hasExtensionFrame) return null;

  const isKnownFramelessExtensionError =
    frames.length === 0 &&
    entries.some(
      (entry) =>
        typeof entry?.value === "string" &&
        EXTENSION_TAB_ERROR.test(entry.value) &&
        entry.mechanism?.handled === false &&
        entry.mechanism.synthetic === true
    );

  return isKnownFramelessExtensionError ? null : event;
}

/** Drop the AbortError raised when a queued view transition is skipped by the next navigation. */
export function dropSkippedTransitionExceptions(event: CaptureResult | null): CaptureResult | null {
  if (!event || event.event !== "$exception" || !event.properties) return event;

  const list = event.properties.$exception_list;
  if (!Array.isArray(list)) return event;

  const entries = list as ExceptionEntry[];
  const isSkippedTransition = entries.some(
    (entry) => typeof entry?.value === "string" && SKIPPED_TRANSITION_ERROR.test(entry.value)
  );

  return isSkippedTransition ? null : event;
}

/**
 * Tag WalletConnect relay and beta toolbar exceptions as external (PRD-1560). A relay reconnect
 * that nothing of ours handled drops to a warning; see `external-errors`.
 */
export function tagExternalExceptions(event: CaptureResult | null): CaptureResult | null {
  if (!event || event.event !== "$exception" || !event.properties) return event;

  const list = event.properties.$exception_list;
  if (!Array.isArray(list)) return event;

  const entries = list as ExceptionEntry[];
  const external = classifyExternalError({
    messages: entries.map((entry) => entry?.value),
    locations: entries.flatMap((entry) =>
      Array.isArray(entry?.stacktrace?.frames)
        ? (entry.stacktrace.frames as ExceptionFrame[]).flatMap((frame) => [
            frame?.abs_path,
            frame?.filename,
          ])
        : []
    ),
  });
  if (!external) return event;

  const unhandled = entries.some((entry) => entry?.mechanism?.handled === false);
  return {
    ...event,
    properties: {
      ...event.properties,
      ...externalErrorTags(external),
      ...(external.recoverable && unhandled ? { $exception_level: "warning" } : {}),
    },
  };
}

function redactExceptionStrings(value: unknown, depth: number): unknown {
  if (typeof value === "string") return redactTelemetryString(value);
  if (depth > 8 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((entry) => redactExceptionStrings(entry, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, redactExceptionStrings(entry, depth + 1)])
  );
}

/**
 * Redact the text of every exception, as `trackError` does for a handled one. The SDK captures
 * an uncaught error or rejection as it was thrown, and a wallet or sign-in error can name an
 * account address or an email in its message or stack. It runs after the filters that read that
 * text.
 */
export function redactExceptionText(event: CaptureResult | null): CaptureResult | null {
  if (!event || event.event !== "$exception" || !event.properties) return event;

  const properties: Record<string, unknown> = { ...event.properties };
  for (const key of Object.keys(properties)) {
    if (key.startsWith("$exception")) properties[key] = redactExceptionStrings(properties[key], 0);
  }
  return { ...event, properties: properties as CaptureResult["properties"] };
}

const SEGMENTATION_KEYS = ["environment", "app_surface", "release"] as const;

/**
 * Stamp every event with this build's segmentation (PRD-1560), autocaptured ones included.
 * PostHog captures the first `$pageview` inside `init`, before the app registers its super
 * properties, and a returning browser still holds the last visit's release. It may also hold the
 * test flags earlier builds registered, which nothing sets now: they are dropped.
 *
 * A kept crash report (`crash-reports`) is the exception: a later build may be the one that
 * delivers it, and it keeps the release, environment and surface that crashed.
 */
export function segmentEvent(event: CaptureResult | null): CaptureResult | null {
  if (!event) return event;
  const {
    is_test_account: _account,
    is_test_garden: _garden,
    ...properties
  } = event.properties ?? {};
  const segmentation: Record<string, unknown> = { ...getTelemetrySegmentation() };
  if (typeof properties.crash_report_id === "string") {
    for (const key of SEGMENTATION_KEYS) {
      const stored = properties[key];
      if (typeof stored === "string" && stored) segmentation[key] = stored;
    }
  }
  return { ...event, properties: { ...properties, ...segmentation } };
}

/** Development hosts whose exceptions must never reach the shared production project. */
function isDevelopmentHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized === "127.0.0.1" ||
    normalized === "0.0.0.0" ||
    normalized === "::1" ||
    normalized === "[::1]" ||
    // `node scripts/dev/tunnel.js` exposes the local dev server over a generated
    // Cloudflare quick-tunnel host for mobile/device QA.
    normalized.endsWith(".trycloudflare.com")
  );
}

/** Resolve the host that raised an exception, preferring the event's own captured URL. */
function exceptionHost(event: CaptureResult): string | null {
  const currentUrl = event.properties?.$current_url;
  if (typeof currentUrl === "string") {
    try {
      return new URL(currentUrl).hostname;
    } catch {
      // A malformed URL falls through to the live location below.
    }
  }
  return typeof window !== "undefined" ? window.location.hostname : null;
}

/** Drop exceptions raised on a development host so local QA never mints issues in production. */
export function dropDevelopmentHostExceptions(event: CaptureResult | null): CaptureResult | null {
  if (!event || event.event !== "$exception") return event;

  const host = exceptionHost(event);
  return host && isDevelopmentHost(host) ? null : event;
}

// Element-level capture can carry what a ceremony page displays: pairing codes, accounts, reports.
const CEREMONY_ELEMENT_EVENTS = new Set(["$autocapture", "$rageclick", "$dead_click"]);

function isReportingReplayLocation(location: Pick<Location, "pathname" | "hash">): boolean {
  const hash = location.hash ?? "";
  const hashPath = hash.startsWith("#/") ? (hash.slice(1).split(/[?#]/, 1)[0] ?? "") : "";
  return isReportingReplayPath(location.pathname) || isReportingReplayPath(hashPath);
}

function isReportingReplayPage(): boolean {
  return typeof window !== "undefined" && isReportingReplayLocation(window.location);
}

function hasReportingReplayFrame(frames: unknown): boolean {
  if (!Array.isArray(frames)) return false;
  // rrweb type 4 identifies the recorded page, even when the batch is sent after navigation.
  return frames.some((frame) => {
    const href = frame?.data?.href;
    if (frame?.type !== 4 || typeof href !== "string") return false;
    try {
      return isReportingReplayLocation(new URL(href, "https://greengoods.invalid"));
    } catch {
      return false;
    }
  });
}

function redactStrings(value: unknown, depth: number): unknown {
  if (typeof value === "string") return redactPrivatePaths(value);
  if (depth > 4 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((entry) => redactStrings(entry, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, redactStrings(entry, depth + 1)])
  );
}

/** Keep reporting ceremony links and page content out of analytics. */
export function protectReportingCeremonies(event: CaptureResult | null): CaptureResult | null {
  if (!event) return event;
  if (
    event.event === "$snapshot" &&
    (isReportingReplayPage() || hasReportingReplayFrame(event.properties?.$snapshot_data))
  ) {
    return null;
  }
  const onCeremony =
    typeof window !== "undefined" && isReportingCeremonyPath(window.location.pathname);
  if (onCeremony && CEREMONY_ELEMENT_EVENTS.has(event.event)) return null;
  // A page view sends its query apart from its path. On a ceremony page that query is the chat's
  // language and when the person chose it, the same on every link they get, so it goes too.
  const path = event.properties?.path;
  const ceremonyView = onCeremony || (typeof path === "string" && isReportingCeremonyPath(path));
  const properties = ceremonyView ? { ...event.properties } : event.properties;
  if (ceremonyView) delete properties.search;
  return {
    ...event,
    properties: redactStrings(properties, 0) as CaptureResult["properties"],
    ...(event.$set ? { $set: redactStrings(event.$set, 0) as CaptureResult["$set"] } : {}),
    ...(event.$set_once
      ? { $set_once: redactStrings(event.$set_once, 0) as CaptureResult["$set_once"] }
      : {}),
  };
}

/**
 * Whether PostHog's own global listener for this kind of uncaught error is installed. posthog-js
 * reports ready before it is: it fetches its exception-autocapture script after `init` and only
 * then wraps `window.onerror` and `window.onunhandledrejection`, marking each wrapper with
 * `__POSTHOG_INSTRUMENTED__`. A handler from a removed frame can throw when read, which counts as
 * not installed.
 */
function hasPostHogGlobalListener(source: UncaughtErrorSource): boolean {
  if (typeof window === "undefined") return false;
  try {
    const handler = source === "window.onerror" ? window.onerror : window.onunhandledrejection;
    return (
      (handler as { __POSTHOG_INSTRUMENTED__?: unknown } | null)?.__POSTHOG_INSTRUMENTED__ === true
    );
  } catch {
    return false;
  }
}

/** Load and connect the browser analytics transport after the application is interactive. */
export function initializePostHog(apiKey: string): void {
  if (!apiKey || initializedKey === apiKey) return;

  let replayBlocked = isReportingReplayPage();
  posthog.init(apiKey, {
    api_host: POSTHOG_API_HOST,
    capture_exceptions: true,
    disable_session_recording: replayBlocked,
    session_recording: { maskAllInputs: true },
    before_send: [
      protectReportingCeremonies,
      dropDevelopmentHostExceptions,
      restoreExceptionTopLevelProps,
      dropExtensionExceptions,
      dropSkippedTransitionExceptions,
      tagExternalExceptions,
      redactExceptionText,
      segmentEvent,
    ],
    debug: import.meta.env.VITE_POSTHOG_DEBUG === "true",
  });

  posthog.onFeatureFlags((_flags, _variants, context) => {
    setEnsRegistrationEnabled(
      context?.errorsLoading !== true &&
        posthog.getFeatureFlag(ENS_REGISTRATION_FLAG, { send_event: false, fresh: true }) === true
    );
  });

  registerTelemetrySink({
    // An event recorded earlier keeps its own time and id. Such events arrive together (up to
    // the held limit, then the kept crash reports), so they pass posthog-js's own burst limit of
    // 100, which would drop them silently. A crash report also goes out at once instead of
    // waiting in the batch, since the page showing a crash screen is about to reload.
    capture: (event, properties, timing) =>
      posthog.capture(
        event,
        properties,
        timing
          ? {
              timestamp: timing.timestamp,
              uuid: timing.uuid,
              skip_client_rate_limiting: true,
              ...(timing.sendInstantly ? { send_instantly: true } : {}),
            }
          : undefined
      ),
    captureException: (error, properties) => posthog.captureException(error, properties),
    identify: (distinctId, properties) => posthog.identify(distinctId, properties),
    reset: () => posthog.reset(),
    getDistinctId: () => posthog.get_distinct_id(),
    register: (properties) => posthog.register(properties),
    isReady: () => typeof posthog.config?.api_host === "string",
    capturesUncaught: hasPostHogGlobalListener,
    setReplayPath: (pathname) => {
      const blocked = isReportingReplayPath(pathname);
      if (blocked === replayBlocked) return;
      replayBlocked = blocked;
      if (blocked) posthog.stopSessionRecording();
      else posthog.startSessionRecording();
    },
  });
  // Crashes from before the transport existed, this visit or an earlier one, go out now, and any
  // that wait for a connection go out when it returns. The listener lives as long as the page.
  if (initializedKey === null && typeof window !== "undefined") {
    window.addEventListener("online", flushCrashReports);
    if (document.documentElement.dataset.bootPresentation === "pwa") {
      const trackStartupReady = () => {
        const mark = performance.getEntriesByName("gg-pwa-startup-ready", "mark")[0];
        if (mark)
          track("pwa_startup_ready", {
            ...getAppContext(),
            duration_ms: Math.round(mark.startTime),
          });
      };
      // Auth can become ready before or after the analytics transport connects.
      if (performance.getEntriesByName("gg-pwa-startup-ready", "mark").length) trackStartupReady();
      else window.addEventListener("gg-pwa-startup-ready", trackStartupReady, { once: true });
    }
  }
  initializedKey = apiKey;
  flushCrashReports();
}
