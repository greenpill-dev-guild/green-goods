// TEST-QUALITY: allow-small-test-file - reown.test.ts mocks AppKit and the Wagmi adapter for every case; this one needs the real AppKit controllers in a DOM window to observe the Pulse request.
// @vitest-environment happy-dom
import { ConnectorController } from "@reown/appkit-controllers";
import { describe, expect, it, vi } from "vitest";

import { createWalletRuntime } from "../../config/reown";

const PULSE_ERROR_ENDPOINT = "https://pulse.walletconnect.org/e";

function requestUrl(input: unknown): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  if (input instanceof Request) return input.url;
  return String(input);
}

describe("createWalletRuntime telemetry", () => {
  it("does not report AppKit controller errors to WalletConnect Pulse", async () => {
    const requested: string[] = [];
    vi.mocked(global.fetch).mockImplementation(async (input) => {
      requested.push(requestUrl(input));
      return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
    });

    createWalletRuntime("test-project-id", {
      name: "Green Goods",
      description: "Test",
      url: "https://greengoods.app",
      icons: [],
    });

    // A controller wrapped in AppKit's error boundary throws: the boundary hands the error to
    // TelemetryController.sendError before rethrowing it.
    expect(() =>
      ConnectorController.setConnectors(
        undefined as unknown as Parameters<typeof ConnectorController.setConnectors>[0]
      )
    ).toThrow(expect.objectContaining({ name: "AppKitError" }));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(requested.filter((url) => url.startsWith(PULSE_ERROR_ENDPOINT))).toEqual([]);
  });
});
