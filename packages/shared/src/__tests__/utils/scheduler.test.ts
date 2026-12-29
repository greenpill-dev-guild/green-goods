import { describe, expect, it } from "vitest";
import { scheduleTask, yieldToMain } from "../../utils/scheduler";

describe("Scheduler Utilities", () => {
  describe("scheduleTask", () => {
    it("executes synchronous callback", async () => {
      const result = await scheduleTask(() => 42);
      expect(result).toBe(42);
    });

    it("executes async callback", async () => {
      const result = await scheduleTask(async () => {
        return "async result";
      });
      expect(result).toBe("async result");
    });

    it("handles callback that throws", async () => {
      await expect(
        scheduleTask(() => {
          throw new Error("Task failed");
        })
      ).rejects.toThrow("Task failed");
    });

    it("respects abort signal", async () => {
      const controller = new AbortController();
      controller.abort();

      await expect(scheduleTask(() => "result", { signal: controller.signal })).rejects.toThrow(
        "Aborted"
      );
    });

    it("executes with different priorities", async () => {
      const results: string[] = [];

      await Promise.all([
        scheduleTask(
          () => {
            results.push("background");
          },
          { priority: "background" }
        ),
        scheduleTask(
          () => {
            results.push("user-visible");
          },
          { priority: "user-visible" }
        ),
        scheduleTask(
          () => {
            results.push("user-blocking");
          },
          { priority: "user-blocking" }
        ),
      ]);

      // All tasks should complete (order may vary based on implementation)
      expect(results).toHaveLength(3);
      expect(results).toContain("background");
      expect(results).toContain("user-visible");
      expect(results).toContain("user-blocking");
    });
  });

  describe("yieldToMain", () => {
    it("yields control and returns", async () => {
      const start = Date.now();
      await yieldToMain();
      const end = Date.now();
      // Should complete quickly (within 100ms even with setTimeout fallback)
      expect(end - start).toBeLessThan(100);
    });

    it("allows other tasks to run", async () => {
      let otherTaskRan = false;

      setTimeout(() => {
        otherTaskRan = true;
      }, 0);

      await yieldToMain();

      // The other task should have run
      expect(otherTaskRan).toBe(true);
    });
  });
});
