/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PreparationResult } from "../../../modules/work/prepare-queued-work";
import type {
  UploadPreparation,
  UploadPreparationPorts,
} from "../../../modules/work/upload-preparation";
import type { Job } from "../../../types/job-queue";
import { QUEUED_JOB_USER, queuedWorkJob } from "../../test-utils/queued-jobs";

type UploadPreparationModule = typeof import("../../../modules/work/upload-preparation");

// The module keeps one snapshot for the page, including the Data Saver override that lasts the
// session once someone asks, and the active preparation and open holds beside it. Each test loads a
// fresh copy, so none inherits what an earlier one set.
let createUploadPreparation: UploadPreparationModule["createUploadPreparation"];
let setActiveUploadPreparation: UploadPreparationModule["setActiveUploadPreparation"];
let suspendUploadPreparation: UploadPreparationModule["suspendUploadPreparation"];
let uploadPreparationStore: UploadPreparationModule["uploadPreparationStore"];
beforeEach(async () => {
  vi.resetModules();
  ({
    createUploadPreparation,
    setActiveUploadPreparation,
    suspendUploadPreparation,
    uploadPreparationStore,
  } = await import("../../../modules/work/upload-preparation"));
});

const queued = (id: string, meta: Job["meta"] = {}): Job => queuedWorkJob({ id, meta });

function harness(jobs: Job[], overrides: Partial<UploadPreparationPorts> = {}) {
  const store = new Map(jobs.map((job) => [job.id, job]));
  const held = new Set<string>();
  const order: string[] = [];
  let clock = 1_000_000;
  const ports: UploadPreparationPorts = {
    userAddress: QUEUED_JOB_USER,
    chainId: 42161,
    confirmOnline: vi.fn(async () => true),
    isVisible: () => true,
    isDataSaverOn: () => false,
    listJobs: async () => [...store.values()],
    getJob: async (id) => store.get(id),
    acquire: async (ids) =>
      new Map(
        ids
          .filter((id) => !held.has(id))
          .map((id) => {
            held.add(id);
            return [
              id,
              {
                token: id,
                assertOwned: vi.fn(),
                release: vi.fn(async () => {
                  held.delete(id);
                }),
              },
            ] as const;
          })
      ),
    hold: () => () => undefined,
    prepare: vi.fn(async (job: Job): Promise<PreparationResult> => {
      order.push(job.id);
      job.meta = { ...job.meta, preparation: { status: "ready", checkedAt: "now" } };
      return "ready";
    }),
    recover: vi.fn(async () => []),
    now: () => clock,
    record: () => undefined,
    ...overrides,
  };
  return {
    ports,
    held,
    order,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

async function settled(preparation: UploadPreparation) {
  preparation.schedule();
  // Let the pass finish: each step awaits a resolved promise.
  await vi.waitFor(() => expect(uploadPreparationStore.getSnapshot().activeJobId).toBeNull());
  await new Promise((resolve) => setTimeout(resolve, 0));
}

let preparation: UploadPreparation | undefined;
afterEach(() => {
  preparation?.stop();
  setActiveUploadPreparation(undefined);
});

describe("preparing queued items in the background", () => {
  it("leaves a completed or foreign job alone even if it changed after listing", async () => {
    const { ports, order, held } = harness([queued("done"), queued("foreign"), queued("mine")], {
      getJob: async (id) =>
        queuedWorkJob({
          id,
          synced: id === "done",
          userAddress:
            id === "foreign" ? "0x2222222222222222222222222222222222222222" : QUEUED_JOB_USER,
        }),
    });
    preparation = createUploadPreparation(ports);
    await settled(preparation);
    expect(order).toEqual(["mine"]);
    expect(held.size).toBe(0);
  });

  it("prepares queued items one at a time, each under its own claim, after recovering once", async () => {
    const { ports, held, order } = harness([queued("a"), queued("b")]);
    preparation = createUploadPreparation(ports);

    await settled(preparation);
    await settled(preparation);

    expect(order).toEqual(["a", "b"]);
    expect(held.size).toBe(0);
    expect(ports.recover).toHaveBeenCalledOnce();
  });

  it("waits, and says why, while it cannot run", async () => {
    for (const [override, reason] of [
      [{ confirmOnline: async () => false }, "unconfirmed"],
      [{ isVisible: () => false }, "hidden"],
      [{ isDataSaverOn: () => true }, "data-saver"],
    ] as const) {
      const { ports, order } = harness([queued("a")], override);
      preparation = createUploadPreparation(ports);

      await settled(preparation);

      expect(order).toEqual([]);
      expect(uploadPreparationStore.getSnapshot().paused).toBe(reason);
      // The connection is asked last: a hidden or Data Saver page spends no probe on it.
      if (reason !== "unconfirmed") expect(ports.confirmOnline).not.toHaveBeenCalled();
      preparation.stop();
    }
  });

  it("prepares under Data Saver once the person asks, for their session only", async () => {
    const first = harness([queued("a")], { isDataSaverOn: () => true });
    preparation = createUploadPreparation(first.ports);

    await settled(preparation);
    expect(first.order).toEqual([]);
    preparation.prepareNow();
    await vi.waitFor(() => expect(first.order).toEqual(["a"]));

    // Signing out stops that session's preparation; the next person on this page has not asked.
    preparation.stop();
    const next = harness([queued("b")], { isDataSaverOn: () => true, userAddress: "0xnext" });
    preparation = createUploadPreparation(next.ports);
    await settled(preparation);
    expect(next.order).toEqual([]);
    expect(uploadPreparationStore.getSnapshot()).toMatchObject({
      paused: "data-saver",
      dataSaverOverride: false,
    });
  });

  it("holds back while an upload runs, and resumes when it ends", async () => {
    const { ports, order } = harness([queued("a")]);
    preparation = createUploadPreparation(ports);
    const { release, ready } = preparation.suspend();
    await ready;

    await settled(preparation);
    expect(order).toEqual([]);
    expect(uploadPreparationStore.getSnapshot().paused).toBe("uploading");

    release();
    await vi.waitFor(() => expect(order).toEqual(["a"]));
  });

  it.each([
    "confirmOnline",
    "acquire",
    "prepare",
  ] as const)("waits for an in-flight %s before granting a send hold", async (boundary) => {
    const { ports, held } = harness([queued("a")]);
    let enter!: () => void;
    let finish!: () => void;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const pause = async () => {
      enter();
      await gate;
    };
    if (boundary === "confirmOnline") {
      let calls = 0;
      ports.confirmOnline = async () => {
        if (++calls === 2) await pause();
        return true;
      };
    } else if (boundary === "acquire") {
      const acquire = ports.acquire;
      ports.acquire = async (ids) => {
        await pause();
        return acquire(ids);
      };
    } else {
      const prepare = ports.prepare;
      ports.prepare = async (...args) => {
        await pause();
        return prepare(...args);
      };
    }
    preparation = createUploadPreparation(ports);
    setActiveUploadPreparation(preparation);
    preparation.schedule();
    await entered;
    let granted = false;
    const pendingHold = Promise.resolve(suspendUploadPreparation()).then((release) => {
      granted = true;
      return release;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const grantedBeforeDrain = granted;
    finish();
    const release = await pendingHold;
    try {
      expect(grantedBeforeDrain).toBe(false);
      expect(held.size).toBe(0);
    } finally {
      release();
    }
  });

  it("starts held when a hold taken before it existed is still open", async () => {
    const { ports, order } = harness([queued("a")]);
    const release = await suspendUploadPreparation();
    preparation = createUploadPreparation(ports);
    setActiveUploadPreparation(preparation);

    await settled(preparation);
    expect(order).toEqual([]);

    release();
    await vi.waitFor(() => expect(order).toEqual(["a"]));
  });

  it("leaves an item another holder claimed", async () => {
    const { ports, held, order } = harness([queued("a"), queued("b")]);
    held.add("a");
    preparation = createUploadPreparation(ports);

    await settled(preparation);

    expect(order).toEqual(["b"]);
  });

  it("backs off an item whose answer never arrived, and says so until a try answers", async () => {
    const prepare = vi.fn(async (_job: Job): Promise<PreparationResult> => "retry-later");
    const { ports, advance } = harness([queued("a"), queued("b")], { prepare });
    preparation = createUploadPreparation(ports);

    await settled(preparation);
    await settled(preparation);
    expect(prepare).toHaveBeenCalledTimes(2);
    // A work's page reads this to say its preparation failed and will be tried again (PRD-1488).
    expect(uploadPreparationStore.getSnapshot().retryingJobIds).toEqual(new Set(["a", "b"]));

    prepare.mockResolvedValue("ready");
    advance(30_001);
    await settled(preparation);
    expect(prepare).toHaveBeenCalledTimes(4);
    expect(uploadPreparationStore.getSnapshot().retryingJobIds).toEqual(new Set());
  });

  it("tries a backed-off item again at once when the person asks, and forgets a discarded one", async () => {
    const prepare = vi.fn(async (_job: Job): Promise<PreparationResult> => "retry-later");
    const jobs = [queued("a"), queued("b")];
    const { ports } = harness(jobs, {
      prepare,
      listJobs: async () => jobs,
      getJob: async (id) => jobs.find((job) => job.id === id),
    });
    preparation = createUploadPreparation(ports);
    await settled(preparation);
    expect(prepare).toHaveBeenCalledTimes(2);

    preparation.retryNow("a");
    await vi.waitFor(() => expect(prepare).toHaveBeenCalledTimes(3));
    expect(prepare.mock.calls[2]?.[0]).toMatchObject({ id: "a" });

    // A discarded work no longer waits on anything here.
    jobs.splice(1, 1);
    await settled(preparation);
    expect(uploadPreparationStore.getSnapshot().retryingJobIds).toEqual(new Set(["a"]));

    preparation.stop();
    expect(uploadPreparationStore.getSnapshot().retryingJobIds).toEqual(new Set());
  });

  it("records each item's start, answer and retry, with no content of the item", async () => {
    const record = vi.fn();
    const prepare = vi.fn(async (_job: Job): Promise<PreparationResult> => "retry-later");
    const { ports, advance } = harness([queued("a")], { prepare, record });
    preparation = createUploadPreparation(ports);
    await settled(preparation);

    prepare.mockImplementation(async (job: Job): Promise<PreparationResult> => {
      advance(1_700);
      job.meta = {
        ...job.meta,
        preparation: { status: "blocked", reason: "NotGardenMember", checkedAt: "now" },
      };
      return "blocked";
    });
    advance(30_001);
    await settled(preparation);

    // The events say how long each try took and how many there were, so a work that keeps
    // failing reads apart from one that is slow; nothing names the work or the person.
    expect(record.mock.calls.map(([event]) => event)).toEqual([
      { type: "started", kind: "work", attempt: 1 },
      { type: "finished", kind: "work", attempt: 1, result: "retry-later", durationMs: 0 },
      { type: "retry-scheduled", kind: "work", attempt: 1, delayMs: 30_000 },
      { type: "started", kind: "work", attempt: 2 },
      {
        type: "finished",
        kind: "work",
        attempt: 2,
        result: "blocked",
        durationMs: 1_700,
        reason: "NotGardenMember",
      },
    ]);
  });

  it("releases its claim and stops this document's retries after a module fails", async () => {
    const { appCodeRecovery } = await import("../../../modules/app/cache-recovery");
    const jobs = [queued("a"), queued("b")];
    const before = structuredClone(jobs);
    const { ports, held, advance } = harness(jobs, {
      prepare: vi.fn(async (): Promise<PreparationResult> => {
        appCodeRecovery.report(new Error("Failed to fetch dynamically imported module"));
        return "retry-later";
      }),
    });
    preparation = createUploadPreparation(ports);

    await settled(preparation);
    advance(1_000_000);
    await settled(preparation);
    preparation.prepareNow();
    await settled(preparation);

    expect(ports.prepare).toHaveBeenCalledOnce();
    expect(held.size).toBe(0);
    expect(uploadPreparationStore.getSnapshot().paused).toBe("app-code");
    expect(jobs).toEqual(before);
  });

  it("checks a blocked item again once a session, and leaves ready items alone", async () => {
    const blocked = queued("blocked", {
      preparation: { status: "blocked", reason: "NotGardenMember", checkedAt: "earlier" },
    });
    const ready = queued("ready", { preparation: { status: "ready", checkedAt: "earlier" } });
    const { ports, order } = harness([blocked, ready], {
      prepare: vi.fn(async (job: Job): Promise<PreparationResult> => {
        order.push(job.id);
        return "blocked";
      }),
    });
    preparation = createUploadPreparation(ports);

    await settled(preparation);
    await settled(preparation);

    expect(order).toEqual(["blocked"]);
  });

  it("asks the connection again before each item, and stops mid-list once it is no longer confirmed", async () => {
    // Nothing re-probes a steady connection on a timer, so preparation asks.
    // A read that only looked would go stale a minute in and never resume.
    let confirmed = true;
    const { ports, order } = harness([queued("a"), queued("b"), queued("c")], {
      confirmOnline: vi.fn(async () => confirmed),
      prepare: vi.fn(async (job: Job): Promise<PreparationResult> => {
        order.push(job.id);
        job.meta = { ...job.meta, preparation: { status: "ready", checkedAt: "now" } };
        if (job.id === "a") confirmed = false;
        return "ready";
      }),
    });
    preparation = createUploadPreparation(ports);

    await settled(preparation);

    expect(order).toEqual(["a"]);
    expect(uploadPreparationStore.getSnapshot().paused).toBe("unconfirmed");
    // Once for the pass, once before each of the two items it reached.
    expect(ports.confirmOnline).toHaveBeenCalledTimes(3);

    confirmed = true;
    await settled(preparation);
    expect(order).toEqual(["a", "b", "c"]);
    expect(uploadPreparationStore.getSnapshot().paused).toBeNull();
  });

  it("keeps its claim alive while an item is prepared, and lets go of it after", async () => {
    const stopHolding = vi.fn();
    const hold = vi.fn((_claims: unknown[]) => stopHolding);
    const { ports, held } = harness([queued("a")], {
      hold,
      prepare: vi.fn(async (): Promise<PreparationResult> => {
        // Renewal is running, and the claim is still held, while the item prepares.
        expect(hold).toHaveBeenCalledOnce();
        expect(stopHolding).not.toHaveBeenCalled();
        expect(held.has("a")).toBe(true);
        return "ready";
      }),
    });
    preparation = createUploadPreparation(ports);

    await settled(preparation);

    expect(ports.prepare).toHaveBeenCalledOnce();
    expect(hold.mock.calls[0][0]).toEqual([expect.objectContaining({ token: "a" })]);
    expect(stopHolding).toHaveBeenCalledOnce();
    expect(held.size).toBe(0);
  });
});
