/** @vitest-environment happy-dom */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type SinkModule = typeof import("../../../modules/app/telemetry-sink");

/** Moves the test page to another route; the repo setup replaces Location with a plain value. */
function visit(path: string) {
  Object.defineProperty(window, "location", {
    configurable: true,
    writable: true,
    value: new URL(path, "http://localhost:3000"),
  });
}

// Each test starts from a page where no transport has connected yet.
async function freshPage(): Promise<SinkModule> {
  vi.resetModules();
  return import("../../../modules/app/telemetry-sink");
}

function transport() {
  const calls: unknown[][] = [];
  return {
    calls,
    sink: {
      capture: vi.fn((...args: unknown[]) => calls.push(["capture", ...args])),
      identify: vi.fn((...args: unknown[]) => calls.push(["identify", ...args])),
      register: vi.fn((...args: unknown[]) => calls.push(["register", ...args])),
      reset: vi.fn(() => calls.push(["reset"])),
      isReady: () => true,
    },
  };
}

describe("events from before the transport connects", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-05T10:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("are handed over when it connects, in order, each with the time it happened", async () => {
    const { getTelemetrySink, isTelemetryReady, registerTelemetrySink } = await freshPage();
    const early = getTelemetrySink();
    visit("/gardens");
    early.capture("app_lifecycle_app_start", { surface: "client" });
    // The person moves on before analytics connects: the event keeps the page it happened on.
    visit("/home");
    vi.setSystemTime(new Date("2026-12-05T10:00:02Z"));
    early.register?.({ app_version: "2.1.0" });
    early.identify?.("0xabc", { auth_mode: "passkey" });
    early.capture("auth_login_success", { auth_mode: "passkey" });
    expect(isTelemetryReady()).toBe(false);

    vi.setSystemTime(new Date("2026-12-05T10:00:09Z"));
    const { calls, sink } = transport();
    registerTelemetrySink(sink);

    expect(calls).toEqual([
      [
        "capture",
        "app_lifecycle_app_start",
        {
          surface: "client",
          $current_url: expect.stringMatching(/\/gardens$/),
          $pathname: "/gardens",
        },
        { timestamp: new Date("2026-12-05T10:00:00Z"), uuid: expect.any(String) },
      ],
      ["register", { app_version: "2.1.0" }],
      ["identify", "0xabc", { auth_mode: "passkey" }],
      [
        "capture",
        "auth_login_success",
        { auth_mode: "passkey", $current_url: expect.any(String), $pathname: "/home" },
        { timestamp: new Date("2026-12-05T10:00:02Z"), uuid: expect.any(String) },
      ],
    ]);
    // Neither is marked urgent: they wait in the batch like any other event.
    expect(calls[0]?.[3]).not.toHaveProperty("sendInstantly");
  });

  it("are handed over once, not again to a transport that connects later", async () => {
    const { getTelemetrySink, registerTelemetrySink } = await freshPage();
    getTelemetrySink().capture("work_submission_started", {});

    const first = transport();
    registerTelemetrySink(first.sink)();
    const second = transport();
    registerTelemetrySink(second.sink);

    expect(first.calls).toHaveLength(1);
    expect(second.calls).toEqual([]);
  });

  it("stop being held past the limit, keep the identity, and say how many were lost", async () => {
    const { getTelemetrySink, registerTelemetrySink } = await freshPage();
    const early = getTelemetrySink();
    for (let i = 0; i < 205; i += 1) early.capture("storage_estimate", { i });
    early.identify?.("0xabc");

    const { calls, sink } = transport();
    registerTelemetrySink(sink);

    const events = calls.filter(([kind]) => kind === "capture").map(([, event]) => event);
    expect(events.filter((event) => event === "storage_estimate")).toHaveLength(200);
    expect(calls).toContainEqual(["identify", "0xabc", undefined]);
    expect(calls.at(-1)).toEqual([
      "capture",
      "telemetry_events_dropped",
      { dropped_count: 5, held_limit: 200 },
      { timestamp: expect.any(Date), uuid: expect.any(String) },
    ]);
  });

  it("hold an error for Error Tracking and file it when the transport connects", async () => {
    const { getTelemetrySink, registerTelemetrySink } = await freshPage();
    const early = getTelemetrySink();
    visit("/gardens");
    const error = new Error("Indexer timed out");
    early.identify?.("0xabc");
    early.captureException?.(error, { source: "useGardens" });
    visit("/home");

    vi.setSystemTime(new Date("2026-12-05T10:00:09Z"));
    const captureException = vi.fn();
    const { calls, sink } = transport();
    registerTelemetrySink({
      ...sink,
      captureException: (...args) => {
        calls.push(["exception", ...args]);
        captureException(...args);
      },
    });

    // After the identity it happened under, with the page and time it happened on.
    expect(calls).toEqual([
      ["identify", "0xabc", undefined],
      [
        "exception",
        error,
        {
          source: "useGardens",
          exception_occurred_at: "2026-12-05T10:00:00.000Z",
          $current_url: expect.stringMatching(/\/gardens$/),
          $pathname: "/gardens",
        },
      ],
    ]);

    // Once: a transport that connects later is not handed it again.
    const later = vi.fn();
    registerTelemetrySink({ capture: vi.fn(), captureException: later });
    expect(later).not.toHaveBeenCalled();
    expect(captureException).toHaveBeenCalledOnce();
  });

  it("stop holding errors past the limit, so a failure loop cannot fill memory", async () => {
    const { getTelemetrySink, registerTelemetrySink } = await freshPage();
    const early = getTelemetrySink();
    for (let i = 0; i < 60; i += 1) early.captureException?.(new Error(`loop ${i}`), {});

    const captureException = vi.fn();
    registerTelemetrySink({ capture: vi.fn(), captureException });

    expect(captureException).toHaveBeenCalledTimes(50);
    expect(captureException.mock.calls[0]?.[0]).toMatchObject({ message: "loop 0" });
  });

  it("keeps handing over the rest when the transport refuses one", async () => {
    const { getTelemetrySink, registerTelemetrySink } = await freshPage();
    getTelemetrySink().capture("first", {});
    getTelemetrySink().capture("second", {});

    const delivered: string[] = [];
    registerTelemetrySink({
      capture: (event) => {
        if (event === "first") throw new Error("quota");
        delivered.push(event);
      },
    });

    expect(delivered).toEqual(["second"]);
  });
});
