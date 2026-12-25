import { describe, expect, it, vi } from "vitest";

async function load() {
  vi.resetModules();
  vi.stubEnv("DEV", false);
  const { registerTelemetrySink } = await import("../../../modules/app/telemetry-sink");
  const tracked: Record<string, unknown>[] = [];
  const captureException = vi.fn<(error: Error, properties: Record<string, unknown>) => void>();
  const unregister = registerTelemetrySink({
    capture: (event, properties) => {
      if (event === "error_tracked") tracked.push(properties);
    },
    captureException,
    isReady: () => true,
    // PostHog's global error listeners are installed.
    capturesUncaught: () => true,
  });
  return {
    ...(await import("../../../modules/app/error-categories")),
    tracked,
    captureException,
    stop() {
      unregister();
      vi.unstubAllEnvs();
    },
  };
}

/** A page where analytics has not connected yet, as before the deferred PostHog start. */
async function loadBeforeTransport() {
  vi.resetModules();
  vi.stubEnv("DEV", false);
  const { registerTelemetrySink } = await import("../../../modules/app/telemetry-sink");
  const tracked: Record<string, unknown>[] = [];
  const captureException = vi.fn<(error: Error, properties: Record<string, unknown>) => void>();
  let unregister = () => {};
  return {
    ...(await import("../../../modules/app/error-categories")),
    tracked,
    captureException,
    connect() {
      unregister = registerTelemetrySink({
        capture: (event, properties) => {
          if (event === "error_tracked") tracked.push(properties);
        },
        captureException,
        isReady: () => true,
        capturesUncaught: () => true,
      });
    },
    stop() {
      unregister();
      vi.unstubAllEnvs();
    },
  };
}

describe("auth error tracking", () => {
  it("redacts sensitive auth error details before forwarding generic error telemetry", async () => {
    const t = await load();
    const walletAddress = "0x1111111111111111111111111111111111111111";
    const credentialId = "dGVzdC1jcmVkZW50aWFsLWlk";
    const secretApiKey = "secret-pimlico-key";
    const userName = "private-name-marker";

    try {
      const cause = new Error(
        `GET https://api.pimlico.io/v2/42161/rpc?apikey=${secretApiKey} failed credentialId=${credentialId}\nRequest body: ${JSON.stringify({ userName })}`
      );
      const error = new Error(
        `Passkey recovery failed for walletAddress=${walletAddress} at https://api.pimlico.io/v2/42161/rpc?apikey=${secretApiKey}\nRequest body: ${JSON.stringify({ userName })}`
      );
      (error as Error & { cause?: unknown }).cause = cause;

      t.trackAuthError(error, {
        source: "Login.handleAuthError",
        userAction: "recover with passkey",
        authMode: "passkey",
        metadata: {
          userName,
          credentialId,
          walletAddress,
          recoveryUrl: `https://api.pimlico.io/v2/42161/rpc?apikey=${secretApiKey}`,
        },
      });
    } finally {
      t.stop();
    }

    expect(t.captureException).toHaveBeenCalledOnce();
    expect(t.tracked).toHaveLength(1);
    const serialized = JSON.stringify({
      message: t.captureException.mock.calls[0]?.[0].message,
      stack: t.captureException.mock.calls[0]?.[0].stack,
      metadata: t.tracked[0],
    });

    expect(serialized).not.toContain(walletAddress);
    expect(serialized).not.toContain(credentialId);
    expect(serialized).not.toContain(secretApiKey);
    expect(serialized).not.toContain(userName);
    expect(serialized).not.toContain("Request body:");
    expect(serialized).not.toContain("apikey=");
    expect(serialized).toContain("[REDACTED]");
  });
});

describe("contract error tracking", () => {
  it("redacts the signer address from a viem wallet error while keeping the garden address", async () => {
    const t = await load();
    // viem prints the signer in the request arguments of wallet errors. Redaction
    // used to be gated to the auth category, so contract telemetry leaked it.
    const signerAddress = "0x2222222222222222222222222222222222222222";
    const gardenAddress = "0x3333333333333333333333333333333333333333";

    try {
      t.trackContractError(
        new Error(
          `An unknown RPC error occurred.\n\nRequest Arguments:\n  from: ${signerAddress}\n  to: ${gardenAddress}`
        ),
        {
          source: "useJoinGarden",
          gardenAddress,
          authMode: "wallet",
          userAction: "joining garden",
        }
      );
    } finally {
      t.stop();
    }

    expect(t.captureException).toHaveBeenCalledOnce();
    expect(t.tracked).toHaveLength(1);
    const serialized = JSON.stringify({
      message: t.captureException.mock.calls[0]?.[0].message,
      stack: t.captureException.mock.calls[0]?.[0].stack,
      metadata: t.tracked[0],
    });

    expect(serialized).not.toContain(signerAddress);
    expect(serialized).toContain("[REDACTED_WALLET]");
    // The structured garden address is a public contract address and is tracked
    // deliberately — redaction must not swallow it.
    expect(t.tracked[0]?.garden_address).toBe(gardenAddress);
  });
});

describe("PostHog Error Tracking", () => {
  it("links handled error telemetry and the exception by fingerprint", async () => {
    const t = await load();
    try {
      t.trackError(new Error("Indexer timed out"), { source: "useGardens", category: "graphql" });

      expect(t.tracked).toHaveLength(1);
      expect(t.captureException).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ message: "Indexer timed out" }),
        expect.objectContaining({
          source: "useGardens",
          error_fingerprint: t.tracked[0]?.error_fingerprint,
        })
      );
    } finally {
      t.stop();
    }
  });

  it("lets the browser SDK capture a global error without a second exception", async () => {
    const t = await load();
    try {
      t.trackError(new Error("Unhandled rejection"), { source: "unhandledrejection" });

      expect(t.tracked).toHaveLength(1);
      expect(t.captureException).not.toHaveBeenCalled();
    } finally {
      t.stop();
    }
  });

  it("files an error from before the transport connected once it connects", async () => {
    const t = await loadBeforeTransport();
    try {
      t.trackError(new Error("Indexer timed out"), { source: "useGardens", category: "graphql" });
      // Nothing is listening for global errors yet either, so the rejection is filed here.
      t.trackError(new Error("Wallet request rejected"), { source: "unhandledrejection" });
      expect(t.captureException).not.toHaveBeenCalled();

      t.connect();

      expect(t.tracked).toHaveLength(2);
      expect(t.captureException).toHaveBeenCalledTimes(2);
      expect(t.captureException).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ message: "Indexer timed out" }),
        expect.objectContaining({
          source: "useGardens",
          error_fingerprint: t.tracked[0]?.error_fingerprint,
          exception_occurred_at: expect.any(String),
        })
      );
      expect(t.captureException).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ message: "Wallet request rejected" }),
        expect.objectContaining({ source: "unhandledrejection" })
      );

      // Connected, the browser SDK captures a global error itself: no second copy.
      t.trackError(new Error("Later rejection"), { source: "unhandledrejection" });
      expect(t.tracked).toHaveLength(3);
      expect(t.captureException).toHaveBeenCalledTimes(2);
    } finally {
      t.stop();
    }
  });

  it("sends a durable crash through the kept report once", async () => {
    const t = await load();
    try {
      t.trackError(new Error("Render failed"), { source: "ErrorBoundary", durable: true });

      expect(t.tracked).toHaveLength(1);
      const crashReportId = t.tracked[0]?.crash_report_id;
      expect(crashReportId).toEqual(expect.any(String));
      expect(t.captureException).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ message: "Render failed" }),
        expect.objectContaining({ crash_report_id: crashReportId })
      );
    } finally {
      t.stop();
    }
  });
});
