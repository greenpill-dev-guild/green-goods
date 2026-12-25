import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createShutdownHandler, type CleanupTask } from "../runtime/shutdown";

function createDeps(overrides: Partial<Parameters<typeof createShutdownHandler>[0]> = {}) {
  const deps = {
    bot: { stop: vi.fn() },
    botMode: "webhook" as const,
    cleanupTasks: [] as CleanupTask[],
    exit: vi.fn(),
    logger: {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    },
    server: { close: vi.fn().mockResolvedValue(undefined) },
    ...overrides,
  };

  return deps;
}

describe("shutdown handler", () => {
  it("does not stop an unlaunched Telegram bot in webhook mode", async () => {
    const deps = createDeps();
    const shutdown = createShutdownHandler(deps);

    await shutdown("SIGTERM");

    expect(deps.bot.stop).not.toHaveBeenCalled();
    expect(deps.server.close).toHaveBeenCalledTimes(1);
    expect(deps.exit).toHaveBeenCalledWith(0);
    expect(deps.logger.error).not.toHaveBeenCalled();
  });

  it("stops the Telegram bot in polling mode", async () => {
    const deps = createDeps({ botMode: "polling" });
    const shutdown = createShutdownHandler(deps);

    await shutdown("SIGTERM");

    expect(deps.bot.stop).toHaveBeenCalledWith("SIGTERM");
    expect(deps.exit).toHaveBeenCalledWith(0);
  });

  it("logs shutdown cleanup failures without turning SIGTERM into a crash exit", async () => {
    const failingCleanup = vi.fn().mockRejectedValue(new Error("database busy"));
    const laterCleanup = vi.fn();
    const deps = createDeps({
      cleanupTasks: [failingCleanup, laterCleanup],
    });
    const shutdown = createShutdownHandler(deps);

    await shutdown("SIGTERM");

    expect(deps.logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ cleanup: "cleanupTasks[0]", signal: "SIGTERM" }),
      "Shutdown cleanup failed"
    );
    expect(failingCleanup).toHaveBeenCalledTimes(1);
    expect(laterCleanup).toHaveBeenCalledTimes(1);
    expect(deps.exit).toHaveBeenCalledWith(0);
  });

  it("preserves non-zero exits for fatal shutdown paths", async () => {
    const cleanupTask = vi.fn();
    const deps = createDeps({
      cleanupTasks: [cleanupTask],
      server: { close: vi.fn().mockRejectedValue(new Error("server close failed")) },
    });
    const shutdown = createShutdownHandler(deps);

    await shutdown("uncaughtException", 1);

    expect(deps.logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ cleanup: "server.close", signal: "uncaughtException" }),
      "Shutdown cleanup failed"
    );
    expect(cleanupTask).toHaveBeenCalledTimes(1);
    expect(deps.exit).toHaveBeenCalledWith(1);
  });

  it("quiesces background work before closing the server or running any cleanup", async () => {
    const order: string[] = [];
    const deps = createDeps({
      quiesce: [
        () => {
          order.push("quiesce reporting");
          throw new Error("timer already cleared");
        },
        () => order.push("quiesce other"),
      ],
      server: {
        close: vi.fn(async () => {
          order.push("server.close");
        }),
      },
      cleanupTasks: [() => void order.push("cleanup")],
    });
    const shutdown = createShutdownHandler(deps);

    await shutdown("SIGTERM");

    // A step that throws is logged and the rest of shutdown still runs.
    expect(order).toEqual(["quiesce reporting", "quiesce other", "server.close", "cleanup"]);
    expect(deps.logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ cleanup: "quiesce[0]", signal: "SIGTERM" }),
      "Shutdown cleanup failed"
    );
    expect(deps.exit).toHaveBeenCalledWith(0);
  });

  it("runs shutdown only once", async () => {
    let resolveClose: (() => void) | undefined;
    const closePromise = new Promise<void>((resolve) => {
      resolveClose = resolve;
    });
    const deps = createDeps({
      server: { close: vi.fn(() => closePromise) },
    });
    const shutdown = createShutdownHandler(deps);

    const firstShutdown = shutdown("SIGTERM");
    await shutdown("SIGINT");
    resolveClose?.();
    await firstShutdown;

    expect(deps.server.close).toHaveBeenCalledTimes(1);
    expect(deps.logger.warn).toHaveBeenCalledWith(
      { signal: "SIGINT" },
      "Shutdown already in progress"
    );
  });

  describe("shutdown deadline", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("abandons a task that never settles after 25 s and runs later steps", async () => {
      let markStarted: (() => void) | undefined;
      const hangingStarted = new Promise<void>((resolve) => {
        markStarted = resolve;
      });
      let rejectHanging: ((error: Error) => void) | undefined;
      const hangingTask = vi.fn(() => {
        markStarted?.();
        return new Promise<void>((_resolve, reject) => {
          rejectHanging = reject;
        });
      });
      const laterSyncTask = vi.fn();
      const secondHangingTask = vi.fn(() => new Promise<void>(() => {}));
      const deps = createDeps({
        cleanupTasks: [hangingTask, laterSyncTask, secondHangingTask],
      });
      const shutdown = createShutdownHandler(deps);

      const pending = shutdown("SIGTERM");
      await hangingStarted;

      await vi.advanceTimersByTimeAsync(24_999);
      expect(hangingTask).toHaveBeenCalledTimes(1);
      expect(laterSyncTask).not.toHaveBeenCalled();
      expect(secondHangingTask).not.toHaveBeenCalled();
      expect(deps.exit).not.toHaveBeenCalled();
      expect(deps.logger.warn).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      await pending;

      expect(deps.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          cleanup: "cleanupTasks[0]",
          deadlineMs: 25_000,
          signal: "SIGTERM",
        }),
        "Shutdown cleanup timed out"
      );
      expect(laterSyncTask).toHaveBeenCalledTimes(1);
      expect(secondHangingTask).toHaveBeenCalledTimes(1);
      expect(deps.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          cleanup: "cleanupTasks[2]",
          deadlineMs: 25_000,
          signal: "SIGTERM",
        }),
        "Shutdown cleanup timed out"
      );
      expect(deps.logger.warn).toHaveBeenCalledTimes(2);
      expect(deps.exit).toHaveBeenCalledWith(0);

      rejectHanging?.(new Error("late failure"));
      await Promise.resolve();
      expect(deps.logger.error).not.toHaveBeenCalled();
    });

    it("awaits a slow task inside the deadline in full", async () => {
      let finished = false;
      let markStarted: (() => void) | undefined;
      const slowStarted = new Promise<void>((resolve) => {
        markStarted = resolve;
      });
      const slowTask = vi.fn(() => {
        markStarted?.();
        return new Promise<void>((resolve) => {
          setTimeout(() => {
            finished = true;
            resolve();
          }, 20_000);
        });
      });
      const afterSlow = vi.fn();
      const deps = createDeps({
        cleanupTasks: [slowTask, afterSlow],
      });
      const shutdown = createShutdownHandler(deps);

      const pending = shutdown("SIGTERM");
      await slowStarted;

      await vi.advanceTimersByTimeAsync(19_999);
      expect(finished).toBe(false);
      expect(afterSlow).not.toHaveBeenCalled();
      expect(deps.exit).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      await pending;

      expect(finished).toBe(true);
      expect(afterSlow).toHaveBeenCalledTimes(1);
      expect(deps.logger.warn).not.toHaveBeenCalled();
      expect(deps.logger.error).not.toHaveBeenCalled();
      expect(deps.exit).toHaveBeenCalledWith(0);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("enforces one shared 25 s deadline across server.close and cleanups", async () => {
      let markSecondStarted: (() => void) | undefined;
      const secondStarted = new Promise<void>((resolve) => {
        markSecondStarted = resolve;
      });
      const closeServer = vi.fn(() => {
        return new Promise<void>((resolve) => {
          setTimeout(resolve, 15_000);
        });
      });
      const slowCleanup = vi.fn(() => {
        markSecondStarted?.();
        return new Promise<void>((resolve) => {
          setTimeout(resolve, 15_000);
        });
      });
      const finalCleanup = vi.fn();
      const deps = createDeps({
        server: { close: closeServer },
        cleanupTasks: [slowCleanup, finalCleanup],
      });
      const shutdown = createShutdownHandler(deps);

      const pending = shutdown("SIGTERM");

      await vi.advanceTimersByTimeAsync(15_000);
      await secondStarted;
      expect(slowCleanup).toHaveBeenCalledTimes(1);
      expect(finalCleanup).not.toHaveBeenCalled();
      expect(deps.logger.warn).not.toHaveBeenCalled();
      expect(deps.exit).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(9_999);
      expect(finalCleanup).not.toHaveBeenCalled();
      expect(deps.logger.warn).not.toHaveBeenCalled();
      expect(deps.exit).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      await pending;

      expect(deps.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          cleanup: "cleanupTasks[0]",
          deadlineMs: 25_000,
          signal: "SIGTERM",
        }),
        "Shutdown cleanup timed out"
      );
      expect(deps.logger.warn).toHaveBeenCalledTimes(1);
      expect(finalCleanup).toHaveBeenCalledTimes(1);
      expect(deps.exit).toHaveBeenCalledWith(0);
    });

    it("keeps the non-zero exit code on the fatal path after a timeout", async () => {
      const cleanupTask = vi.fn();
      const deps = createDeps({
        cleanupTasks: [cleanupTask],
        server: { close: vi.fn(() => new Promise<void>(() => {})) },
      });
      const shutdown = createShutdownHandler(deps);

      const pending = shutdown("uncaughtException", 1);

      await vi.advanceTimersByTimeAsync(25_000);
      await pending;

      expect(deps.logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          cleanup: "server.close",
          deadlineMs: 25_000,
          signal: "uncaughtException",
        }),
        "Shutdown cleanup timed out"
      );
      expect(cleanupTask).toHaveBeenCalledTimes(1);
      expect(deps.exit).toHaveBeenCalledWith(1);
    });
  });
});
