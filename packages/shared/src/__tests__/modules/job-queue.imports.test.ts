/**
 * @vitest-environment happy-dom
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const composition = vi.hoisted(() => ({
  dependencies: { lifecycle: "browser" },
  handle: { processJob: vi.fn() },
  createDependencies: vi.fn(),
  createQueue: vi.fn(),
}));

vi.mock("../../modules/job-queue/default-dependencies", () => ({
  createDefaultJobQueueDependencies: composition.createDependencies,
}));
vi.mock("../../modules/job-queue/queue", () => ({
  createJobQueue: composition.createQueue,
}));

import { createBrowserJobQueueLifecycle } from "../../modules/job-queue/lifecycle";

describe("job queue import lifecycle", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    composition.createDependencies.mockReturnValue(composition.dependencies);
    composition.createQueue.mockReturnValue(composition.handle);
  });

  it.each([
    "event-bus",
    "media-resource-manager",
  ])("does not attach page-leave listeners when importing %s", async (moduleName) => {
    const addEventListener = vi.spyOn(window, "addEventListener");

    if (moduleName === "event-bus") {
      await import("../../modules/job-queue/event-bus");
    } else {
      await import("../../modules/job-queue/media-resource-manager");
    }

    expect(
      addEventListener.mock.calls.filter(([type]) => type === "beforeunload" || type === "pagehide")
    ).toEqual([]);
    addEventListener.mockRestore();
  });

  it("composes the default singleton from the default dependency boundary", async () => {
    const { jobQueue } = await import("../../modules/job-queue/default-instance");

    expect(composition.createDependencies).toHaveBeenCalledOnce();
    expect(composition.createQueue).toHaveBeenCalledWith(composition.dependencies);
    expect(jobQueue).toBe(composition.handle);
  });

  const leavePage = (persisted: boolean) =>
    window.dispatchEvent(Object.assign(new Event("pagehide"), { persisted }));

  it("cleans up once the page is gone, through one listener", () => {
    const cleanup = vi.fn();
    const lifecycle = createBrowserJobQueueLifecycle();

    const detach = lifecycle.attach(cleanup);
    expect(lifecycle.attach(cleanup)).toBe(detach);
    leavePage(false);
    expect(cleanup).toHaveBeenCalledOnce();

    detach();
    leavePage(false);
    expect(cleanup).toHaveBeenCalledOnce();
  });

  // The cleanup drops every queue listener. On a page that goes on, a promise queued next
  // would never show in its list (PRD-1478).
  it.each([
    [
      "the member chose to stay on, at the browser's leave prompt",
      () => window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
    ],
    ["the browser keeps to come back to", () => leavePage(true)],
  ])("keeps the queue's listeners on a page %s", (_page, leave) => {
    const cleanup = vi.fn();
    const detach = createBrowserJobQueueLifecycle().attach(cleanup);
    try {
      leave();
      expect(cleanup).not.toHaveBeenCalled();
    } finally {
      detach();
    }
  });
});
