/**
 * @vitest-environment node
 *
 * The processor keeps a job's execution claim alive for the whole send. A
 * wallet or passkey prompt can stay open past the claim's lifetime, and a
 * lapsed claim would let another tab discard or resend a job whose transaction
 * may still go out.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  acquire: vi.fn(),
  hold: vi.fn(),
  isClaimed: vi.fn(),
  order: [] as string[],
}));

vi.mock("../../modules/work/work-confirmation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../modules/work/work-confirmation")>()),
  acquireWorkJobs: (...args: unknown[]) => mocks.acquire(...args),
}));

vi.mock("../../modules/job-queue/work-claims", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../modules/job-queue/work-claims")>()),
  holdWorkClaims: (...args: unknown[]) => mocks.hold(...args),
  isWorkJobClaimed: (...args: unknown[]) => mocks.isClaimed(...args),
}));

import { createJobQueue } from "../../modules/job-queue/queue";
import type { Job } from "../../types/job-queue";
import {
  createInMemoryJobQueueStore,
  createJobQueueDependencies,
} from "../test-utils/job-queue-fakes";
import { queuedTakeUpChain } from "../test-utils/queued-jobs";

function claim() {
  return {
    token: "claim-token",
    assertOwned: vi.fn(async () => undefined),
    release: vi.fn(async () => {
      mocks.order.push("release");
    }),
  };
}

describe("processJob and its execution claim", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.order = [];
    mocks.isClaimed.mockResolvedValue(false);
    mocks.hold.mockImplementation(() => () => {
      mocks.order.push("stop holding");
    });
  });

  it("holds the claim for the whole send and stops holding before it lets go", async () => {
    const held = claim();
    mocks.acquire.mockResolvedValue(held);
    const queue = createJobQueue(createJobQueueDependencies());

    await queue.processJob("missing-job", { transactionSender: null });

    expect(mocks.acquire).toHaveBeenCalledWith(["missing-job"]);
    expect(mocks.hold).toHaveBeenCalledWith([held]);
    expect(mocks.order).toEqual(["stop holding", "release"]);
  });

  it("holds nothing when another send already has the claim", async () => {
    mocks.acquire.mockResolvedValue(null);
    const queue = createJobQueue(createJobQueueDependencies());

    await expect(queue.processJob("busy-job", { transactionSender: null })).resolves.toMatchObject({
      success: false,
      skipped: true,
      error: "already-processing",
    });
    expect(mocks.hold).not.toHaveBeenCalled();
  });

  // PRD-1495: a tap that sends nothing says why, even when another send holds the job.
  it("records why a tap sent nothing when another send holds the job, and keeps a background pass quiet", async () => {
    mocks.acquire.mockResolvedValue(null);
    const busy = {
      id: "busy-job",
      kind: "work",
      payload: {},
      userAddress: "0x1111111111111111111111111111111111111111",
      chainId: 11155111,
      createdAt: 1,
      attempts: 0,
      synced: false,
    } as Job;
    const deps = createJobQueueDependencies({ store: createInMemoryJobQueueStore([busy]) });
    const queue = createJobQueue(deps);

    await queue.processJob("busy-job", { transactionSender: null });
    expect(deps.analytics.jobSkipped).not.toHaveBeenCalled();

    await queue.processJob("busy-job", { transactionSender: null, explicit: true });
    expect(deps.analytics.jobSkipped).toHaveBeenCalledExactlyOnceWith(
      "work",
      "already-processing",
      {
        explicit: true,
        started: false,
      }
    );
  });

  it("still answers that another send holds the job when that tap cannot be recorded", async () => {
    mocks.isClaimed.mockResolvedValue(true);
    const store = createInMemoryJobQueueStore();
    store.getJob = vi.fn().mockRejectedValue(new Error("read failed"));
    const deps = createJobQueueDependencies({ store });
    const queue = createJobQueue(deps);

    await expect(
      queue.processJob("busy-job", { transactionSender: null, explicit: true })
    ).resolves.toEqual({ success: false, skipped: true, error: "already-processing" });
    expect(deps.analytics.jobSkipped).not.toHaveBeenCalled();
    expect(deps.logger.warn).toHaveBeenCalledOnce();
    expect(mocks.acquire).not.toHaveBeenCalled();
  });

  it("leaves a free lease available when it could not plan the job", async () => {
    const { claim: queued } = queuedTakeUpChain();
    const store = createInMemoryJobQueueStore([queued]);
    const failure = new Error("read failed");
    vi.spyOn(store, "getJob").mockRejectedValueOnce(failure);
    const deps = createJobQueueDependencies({ store });
    const queue = createJobQueue(deps);

    await expect(
      queue.processJob(queued.id, { transactionSender: {} as never, explicit: true })
    ).rejects.toBe(failure);
    expect(mocks.isClaimed).toHaveBeenCalledWith(queued.id);
    expect(mocks.acquire).not.toHaveBeenCalled();
    expect(deps.executors.execute).not.toHaveBeenCalled();
  });
});
