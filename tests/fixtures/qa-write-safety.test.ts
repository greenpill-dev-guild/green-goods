import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { previewVerdict, takeWriteSafety, untilIndexed, withRestore } from "./qa-write-safety";

/** A page stand-in on a fake clock: waiting moves the clock, reloading counts. */
function fakePage() {
  let clock = 0;
  const events: string[] = [];
  return {
    events,
    now: () => clock,
    page: {
      reload: async () => {
        events.push("reload");
      },
      waitForTimeout: async (ms: number) => {
        clock += ms;
        events.push(`wait ${ms}`);
      },
    },
  };
}

/** A setting held in memory, with the write calls it saw. */
function setting(start: number) {
  let value = start;
  const calls: string[] = [];
  return {
    calls,
    read: async () => value,
    set: (next: number) => async () => {
      calls.push(`set ${next}`);
      value = next;
    },
    restore: async (original: number) => {
      calls.push(`restore ${original}`);
      value = original;
    },
  };
}

beforeEach(() => {
  takeWriteSafety();
});

describe("untilIndexed", () => {
  it("reloads between looks until the check passes, and records how long it took", async () => {
    const { page, now, events } = fakePage();
    let looks = 0;
    await untilIndexed(
      page,
      async () => {
        looks++;
        if (looks < 3) throw new Error("the row is not listed yet");
      },
      {
        reloadEveryMs: 10_000,
        label: "the taken-up promise",
        now,
        beforeReload: async () => {
          events.push("forget");
        },
      }
    );
    expect(events).toEqual(["wait 10000", "forget", "reload", "wait 10000", "forget", "reload"]);
    expect(takeWriteSafety()?.indexed).toEqual([
      { label: "the taken-up promise", looks: 3, waitedMs: 20_000, outcome: "seen" },
    ]);
  });

  it("fails with what it last saw once the time runs out", async () => {
    const { page, now, events } = fakePage();
    await expect(
      untilIndexed(
        page,
        async () => {
          throw new Error(
            "\u001b[31mexpect(locator).toBeVisible() failed\u001b[39m\nCall log: ..."
          );
        },
        { timeoutMs: 60_000, reloadEveryMs: 20_000, label: "the new season", now }
      )
    ).rejects.toThrow(
      "the new season did not show within 60s (4 looks, reloading every 20s); the last look saw: expect(locator).toBeVisible() failed"
    );
    expect(events.filter((event) => event === "reload")).toHaveLength(3);
    expect(takeWriteSafety()?.indexed[0]).toMatchObject({ looks: 4, outcome: "not seen" });
  });
});

describe("withRestore", () => {
  it("restores the original after passing checks and records all three values", async () => {
    const open = setting(0);
    const changed = await withRestore({
      name: "open joining",
      read: open.read,
      change: open.set(1),
      restore: open.restore,
      verify: async (value) => expect(value).toBe(1),
    });
    expect(changed).toBe(1);
    expect(open.calls).toEqual(["set 1", "restore 0"]);
    expect(takeWriteSafety()?.restores).toEqual([
      { name: "open joining", original: "0", changed: "1", restored: "0", outcome: "restored" },
    ]);
  });

  it("still restores when a check fails, and fails with the check's error", async () => {
    const cap = setting(10);
    const failing = new Error("the steward page shows the old cap");
    await expect(
      withRestore({
        name: "member cap",
        read: cap.read,
        change: cap.set(25),
        restore: cap.restore,
        verify: async () => {
          throw failing;
        },
      })
    ).rejects.toBe(failing);
    expect(cap.calls).toEqual(["set 25", "restore 10"]);
    expect(await cap.read()).toBe(10);
  });

  it("restores a change that threw after it landed, and spends nothing on one that never landed", async () => {
    const landed = setting(0);
    await expect(
      withRestore({
        name: "domains",
        read: landed.read,
        change: async () => {
          await landed.set(3)();
          throw new Error("the receipt timed out");
        },
        restore: landed.restore,
      })
    ).rejects.toThrow("the receipt timed out");
    expect(landed.calls).toEqual(["set 3", "restore 0"]);

    const never = setting(0);
    await expect(
      withRestore({
        name: "domains",
        read: never.read,
        change: async () => {
          throw new Error("the wallet refused");
        },
        restore: never.restore,
      })
    ).rejects.toThrow("the wallet refused");
    expect(never.calls).toEqual([]);
    expect(takeWriteSafety()?.restores.map((r) => r.outcome)).toEqual(["restored", "unchanged"]);
  });

  it("fails when the restore fails or leaves another value, keeping the case's own failure", async () => {
    const stuck = setting(0);
    await expect(
      withRestore({
        name: "open joining",
        read: stuck.read,
        change: stuck.set(1),
        restore: async () => {
          throw new Error("the restore was refused");
        },
        verify: async () => {
          throw new Error("the badge did not change");
        },
      })
    ).rejects.toThrow(
      "the badge did not change; and open joining was changed and its restore failed: the restore was refused"
    );

    const drifting = setting(0);
    await expect(
      withRestore({
        name: "open joining",
        read: drifting.read,
        change: drifting.set(1),
        restore: drifting.set(2),
      })
    ).rejects.toThrow("open joining reads 2 after the restore, not 0");
    expect(takeWriteSafety()?.restores.map((r) => r.outcome)).toEqual([
      "restore failed",
      "not restored",
    ]);
  });
});

describe("previewVerdict", () => {
  let dir: string;
  const receipt = (name: string, fields: Record<string, unknown>) =>
    writeFileSync(join(dir, `${name}.json`), JSON.stringify(fields));

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "qa-preview-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("lets the live case write only when its preview's newest receipt in this job passed", () => {
    receipt("qa-badge-feedback-scout-1", {
      kind: "QA-BADGE-FEEDBACK",
      at: "2026-12-05T10:00:00.000Z",
      job: "job-7",
      environment: "beta",
      verdict: "fail",
      failure: "the canceled claim showed no message",
    });
    receipt("qa-badge-feedback-scout-2", {
      kind: "QA-BADGE-FEEDBACK",
      at: "2026-12-05T11:00:00.000Z",
      job: "job-7",
      environment: "beta",
      verdict: "pass",
    });
    expect(previewVerdict("QA-BADGE-FEEDBACK", dir, { job: "job-7", environment: "beta" })).toEqual(
      {
        preview: "QA-BADGE-FEEDBACK",
        job: "job-7",
        passed: true,
        at: "2026-12-05T11:00:00.000Z",
      }
    );
    expect(takeWriteSafety()?.preview?.passed).toBe(true);
  });

  it("blocks the live case on a failed, missing, other-job or other-environment preview", () => {
    receipt("qa-take-up-scout-1", {
      kind: "QA-TAKE-UP",
      at: "2026-12-05T12:00:00.000Z",
      job: "job-7",
      environment: "beta",
      verdict: "blocked",
      blockedReason: "no open request",
    });
    receipt("qa-take-up-extra-scout-1", {
      kind: "QA-TAKE-UP-EXTRA",
      at: "2026-12-05T13:00:00.000Z",
      job: "job-7",
      verdict: "pass",
    });
    receipt("qa-other-scout-1", { kind: "QA-OTHER", at: "x", job: "job-6", verdict: "pass" });
    receipt("qa-staging-scout-1", {
      kind: "QA-STAGING",
      at: "x",
      job: "job-7",
      environment: "production",
      verdict: "pass",
    });
    expect(previewVerdict("QA-TAKE-UP", dir, { job: "job-7" }).reason).toBe(
      "its read-only preview QA-TAKE-UP ended blocked in job job-7: no open request"
    );
    expect(previewVerdict("QA-OTHER", dir, { job: "job-7" })).toMatchObject({
      passed: false,
      reason: "its read-only preview QA-OTHER has not run in job job-7; run the previews first",
    });
    expect(previewVerdict("QA-STAGING", dir, { job: "job-7", environment: "beta" }).passed).toBe(
      false
    );
    expect(previewVerdict("QA-NONE", join(dir, "missing"), { job: "job-7" }).passed).toBe(false);
    expect(previewVerdict("QA-TAKE-UP", dir, { job: "" }).reason).toMatch(/no job is named/);
  });
});

describe("takeWriteSafety", () => {
  it("hands each case its own record and starts the next one empty", async () => {
    expect(takeWriteSafety()).toBeUndefined();
    const flag = setting(0);
    await withRestore({
      name: "flag",
      read: flag.read,
      change: flag.set(1),
      restore: flag.restore,
    });
    expect(takeWriteSafety()?.restores).toHaveLength(1);
    expect(takeWriteSafety()).toBeUndefined();
  });
});
