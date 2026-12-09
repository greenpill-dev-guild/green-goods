/** @vitest-environment happy-dom */

/**
 * useCommitmentJobs over the real queue.
 *
 * The unit test beside this one scripts `processJob`'s answers, so it would stay
 * green if the queue ever answered a submitted creation or a failed send in
 * another shape. Here the hook runs against the real `createJobQueue`: real
 * identity dedupe, real `processJob`, real `discardJob`. Most tests script the
 * executor. ADM-166 also runs the executor against a fixture wallet and chain.
 */

import "fake-indexeddb/auto";
import { onlineManager, QueryObserver } from "@tanstack/react-query";
import { act, waitFor } from "@testing-library/react";
import { zeroAddress, zeroHash } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { toastService } from "../components/toast";
import { commitmentPoolingKeys } from "../config/query-keys/commitment-pooling";
import {
  retryQueuedCommitmentJob,
  useCommitmentJobs,
  type CommitmentSendReport,
} from "../hooks/commitment-pooling/useCommitmentJobs";
import { sendCreationCopies, type CreationCopy } from "../modules/commitment-pooling/creation-send";
import { getCommitments } from "../modules/commitment-pooling/data-commitments";
import { hashCommitmentCreationPayload } from "../modules/commitment-pooling/job-identity";
import type { CommitmentCreationPayload } from "../modules/commitment-pooling/job-types";
import { createCommitmentQueueAdmission } from "../modules/commitment-pooling/queue-admission";
import type { GraphQLReader } from "../modules/data/graphql-client";
import type { CommitmentChainReads } from "../modules/job-queue/commitment-chain-reads";
import { jobQueueDB } from "../modules/job-queue/db";
import { executeCommitmentQueueJob } from "../modules/job-queue/job-executors";
import type { JobExecution, JobExecutorRegistry, JobQueueHandle } from "../modules/job-queue/ports";
import { createJobQueue } from "../modules/job-queue/queue";
import type { Address } from "../types/domain";
import type { Job } from "../types/job-queue";
import { getNetworkContracts } from "../utils/blockchain/contracts";
import { renderHookWithProviders } from "./test-utils/render-helpers";
import {
  createFakeJobQueueConnectivity,
  createInMemoryJobQueueStore,
  createJobQueueDependencies,
} from "./test-utils/job-queue-fakes";
import { createTestQueryClient } from "./test-utils/query-client";
import { createMockTransactionSender } from "./test-utils/transaction-fakes";

const VIEWER = "0x1111111111111111111111111111111111111111" as Address;
const GARDEN = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as Address;
const TX = `0x${"12".repeat(32)}` as const;

const harness = vi.hoisted(() => ({
  queue: null as unknown as JobQueueHandle,
  sender: {
    authMode: "wallet" as "wallet" | "passkey",
    sendContractCall: () => Promise.reject(new Error("unused")),
  },
}));

// A fixed object whose methods read the queue built in `beforeEach`, because the
// hook binds `jobQueue` once at import.
vi.mock("../modules/job-queue/default-instance", () => ({
  jobQueue: {
    addJob: (...args: Parameters<JobQueueHandle["addJob"]>) => harness.queue.addJob(...args),
    processJob: (...args: Parameters<JobQueueHandle["processJob"]>) =>
      harness.queue.processJob(...args),
    discardJob: (...args: Parameters<JobQueueHandle["discardJob"]>) =>
      harness.queue.discardJob(...args),
    retryJob: (...args: Parameters<JobQueueHandle["retryJob"]>) => harness.queue.retryJob(...args),
  },
}));
vi.mock("../hooks/auth/usePrimaryAddress", () => ({ usePrimaryAddress: () => VIEWER }));
vi.mock("../hooks/blockchain/useChainConfig", () => ({ useCurrentChain: () => 42161 }));
vi.mock("../hooks/blockchain/useTransactionSender", () => ({
  useTransactionSender: () => harness.sender,
}));

const confirm = { act: "confirm", commitmentId: 9n, gardenAddress: GARDEN } as const;
// The failure toast, as the person reads it (the test wrapper's catalog is English).
const toastError = vi.spyOn(toastService, "error").mockImplementation(() => "toast");

function setUp(
  execute: (...args: unknown[]) => Promise<JobExecution>,
  options: Parameters<typeof useCommitmentJobs>[0] = {}
) {
  const store = createInMemoryJobQueueStore();
  const executors = { execute: vi.fn(execute) };
  harness.queue = createJobQueue(createJobQueueDependencies({ store, executors }));
  const jobs = renderHookWithProviders(() => useCommitmentJobs(options)).result;
  return { store, executors, jobs };
}

it("returns a saved passkey claim while its read retry is paused", async () => {
  const queryClient = createTestQueryClient();
  queryClient.setDefaultOptions({
    queries: { networkMode: "offlineFirst", retry: 1, retryDelay: 0, staleTime: Infinity },
    mutations: { networkMode: "offlineFirst" },
  });
  const read = new QueryObserver(queryClient, {
    queryKey: commitmentPoolingKeys.commitment(42161, 9n),
    initialData: "cached",
    queryFn: async () => {
      if (!navigator.onLine) throw new TypeError("Offline");
      return "refreshed";
    },
  });
  const unsubscribe = read.subscribe(() => undefined);
  const wasOnline = onlineManager.isOnline();
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  onlineManager.setOnline(false);
  const executors = { execute: vi.fn() };
  harness.queue = createJobQueue(
    createJobQueueDependencies({
      connectivity: createFakeJobQueueConnectivity(false),
      executors,
      store: jobQueueDB,
    })
  );
  harness.sender.authMode = "passkey";
  const { result, unmount } = renderHookWithProviders(() => useCommitmentJobs(), { queryClient });
  const claim = {
    act: "claim",
    payload: { commitmentId: 9n, kind: 1, gardenContext: GARDEN, gardenAddress: GARDEN },
  } as const;
  const pendingClaims = { userAddress: VIEWER, kind: "claim", synced: false };
  const released = vi.fn();
  const save = result.current.enqueue(claim);
  void save.then(released, () => undefined);

  try {
    await waitFor(() => expect(read.getCurrentResult().fetchStatus).toBe("paused"));
    expect(await jobQueueDB.getJobs(pendingClaims)).toHaveLength(1);
    await waitFor(() => {
      expect(released).toHaveBeenCalledOnce();
      expect(result.current.isPending).toBe(false);
    });

    const jobId = await save;
    await act(async () => {
      await expect(result.current.enqueue(claim)).resolves.toBe(jobId);
    });
    expect(await jobQueueDB.getJobs(pendingClaims)).toEqual([
      expect.objectContaining({ id: jobId }),
    ]);

    online.mockReturnValue(true);
    act(() => onlineManager.setOnline(true));
    await waitFor(() => expect(read.getCurrentResult().data).toBe("refreshed"));
    expect(executors.execute).not.toHaveBeenCalled();
  } finally {
    unsubscribe();
    await queryClient.cancelQueries();
    await save.catch(() => undefined);
    unmount();
    queryClient.clear();
    online.mockRestore();
    onlineManager.setOnline(wasOnline);
    for (const job of await jobQueueDB.getJobs(pendingClaims)) {
      await jobQueueDB.deleteJob(job.id);
    }
  }
});

describe("useCommitmentJobs over the real queue, signed in with a wallet", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    harness.sender.authMode = "wallet";
  });

  it("sends the act from the tap and leaves nothing behind", async () => {
    const { store, executors, jobs } = setUp(async () => ({ status: "complete", txHash: TX }));

    await jobs.current.enqueue(confirm);

    expect(executors.execute).toHaveBeenCalledTimes(1);
    expect(await store.getJobs({ userAddress: VIEWER })).toEqual([]);
  });

  it("settles a creation in the same tap, where a passkey would wait for the next flush", async () => {
    let pass = 0;
    const { store, executors, jobs } = setUp(async () => {
      pass += 1;
      return pass === 1 ? { status: "submitted", txHash: TX } : { status: "complete" };
    });

    await jobs.current.enqueue({
      act: "create",
      payload: { clientCommitmentId: "draft-1", gardenAddress: GARDEN } as never,
    });

    expect(executors.execute).toHaveBeenCalledTimes(2);
    expect(await store.getJobs({ userAddress: VIEWER })).toEqual([]);
  });

  it("keeps a creation whose id has not read back yet, because its send is on chain", async () => {
    let pass = 0;
    const { store, jobs } = setUp(async () => {
      pass += 1;
      return pass === 1
        ? { status: "submitted", txHash: TX }
        : { status: "waiting", reason: "pending-first-send" };
    });

    await expect(
      jobs.current.enqueue({
        act: "create",
        payload: { clientCommitmentId: "draft-1", gardenAddress: GARDEN } as never,
      })
    ).resolves.toEqual(expect.any(String));

    const [kept] = await store.getJobs({ userAddress: VIEWER });
    expect(kept?.meta?.submittedTxHash).toBe(TX);
  });

  it("drops a declined send, so the next tap is a clean second try", async () => {
    const decline = new Error("User rejected the request");
    let declined = false;
    const { store, executors, jobs } = setUp(async () => {
      if (declined) return { status: "complete", txHash: TX };
      declined = true;
      throw decline;
    });

    await expect(jobs.current.enqueue(confirm)).rejects.toThrow(/rejected/i);
    expect(await store.getJobs({ userAddress: VIEWER })).toEqual([]);

    await expect(jobs.current.enqueue(confirm)).resolves.toEqual(expect.any(String));
    expect(executors.execute).toHaveBeenCalledTimes(2);
    expect(await store.getJobs({ userAddress: VIEWER })).toEqual([]);
  });

  it("keeps a declined proof on the phone with its identity, for the person to send or discard", async () => {
    const { store, jobs } = setUp(async () => {
      throw new Error("User rejected the request");
    });

    await expect(
      jobs.current.enqueue({
        act: "evidence",
        payload: {
          clientEvidenceId: "proof-1",
          commitmentId: 9n,
          creditedContributors: [VIEWER],
          gardenAddress: GARDEN,
          note: "Posts replaced",
        },
      })
    ).resolves.toEqual(expect.any(String));

    const [kept] = await store.getJobs({ userAddress: VIEWER });
    expect(kept?.kind).toBe("evidence");
    expect(kept?.payload).toMatchObject({ clientEvidenceId: "proof-1", note: "Posts replaced" });
  });

  it("keeps an act the queue is holding, one it judged final, and one that may have been sent", async () => {
    const waiting = setUp(async () => ({ status: "waiting", reason: "membership-unavailable" }));
    await expect(waiting.jobs.current.enqueue(confirm)).resolves.toEqual(expect.any(String));
    expect(await waiting.store.getJobs({ userAddress: VIEWER })).toHaveLength(1);

    const final = setUp(async () => ({ status: "identity-conflict", reason: "commitment-frozen" }));
    await expect(final.jobs.current.enqueue(confirm)).rejects.toThrow(/commitment-frozen/);
    expect(await final.store.getJobs({ userAddress: VIEWER })).toHaveLength(1);

    // A wallet that broadcast before the receipt timed out looks exactly like one
    // that never sent, and a commitment job records no broadcast checkpoint. The
    // row is the only trace of a transaction that may still land, so it stays.
    const ambiguous = setUp(async () => {
      throw new Error("timed out waiting for the receipt");
    });
    await expect(ambiguous.jobs.current.enqueue(confirm)).rejects.toThrow(/timed out/);
    expect(await ambiguous.store.getJobs({ userAddress: VIEWER })).toHaveLength(1);
  });

  describe("pressing the form's button again after a send that failed", () => {
    // As the composer builds it on every press: the deadline counts from the press,
    // and the words ride the job with no CID yet.
    const creation = (overrides: Record<string, unknown> = {}) =>
      ({
        act: "create",
        payload: {
          clientCommitmentId: "draft-1",
          gardenAddress: GARDEN,
          targetUnits: 10n,
          dueDate: 2_000_000_000n,
          metadataCID: "",
          metadata: { version: 1, title: "Ten hours of weeding" },
          ...overrides,
        } as never,
      }) as const;
    // What the chain guard throws when the person declines the wallet's network switch.
    const declinedSwitch =
      "Network switch rejected. Approve the wallet prompt to switch to Arbitrum One before continuing.";

    /** A first press whose send fails after the executor has published the words. */
    function failingFirstSend() {
      let pass = 0;
      return setUp(async (_jobId, job) => {
        pass += 1;
        if (pass === 1) {
          ((job as Job).payload as { metadataCID: string }).metadataCID = "bafy-published";
          throw new Error(declinedSwitch);
        }
        return pass === 2 ? { status: "submitted", txHash: TX } : { status: "complete" };
      });
    }

    it("sends the creation already queued, and files no second one", async () => {
      const { store, executors, jobs } = failingFirstSend();

      // A declined network switch is not a declined signature: the act stays queued.
      await expect(jobs.current.enqueue(creation())).rejects.toThrow(/Network switch rejected/);
      const [queued] = await store.getJobs({ userAddress: VIEWER });
      expect(queued?.lastError).toBe(declinedSwitch);
      expect(toastError).toHaveBeenLastCalledWith(
        expect.objectContaining({
          title: "Wallet on another network",
          message:
            "Your wallet needs to be on Arbitrum One for this. Switch it there, then try again.",
        })
      );

      // Ninety seconds later the same answers build a later deadline and no CID.
      await expect(jobs.current.enqueue(creation({ dueDate: 2_000_000_090n }))).resolves.toBe(
        queued?.id
      );

      expect(executors.execute.mock.calls.map(([jobId]) => jobId)).toEqual([
        queued?.id,
        queued?.id,
        queued?.id,
      ]);
      expect(await store.getJobs({ userAddress: VIEWER })).toEqual([]);
    });

    it("refuses a press whose answers changed, and leaves the queued creation to send or discard", async () => {
      const { store, executors, jobs } = failingFirstSend();
      await expect(jobs.current.enqueue(creation())).rejects.toThrow(/Network switch rejected/);

      await expect(
        jobs.current.enqueue(creation({ dueDate: 2_000_000_090n, targetUnits: 12n }))
      ).rejects.toThrow(/offline_job_identity_conflict/);
      expect(toastError).toHaveBeenLastCalledWith(
        expect.objectContaining({
          title: "An earlier version is waiting",
          message: expect.stringMatching(/earlier version .* still on this phone/),
        })
      );

      // Nothing was sent, overwritten or added: the earlier version is still the one queued.
      expect(executors.execute).toHaveBeenCalledTimes(1);
      const kept = await store.getJobs({ userAddress: VIEWER });
      expect(kept).toHaveLength(1);
      expect(kept[0]?.payload).toMatchObject({ targetUnits: 10n, dueDate: 2_000_000_000n });
      await expect(harness.queue.discardJob(kept[0]?.id ?? "")).resolves.toBe(true);
    });

    it("keeps one creation however many presses fail, each on a fresh run of tries", async () => {
      const { store, jobs } = setUp(async () => {
        throw new Error(declinedSwitch);
      });

      // One press more than the tries the queue allows a job before it gives up on it.
      for (let press = 0; press < 6; press += 1) {
        await expect(
          jobs.current.enqueue(creation({ dueDate: 2_000_000_000n + BigInt(press) }))
        ).rejects.toThrow(/Network switch rejected/);
      }

      const kept = await store.getJobs({ userAddress: VIEWER });
      expect(kept).toHaveLength(1);
      expect(kept[0]?.attempts).toBe(1);
    });
  });

  it("ADM-166 keeps an offline seed through reconnect and rejection, then indexes one retry", async () => {
    const chainId = 42161;
    const poolId = 2n;
    const clientCommitmentId = "adm-166-offline-promise";
    const copy: CreationCopy = {
      clientCommitmentId,
      setId: "adm-166",
      payload: {
        clientCommitmentId,
        gardenAddress: GARDEN,
        poolId,
        cycleId: 0n,
        commitmentSeriesId: 0n,
        direction: 0,
        commitmentType: 0,
        claimType: 1,
        claimMode: 0,
        contributorPolicy: 0,
        onBehalfOf: VIEWER,
        domainTags: [],
        requirements: [],
        unitLabel: "hours",
        targetUnits: 1n,
        requiresAssessment: false,
        dueDate: 0n,
        metadataCID: "bafy-adm-166",
        needUID: zeroHash,
        counterCommitmentId: 0n,
        confirmers: [],
        confirmationThreshold: 0,
        protocolFallbackEnabled: false,
        consideration: { rail: 0, source: zeroAddress, token: zeroAddress, amount: 0n },
        declaredUnitValue: 0n,
        declaredValueBasis: "",
      },
    };
    const pending = { kind: "commitment", synced: false };
    const connectivity = createFakeJobQueueConnectivity(false);
    const rejected = Promise.withResolvers<void>();
    const approved = Promise.withResolvers<void>();
    const receipt = Promise.withResolvers<void>();
    const broadcasts: CommitmentCreationPayload["creationRequestKey"][] = [];
    const approvals = [rejected.promise, approved.promise];
    let mined = false;
    let indexed = false;
    const sender = createMockTransactionSender({
      authMode: "wallet",
      sendContractCall: async (call, options) => {
        const decision = approvals.shift();
        if (!decision) throw new Error("Unexpected extra wallet prompt");
        const [request] = call.args ?? [];
        expect(request).toMatchObject({ poolId, consideration: copy.payload.consideration });
        const key = (request as Pick<CommitmentCreationPayload, "creationRequestKey">)
          .creationRequestKey;
        await options?.onBeforeBroadcast?.();
        await decision;
        broadcasts.push(key);
        await options?.onBroadcast?.(TX);
        await receipt.promise;
        return { hash: TX, sponsored: false };
      },
    });
    const reads: CommitmentChainReads = {
      readChainHead: async () => ({ number: 1n, timestamp: 1_900_000_000 }),
      readSeriesId: vi.fn(),
      readSeries: vi.fn(),
      readPoolGarden: async () => GARDEN,
      readCommitmentId: async (creator, key) =>
        mined && creator === VIEWER && broadcasts.includes(key) ? 1n : 0n,
      readCommitment: async () => ({
        poolId,
        creator: VIEWER,
        creationPayloadHash: hashCommitmentCreationPayload({
          ...copy.payload,
          creationRequestKey: broadcasts[0]!,
        }),
      }),
      readWorkLinkPayloadHash: vi.fn(),
      readEvidenceAttached: vi.fn(),
      readActionWindow: vi.fn(),
      readCycleWindow: vi.fn(),
      hasMembership: vi.fn(),
      assertClaimRewardAgreed: vi.fn(),
    };
    const reader = {
      async query(document: unknown, variables?: Record<string, unknown>) {
        expect(document).toContain("creationSeen: { _eq: true }");
        expect(variables).toEqual({ chainId, poolId: poolId.toString() });
        // One fixture index row per accepted broadcast, without deduplication.
        const Commitment = indexed
          ? broadcasts.map((creationRequestKey, index) => ({
              id: `${chainId}-${index + 1}`,
              chainId,
              poolId: poolId.toString(),
              commitmentId: String(index + 1),
              creator: VIEWER,
              creationSeen: true,
              creationRequestKey,
              state: "OFFERED",
            }))
          : [];
        return { data: { Commitment } };
      },
    } as GraphQLReader;
    const execute = vi.fn<JobExecutorRegistry["execute"]>((id, job, chain, wallet) =>
      executeCommitmentQueueJob(id, job, chain, wallet, { reads, demoActive: () => false })
    );
    const dependencies = createJobQueueDependencies({
      store: jobQueueDB,
      connectivity,
      executors: { execute },
      admission: createCommitmentQueueAdmission({
        isAvailable: () => true,
        moduleAddress: (id) => getNetworkContracts(id).commitmentPoolingModule,
        isUndeployed: () => false,
      }),
    });
    const indexRows = () => getCommitments({ chainId, poolId }, reader);
    harness.queue = createJobQueue(dependencies);

    try {
      expect(await indexRows()).toEqual([]);
      const [progress] = await sendCreationCopies({
        copies: [copy],
        queue: harness.queue,
        sender,
        owner: VIEWER,
        chainId,
      });
      expect(progress).toMatchObject({ status: "later", txHash: null });
      const jobs = await harness.queue.getJobs(VIEWER, pending);
      expect(jobs).toHaveLength(1);
      const job = jobs[0]!;
      expect(job.id).toBe(progress?.jobId);
      expect(job.attempts).toBe(0);
      expect(execute).not.toHaveBeenCalled();

      connectivity.setOnline(true);
      harness.queue = createJobQueue(dependencies);
      expect(await harness.queue.getJobs(VIEWER, pending)).toEqual([job]);
      expect(sender.sendContractCall).not.toHaveBeenCalled();

      const stages = vi.fn<(report: CommitmentSendReport) => void>();
      const first = retryQueuedCommitmentJob(job.id, sender, stages);
      const declined = expect(first).rejects.toThrow(/user rejected/i);
      await waitFor(() => expect(stages.mock.calls).toEqual([[{ stage: "wallet" }]]));
      expect(broadcasts).toEqual([]);
      rejected.reject(new Error("User rejected the request"));
      await declined;
      expect(await harness.queue.getJobs(VIEWER, pending)).toEqual([
        expect.objectContaining({
          id: job.id,
          payload: job.payload,
          lastError: expect.stringMatching(/user rejected/i),
        }),
      ]);
      expect(await indexRows()).toEqual([]);
      expect(stages.mock.calls).toEqual([[{ stage: "wallet" }]]);

      stages.mockClear();
      const second = retryQueuedCommitmentJob(job.id, sender, stages);
      await waitFor(() => expect(stages.mock.calls).toEqual([[{ stage: "wallet" }]]));
      expect(broadcasts).toEqual([]);
      approved.resolve();
      await waitFor(() =>
        expect(stages).toHaveBeenLastCalledWith({ stage: "confirming", txHash: TX })
      );
      expect(await indexRows()).toEqual([]);
      mined = true;
      receipt.resolve();
      await expect(second).resolves.toBe(1n);
      expect(stages).toHaveBeenLastCalledWith(expect.objectContaining({ stage: "landed" }));
      expect(await harness.queue.getJobs(VIEWER, pending)).toEqual([]);

      indexed = true;
      expect(await indexRows()).toEqual([
        expect.objectContaining({ commitmentId: 1n, creationSeen: true, state: "OFFERED" }),
      ]);
      expect(broadcasts).toEqual([(job.payload as CommitmentCreationPayload).creationRequestKey]);
      expect(sender.sendContractCall).toHaveBeenCalledTimes(2);
    } finally {
      for (const job of await jobQueueDB.getJobs({ userAddress: VIEWER, ...pending })) {
        await jobQueueDB.deleteJob(job.id);
      }
    }
  });
  it("settles an Admin passkey creation from its tap, without a background flush", async () => {
    harness.sender.authMode = "passkey";
    let pass = 0;
    const { store, executors, jobs } = setUp(
      async () => (++pass === 1 ? { status: "submitted", txHash: TX } : { status: "complete" }),
      { execution: "foreground" }
    );
    await jobs.current.enqueue({
      act: "create",
      payload: { clientCommitmentId: "passkey-draft", gardenAddress: GARDEN } as never,
    });
    expect(executors.execute).toHaveBeenCalledTimes(2);
    expect(await store.getJobs({ userAddress: VIEWER })).toEqual([]);
  });
  it("preserves a declined Admin passkey proof for explicit retry", async () => {
    harness.sender.authMode = "passkey";
    const { store, jobs } = setUp(
      async () => {
        throw new Error("User rejected the request");
      },
      { execution: "foreground" }
    );
    await jobs.current.enqueue({
      act: "evidence",
      payload: {
        clientEvidenceId: "passkey-proof",
        commitmentId: 9n,
        creditedContributors: [VIEWER],
        gardenAddress: GARDEN,
        note: "Proof retained",
      },
    });
    const [kept] = await store.getJobs({ userAddress: VIEWER });
    expect(kept?.payload).toMatchObject({
      clientEvidenceId: "passkey-proof",
      note: "Proof retained",
    });
  });
});
