/** @vitest-environment happy-dom */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ExternalErrorReporterContext } from "../../../modules/app/external-error-reporters";

const INDEXER = "https://indexer.hyperindex.xyz/abc123/v1/graphql";
const EAS = "https://arbitrum.easscan.org/graphql";

// dependency_failed goes out only from a production build, decided when the module loads.
async function load({ connected = true, errorReporter = true } = {}) {
  vi.resetModules();
  vi.stubEnv("DEV", false);
  const { registerTelemetrySink } = await import("../../../modules/app/telemetry-sink");
  const { registerExternalErrorReporter } = await import(
    "../../../modules/app/external-error-reporters"
  );
  const { getBreadcrumbs } = await import("../../../modules/app/error-breadcrumbs");
  const { reportDependencyFailure } = await import("../../../modules/app/dependency-failures");

  const tracked: Array<{ event: string; properties: Record<string, unknown> }> = [];
  const filed: Array<{ error: Error; context: ExternalErrorReporterContext }> = [];
  const sink = {
    capture: (event: string, properties: Record<string, unknown>) =>
      tracked.push({ event, properties }),
    isReady: () => connected,
  };
  const unregisterSink = registerTelemetrySink(sink);
  const fileReport = (error: Error, context: ExternalErrorReporterContext) => {
    filed.push({ error, context });
  };
  let unregisterReporter = errorReporter ? registerExternalErrorReporter(fileReport) : () => {};
  return {
    reportDependencyFailure,
    getBreadcrumbs,
    tracked,
    filed,
    connect: () => {
      connected = true;
    },
    // Sentry starts on its own path, after PostHog or before it.
    startErrorReporter: () => {
      unregisterReporter = registerExternalErrorReporter(fileReport);
    },
    stop: () => {
      unregisterSink();
      unregisterReporter();
    },
  };
}

const timeout = () =>
  Object.assign(new Error("getGardens timed out after 12000ms"), { name: "TimeoutError" });

describe("failed outside reads", () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("reports an endpoint's first failure once, as a warning grouped by service and host", async () => {
    const t = await load();
    try {
      t.reportDependencyFailure({
        dependency: "indexer",
        url: INDEXER,
        operationName: "getGardens",
        error: timeout(),
        timeoutMs: 12_000,
      });
      t.reportDependencyFailure({
        dependency: "indexer",
        url: INDEXER,
        operationName: "getGardeners",
        error: new TypeError("Failed to fetch"),
      });
    } finally {
      t.stop();
    }

    // Events held from before the sink connected (PRD-1508) may come first; count only these.
    const failures = t.tracked.filter(({ event }) => event === "dependency_failed");
    expect(failures).toHaveLength(1);
    expect(failures[0]?.properties).toMatchObject({
      dependency: "indexer",
      endpoint: "indexer.hyperindex.xyz",
      operation_name: "getGardens",
      is_timeout: true,
      timeout_ms: 12_000,
      error_type: "TimeoutError",
      error_fingerprint: "dependency::indexer::indexer.hyperindex.xyz",
    });
    expect(t.filed).toHaveLength(1);
    expect(t.filed[0]?.context).toMatchObject({
      severity: "warning",
      category: "dependency",
      fingerprint: "dependency::indexer::indexer.hyperindex.xyz",
    });
    // One breadcrumb per endpoint, so an outage does not push out what the person did.
    expect(t.getBreadcrumbs().map((crumb) => crumb.action)).toEqual(["dependency_failed"]);
  });

  it("reports each endpoint on its own", async () => {
    const t = await load();
    try {
      t.reportDependencyFailure({ dependency: "indexer", url: INDEXER, error: timeout() });
      t.reportDependencyFailure({
        dependency: "eas",
        url: EAS,
        operationName: "getWorks",
        error: new TypeError("Failed to fetch"),
      });
    } finally {
      t.stop();
    }

    expect(
      t.tracked
        .filter(({ event }) => event === "dependency_failed")
        .map(({ properties }) => properties.endpoint)
    ).toEqual(["indexer.hyperindex.xyz", "arbitrum.easscan.org"]);
    expect(t.tracked[1]?.properties).toMatchObject({ dependency: "eas", is_timeout: false });
  });

  it("stays quiet about an endpoint after a reload, and reports it again half an hour later", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-05T10:00:00Z"));
    const first = await load();
    first.reportDependencyFailure({ dependency: "eas", url: EAS, error: timeout() });
    first.stop();

    vi.setSystemTime(new Date("2026-12-05T10:20:00Z"));
    const reloaded = await load();
    reloaded.reportDependencyFailure({ dependency: "eas", url: EAS, error: timeout() });
    vi.setSystemTime(new Date("2026-12-05T10:31:00Z"));
    reloaded.reportDependencyFailure({ dependency: "eas", url: EAS, error: timeout() });
    reloaded.stop();

    expect(first.tracked).toHaveLength(1);
    expect(reloaded.tracked).toHaveLength(1);
    expect(reloaded.filed).toHaveLength(1);
  });

  it("reports again once telemetry connects if the first report came before it", async () => {
    const t = await load({ connected: false });
    try {
      t.reportDependencyFailure({ dependency: "indexer", url: INDEXER, error: timeout() });
      t.reportDependencyFailure({ dependency: "indexer", url: INDEXER, error: timeout() });
      t.connect();
      t.reportDependencyFailure({ dependency: "indexer", url: INDEXER, error: timeout() });
      t.reportDependencyFailure({ dependency: "indexer", url: INDEXER, error: timeout() });
    } finally {
      t.stop();
    }

    // PostHog is told of one before it connects, which it may not have taken, and one after;
    // Sentry was there all along, so it took the first, and only that.
    expect(t.tracked.filter(({ event }) => event === "dependency_failed")).toHaveLength(2);
    expect(t.filed).toHaveLength(1);
  });

  it("reports to Sentry once it starts, though PostHog took the failure first", async () => {
    const t = await load({ errorReporter: false });
    try {
      t.reportDependencyFailure({ dependency: "indexer", url: INDEXER, error: timeout() });
      t.startErrorReporter();
      t.reportDependencyFailure({ dependency: "indexer", url: INDEXER, error: timeout() });
      t.reportDependencyFailure({ dependency: "indexer", url: INDEXER, error: timeout() });
    } finally {
      t.stop();
    }

    expect(t.tracked.filter(({ event }) => event === "dependency_failed")).toHaveLength(1);
    expect(t.filed).toHaveLength(1);
  });

  it("keeps its marks for the page when the tab's store cannot be written", async () => {
    const t = await load();
    const setItem = vi.spyOn(sessionStorage, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    try {
      t.reportDependencyFailure({ dependency: "indexer", url: INDEXER, error: timeout() });
      t.reportDependencyFailure({ dependency: "indexer", url: INDEXER, error: timeout() });
    } finally {
      setItem.mockRestore();
      t.stop();
    }

    expect(t.filed).toHaveLength(1);
  });

  it("reports only the host: a path or query can carry an API key", async () => {
    const t = await load();
    try {
      t.reportDependencyFailure({
        dependency: "gardens-subgraph",
        url: "https://user:pass@gateway.thegraph.com/api/secret-key/subgraphs/id/abc?apikey=secret",
        error: new TypeError("Failed to fetch"),
      });
    } finally {
      t.stop();
    }

    const serialized = JSON.stringify([
      t.tracked,
      t.filed.map(({ context }) => context),
      t.getBreadcrumbs(),
    ]);
    expect(t.tracked[0]?.properties.endpoint).toBe("gateway.thegraph.com");
    expect(serialized).not.toContain("secret");
    expect(serialized).not.toContain("pass@");
  });
});
