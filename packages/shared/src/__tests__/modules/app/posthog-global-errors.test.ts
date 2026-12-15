/** @vitest-environment happy-dom */

// TEST-QUALITY: allow-small-test-file - the one file that installs posthog-js's real global error listeners, which need a DOM window the other PostHog tests do not have.
import { afterEach, describe, expect, it, vi } from "vitest";

const posthogMock = vi.hoisted(() => ({
  capture: vi.fn(),
  captureException: vi.fn(),
  // Set by `init`: the transport is ready from here on.
  config: { api_host: "https://us.i.posthog.com" },
  get_distinct_id: vi.fn(() => "test-distinct-id"),
  identify: vi.fn(),
  init: vi.fn(),
  getFeatureFlag: vi.fn(),
  onFeatureFlags: vi.fn(),
  register: vi.fn(),
  reset: vi.fn(),
  startSessionRecording: vi.fn(),
  stopSessionRecording: vi.fn(),
}));

vi.mock("posthog-js", () => ({ posthog: posthogMock }));

type Unwrap = () => void;
type ErrorWrappingFunctions = {
  wrapOnError(capture: (properties: unknown) => void): Unwrap;
  wrapUnhandledRejection(capture: (properties: unknown) => void): Unwrap;
};

/**
 * Installs PostHog's global listeners as `init` does once its lazily loaded script arrives: the
 * script the SDK fetches is this bundle, and the SDK then calls these two wrappers.
 */
async function installPostHogGlobalListeners(): Promise<Unwrap> {
  await import("posthog-js/dist/exception-autocapture.js");
  const wrappers = (
    window as unknown as {
      __PosthogExtensions__: { errorWrappingFunctions: ErrorWrappingFunctions };
    }
  ).__PosthogExtensions__.errorWrappingFunctions;
  const unwrapOnError = wrappers.wrapOnError(() => {});
  const unwrapRejection = wrappers.wrapUnhandledRejection(() => {});
  return () => {
    unwrapOnError();
    unwrapRejection();
  };
}

describe("an uncaught error while PostHog's global listeners load", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is filed by our handler until PostHog's listeners are installed, then only by PostHog", async () => {
    vi.resetModules();
    vi.stubEnv("DEV", false);
    const { initializePostHog } = await import("../../../modules/app/posthog-browser");
    const { trackError } = await import("../../../modules/app/error-categories");
    const { isTelemetryReady } = await import("../../../modules/app/telemetry-sink");

    initializePostHog("global-listeners-key");
    expect(isTelemetryReady()).toBe(true);

    // Ready, but the exception-autocapture script has not arrived: nothing of PostHog's listens.
    trackError(new Error("Early rejection"), { source: "unhandledrejection" });
    trackError(new Error("Early error"), { source: "window.onerror" });
    expect(posthogMock.captureException).toHaveBeenCalledTimes(2);
    expect(posthogMock.captureException).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ message: "Early rejection" }),
      expect.objectContaining({ source: "unhandledrejection" })
    );
    expect(posthogMock.captureException).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ message: "Early error" }),
      expect.objectContaining({ source: "window.onerror" })
    );

    const uninstall = await installPostHogGlobalListeners();
    try {
      // PostHog's listeners file these now; a second copy from ours would double-count.
      trackError(new Error("Later rejection"), { source: "unhandledrejection" });
      trackError(new Error("Later error"), { source: "window.onerror" });
      expect(posthogMock.captureException).toHaveBeenCalledTimes(2);
      expect(posthogMock.capture).toHaveBeenCalledWith(
        "error_tracked",
        expect.objectContaining({ error_message: "Later error" }),
        undefined
      );
    } finally {
      uninstall();
    }

    // Removed again (PostHog stops capturing, or another script replaces the handler): ours files.
    trackError(new Error("Rejection after removal"), { source: "unhandledrejection" });
    expect(posthogMock.captureException).toHaveBeenCalledTimes(3);
  });
});
