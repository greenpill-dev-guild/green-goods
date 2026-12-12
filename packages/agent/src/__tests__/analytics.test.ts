import { PostHog } from "posthog-node";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  captureAgentException,
  getMessageAnalyticsProperties,
  hashAgentDistinctId,
  initAgentAnalytics,
  resetAgentAnalyticsForTests,
  shutdownAgentAnalytics,
  trackAgentEvent,
  trackGardenJoinRequestEvent,
} from "../services/analytics";
import type { InboundMessage } from "../types";
import { mockPostHog } from "./setup";

describe("agent analytics", () => {
  beforeEach(() => {
    resetAgentAnalyticsForTests();
    vi.mocked(PostHog).mockClear();
    mockPostHog.capture.mockReset();
    mockPostHog.captureException.mockReset();
    mockPostHog.shutdown.mockReset();
  });

  afterEach(() => {
    resetAgentAnalyticsForTests();
  });

  it("stays disabled without POSTHOG_AGENT_KEY", async () => {
    initAgentAnalytics({ apiKey: undefined, enabled: true });

    await trackAgentEvent("agent_runtime_started", "agent-runtime", {
      mode: "webhook",
    });

    expect(PostHog).not.toHaveBeenCalled();
    expect(mockPostHog.capture).not.toHaveBeenCalled();
  });

  it("constructs PostHog with the agent key and US ingest host", () => {
    initAgentAnalytics({ apiKey: "phc_agent_test", enabled: true });

    expect(PostHog).toHaveBeenCalledWith("phc_agent_test", {
      host: "https://us.i.posthog.com",
    });
  });

  it("captures a fatal exception with deployment tags and no raw error message", () => {
    initAgentAnalytics({
      apiKey: "phc_agent_test",
      enabled: true,
      environment: "production",
      release: "fly-test-release",
    });

    captureAgentException(new Error("private message body"), {
      source: "process.uncaughtException",
      surface: "runtime",
      fatal: true,
    });

    expect(mockPostHog.captureException).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: "process.uncaughtException" }),
      "green-goods-agent-runtime",
      expect.objectContaining({
        environment: "production",
        app_surface: "agent",
        release: "fly-test-release",
        agent_error_fatal: true,
      })
    );
    expect(mockPostHog.captureException.mock.calls[0]?.[0].stack).not.toContain(
      "private message body"
    );
  });

  it("hashes platform ids into stable non-raw distinct ids", () => {
    const hashed = hashAgentDistinctId("telegram", "123456789");

    expect(hashed).toBe(hashAgentDistinctId("telegram", "123456789"));
    expect(hashed).not.toContain("123456789");
    expect(hashed).toMatch(/^agent_user_[a-f0-9]{64}$/);
  });

  it("keeps message analytics properties privacy-safe", () => {
    const message: InboundMessage = {
      id: "telegram-message-raw-id",
      platform: "telegram",
      chat: { id: "-1002847752257", type: "supergroup", threadId: "311" },
      sender: { platformId: "123456789", displayName: "Afo" },
      content: { type: "text", text: "private message body" },
      locale: "en",
      timestamp: Date.now(),
    };

    const properties = getMessageAnalyticsProperties(message);
    const serialized = JSON.stringify(properties);

    expect(properties).toMatchObject({
      platform: "telegram",
      chat_type: "supergroup",
      content_type: "text",
      has_thread: true,
      locale: "en",
    });
    expect(serialized).not.toContain("123456789");
    expect(serialized).not.toContain("Afo");
    expect(serialized).not.toContain("private message body");
    expect(serialized).not.toContain("-1002847752257");
    expect(serialized).not.toContain("telegram-message-raw-id");
  });

  it("uses one aggregate identity for privacy-safe join-request lifecycle events", async () => {
    initAgentAnalytics({ apiKey: "phc_agent_test", enabled: true });

    await trackGardenJoinRequestEvent("join_request_created", {
      kind: "garden_membership",
      requested_via: "garden_detail",
      is_counterfactual: true,
      retry: false,
    });

    expect(mockPostHog.capture).toHaveBeenCalledWith({
      distinctId: "green-goods-agent-runtime",
      event: "join_request_created",
      properties: {
        kind: "garden_membership",
        requested_via: "garden_detail",
        is_counterfactual: true,
        retry: false,
        environment: "unknown",
        app_surface: "agent",
        release: "unknown",
      },
    });
  });

  it("names the garden for PostHog's test filter and never the account", async () => {
    const account = "0x00000000000000000000000000000000000000aa";
    const garden = "0x00000000000000000000000000000000000000CC";
    initAgentAnalytics({
      apiKey: "phc_agent_test",
      enabled: true,
      environment: "production",
      release: "fly-v42",
    });

    await trackGardenJoinRequestEvent(
      "join_request_created",
      { kind: "garden_membership" },
      { account, garden }
    );
    await trackGardenJoinRequestEvent("join_request_created", { kind: "garden_membership" });

    const sent = mockPostHog.capture.mock.calls.map(
      ([input]) => (input as { properties: Record<string, unknown> }).properties
    );
    expect(sent[0]).toMatchObject({
      environment: "production",
      app_surface: "agent",
      release: "fly-v42",
      garden_address: garden.toLowerCase(),
    });
    expect(sent[1]).not.toHaveProperty("garden_address");
    expect(JSON.stringify(sent)).not.toContain(account.slice(2));
    for (const properties of sent) {
      expect(properties).not.toHaveProperty("is_test_account");
      expect(properties).not.toHaveProperty("is_test_garden");
    }
  });

  it("swallows capture failures", async () => {
    initAgentAnalytics({ apiKey: "phc_agent_test", enabled: true });
    mockPostHog.capture.mockRejectedValueOnce(new Error("network failed"));

    await expect(
      trackAgentEvent("agent_runtime_started", "agent-runtime", { mode: "webhook" })
    ).resolves.toBeUndefined();
  });

  it("flushes PostHog on shutdown", async () => {
    initAgentAnalytics({ apiKey: "phc_agent_test", enabled: true });

    await shutdownAgentAnalytics();

    expect(mockPostHog.shutdown).toHaveBeenCalledTimes(1);
  });
});
