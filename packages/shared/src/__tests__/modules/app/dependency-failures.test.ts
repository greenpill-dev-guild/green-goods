/** @vitest-environment happy-dom */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ExternalErrorReporterContext } from "../../../modules/app/external-error-reporters";

const INDEXER = "https://indexer.hyperindex.xyz/abc123/v1/graphql";
const EAS = "https://arbitrum.easscan.org/graphql";

// dependency_failed goes out only from a production build, decided when the module loads.
async function load() {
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
  const unregisterSink = registerTelemetrySink({
    capture: (event, properties) => tracked.push({ event, properties }),
    isReady: () => true,
  });
  const unregisterReporter = registerExternalErrorReporter((error, context) => {
    filed.push({ error, context });
  });
  return {
    reportDependencyFailure,
    getBreadcrumbs,
    tracked,
    filed,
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
  afterEach(() => vi.unstubAllEnvs());

  it("reports an endpoint's first failure once, as a warning grouped by endpoint", async () => {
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

    expect(t.tracked.map(({ event }) => event)).toEqual(["dependency_failed"]);
    expect(t.tracked[0]?.properties).toMatchObject({
      dependency: "indexer",
      endpoint: "indexer.hyperindex.xyz/abc123/v1/graphql",
      operation_name: "getGardens",
      is_timeout: true,
      timeout_ms: 12_000,
      error_type: "TimeoutError",
      error_fingerprint: "dependency::indexer::indexer.hyperindex.xyz/abc123/v1/graphql",
    });
    expect(t.filed).toHaveLength(1);
    expect(t.filed[0]?.context).toMatchObject({
      severity: "warning",
      category: "dependency",
      fingerprint: "dependency::indexer::indexer.hyperindex.xyz/abc123/v1/graphql",
    });
    // The later failure is not lost: an app error that follows carries it.
    expect(t.getBreadcrumbs().map((crumb) => crumb.data?.operation_name)).toEqual([
      "getGardens",
      "getGardeners",
    ]);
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

    expect(t.tracked.map(({ properties }) => properties.endpoint)).toEqual([
      "indexer.hyperindex.xyz/abc123/v1/graphql",
      "arbitrum.easscan.org/graphql",
    ]);
    expect(t.tracked[1]?.properties).toMatchObject({ dependency: "eas", is_timeout: false });
  });

  it("stays quiet about an endpoint already reported in this session after a reload", async () => {
    const first = await load();
    first.reportDependencyFailure({ dependency: "eas", url: EAS, error: timeout() });
    first.stop();

    const reloaded = await load();
    reloaded.reportDependencyFailure({ dependency: "eas", url: EAS, error: timeout() });
    reloaded.stop();

    expect(first.tracked).toHaveLength(1);
    expect(reloaded.tracked).toHaveLength(0);
    expect(reloaded.filed).toHaveLength(0);
  });

  it("reports only the endpoint's host and path", async () => {
    const t = await load();
    try {
      t.reportDependencyFailure({
        dependency: "indexer",
        url: "https://user:pass@indexer.example/v1/graphql?apikey=secret",
        error: new TypeError("Failed to fetch"),
      });
    } finally {
      t.stop();
    }

    const serialized = JSON.stringify([t.tracked, t.filed.map(({ context }) => context)]);
    expect(t.tracked[0]?.properties.endpoint).toBe("indexer.example/v1/graphql");
    expect(serialized).not.toContain("secret");
    expect(serialized).not.toContain("pass@");
  });
});
