/** @vitest-environment happy-dom */

/**
 * Report Visit over the real queue (PRD-1668), for a wallet steward who signs twice.
 *
 * The console hook's unit tests script the jobs hook, so they would stay green if the queue
 * refused a retried proof's identity or a second send for the promise. Here the report act runs
 * through `useCommitmentJobs` against the real `createJobQueue`: real identity dedupe, real
 * `processJob`, real `discardJob`. Only the executor, the edge that would reach a chain, is fake.
 */

import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useVoucherConsole } from "../hooks/admin-ui/pool/useVoucherConsole";
import {
  UNAVAILABLE_VOUCHER_CONSOLE,
  type VoucherBooking,
} from "../modules/commitment-pooling/voucher-console";
import { jobQueueDB } from "../modules/job-queue/db";
import type { JobExecution, JobQueueHandle } from "../modules/job-queue/ports";
import { createJobQueue } from "../modules/job-queue/queue";
import { acquireWorkJobs } from "../modules/work/work-confirmation";
import type { Address } from "../types/domain";
import type { Job } from "../types/job-queue";
import { createTestQueryClient } from "./test-utils/query-client";
import { renderHookWithProviders } from "./test-utils/render-helpers";
import { createJobQueueDependencies } from "./test-utils/job-queue-fakes";

const STEWARD = "0x00000000000000000000000000000000000000a1" as Address;
const PROVIDER = "0x00000000000000000000000000000000000000b2" as Address;
const GARDEN = "0x0000000000000000000000000000000000000001" as Address;
const TX = `0x${"12".repeat(32)}` as const;
const DECLINE = "User rejected the request";

const harness = vi.hoisted(() => ({ queue: null as unknown as JobQueueHandle }));
// A fixed object whose methods read the queue built in each test, since hooks bind `jobQueue` once.
vi.mock("../modules/job-queue/default-instance", () => ({
  jobQueue: new Proxy(
    {},
    {
      get:
        (_target, name: string) =>
        (...args: unknown[]) =>
          (harness.queue as unknown as Record<string, (...a: unknown[]) => unknown>)[name]!(
            ...args
          ),
    }
  ),
}));
vi.mock("../hooks/auth/usePrimaryAddress", () => ({ usePrimaryAddress: () => STEWARD }));
vi.mock("../hooks/blockchain/useChainConfig", () => ({ useCurrentChain: () => 42161 }));
vi.mock("../hooks/blockchain/useTransactionSender", () => ({
  useTransactionSender: () => ({
    authMode: "wallet",
    sendContractCall: () => Promise.reject(new Error("unused")),
  }),
}));
vi.mock("../hooks/work/useUploadPolicy", () => ({
  useUploadPolicy: () => ({
    request: async () => ({ policyVersion: "2026-11-05", uploaderAddress: STEWARD }),
    prompt: null,
  }),
}));
vi.mock("../modules/commitment-pooling/data-commitments", () => ({
  getCommitmentDetail: async () => ({ commitment: { leadProvider: PROVIDER, creator: PROVIDER } }),
}));
vi.mock("../modules/commitment-pooling/voucher-console-live", () => ({
  readLiveVoucherConsole: async () => ({ ...UNAVAILABLE_VOUCHER_CONSOLE, status: "observed" }),
}));

const booking = (reported = false): VoucherBooking => ({
  commitmentId: 63n,
  holder: "0x0000000000000000000000000000000000000002",
  setupId: `0x${"a4".repeat(32)}`,
  issuer: {
    kind: "collective",
    name: "Tech and Sun",
    chainId: 100,
    safe: "0x0000000000000000000000000000000000000003",
    decimals: 6,
  },
  voucherUnits: 1_000_000n,
  service: {
    kind: "visit",
    hours: 4,
    sent: false,
    report: reported
      ? { visitedOn: "2026-12-04", checkedIn: true, usableHours: 4, ofHours: 4, photos: 0 }
      : null,
    returnLimit: 1_000_000n,
    returnCeiling: 0n,
  },
  stage: { kind: "in-progress" },
});
const entry = (usableHours: number) => ({
  visitedOn: "2026-12-04",
  checkedIn: true,
  usableHours,
  photos: [],
});

/** The real queue, with an executor that answers each kind as the test says. */
function setUp(answers: { evidence: string[]; confirmation: string[] }) {
  const store = jobQueueDB;
  const execute = vi.fn(async (_id: string, job: Job): Promise<JobExecution> => {
    const answer = answers[job.kind as "evidence" | "confirmation"].shift() ?? "complete";
    if (answer !== "complete") throw new Error(answer);
    return { status: "complete", txHash: TX };
  });
  harness.queue = createJobQueue(
    createJobQueueDependencies({
      store,
      executionClaims: {
        acquire: (jobId, scope) => acquireWorkJobs(scope ? [scope, jobId] : [jobId]),
      },
      executors: { execute },
    })
  );
  const acts = renderHookWithProviders(
    () => useVoucherConsole({ chainId: 42161, garden: GARDEN }),
    {
      queryClient: createTestQueryClient(),
    }
  ).result.current.acts;
  const sent = (kind: string) =>
    execute.mock.calls.filter(([, job]) => (job as Job).kind === kind).map(([, job]) => job as Job);
  return { store, acts, sent };
}

describe("Report Visit over the real queue, for a wallet steward", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(async () => {
    const jobs = await jobQueueDB.getJobs({ userAddress: STEWARD });
    await Promise.all(jobs.map(({ id }) => jobQueueDB.deleteJob(id)));
  });

  it("clears a declined report, so pressing again with the same entry sends it", async () => {
    const { store, acts, sent } = setUp({ evidence: [DECLINE], confirmation: [] });
    await expect(acts.reportVisit(booking(), entry(4))).rejects.toThrow("wasn't added");
    expect(await store.getJobs({ userAddress: STEWARD })).toEqual([]);
    await acts.reportVisit(booking(), entry(4));
    expect(sent("evidence")).toHaveLength(2);
    expect(sent("confirmation")).toHaveLength(1);
    expect(await store.getJobs({ userAddress: STEWARD })).toEqual([]);
  });

  it("replaces a declined report with an edited one, never trips on its identity", async () => {
    const { store, acts, sent } = setUp({ evidence: [DECLINE], confirmation: [] });
    await expect(acts.reportVisit(booking(), entry(4))).rejects.toThrow("wasn't added");
    await acts.reportVisit(booking(), entry(2));
    expect((sent("evidence").at(-1)!.payload as { visit: unknown }).visit).toMatchObject({
      usableHours: 2,
    });
    expect(await store.getJobs({ userAddress: STEWARD })).toEqual([]);
  });

  it("says a report added but not sent, then sends the queued send, not a second one", async () => {
    const { store, acts, sent } = setUp({ evidence: [], confirmation: ["PoolNotInState"] });
    await expect(acts.reportVisit(booking(), entry(4))).rejects.toMatchObject({
      name: "ReportAddedNotSent",
      reason: "failed",
    });
    const waiting = await store.getJobs({ userAddress: STEWARD });
    expect(waiting.map((job) => job.kind)).toEqual(["confirmation"]);
    await acts.reportVisit(booking(true));
    expect(sent("confirmation")).toHaveLength(2);
    expect(sent("confirmation")[1]!.id).toBe(waiting[0]!.id);
    expect(await store.getJobs({ userAddress: STEWARD })).toEqual([]);
  });

  it("queues a fresh send when a declined second signature dropped the first", async () => {
    const { store, acts, sent } = setUp({ evidence: [], confirmation: [DECLINE] });
    await expect(acts.reportVisit(booking(), entry(4))).rejects.toMatchObject({
      name: "ReportAddedNotSent",
    });
    expect(await store.getJobs({ userAddress: STEWARD })).toEqual([]);
    await acts.reportVisit(booking(true));
    expect(sent("confirmation")).toHaveLength(2);
    expect(await store.getJobs({ userAddress: STEWARD })).toEqual([]);
  });
});
