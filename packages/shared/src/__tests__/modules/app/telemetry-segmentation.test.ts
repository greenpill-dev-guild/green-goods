import { afterEach, describe, expect, it, vi } from "vitest";

import { enrichEventProperties } from "../../../modules/app/posthog";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("telemetry segmentation on App and Hub events", () => {
  it.each(["app", "admin"] as const)("%s events say where they came from", (surface) => {
    vi.stubEnv("VITE_APP_SURFACE", surface);
    vi.stubEnv("VITE_TELEMETRY_ENVIRONMENT", "production");
    vi.stubEnv("VITE_TELEMETRY_RELEASE", `green-goods-${surface}@3ee6594ef3e5`);

    const event = enrichEventProperties("work_submission_started", {
      gardenAddress: "0x00000000000000000000000000000000000000cc",
    });

    expect(event).toMatchObject({
      environment: "production",
      app_surface: surface,
      release: `green-goods-${surface}@3ee6594ef3e5`,
      gardenAddress: "0x00000000000000000000000000000000000000cc",
    });
    // Test traffic is filtered in PostHog's own test account filter, by garden and environment.
    expect(event).not.toHaveProperty("is_test_account");
    expect(event).not.toHaveProperty("is_test_garden");
  });

  it("reads unknown surface, environment and release outside an App or Hub build", () => {
    expect(enrichEventProperties("page_view")).toMatchObject({
      environment: "unknown",
      app_surface: "unknown",
      release: "unknown",
    });
  });
});
