// TEST-QUALITY: allow-small-test-file - no other file covers the API error handler, and joining one
// would mock analytics for that file's other cases.
/**
 * An unhandled API error reaches PostHog with the route's pattern, never the requested path:
 * paths carry record and challenge ids.
 */

import { describe, expect, it, vi } from "vitest";

const { captureAgentException } = vi.hoisted(() => ({ captureAgentException: vi.fn() }));
vi.mock("../services/analytics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/analytics")>()),
  captureAgentException,
}));

import { createServer } from "../api/server";

describe("API error capture", () => {
  it("reports the matched route pattern, not the id in the path", async () => {
    const app = createServer(
      { isAIReady: () => true, botApiToken: "test-bearer-token", chatMessageSweepIntervalMs: 0 },
      { logger: false }
    );
    app.get("/test-only/records/:id", () => {
      throw new Error("record lookup failed");
    });

    const response = await app.request("/test-only/records/private-record-id");

    expect(response.status).toBe(500);
    expect(captureAgentException).toHaveBeenCalledTimes(1);
    const [, report] = captureAgentException.mock.calls[0];
    expect(report).toMatchObject({ source: "hono.onError", route: "/test-only/records/:id" });
    expect(JSON.stringify(report)).not.toContain("private-record-id");
  });
});
