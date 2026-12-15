/**
 * The telemetry transport: who events are handed to.
 *
 * `posthog` decides what is tracked and adds its context; `posthog-browser` connects the real
 * transport once the app is interactive. This module holds whichever is connected. Until one is, a
 * stand-in holds events, errors, identities and registered properties in memory, in order, and
 * hands them to the transport when it connects, each event with the time it happened (PRD-1508).
 * An error keeps its time as a property: the transport stamps when it was filed. It holds them
 * for this page only, so a crash is still kept on the device (`crash-reports`): the page
 * showing a crash screen is about to be reloaded.
 *
 * @module modules/app/telemetry-sink
 */

import { logger } from "./logger";

const IS_DEV = import.meta.env.DEV;
const IS_DEBUG = import.meta.env.VITE_POSTHOG_DEBUG === "true";

/** When an event happened and which one it is, for an event delivered after the fact. */
export interface RecordedEventTiming {
  timestamp: Date;
  /** A UUID. The same event delivered twice, by two tabs, then counts once. */
  uuid?: string;
  /** Send it at once instead of in the next batch: a crash report, before the page reloads. */
  sendInstantly?: boolean;
}

export interface TelemetrySink {
  capture(event: string, properties: Record<string, unknown>, timing?: RecordedEventTiming): void;
  /** Files an error where the transport groups errors (PostHog Error Tracking). */
  captureException?(error: Error, properties: Record<string, unknown>): void;
  identify?(distinctId: string, properties?: Record<string, unknown>): void;
  reset?(): void;
  getDistinctId?(): string;
  register?(properties: Record<string, unknown>): void;
  isReady?(): boolean;
  /**
   * True once the transport's own listener files uncaught errors of this kind. A transport can be
   * ready before it is: PostHog loads its global listeners after it connects.
   */
  capturesUncaught?(source: UncaughtErrorSource): boolean;
  setReplayPath?(pathname: string): void;
}

/** Where an uncaught error reaches the page: the global error event or an unhandled rejection. */
export type UncaughtErrorSource = "window.onerror" | "unhandledrejection";

type HeldCall =
  | {
      kind: "capture";
      event: string;
      properties: Record<string, unknown>;
      timing: RecordedEventTiming;
    }
  | { kind: "exception"; error: Error; properties: Record<string, unknown> }
  | { kind: "identify"; distinctId: string; properties?: Record<string, unknown> }
  | { kind: "register"; properties: Record<string, unknown> }
  | { kind: "reset" };

/**
 * Enough for a slow first screen. A page whose transport never connects (no key, a blocker) stops
 * holding events there; identities and registered properties are few and always held.
 */
const MAX_HELD_EVENTS = 200;
/** An error loop before the transport connects must not hold every copy of the same failure. */
const MAX_HELD_EXCEPTIONS = 50;

let held: HeldCall[] = [];
let heldEvents = 0;
let droppedEvents = 0;
let heldExceptions = 0;

function newEventId(): string | undefined {
  try {
    return globalThis.crypto?.randomUUID?.();
  } catch {
    return undefined;
  }
}

function hold(call: HeldCall): void {
  if (call.kind === "capture") {
    if (heldEvents >= MAX_HELD_EVENTS) {
      droppedEvents += 1;
      return;
    }
    heldEvents += 1;
  }
  if (call.kind === "exception") {
    // The `error_tracked` event held beside it still counts the error.
    if (heldExceptions >= MAX_HELD_EXCEPTIONS) return;
    heldExceptions += 1;
  }
  held.push(call);
}

/** The page an event happened on: the transport would otherwise stamp the page it is sent from. */
function pageOf(properties: Record<string, unknown>): Record<string, unknown> {
  if (typeof window === "undefined" || "$current_url" in properties) return properties;
  return {
    ...properties,
    $current_url: window.location.href,
    $pathname: window.location.pathname,
  };
}

const holdingTelemetrySink: TelemetrySink = {
  capture(event, properties, timing) {
    if (IS_DEBUG && !IS_DEV) logger.info(`[PostHog] Not ready, holding ${event}`);
    hold({
      kind: "capture",
      event,
      properties: pageOf(properties),
      timing: timing ?? { timestamp: new Date(), uuid: newEventId() },
    });
  },
  captureException(error, properties) {
    hold({
      kind: "exception",
      error,
      properties: pageOf({ exception_occurred_at: new Date().toISOString(), ...properties }),
    });
  },
  identify(distinctId, properties) {
    hold({ kind: "identify", distinctId, properties });
  },
  register(properties) {
    hold({ kind: "register", properties });
  },
  reset() {
    hold({ kind: "reset" });
  },
  isReady: () => false,
};

/** Hands what was held to the transport that just connected, in the order it happened. */
function deliverHeld(sink: TelemetrySink): void {
  const calls = held;
  const dropped = droppedEvents;
  held = [];
  heldEvents = 0;
  droppedEvents = 0;
  heldExceptions = 0;
  for (const call of calls) {
    try {
      if (call.kind === "capture") sink.capture(call.event, call.properties, call.timing);
      else if (call.kind === "exception") sink.captureException?.(call.error, call.properties);
      else if (call.kind === "identify") sink.identify?.(call.distinctId, call.properties);
      else if (call.kind === "register") sink.register?.(call.properties);
      else sink.reset?.();
    } catch (error) {
      // Telemetry is best effort: one call the transport refused must not lose the rest.
      logger.warn("[PostHog] A held call could not be delivered", {
        kind: call.kind,
        error: String(error),
      });
    }
  }
  if (dropped === 0) return;
  try {
    sink.capture(
      "telemetry_events_dropped",
      { dropped_count: dropped, held_limit: MAX_HELD_EVENTS },
      { timestamp: new Date(), uuid: newEventId() }
    );
  } catch {
    // Best effort, as above.
  }
}

let telemetrySink: TelemetrySink = holdingTelemetrySink;

/**
 * Replace the event transport while preserving tracking policy and enrichment. A transport that
 * connects receives what was held for it first.
 */
export function registerTelemetrySink(sink: TelemetrySink): () => void {
  const previous = telemetrySink;
  telemetrySink = sink;
  if (sink !== holdingTelemetrySink) deliverHeld(sink);
  return () => {
    if (telemetrySink === sink) telemetrySink = previous;
  };
}

/** The connected transport, or the stand-in that holds events until one connects. */
export function getTelemetrySink(): TelemetrySink {
  return telemetrySink;
}

/** True once a real transport is connected, so an event handed over now is not dropped. */
export function isTelemetryReady(): boolean {
  return telemetrySink.isReady?.() ?? false;
}

/** True when the connected transport files this kind of uncaught error itself. */
export function isUncaughtErrorCaptured(source: UncaughtErrorSource): boolean {
  return telemetrySink.capturesUncaught?.(source) ?? false;
}
