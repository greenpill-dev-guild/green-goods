/** @vitest-environment happy-dom */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("offline React Query configuration", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("preserves offline-first query and mutation defaults", async () => {
    const { queryClient } = await import("../../config/react-query");
    const defaults = queryClient.getDefaultOptions();

    expect(defaults.queries?.networkMode).toBe("offlineFirst");
    expect(defaults.queries?.refetchOnReconnect).toBe("always");
    expect(defaults.mutations?.networkMode).toBe("offlineFirst");
    expect(defaults.mutations?.retry).toBe(false);

    queryClient.clear();
  });

  it("retries a timed-out read once and any other failed read twice", async () => {
    const { queryClient } = await import("../../config/react-query");
    const retry = queryClient.getDefaultOptions().queries?.retry;
    if (typeof retry !== "function") throw new Error("expected a retry rule");
    const timeout = Object.assign(new Error("getGardens timed out after 12000ms"), {
      name: "TimeoutError",
    });
    const failedFetch = new TypeError("Failed to fetch");
    // An EAS read keeps the timeout as the cause of the error it throws.
    const easTimeout = Object.assign(new Error("Failed to fetch works: timed out"), {
      name: "EASFetchError",
      cause: timeout,
    });

    expect([0, 1].map((count) => retry(count, timeout))).toEqual([true, false]);
    expect([0, 1].map((count) => retry(count, easTimeout))).toEqual([true, false]);
    expect([0, 1, 2].map((count) => retry(count, failedFetch))).toEqual([true, true, false]);
    queryClient.clear();
  });

  it("resumes paused mutations when connectivity returns", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    const { queryClient } = await import("../../config/react-query");
    const resumePausedMutations = vi
      .spyOn(queryClient, "resumePausedMutations")
      .mockResolvedValue(undefined);
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    window.dispatchEvent(new Event("online"));

    expect(resumePausedMutations).toHaveBeenCalledOnce();
    queryClient.clear();
  });
});
