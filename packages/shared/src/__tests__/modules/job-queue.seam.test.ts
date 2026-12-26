/**
 * @vitest-environment node
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FlushResult, JobQueueDependencies } from "../../modules/job-queue/ports";
import { CLAIM_TTL_MS } from "../../modules/job-queue/db";
import { claimScope } from "../../modules/job-queue/take-up-hold";
import { takeUpBeforeWork } from "../../modules/commitment-pooling/take-up";
import { createJobQueue } from "../../modules/job-queue/queue";
import type { ContractCall, TransactionSender } from "../../modules/transactions/types";
import type { Job, JobKindMap, QueueEvent, WorkJobPayload } from "../../types/job-queue";
import {
  createFakeJobExecutorRegistry,
  createFakeJobQueueClock,
  createFakeJobQueueConnectivity,
  createInMemoryJobQueueStore,
  createJobQueueDependencies,
} from "../test-utils/job-queue-fakes";
import { queuedTakeUpChain } from "../test-utils/queued-jobs";
import { ActRefusedByChain } from "../../modules/job-queue/queue-policy";
import { acquireWorkJobs, WorkTransactionReverted } from "../../modules/work/work-confirmation";
import { WalletReconnectRequiredError } from "../../utils/errors/unsent-failures";

const USER = "0x1111111111111111111111111111111111111111" as const;

function queuedJob(overrides: Partial<Job> = {}): Job {
  return {
    id: "job-1",
    kind: "work",
    payload: {},
    userAddress: USER,
    chainId: 11155111,
    createdAt: 1,
    attempts: 0,
    synced: false,
    ...overrides,
  } as Job;
}

function setup(overrides: Partial<JobQueueDependencies> = {}) {
  const deps = createJobQueueDependencies(overrides);
  return { deps, queue: createJobQueue(deps) };
}

describe("createJobQueue", () => {
  beforeEach(() => vi.clearAllMocks());

  it("constructs from explicit dependencies and persists a job", async () => {
    const { deps, queue } = setup();
    const id = await queue.addJob("work", {} as JobKindMap["work"], USER);

    expect(id).toBe("job-1");
    expect(await queue.getPendingCount(USER)).toBe(1);
    expect(deps.events.emit).toHaveBeenCalledWith("job:added", expect.anything());
    expect(deps.backgroundSync.request).toHaveBeenCalledOnce();
    expect(deps.analytics.jobCreated).toHaveBeenCalledWith("work", true, 11155111);
  });

  it("requires an address for add and flush", async () => {
    const { queue } = setup();
    await expect(queue.addJob("work", {} as JobKindMap["work"], "")).rejects.toThrow(
      "userAddress is required when adding a job"
    );
    await expect(queue.flush({ transactionSender: null, userAddress: "" })).rejects.toThrow(
      "userAddress is required for flush operation"
    );
  });

  it("can defer its wake until a foreground tap hands the job back", async () => {
    const backgroundSync = { request: vi.fn() };
    const { queue } = setup({ backgroundSync });
    const wakeApp = vi.fn();
    queue.onSyncRequested(wakeApp);

    await queue.addJob("claim", queuedTakeUpChain().claim.payload, USER, {}, { wake: false });
    expect(wakeApp).not.toHaveBeenCalled();
    expect(backgroundSync.request).not.toHaveBeenCalled();
    queue.requestSync();
    expect(wakeApp).toHaveBeenCalledOnce();
    expect(backgroundSync.request).toHaveBeenCalledOnce();
  });

  it("leaves the take-up for the tap while the queue prepares its retry", async () => {
    const store = createInMemoryJobQueueStore();
    const { promise: retryEntered, resolve: retrying } = Promise.withResolvers<void>();
    const { promise: canRetry, resolve: resumeRetry } = Promise.withResolvers<void>();
    const amendJob = store.amendJob;
    vi.spyOn(store, "amendJob").mockImplementationOnce(async (...args) => {
      retrying();
      await canRetry;
      await amendJob(...args);
    });
    const execute = vi.fn().mockRejectedValue(new Error("User rejected the request."));
    const { queue } = setup({
      store,
      executors: { execute },
      executionClaims: {
        acquire: (jobId, scope) => acquireWorkJobs(scope ? [scope, jobId] : [jobId]),
      },
    });
    const { claim } = queuedTakeUpChain();
    const sender = { authMode: "passkey" } as TransactionSender;
    const input = { payload: claim.payload, owner: USER, chainId: 11155111, sender };
    const tap = takeUpBeforeWork(input, queue);
    const tapEnd = expect(tap).rejects.toMatchObject({ declined: true });
    await retryEntered;
    const background = await queue.flush({ userAddress: USER, transactionSender: sender });
    try {
      await expect(takeUpBeforeWork(input, queue)).rejects.toMatchObject({ declined: false });
      const [saved] = await queue.getJobs(USER);
      await expect(queue.discardJob(saved!.id)).resolves.toBe(false);
      await expect(
        queue.processJob(saved!.id, { transactionSender: sender, explicit: true })
      ).resolves.toMatchObject({ skipped: true, error: "already-processing" });
      expect(background).toMatchObject({ processed: 0, failed: 0 });
      expect(execute).not.toHaveBeenCalled();
    } finally {
      resumeRetry();
      await tapEnd;
    }
    expect(execute).toHaveBeenCalledOnce();
    expect(await queue.getPendingCount(USER)).toBe(0);
    await queue.cleanup();
  });

  it("requests one fresh flush after a held take-up has had time to expire", async () => {
    const { claim } = queuedTakeUpChain();
    const { queue } = setup({ store: createInMemoryJobQueueStore([claim]) });
    const sender = { authMode: "passkey" } as TransactionSender;
    const context = { transactionSender: sender, userAddress: claim.userAddress };
    const wake = vi.fn();
    queue.onSyncRequested(wake);
    // Fake just the wake timer. IndexedDB still needs its real I/O callbacks.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let hold = await acquireWorkJobs([claimScope(claim.userAddress, claim.payload)]);
    try {
      expect(hold).not.toBeNull();
      await expect(queue.flush(context)).resolves.toMatchObject({ skipped: 1 });
      await expect(queue.flush(context)).resolves.toMatchObject({ skipped: 1 });
      await hold?.release();
      hold = null;
      await vi.advanceTimersByTimeAsync(CLAIM_TTL_MS);
      expect(wake).toHaveBeenCalledOnce();
      await expect(queue.flush(context)).resolves.toMatchObject({ processed: 1 });
    } finally {
      await hold?.release();
      await queue.cleanup();
      vi.useRealTimers();
    }
  });

  it("caches quota reads and tolerates background-sync registration failure", async () => {
    const backgroundSync = {
      request: vi.fn(() => {
        throw new Error("unsupported");
      }),
    };
    const { deps, queue } = setup({ backgroundSync });
    await queue.addJob("work", {} as JobKindMap["work"], USER);
    await queue.addJob("approval", {} as JobKindMap["approval"], USER);

    expect(deps.quota.get).toHaveBeenCalledOnce();
    expect(deps.logger.debug).toHaveBeenCalledWith(
      "[JobQueue] Failed to register background sync",
      expect.anything()
    );
  });

  it("deduplicates equal commitment identities and rejects conflicts", async () => {
    const claim = {
      commitmentId: 1n,
      kind: 0,
      gardenContext: "0x2222222222222222222222222222222222222222",
      gardenAddress: "0x2222222222222222222222222222222222222222",
    } as JobKindMap["claim"];
    const { queue } = setup();
    const first = await queue.addJob("claim", claim, USER);

    await expect(queue.addJob("claim", { ...claim }, USER)).resolves.toBe(first);
    await expect(
      queue.addJob(
        "claim",
        { ...claim, gardenAddress: "0x3333333333333333333333333333333333333333" },
        USER
      )
    ).rejects.toThrow("offline_job_identity_conflict");
  });

  it("joins a repeated act whose first send is already on record", async () => {
    // The record is the queue's, not the act's: a second tap on the same
    // take-up is the same job, not a conflicting one.
    const claim = {
      commitmentId: 1n,
      kind: 1,
      gardenContext: "0x2222222222222222222222222222222222222222",
      gardenAddress: "0x2222222222222222222222222222222222222222",
    } as JobKindMap["claim"];
    const { deps, queue } = setup();
    const first = await queue.addJob("claim", claim, USER);
    const stored = await deps.store.getJob(first);
    await deps.store.updateJob({
      ...stored!,
      payload: {
        ...(stored!.payload as object),
        sendCheckpoint: { broadcastPending: false, transactionHash: `0x${"44".repeat(32)}` },
      },
    });

    await expect(queue.addJob("claim", { ...claim }, USER)).resolves.toBe(first);
  });

  it("emits an empty sync result", async () => {
    const { deps, queue } = setup();
    await expect(queue.flush({ transactionSender: null, userAddress: USER })).resolves.toEqual({
      processed: 0,
      failed: 0,
      skipped: 0,
    });
    expect(deps.events.emit).toHaveBeenCalledWith("queue:sync-completed", {
      result: { processed: 0, failed: 0, skipped: 0 },
    });
  });

  it("serializes concurrent flushes and yields after three jobs", async () => {
    const store = createInMemoryJobQueueStore([
      queuedJob({ id: "1" }),
      queuedJob({ id: "2" }),
      queuedJob({ id: "3" }),
      queuedJob({ id: "4" }),
    ]);
    let release: (() => void) | undefined;
    let started: (() => void) | undefined;
    const firstStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const executors = {
      execute: vi.fn(
        () =>
          new Promise<{ status: "complete" }>((resolve) => {
            if (executors.execute.mock.calls.length === 1) {
              release = () => resolve({ status: "complete" });
              started?.();
            } else {
              resolve({ status: "complete" });
            }
          })
      ),
    };
    const { deps, queue } = setup({ store, executors });
    const sender = {} as Parameters<typeof queue.flush>[0]["transactionSender"];
    const first = queue.flush({ transactionSender: sender, userAddress: USER });
    const second = queue.flush({ transactionSender: sender, userAddress: USER });
    expect(second).toBe(first);
    await firstStarted;
    release?.();
    await expect(first).resolves.toEqual({ processed: 4, failed: 0, skipped: 0 });
    expect(deps.scheduler.yield).toHaveBeenCalledOnce();
  });

  it("counts scheduler failures without stopping the remaining batch", async () => {
    const store = createInMemoryJobQueueStore([queuedJob({ id: "1" }), queuedJob({ id: "2" })]);
    const scheduler = {
      schedule: vi
        .fn()
        .mockRejectedValueOnce(new Error("scheduler failed"))
        .mockImplementation((task: () => Promise<unknown>) => task()),
      yield: vi.fn().mockResolvedValue(undefined),
    } as JobQueueDependencies["scheduler"];
    const { deps, queue } = setup({ store, scheduler });
    const result = await queue.flush({ transactionSender: {} as never, userAddress: USER });
    expect(result).toEqual({ processed: 1, failed: 1, skipped: 0 });
    expect(deps.events.emit).toHaveBeenCalledWith(
      "job:failed",
      expect.objectContaining({ jobId: "1", error: "scheduler failed" })
    );
  });

  it("exposes readers, subscriptions, recovery, and cleanup through the handle", async () => {
    const failed = queuedJob({ id: "failed", attempts: 5, lastError: "failed" });
    const store = createInMemoryJobQueueStore([failed]);
    let unloadCleanup: (() => void) | undefined;
    const detach = vi.fn();
    const lifecycle = {
      attach: vi.fn((cleanup: () => void) => {
        unloadCleanup = cleanup;
        return detach;
      }),
    };
    const { deps, queue } = setup({ store, lifecycle });
    const received: QueueEvent[] = [];
    const unsubscribe = queue.subscribe((event) => received.push(event));
    let syncResult: FlushResult | undefined;
    const offSync = queue.onSyncCompleted((result) => {
      syncResult = result;
    });
    let backgroundRequests = 0;
    const offBackground = queue.onBackgroundSyncRequested(() => {
      backgroundRequests += 1;
    });

    await queue.retryJob("failed");
    expect((await store.getJob("failed"))?.attempts).toBe(0);
    expect(received.at(-1)?.type).toBe("job_added");
    expect(await queue.discardJob("failed")).toBe(true);
    expect(await queue.discardJob("missing")).toBe(false);
    deps.events.emit("queue:sync-completed", { result: { processed: 1, failed: 0, skipped: 0 } });
    deps.events.emit("background:sync-requested", { source: "service-worker", timestamp: 1 });
    expect(syncResult?.processed).toBe(1);
    expect(backgroundRequests).toBe(1);
    expect(await queue.getStats(USER)).toEqual({ total: 0, pending: 0, failed: 0, synced: 0 });
    expect(await queue.getJobsWithImages(USER)).toEqual([]);
    expect(await queue.hasPendingJobs(USER)).toBe(false);

    unsubscribe();
    offSync();
    offBackground();
    unloadCleanup?.();
    await queue.cleanup();
    expect(detach).toHaveBeenCalledOnce();
    expect(store.cleanup).toHaveBeenCalledOnce();
  });

  it("terminates a deferred link when its source Work is discarded", async () => {
    const source = queuedJob({ id: "source-work", kind: "work" });
    const dependent = queuedJob({
      id: "dependent-link",
      kind: "workLink",
      payload: {
        clientOperationId: "operation",
        commitmentId: 1n,
        clientWorkId: "client-work-1",
        sourceWorkJobId: "source-work",
        requirementIndex: 0,
        operationKey: `0x${"11".repeat(32)}`,
        gardenAddress: "0x2222222222222222222222222222222222222222",
      },
    });
    const store = createInMemoryJobQueueStore([source, dependent]);
    const { queue } = setup({ store });

    await expect(queue.discardJob("source-work")).resolves.toBe(true);
    expect(await store.getJob("source-work")).toBeUndefined();
    expect(await store.getJob("dependent-link")).toMatchObject({
      attempts: 5,
      lastError: "identity_conflict:source-work-terminal",
    });
  });

  describe("Add and Send's send, queued behind its proof", () => {
    const proof = () =>
      queuedJob({ id: "proof", kind: "evidence", payload: { commitmentId: 1n } as never });
    const sendAfterProof = () =>
      queuedJob({
        id: "send",
        kind: "confirmation",
        payload: { action: "submit", commitmentId: 1n, afterEvidenceJobId: "proof" } as never,
      });

    it("goes after its proof in one pass, and is left untried while the proof has not landed", async () => {
      // The store keeps no order: the send comes back first.
      const store = createInMemoryJobQueueStore([sendAfterProof(), proof()]);
      const clock = createFakeJobQueueClock();
      let proofLands = false;
      const executors = {
        execute: vi.fn(async (jobId: string) =>
          jobId === "proof" && !proofLands
            ? ({ status: "waiting", reason: "evidence-not-published" } as const)
            : ({ status: "complete", txHash: "0x1" } as const)
        ),
      };
      const { queue } = setup({ store, clock, executors });
      const context = { transactionSender: {} as never, userAddress: USER };

      await expect(queue.flush(context)).resolves.toEqual({ processed: 0, failed: 0, skipped: 2 });
      expect(executors.execute.mock.calls.map(([jobId]) => jobId)).toEqual(["proof"]);
      // Untried, so nothing holds it back once its proof goes.
      expect((await store.getJob("send"))?.meta?.waitingForDependency).toBeUndefined();

      proofLands = true;
      executors.execute.mockClear();
      clock.advance(60_000);
      await expect(queue.flush(context)).resolves.toEqual({ processed: 2, failed: 0, skipped: 0 });
      expect(executors.execute.mock.calls.map(([jobId]) => jobId)).toEqual(["proof", "send"]);
    });

    it("goes in one request with its proof where the sender takes both, and a decline keeps both", async () => {
      const store = createInMemoryJobQueueStore([sendAfterProof(), proof()]);
      const clock = createFakeJobQueueClock();
      const requests: string[][] = [];
      let declines = true;
      const sender = {
        authMode: "passkey",
        supportsBatching: false,
        supportsSponsorship: true,
        sendContractCall: vi.fn(),
        sendAtomicBatch: vi.fn(async (calls: ContractCall[]) => {
          requests.push(calls.map((call) => call.functionName));
          if (declines)
            throw Object.assign(new Error("The operation was not allowed."), {
              name: "NotAllowedError",
            });
          return { hash: "0x1", sponsored: true };
        }),
      } as unknown as TransactionSender;
      // Each job hands its one call to the sender it was given, as the executors do.
      const executors = {
        execute: vi.fn(
          async (jobId: string, _job: Job, _chainId: number, given: TransactionSender) => {
            const { hash } = await given.sendContractCall({
              address: "0x3333333333333333333333333333333333333333",
              abi: [],
              functionName: jobId === "proof" ? "attachEvidence" : "submitForConfirmation",
              args: [],
            });
            return { status: "complete", txHash: hash } as const;
          }
        ),
      };
      const { queue } = setup({ store, clock, executors });
      const sendsWith = vi.fn(async () => ({ maxCalls: 2 }) as never);
      const context = { transactionSender: sender, userAddress: USER, sendsWith };

      await expect(queue.flush(context)).resolves.toEqual({ processed: 0, failed: 2, skipped: 0 });
      expect(sendsWith).toHaveBeenCalledWith(
        expect.objectContaining({ id: "proof" }),
        expect.objectContaining({ id: "send" })
      );
      // The proof goes first, though the store gave the send back first.
      expect(requests).toEqual([["attachEvidence", "submitForConfirmation"]]);
      // Neither landed, and the proof is still on the device.
      expect((await store.getJob("proof"))?.synced).toBe(false);
      expect((await store.getJob("send"))?.synced).toBe(false);

      declines = false;
      clock.advance(60_000);
      await expect(queue.flush(context)).resolves.toEqual({ processed: 2, failed: 0, skipped: 0 });
      expect(requests).toEqual(Array(2).fill(["attachEvidence", "submitForConfirmation"]));
      expect(sender.sendContractCall).not.toHaveBeenCalled();
    });

    it("goes after its proof, one signature each, when the pairing check fails, and says why", async () => {
      const store = createInMemoryJobQueueStore([proof(), sendAfterProof()]);
      const executors = {
        execute: vi.fn(async (_jobId: string) => ({ status: "complete", txHash: "0x1" }) as const),
      };
      const { deps, queue } = setup({ store, executors });
      const failure = new Error("capability read failed");
      const sendsWith = vi.fn(async () => {
        throw failure;
      });

      await expect(
        queue.flush({ transactionSender: {} as never, userAddress: USER, sendsWith })
      ).resolves.toEqual({ processed: 2, failed: 0, skipped: 0 });
      expect(executors.execute.mock.calls.map(([jobId]) => jobId)).toEqual(["proof", "send"]);
      expect(deps.logger.warn).toHaveBeenCalledWith(
        expect.stringContaining("one by one"),
        expect.objectContaining({ jobId: "proof", followerJobId: "send", error: failure })
      );
    });

    it("leaves its proof untried when the send can't go this pass, so neither goes alone", async () => {
      const clock = createFakeJobQueueClock();
      // The send failed a try a moment ago and is still backing off; its proof isn't.
      const backingOff = { ...sendAfterProof(), attempts: 1, lastAttemptAt: clock.now() };
      const store = createInMemoryJobQueueStore([proof(), backingOff]);
      const sender = {
        authMode: "passkey",
        supportsBatching: false,
        supportsSponsorship: true,
        sendContractCall: vi.fn(),
        sendAtomicBatch: vi.fn(async () => ({ hash: "0x1", sponsored: true })),
      } as unknown as TransactionSender;
      const executors = {
        execute: vi.fn(
          async (_jobId: string, _job: Job, _chainId: number, given: TransactionSender) => {
            const { hash } = await given.sendContractCall({
              address: "0x3333333333333333333333333333333333333333",
              abi: [],
              functionName: "attachEvidence",
              args: [],
            });
            return { status: "complete", txHash: hash } as const;
          }
        ),
      };
      const { queue } = setup({ store, clock, executors });
      const sendsWith = vi.fn(async () => ({ maxCalls: 2 }) as never);

      await expect(
        queue.flush({ transactionSender: sender, userAddress: USER, sendsWith })
      ).resolves.toEqual({ processed: 0, failed: 0, skipped: 2 });
      expect(sender.sendAtomicBatch).not.toHaveBeenCalled();
      // Never tried: no failure on record, nothing to back off from.
      expect(await store.getJob("proof")).toMatchObject({ attempts: 0, synced: false });
      expect((await store.getJob("proof"))?.lastError).toBeUndefined();
    });

    it("is discarded with its proof, since nothing of it was ever sent", async () => {
      const store = createInMemoryJobQueueStore([proof(), sendAfterProof()]);
      const { deps, queue } = setup({ store });

      await expect(queue.discardJob("proof")).resolves.toBe(true);
      expect(await store.getJob("send")).toBeUndefined();
      expect(deps.events.emit).toHaveBeenCalledWith(
        "job:failed",
        expect.objectContaining({ jobId: "send", error: "discarded" })
      );
    });
  });
});

describe("a work for a promise taken up in the same tap (decision 18)", () => {
  const explicit = { transactionSender: {} as never, explicit: true };

  it("sends the take-up, then the work, then its link, each retried where it failed and none twice", async () => {
    const chain = queuedTakeUpChain();
    // The store keeps no order: the link and the work come back first.
    const store = createInMemoryJobQueueStore([chain.link, chain.work, chain.claim]);
    const failedOnce = new Set<string>();
    const sent: Array<{ jobId: string; payload: unknown }> = [];
    const executors = {
      execute: vi.fn(async (jobId: string, job: Job) => {
        sent.push({ jobId, payload: structuredClone(job.payload) });
        if (failedOnce.has(jobId)) return { status: "complete", txHash: "0x1" } as const;
        failedOnce.add(jobId);
        throw new Error(`${jobId} failed`);
      }),
    };
    const { queue } = setup({ store, executors });

    // Held while the take-up is on this phone: the work is not tried and spends nothing.
    await expect(queue.processJob("work-for-it", explicit)).resolves.toEqual({
      success: false,
      error: "take-up-pending",
      skipped: true,
    });
    await expect(queue.processJob("take-up", explicit)).resolves.toMatchObject({
      success: false,
      error: "take-up failed",
    });
    await expect(queue.processJob("work-for-it", explicit)).resolves.toMatchObject({
      error: "take-up-pending",
    });
    await queue.retryJob("take-up");
    await expect(queue.processJob("take-up", explicit)).resolves.toMatchObject({ success: true });
    // A failed work keeps the take-up, which has landed, and is tried again alone.
    await expect(queue.processJob("work-for-it", explicit)).resolves.toMatchObject({
      success: false,
    });
    await queue.retryJob("work-for-it");
    await expect(queue.processJob("work-for-it", explicit)).resolves.toMatchObject({
      success: true,
    });
    // A failed link is tried again alone.
    await expect(queue.processJob("its-link", explicit)).resolves.toMatchObject({
      success: false,
    });
    await queue.retryJob("its-link");
    await expect(queue.processJob("its-link", explicit)).resolves.toMatchObject({
      success: true,
    });

    expect(sent.map(({ jobId }) => jobId)).toEqual([
      "take-up",
      "take-up",
      "work-for-it",
      "work-for-it",
      "its-link",
      "its-link",
    ]);
    // Nothing reassigned: every act went with the payload it was queued with.
    expect(sent.map(({ payload }) => payload)).toEqual(
      [chain.claim, chain.claim, chain.work, chain.work, chain.link, chain.link].map(
        (job) => job.payload
      )
    );
    expect(await queue.getPendingCount(USER)).toBe(0);
  });

  it("holds the work behind a take-up that gave up, in a background pass and a tap alike", async () => {
    const chain = queuedTakeUpChain();
    const store = createInMemoryJobQueueStore([
      { ...chain.claim, attempts: 5, lastError: "Max retries (5) exceeded" },
      chain.work,
    ]);
    const executors = createFakeJobExecutorRegistry();
    const { queue } = setup({ store, executors });

    await expect(
      queue.flush({ transactionSender: {} as never, userAddress: USER, kinds: ["work"] })
    ).resolves.toEqual({ processed: 0, failed: 0, skipped: 1 });
    await expect(queue.processJob("work-for-it", explicit)).resolves.toMatchObject({
      error: "take-up-pending",
    });
    expect(executors.execute).not.toHaveBeenCalled();
    expect(await store.getJob("work-for-it")).toMatchObject({ attempts: 0 });
  });

  it.each<[string, Partial<Job>]>([
    ["of another promise", { payload: { ...queuedTakeUpChain(8n).claim.payload } }],
    ["by another account", { userAddress: "0x3333333333333333333333333333333333333333" }],
    ["on another chain", { chainId: 11155111 }],
    ["that has landed", { synced: true }],
  ])("sends a work whatever a take-up %s is doing", async (_case, change) => {
    const chain = queuedTakeUpChain();
    const store = createInMemoryJobQueueStore([{ ...chain.claim, ...change } as Job, chain.work]);
    const executors = createFakeJobExecutorRegistry();
    const { queue } = setup({ store, executors });

    await expect(queue.processJob("work-for-it", explicit)).resolves.toMatchObject({
      success: true,
    });
  });

  it("discards a held work with its unsent take-up and link, which the same tap queued for it", async () => {
    const chain = queuedTakeUpChain();
    const store = createInMemoryJobQueueStore([chain.claim, chain.work, chain.link]);
    const { deps, queue } = setup({ store });

    await expect(queue.discardJob("work-for-it")).resolves.toBe(true);
    expect(await store.getJob("take-up")).toBeUndefined();
    expect(deps.events.emit).toHaveBeenCalledWith(
      "job:failed",
      expect.objectContaining({ jobId: "take-up", error: "discarded" })
    );
    // Nothing of what the tap queued is left behind, the link included.
    expect(await store.getJob("its-link")).toBeUndefined();
    expect(await store.getJob("work-for-it")).toBeUndefined();
  });

  it("keeps a take-up a send is holding when its work is discarded", async () => {
    const chain = queuedTakeUpChain();
    const store = createInMemoryJobQueueStore([chain.claim, chain.work]);
    const release = vi.fn().mockResolvedValue(undefined);
    const acquire = vi.fn(async (jobId: string) => (jobId === "take-up" ? null : { release }));
    const { queue } = setup({ store, executionClaims: { acquire } });

    await expect(queue.discardJob("work-for-it")).resolves.toBe(true);
    expect(await store.getJob("take-up")).toBeDefined();
  });

  // PRD-1478: a request the member made left the queue with no record of landing, failing or
  // being thrown away. Every job a discard takes says so, and so does each job taken with it.
  it("records every job a discard throws away, and each one taken with it", async () => {
    const request = queuedJob({
      id: "request",
      kind: "commitment",
      attempts: 1,
      lastError: "TimeoutError",
    });
    const chain = queuedTakeUpChain();
    const store = createInMemoryJobQueueStore([request, chain.claim, chain.work, chain.link]);
    const { deps, queue } = setup({ store });

    await expect(queue.discardJob("request")).resolves.toBe(true);
    expect(deps.analytics.jobDiscarded).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "request", kind: "commitment", attempts: 1 }),
      "discarded"
    );

    await expect(queue.discardJob("take-up")).resolves.toBe(true);
    expect(deps.analytics.jobDiscarded).toHaveBeenCalledWith(
      expect.objectContaining({ id: "its-link", kind: "workLink" }),
      "with-another"
    );
    expect(deps.analytics.jobDiscarded).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: "take-up", kind: "claim" }),
      "discarded"
    );
    // A job the discard refuses leaves no trace of being thrown away.
    await expect(queue.discardJob("missing")).resolves.toBe(false);
    expect(deps.analytics.jobDiscarded).toHaveBeenCalledTimes(3);
  });

  it("discards a take-up with the links that waited on it, and keeps the work as work on its own", async () => {
    const chain = queuedTakeUpChain();
    const store = createInMemoryJobQueueStore([chain.claim, chain.work, chain.link]);
    const executors = createFakeJobExecutorRegistry();
    const { queue } = setup({ store, executors });

    await expect(queue.discardJob("take-up")).resolves.toBe(true);
    expect(await store.getJob("its-link")).toBeUndefined();
    // Its link gone, the work names no promise: taking that promise up again later, from its
    // own page, holds none of this work.
    const { dependentWorkLink: _gone, ...onItsOwn } = chain.work.payload as WorkJobPayload;
    expect((await store.getJob("work-for-it"))?.payload).toEqual(onItsOwn);
    await store.addJob({
      kind: "claim",
      payload: chain.claim.payload,
      userAddress: chain.claim.userAddress,
      chainId: chain.claim.chainId,
    });
    await expect(queue.processJob("work-for-it", explicit)).resolves.toMatchObject({
      success: true,
    });
  });
});

describe("discardJob and execution claims", () => {
  it("refuses to discard a job while a send holds its execution claim", async () => {
    // A tap, a background flush or another tab can be mid-send: deleting the
    // record then would orphan a transaction that may still broadcast.
    const acquire = vi.fn().mockResolvedValue(null);
    const { queue } = setup({ executionClaims: { acquire } });
    const id = await queue.addJob("work", {} as JobKindMap["work"], USER);

    await expect(queue.discardJob(id)).resolves.toBe(false);
    expect(acquire).toHaveBeenCalledWith(id);
    expect(await queue.getPendingCount(USER)).toBe(1);

    // Free: the discard holds the claim while it deletes, then lets it go.
    const release = vi.fn().mockResolvedValue(undefined);
    acquire.mockResolvedValue({ release });
    await expect(queue.discardJob(id)).resolves.toBe(true);
    expect(await queue.getPendingCount(USER)).toBe(0);
    expect(release).toHaveBeenCalledOnce();
  });
});

describe("processJob", () => {
  it("skips missing, synced, offline, backoff, and senderless jobs", async () => {
    const clock = createFakeJobQueueClock(1_000);
    const connectivity = createFakeJobQueueConnectivity(true);
    const store = createInMemoryJobQueueStore([
      queuedJob({ id: "synced", synced: true, meta: { txHash: "0xdone" } }),
      queuedJob({ id: "backoff", attempts: 1, lastAttemptAt: 999 }),
      queuedJob({ id: "senderless" }),
    ]);
    const { queue } = setup({ store, clock, connectivity });
    await expect(queue.processJob("missing", { transactionSender: null })).resolves.toEqual({
      success: true,
      skipped: true,
    });
    await expect(queue.processJob("synced", { transactionSender: null })).resolves.toEqual({
      success: true,
      txHash: "0xdone",
      skipped: true,
    });
    connectivity.setOnline(false);
    await expect(queue.processJob("senderless", { transactionSender: null })).resolves.toEqual({
      success: false,
      error: "offline",
      skipped: true,
    });
    connectivity.setOnline(true);
    await expect(
      queue.processJob("backoff", { transactionSender: {} as never })
    ).resolves.toMatchObject({ success: false, error: "backoff_2s", skipped: true });
    await expect(queue.processJob("senderless", { transactionSender: null })).resolves.toEqual({
      success: false,
      error: "transaction_sender_unavailable",
      skipped: true,
    });
  });

  it("reopens a commitment act on its Check Again without sending it in the same tap", async () => {
    // The tap was a check: the person sees that the act never landed, and is asked
    // to clear any request their wallet still shows, before anything sends.
    const reopening = () => ({
      execute: vi.fn().mockResolvedValue({ status: "waiting", reason: "send-intent-expired" }),
    });
    const act = reopening();
    const { queue } = setup({
      store: createInMemoryJobQueueStore([queuedJob({ kind: "claim" })]),
      executors: act,
    });
    expect(
      await queue.processJob("job-1", { transactionSender: {} as never, explicit: true })
    ).toMatchObject({ error: "send-intent-expired", skipped: true });
    expect(act.execute).toHaveBeenCalledTimes(1);

    // Work keeps its one-tap send: its button said Send.
    const work = reopening();
    const { queue: workQueue } = setup({
      store: createInMemoryJobQueueStore([queuedJob()]),
      executors: work,
    });
    await workQueue.processJob("job-1", { transactionSender: {} as never, explicit: true });
    expect(work.execute).toHaveBeenCalledTimes(2);
  });

  it("still reconciles a persisted UserOperation at the retry ceiling", async () => {
    const store = createInMemoryJobQueueStore([
      queuedJob({
        attempts: 5,
        payload: {
          uploadCheckpoint: {
            files: {},
            submittedAt: "2026-09-12",
            broadcast: { kind: "user-operation", hash: "0xop" },
          },
        },
      }),
    ]);
    const executors = {
      execute: vi.fn().mockResolvedValue({ status: "waiting", reason: "awaiting-confirmation" }),
    };
    const { queue } = setup({ store, executors });
    expect(await queue.processJob("job-1", { transactionSender: {} as never })).toMatchObject({
      error: "awaiting-confirmation",
    });
    expect(executors.execute).toHaveBeenCalledTimes(1);
  });

  it("does not automatically execute a proved failed operation again", async () => {
    const store = createInMemoryJobQueueStore([
      queuedJob({
        attempts: 5,
        meta: { workTransactionReverted: true },
        payload: {
          uploadCheckpoint: {
            files: {},
            submittedAt: "2026-09-12",
            broadcast: { kind: "user-operation", hash: "0xop" },
            transactionReverted: true,
          },
        },
      }),
    ]);
    const executors = { execute: vi.fn() };
    const { queue } = setup({ store, executors });
    expect(await queue.processJob("job-1", { transactionSender: {} as never })).toMatchObject({
      error: "work-transaction-reverted",
    });
    expect(executors.execute).not.toHaveBeenCalled();
  });

  it("reports a job reaching the retry ceiling once", async () => {
    const store = createInMemoryJobQueueStore([queuedJob({ attempts: 5 })]);
    const { deps, queue } = setup({ store });
    await expect(queue.processJob("job-1", { transactionSender: {} as never })).resolves.toEqual({
      success: false,
      error: "Max retries (5) exceeded",
    });
    await expect(queue.processJob("job-1", { transactionSender: {} as never })).resolves.toEqual({
      success: false,
      error: "Max retries (5) exceeded",
      skipped: true,
    });
    expect(deps.analytics.jobPermanentlyFailed).toHaveBeenCalledOnce();
  });

  it("reports a send that reverts as permanently failed", async () => {
    const store = createInMemoryJobQueueStore([queuedJob()]);
    const executors = {
      execute: vi.fn().mockRejectedValue(new WorkTransactionReverted(`0x${"ab".repeat(32)}`)),
    };
    const { deps, queue } = setup({ store, executors });
    await queue.processJob("job-1", { transactionSender: {} as never });
    expect(deps.analytics.jobPermanentlyFailed).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ attempts: 1, lastError: "work-transaction-reverted" })
    );
    expect(deps.analytics.jobProcessingError).not.toHaveBeenCalled();
  });

  it("gives up an act the chain refused at once, and Try Again still sends it", async () => {
    const store = createInMemoryJobQueueStore([queuedJob({ kind: "claim" })]);
    const executors = {
      execute: vi
        .fn()
        .mockRejectedValueOnce(new ActRefusedByChain(new Error("execution reverted")))
        .mockResolvedValueOnce({ status: "complete", txHash: "0x1" }),
    };
    const deps = createJobQueueDependencies({ store, executors });
    deps.config.maxRetries = 7;
    const queue = createJobQueue(deps);

    await expect(queue.processJob("job-1", { transactionSender: {} as never })).resolves.toEqual({
      success: false,
      error: "execution reverted",
    });
    expect(await store.getJob("job-1")).toMatchObject({
      attempts: 5,
      lastError: "execution reverted",
    });
    expect(deps.analytics.jobPermanentlyFailed).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ kind: "claim", attempts: 1, lastError: "execution reverted" })
    );
    expect(deps.analytics.jobProcessingError).not.toHaveBeenCalled();

    await expect(queue.processJob("job-1", { transactionSender: {} as never })).resolves.toEqual({
      success: false,
      error: "execution reverted",
      skipped: true,
    });
    expect(await store.getJob("job-1")).toMatchObject({
      attempts: 5,
      lastError: "execution reverted",
    });
    expect(executors.execute).toHaveBeenCalledOnce();
    expect(deps.analytics.jobPermanentlyFailed).toHaveBeenCalledOnce();

    await queue.retryJob("job-1");
    await expect(
      queue.processJob("job-1", { transactionSender: {} as never, explicit: true })
    ).resolves.toMatchObject({ success: true });
    expect(deps.analytics.jobProcessed).toHaveBeenCalledExactlyOnceWith("claim", 0, 1);
  });

  it("uses the ordinary retry ceiling for repeated Work metadata failures", async () => {
    const store = createInMemoryJobQueueStore([queuedJob({ kind: "workLink", attempts: 4 })]);
    const executors = {
      execute: vi.fn().mockRejectedValue(new Error("work-metadata-unavailable")),
    };
    const { queue } = setup({ store, executors });

    await expect(queue.processJob("job-1", { transactionSender: {} as never })).resolves.toEqual({
      success: false,
      error: "work-metadata-unavailable",
    });
    expect(await store.getJob("job-1")).toMatchObject({
      attempts: 5,
      lastError: "work-metadata-unavailable",
    });
    await expect(queue.processJob("job-1", { transactionSender: {} as never })).resolves.toEqual({
      success: false,
      error: "Max retries (5) exceeded",
    });
  });

  it.each([
    [{ status: "waiting", reason: "membership-unavailable" }, "membership-unavailable", 0],
    [
      { status: "identity-conflict", reason: "payload-mismatch" },
      "identity_conflict:payload-mismatch",
      5,
    ],
    [{ status: "unavailable", reason: "gateway-down" }, "unavailable:gateway-down", 5],
    [{ status: "submitted", txHash: "0xsubmitted" }, "pending_materialization", 0],
  ] as const)("preserves %s execution semantics", async (execution, error, attempts) => {
    const store = createInMemoryJobQueueStore([queuedJob()]);
    const { queue } = setup({ store, executors: createFakeJobExecutorRegistry(execution) });
    const result = await queue.processJob("job-1", { transactionSender: {} as never });
    expect(result).toMatchObject({ success: false, error });
    expect((await store.getJob("job-1"))?.attempts).toBe(attempts);
  });

  it("completes, maps work identity, and emits the completed job", async () => {
    const store = createInMemoryJobQueueStore([
      queuedJob({ meta: { clientWorkId: "client-work" } }),
    ]);
    const { deps, queue } = setup({ store });
    await expect(queue.processJob("job-1", { transactionSender: {} as never })).resolves.toEqual({
      success: true,
      txHash: "0xtest",
    });
    expect(store.storeClientWorkIdMapping).toHaveBeenCalledWith("client-work", "0xtest", "job-1");
    expect(deps.events.emit).toHaveBeenCalledWith(
      "job:completed",
      expect.objectContaining({ jobId: "job-1", txHash: "0xtest" })
    );
    expect(await store.getJob("job-1")).toBeUndefined();
  });

  it("uses the offline receipt hash and tracks failed deletion for cleanup", async () => {
    const store = createInMemoryJobQueueStore([queuedJob()]);
    store.deleteJob = vi.fn().mockRejectedValue(new Error("locked"));
    const { deps, queue } = setup({
      store,
      executors: createFakeJobExecutorRegistry({ status: "complete" }),
    });
    const result = await queue.processJob("job-1", { transactionSender: {} as never });
    expect(result.txHash).toMatch(/^0xoffline_/);
    expect(store.saveFailedDeleteIds).toHaveBeenCalledWith(["job-1"]);
    expect(deps.logger.warn).toHaveBeenCalled();
  });

  it("records executor failures without swallowing them", async () => {
    const store = createInMemoryJobQueueStore([queuedJob()]);
    const executors = { execute: vi.fn().mockRejectedValue(new Error("send failed")) };
    const { deps, queue } = setup({ store, executors });
    await expect(queue.processJob("job-1", { transactionSender: {} as never })).resolves.toEqual({
      success: false,
      error: "send failed",
    });
    expect((await store.getJob("job-1"))?.lastError).toBe("send failed");
    expect(deps.analytics.jobProcessingError).toHaveBeenCalledOnce();
    expect(vi.mocked(deps.analytics.jobProcessingError).mock.calls[0]?.[4]).toEqual(
      new Error("send failed")
    );
  });

  // PRD-1495: a try that sent nothing still leaves a record, so an attempt never vanishes.
  it("records the start of each try, before any prompt, and every end that sent nothing", async () => {
    const ends = [
      {
        execution: { status: "waiting", reason: "awaiting-confirmation" },
        skipped: "awaiting-confirmation",
      },
      // It went out and the indexer has not shown it: its own ending, not a skip (PRD-1508).
      {
        execution: { status: "submitted", txHash: "0xsent" },
        skipped: undefined,
        awaitingIndex: true,
      },
      { execution: { status: "complete", txHash: "0xtest" }, skipped: undefined },
    ] as const;
    for (const end of ends) {
      const { execution, skipped } = end;
      const awaitingIndex = "awaitingIndex" in end;
      const { deps, queue } = setup({
        store: createInMemoryJobQueueStore([queuedJob()]),
        executors: createFakeJobExecutorRegistry(execution),
      });
      await queue.processJob("job-1", { transactionSender: {} as never });

      expect(deps.analytics.processingStarted).toHaveBeenCalledExactlyOnceWith("work", 1, {
        explicit: false,
        confirming: false,
      });
      if (skipped)
        expect(deps.analytics.jobSkipped).toHaveBeenCalledExactlyOnceWith("work", skipped, {
          explicit: false,
          started: true,
        });
      else if (awaitingIndex)
        expect(deps.analytics.jobAwaitingIndex).toHaveBeenCalledExactlyOnceWith("work", {
          explicit: false,
        });
      else expect(deps.analytics.jobProcessed).toHaveBeenCalledOnce();
      if (!skipped) expect(deps.analytics.jobSkipped).not.toHaveBeenCalled();
    }
  });

  it("says why a tap sent nothing, and keeps a background pass that never started quiet", async () => {
    const connectivity = createFakeJobQueueConnectivity(false);
    const { deps, queue } = setup({
      store: createInMemoryJobQueueStore([queuedJob()]),
      connectivity,
    });

    await queue.processJob("job-1", { transactionSender: {} as never });
    expect(deps.analytics.jobSkipped).not.toHaveBeenCalled();

    await queue.processJob("job-1", { transactionSender: {} as never, explicit: true });
    connectivity.setOnline(true);
    await queue.processJob("job-1", { transactionSender: null, explicit: true });

    expect(vi.mocked(deps.analytics.jobSkipped).mock.calls).toEqual([
      ["work", "offline", { explicit: true, started: false }],
      ["work", "transaction_sender_unavailable", { explicit: true, started: false }],
    ]);
    expect(deps.analytics.processingStarted).not.toHaveBeenCalled();
  });

  // PRD-1499: a wallet account whose wallet has not answered can read but not sign.
  describe("while the wallet has not answered", () => {
    function unansweredWallet() {
      return {
        assertReadyToSign: vi.fn(() => {
          throw new WalletReconnectRequiredError(true);
        }),
        assertOwnership: vi.fn(() => {
          throw new WalletReconnectRequiredError(false);
        }),
      } as unknown as TransactionSender & { assertReadyToSign: ReturnType<typeof vi.fn> };
    }

    it("asks to reconnect before a send the person started, and keeps its attempts", async () => {
      const store = createInMemoryJobQueueStore([queuedJob()]);
      const executors = { execute: vi.fn() };
      const { deps, queue } = setup({ store, executors });
      const sender = unansweredWallet();

      await expect(
        queue.processJob("job-1", { transactionSender: sender, explicit: true })
      ).resolves.toEqual({ success: false, error: "wallet-reconnect-required", skipped: true });
      expect(sender.assertReadyToSign).toHaveBeenCalledOnce();
      expect(executors.execute).not.toHaveBeenCalled();
      const job = await store.getJob("job-1");
      expect(job?.attempts).toBe(0);
      expect(job?.lastError).toBeUndefined();
      expect(deps.analytics.jobProcessingError).not.toHaveBeenCalled();
      // The tap is on record even though nothing was asked of the wallet.
      expect(deps.analytics.jobSkipped).toHaveBeenCalledExactlyOnceWith(
        "work",
        "wallet-reconnect-required",
        { explicit: true, started: true }
      );
    });

    it("rechecks a send already on record without asking, leaving it awaiting confirmation", async () => {
      const recorded = queuedJob({
        payload: { uploadCheckpoint: { transactionHash: `0x${"ab".repeat(32)}` } },
      } as Partial<Job>);
      const store = createInMemoryJobQueueStore([recorded]);
      const executors = { execute: vi.fn() };
      const { queue } = setup({ store, executors });
      const sender = unansweredWallet();

      await expect(queue.processJob("job-1", { transactionSender: sender })).resolves.toEqual({
        success: false,
        error: "awaiting-confirmation",
        skipped: true,
      });
      expect(sender.assertReadyToSign).not.toHaveBeenCalled();
      expect(executors.execute).not.toHaveBeenCalled();
      expect((await store.getJob("job-1"))?.attempts).toBe(0);
    });
  });
});

describe("work confirmation recovery", () => {
  const checkpoint = {
    submittedAt: "2026-09-09",
    files: { photo: { attachmentId: "photo", contentHash: "bytes", cid: "bafy-photo" } },
    transactionHash: `0x${"12".repeat(32)}`,
  };
  it("confirmation checks and checkpoint failures do not consume submission attempts", async () => {
    const store = createInMemoryJobQueueStore([
      queuedJob({ payload: { uploadCheckpoint: checkpoint } }),
    ]);
    const executors = {
      execute: vi.fn().mockResolvedValue({ status: "waiting", reason: "awaiting-confirmation" }),
    };
    const { queue } = setup({ store, executors });
    await queue.processJob("job-1", { transactionSender: {} as never });
    expect((await store.getJob("job-1"))?.attempts).toBe(0);
    expect((await store.getJob("job-1"))?.meta?.waitingReason).toBe("awaiting-confirmation");
    expect(await queue.discardJob("job-1")).toBe(false);
    const second = setup({
      store: createInMemoryJobQueueStore([
        queuedJob({ payload: { uploadCheckpoint: checkpoint } }),
      ]),
      executors: { execute: vi.fn().mockRejectedValue(new Error("checkpoint write failed")) },
    });
    await second.queue.processJob("job-1", { transactionSender: {} as never });
    expect((await second.deps.store.getJob("job-1"))?.attempts).toBe(0);
  });
  it.each([
    "meta",
    "checkpoint",
  ])("explicit retry clears the revert in %s while retaining uploaded media", async (revertIn) => {
    const store = createInMemoryJobQueueStore([
      queuedJob({
        payload: {
          uploadCheckpoint: { ...checkpoint, transactionReverted: revertIn === "checkpoint" },
        },
        attempts: 5,
        meta: {
          workTransactionReverted: revertIn === "meta",
          submittedTxHash: checkpoint.transactionHash,
        },
      }),
    ]);
    const { queue } = setup({ store });
    await queue.retryJob("job-1");
    const retry = await store.getJob("job-1");
    // Exactly this: a stale broadcast field left behind would pass toMatchObject.
    expect((retry?.payload as { uploadCheckpoint?: unknown }).uploadCheckpoint).toEqual({
      submittedAt: "2026-09-09",
      files: checkpoint.files,
    });
    expect(retry?.meta).not.toHaveProperty("workTransactionReverted");
    expect(retry?.attempts).toBe(0);
  });
  it("explicit retry prepares work that needed attention again from the start", async () => {
    const store = createInMemoryJobQueueStore([
      queuedJob({
        payload: { uploadCheckpoint: { submittedAt: "2026-09-09", files: checkpoint.files } },
        meta: {
          preparation: { status: "photo-needs-attention", checkedAt: "2026-09-17T00:00:00Z" },
          mediaConversion: { failures: 3, inFlight: false },
          waitingReason: "photo-needs-attention",
          clientNote: "kept",
        },
      }),
    ]);
    const { queue } = setup({ store });
    await queue.retryJob("job-1");
    const retry = await store.getJob("job-1");
    expect(retry?.meta).not.toHaveProperty("preparation");
    expect(retry?.meta).not.toHaveProperty("mediaConversion");
    expect(retry?.meta).not.toHaveProperty("waitingReason");
    expect(retry?.meta).toMatchObject({ clientNote: "kept" });
    // Exactly this: a stale broadcast field left behind would pass toMatchObject.
    expect((retry?.payload as { uploadCheckpoint?: unknown }).uploadCheckpoint).toEqual({
      submittedAt: "2026-09-09",
      files: checkpoint.files,
    });
  });
});
