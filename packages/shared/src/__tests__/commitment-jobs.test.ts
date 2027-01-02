/**
 * @vitest-environment happy-dom
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The queue-level identity tests below run `jobQueue.addJob` against a real
// (fake) IndexedDB, so the queue's heavy edges are stubbed the same way the
// core queue tests stub them.
import "fake-indexeddb/auto";

const releaseScope = vi.hoisted(() => ({ settlementEnabled: true }));
vi.mock("../config/app", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../config/app")>()),
  get SETTLEMENT_ENABLED() {
    return releaseScope.settlementEnabled;
  },
}));
vi.mock("../config/wallet-config", () => ({
  getWagmiConfig: () => ({}),
}));
vi.mock("@wagmi/core", () => ({
  getPublicClient: vi.fn(() => ({ readContract: vi.fn() })),
  readContract: vi.fn(),
}));
vi.mock("../modules/app/posthog", () => ({ track: vi.fn() }));
vi.mock("../ontology/query", () => ({
  getOntologyChainMaturity: () => ({
    deployment: "deployed",
    activation: "active",
    integration: "integrated",
    availability: "available",
    evidence: [],
    verified_at: "2026-08-21",
  }),
}));
vi.mock("../utils/blockchain/contracts", async () => {
  const actual = await vi.importActual<typeof import("../utils/blockchain/contracts")>(
    "../utils/blockchain/contracts"
  );
  return {
    ...actual,
    getNetworkContracts: () => ({
      commitmentPoolingModule: "0x6bb5b0fd70b6771b0e955fef37f8bd2ce911470a",
    }),
  };
});

import { jobQueue, jobQueueDB } from "../modules/job-queue";
import { buildCommitmentContractCall } from "../modules/job-queue/commitment-call-builder";
import {
  COMMITMENT_JOB_KINDS,
  createCommitmentCreationRequestKey,
  createSeriesCreationRequestKey,
  createWorkLinkOperationKey,
  executeCommitmentJob,
  hashCommitmentCreationPayload,
  hashSeriesCreationPayload,
  hashWorkLinkPayload,
  prepareCommitmentJobPayload,
  type CommitmentCreationPayload,
  type CommitmentJob,
  type CommitmentJobExecutionDependencies,
  type CommitmentSeriesJobPayload,
  type WorkLinkJobPayload,
} from "../modules/commitment-pooling/jobs";
import { isConfirmerByAccount } from "../modules/commitment-pooling/steward-selectors";
import type { CommitmentReadModel } from "../modules/commitment-pooling/types";
import { commitmentFixture } from "./test-utils/commitment-pooling-fixtures";
import {
  commitmentPayload,
  GARDEN,
  HOLDER,
  MODULE,
  OTHER,
} from "./test-utils/commitment-creation-payload";

const ZERO_HASH = `0x${"00".repeat(32)}` as const;
/** The chain's time in the fixtures, Unix seconds. */
const CHAIN_NOW = 1_900_000_000n;

function dependencies(
  overrides: Partial<CommitmentJobExecutionDependencies> = {}
): CommitmentJobExecutionDependencies {
  return {
    readSeriesId: vi.fn().mockResolvedValue(0n),
    readSeries: vi.fn(),
    readPoolGarden: vi.fn().mockResolvedValue(GARDEN),
    readCommitmentId: vi.fn().mockResolvedValue(0n),
    readCommitment: vi.fn(),
    readWorkLinkPayloadHash: vi.fn().mockResolvedValue(ZERO_HASH),
    readSettlementAccountActive: vi.fn().mockResolvedValue(true),
    // Unless a test says otherwise, the chain still holds every action and season open.
    readActionWindow: vi.fn().mockResolvedValue({ startTime: 1n, endTime: CHAIN_NOW + 86_400n }),
    readCycleWindow: vi.fn().mockResolvedValue({ state: "OPEN", endTime: CHAIN_NOW + 86_400n }),
    readChainHead: vi.fn().mockResolvedValue({ number: 1n, timestamp: Number(CHAIN_NOW) }),
    send: vi.fn().mockResolvedValue(`0x${"12".repeat(32)}`),
    ...overrides,
  };
}

describe("settlement creation", () => {
  afterEach(() => {
    releaseScope.settlementEnabled = true;
  });

  it("sends a reward job while settlement is on", async () => {
    const payload = commitmentPayload({
      consideration: { rail: 2, source: HOLDER, token: OTHER, amount: 1n },
    });
    const deps = dependencies();
    await expect(
      executeCommitmentJob(
        {
          id: "reward",
          kind: "commitment",
          payload,
          chainId: 42161,
          moduleAddress: MODULE,
          userAddress: HOLDER,
        },
        deps
      )
    ).resolves.toMatchObject({ status: "sent" });
    expect(deps.send).toHaveBeenCalledTimes(1);
  });

  it("retains an unsent reward job without changing its payload or sending when settlement is off", async () => {
    releaseScope.settlementEnabled = false;
    const payload = commitmentPayload({
      consideration: { rail: 2, source: HOLDER, token: OTHER, amount: 1n },
    });
    const job: CommitmentJob<"commitment"> = {
      id: "deferred",
      kind: "commitment",
      payload,
      chainId: 42161,
      moduleAddress: MODULE,
      userAddress: HOLDER,
    };
    const before = structuredClone(job);
    const deps = dependencies();
    await expect(executeCommitmentJob(job, deps)).resolves.toEqual({
      status: "waiting",
      reason: "settlement-unavailable",
    });
    expect(job).toEqual(before);
    expect(deps.send).not.toHaveBeenCalled();
  });

  it.each([
    ["inactive", vi.fn().mockResolvedValue(false)],
    ["unreadable", vi.fn().mockResolvedValue(null)],
    ["not asked", undefined],
  ])("holds a reward job while the garden's settlement account is %s", async (_case, read) => {
    const job: CommitmentJob<"commitment"> = {
      id: "reward",
      kind: "commitment",
      payload: commitmentPayload({
        consideration: { rail: 2, source: HOLDER, token: OTHER, amount: 1n },
      }),
      chainId: 42161,
      moduleAddress: MODULE,
      userAddress: HOLDER,
    };
    const deps = dependencies({ readSettlementAccountActive: read });
    await expect(executeCommitmentJob(job, deps)).resolves.toEqual({
      status: "waiting",
      reason: "settlement-unavailable",
    });
    expect(deps.send).not.toHaveBeenCalled();
    if (read) expect(read).toHaveBeenCalledWith(job.payload.gardenAddress);
  });

  it("sends a promise with no reward without asking about the settlement account", async () => {
    const read = vi.fn().mockResolvedValue(false);
    const deps = dependencies({ readSettlementAccountActive: read });
    await expect(
      executeCommitmentJob(
        {
          id: "unpriced",
          kind: "commitment",
          payload: commitmentPayload(),
          chainId: 42161,
          moduleAddress: MODULE,
          userAddress: HOLDER,
        },
        deps
      )
    ).resolves.toMatchObject({ status: "sent" });
    expect(read).not.toHaveBeenCalled();
  });

  it("reconciles an already-created reward job before applying release containment", async () => {
    const payload = commitmentPayload({
      consideration: { rail: 2, source: HOLDER, token: OTHER, amount: 1n },
    });
    const deps = dependencies({
      readCommitmentId: vi.fn().mockResolvedValue(91n),
      readCommitment: vi.fn().mockResolvedValue({
        poolId: payload.poolId,
        creator: HOLDER,
        creationPayloadHash: hashCommitmentCreationPayload(payload),
      }),
    });
    await expect(
      executeCommitmentJob(
        {
          id: "deferred",
          kind: "commitment",
          payload,
          chainId: 42161,
          moduleAddress: MODULE,
          userAddress: HOLDER,
        },
        deps
      )
    ).resolves.toEqual({ status: "recovered", entityId: 91n });
    expect(deps.send).not.toHaveBeenCalled();
  });

  it("keeps an uncertain reward send pending without replacement", async () => {
    const payload = commitmentPayload({
      consideration: { rail: 2, source: HOLDER, token: OTHER, amount: 1n },
    });
    const deps = dependencies();
    await expect(
      executeCommitmentJob(
        {
          id: "deferred",
          kind: "commitment",
          payload,
          chainId: 42161,
          moduleAddress: MODULE,
          userAddress: HOLDER,
          submittedTxHash: ZERO_HASH,
        },
        deps
      )
    ).resolves.toEqual({ status: "waiting", reason: "pending-first-send" });
    expect(deps.send).not.toHaveBeenCalled();
  });
});

describe("display-group creation deadline", () => {
  it.each([
    { label: "just before", reconciledAt: 1_999, expected: "sent" },
    { label: "exactly at", reconciledAt: 2_000, expected: "waiting" },
    { label: "after", reconciledAt: 2_001, expected: "waiting" },
  ])("checks $label the deadline after fresh identity and membership reads", async (test) => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    try {
      const deps = dependencies({
        hasMembership: vi.fn().mockImplementation(async () => {
          clock.mockReturnValue(test.reconciledAt * 1000);
          return true;
        }),
      });
      const result = await executeCommitmentJob(
        {
          id: "copy",
          kind: "commitment",
          payload: commitmentPayload({
            dueDate: 2_000n,
            metadata: {
              version: 1,
              title: "Survey",
              displayGroup: { version: 1, id: "group-00000001" },
            },
          }),
          chainId: 42161,
          moduleAddress: MODULE,
          userAddress: HOLDER,
        },
        deps
      );
      expect(result.status).toBe(test.expected);
      if (test.expected === "waiting") {
        expect(result).toEqual({ status: "waiting", reason: "group-deadline-passed" });
        expect(deps.send).not.toHaveBeenCalled();
      } else expect(deps.send).toHaveBeenCalledOnce();
    } finally {
      clock.mockRestore();
    }
  });

  it("blocks a fresh expired child but preserves legacy creation and broadcast recovery", async () => {
    const payload = commitmentPayload({
      dueDate: 1n,
      metadata: { version: 1, title: "Survey", displayGroup: { version: 1, id: "group-00000001" } },
    });
    const job: CommitmentJob<"commitment"> = {
      id: "copy",
      kind: "commitment",
      payload,
      chainId: 42161,
      moduleAddress: MODULE,
      userAddress: HOLDER,
    };
    const deps = dependencies();
    await expect(executeCommitmentJob(job, deps)).resolves.toEqual({
      status: "waiting",
      reason: "group-deadline-passed",
    });
    expect(deps.send).not.toHaveBeenCalled();
    await expect(
      executeCommitmentJob({ ...job, submittedTxHash: ZERO_HASH }, deps)
    ).resolves.toEqual({ status: "waiting", reason: "pending-first-send" });
    expect(deps.send).not.toHaveBeenCalled();
    const recovered = dependencies({
      readCommitmentId: vi.fn().mockResolvedValue(77n),
      readCommitment: vi.fn().mockResolvedValue({
        poolId: payload.poolId,
        creator: HOLDER,
        creationPayloadHash: hashCommitmentCreationPayload(payload),
      }),
    });
    await expect(executeCommitmentJob(job, recovered)).resolves.toEqual({
      status: "recovered",
      entityId: 77n,
    });
    expect(recovered.send).not.toHaveBeenCalled();
    await expect(
      executeCommitmentJob({ ...job, payload: { ...payload, metadata: undefined } }, deps)
    ).resolves.toMatchObject({ status: "sent" });
  });
});

describe("a promise the chain can no longer keep", () => {
  const creationJob = (
    overrides: Partial<CommitmentCreationPayload> = {}
  ): CommitmentJob<"commitment"> => ({
    id: "queued-promise",
    kind: "commitment",
    payload: commitmentPayload(overrides),
    chainId: 42161,
    moduleAddress: MODULE,
    userAddress: HOLDER,
  });
  const actionWindow = (startTime: bigint, endTime: bigint) =>
    vi.fn().mockResolvedValue({ startTime, endTime });
  const cycleWindow = (state: string, endTime: bigint | null) =>
    vi.fn().mockResolvedValue({ state, endTime });
  const actionClosed = { status: "refused", reason: "action-closed" };
  const cycleEnded = { status: "refused", reason: "cycle-ended" };
  const unreadable = { status: "waiting", reason: "windows-unavailable" };

  it.each([
    [
      "its action ended a second before the chain's time",
      { readActionWindow: actionWindow(1n, CHAIN_NOW - 1n) },
      actionClosed,
    ],
    [
      "the registry doesn't hold its action",
      { readActionWindow: actionWindow(0n, 0n) },
      actionClosed,
    ],
    [
      "its season is still Open past its end",
      { readCycleWindow: cycleWindow("OPEN", CHAIN_NOW - 1n) },
      cycleEnded,
    ],
    [
      "a steward closed its season",
      { readCycleWindow: cycleWindow("RECONCILED", CHAIN_NOW + 1n) },
      cycleEnded,
    ],
    [
      "it would otherwise wait for membership",
      {
        readActionWindow: actionWindow(1n, CHAIN_NOW - 1n),
        hasMembership: vi.fn().mockResolvedValue(null),
      },
      actionClosed,
    ],
    [
      "an action's window can't be read",
      { readActionWindow: vi.fn().mockRejectedValue(new Error("rpc down")) },
      unreadable,
    ],
    ["the chain's time can't be read", { readChainHead: undefined }, unreadable],
  ] as const)("holds back a promise when %s, and sends nothing", async (_label, overrides, expected) => {
    const deps = dependencies(overrides);
    await expect(executeCommitmentJob(creationJob(), deps)).resolves.toEqual(expected);
    expect(deps.send).not.toHaveBeenCalled();
  });

  it.each([
    [
      "its action takes work until the chain's time itself",
      {},
      { readActionWindow: actionWindow(1n, CHAIN_NOW) },
    ],
    [
      "its action hasn't opened yet",
      {},
      { readActionWindow: actionWindow(CHAIN_NOW + 60n, CHAIN_NOW + 120n) },
    ],
    ["its season has no end", {}, { readCycleWindow: cycleWindow("OPEN", null) }],
    // A season that can't be read would hold it, so one that belongs to none never reads one.
    [
      "it belongs to no season",
      { cycleId: 0n },
      { readCycleWindow: vi.fn().mockRejectedValue(new Error("no cycle 0")) },
    ],
  ] as const)("sends a promise when %s", async (_label, payload, overrides) => {
    const deps = dependencies(overrides);
    await expect(executeCommitmentJob(creationJob(payload), deps)).resolves.toMatchObject({
      status: "sent",
    });
    expect(deps.send).toHaveBeenCalledOnce();
  });

  it("still recognises a promise that reached the chain before its action closed", async () => {
    const job = creationJob();
    const deps = dependencies({
      readCommitmentId: vi.fn().mockResolvedValue(77n),
      readCommitment: vi.fn().mockResolvedValue({
        poolId: job.payload.poolId,
        creator: HOLDER,
        creationPayloadHash: hashCommitmentCreationPayload(job.payload),
      }),
      readActionWindow: actionWindow(1n, CHAIN_NOW - 1n),
    });

    await expect(executeCommitmentJob(job, deps)).resolves.toEqual({
      status: "recovered",
      entityId: 77n,
    });
    // A send already on record waits for its answer, however its windows read now.
    const pending = dependencies({ readActionWindow: actionWindow(1n, CHAIN_NOW - 1n) });
    await expect(
      executeCommitmentJob({ ...job, submittedTxHash: ZERO_HASH }, pending)
    ).resolves.toEqual({ status: "waiting", reason: "pending-first-send" });
    expect(pending.readActionWindow).not.toHaveBeenCalled();
    expect(deps.send).not.toHaveBeenCalled();
  });
});

describe("commitment offline job vocabulary", () => {
  it.each([
    ["submit", "submitForConfirmation"],
    ["confirm", "confirmFulfillment"],
  ] as const)("only maps %s to %s", (action, functionName) => {
    const payload = { action, commitmentId: 9n, gardenAddress: GARDEN };
    expect(buildCommitmentContractCall("confirmation", payload)).toEqual({
      functionName,
      args: [9n],
    });
  });

  it.each([
    undefined,
    "approve",
  ])("refuses an unrecognized stored confirmation step %s", async (action) => {
    const job = {
      id: "restored",
      kind: "confirmation",
      payload: { action, commitmentId: 9n, gardenAddress: GARDEN },
      chainId: 42161,
      moduleAddress: MODULE,
      userAddress: HOLDER,
    } as unknown as CommitmentJob<"confirmation">;
    const deps = dependencies();
    await expect(executeCommitmentJob(job, deps)).resolves.toEqual({
      status: "identity-conflict",
      reason: "invalid-confirmation-action",
    });
    expect(deps.send).not.toHaveBeenCalled();
    expect(() => buildCommitmentContractCall(job.kind, job.payload)).toThrow(
      /confirmation action/i
    );
  });

  it("contains the six frozen kinds and no online settlement/transfer kind", () => {
    expect(COMMITMENT_JOB_KINDS).toEqual([
      "commitmentSeries",
      "commitment",
      "claim",
      "evidence",
      "workLink",
      "confirmation",
    ]);
    expect(COMMITMENT_JOB_KINDS).not.toContain("settlement");
    expect(COMMITMENT_JOB_KINDS).not.toContain("funding");
    expect(COMMITMENT_JOB_KINDS).not.toContain("transfer");
  });
});

describe("stable offline identities", () => {
  it("matches the frozen Solidity creation hash for packed dynamic arrays", () => {
    expect(hashCommitmentCreationPayload(commitmentPayload())).toBe(
      "0x2f8301bb534e5086d62c3cd4706f9bfc1e2af673d982d76639874ea7b3ee1a11"
    );
  });

  it("derives deterministic non-zero keys scoped by chain, module, caller, and private id", () => {
    const series = createSeriesCreationRequestKey({
      chainId: 42161,
      moduleAddress: MODULE,
      holder: HOLDER,
      clientSeriesId: "series-local-1",
    });
    const commitment = createCommitmentCreationRequestKey({
      chainId: 42161,
      moduleAddress: MODULE,
      creator: HOLDER,
      clientCommitmentId: "commitment-local-1",
    });
    const work = createWorkLinkOperationKey({
      chainId: 42161,
      moduleAddress: MODULE,
      caller: HOLDER,
      clientOperationId: "work-link-local-1",
    });
    expect(series).toMatch(/^0x[0-9a-f]{64}$/);
    expect(commitment).toMatch(/^0x[0-9a-f]{64}$/);
    expect(work).toMatch(/^0x[0-9a-f]{64}$/);
    expect(new Set([series, commitment, work])).toHaveLength(3);
    expect(
      createSeriesCreationRequestKey({
        chainId: 42161,
        moduleAddress: MODULE,
        holder: HOLDER,
        clientSeriesId: "series-local-1",
      })
    ).toBe(series);
  });

  it("derives the persisted identity fields immediately before queue storage", () => {
    const series = prepareCommitmentJobPayload({
      kind: "commitmentSeries",
      payload: {
        clientSeriesId: "series-local-1",
        creationRequestKey: ZERO_HASH,
        poolId: 7n,
        gardenAddress: GARDEN,
        metadataCID: "bafy-series",
      },
      chainId: 42161,
      moduleAddress: MODULE,
      userAddress: HOLDER,
    });
    const commitment = prepareCommitmentJobPayload({
      kind: "commitment",
      payload: commitmentPayload({ creationRequestKey: ZERO_HASH }),
      chainId: 42161,
      moduleAddress: MODULE,
      userAddress: HOLDER,
    });
    const workLink = prepareCommitmentJobPayload({
      kind: "workLink",
      payload: {
        clientOperationId: "work-link-local-1",
        commitmentId: 9n,
        workUID: `0x${"ab".repeat(32)}`,
        requirementIndex: 2,
        operationKey: ZERO_HASH,
        gardenAddress: GARDEN,
      },
      chainId: 42161,
      moduleAddress: MODULE,
      userAddress: HOLDER,
    });
    expect(series.creationRequestKey).toBe(
      createSeriesCreationRequestKey({
        chainId: 42161,
        moduleAddress: MODULE,
        holder: HOLDER,
        clientSeriesId: "series-local-1",
      })
    );
    expect(commitment.creationRequestKey).toBe(
      createCommitmentCreationRequestKey({
        chainId: 42161,
        moduleAddress: MODULE,
        creator: HOLDER,
        clientCommitmentId: "commitment-local-1",
      })
    );
    expect(workLink.operationKey).toBe(
      createWorkLinkOperationKey({
        chainId: 42161,
        moduleAddress: MODULE,
        caller: HOLDER,
        clientOperationId: "work-link-local-1",
      })
    );
  });
});

describe("commitment series recovery", () => {
  const payload: CommitmentSeriesJobPayload = {
    clientSeriesId: "series-local-1",
    creationRequestKey: createSeriesCreationRequestKey({
      chainId: 42161,
      moduleAddress: MODULE,
      holder: HOLDER,
      clientSeriesId: "series-local-1",
    }),
    poolId: 7n,
    gardenAddress: GARDEN,
    metadataCID: "bafy-series",
  };
  const job: CommitmentJob<"commitmentSeries"> = {
    id: "job-1",
    kind: "commitmentSeries",
    payload,
    chainId: 42161,
    moduleAddress: MODULE,
    userAddress: HOLDER,
  };

  it("binds a canonical matching read-through without broadcasting", async () => {
    const send = vi.fn();
    const result = await executeCommitmentJob(job, {
      readSeriesId: vi.fn().mockResolvedValue(33n),
      readSeries: vi.fn().mockResolvedValue({
        poolId: 7n,
        createdBy: HOLDER,
        metadataCID: "changed-after-creation",
        creationPayloadHash: hashSeriesCreationPayload(7n, "bafy-series"),
      }),
      readPoolGarden: vi.fn().mockResolvedValue(GARDEN),
      readCommitmentId: vi.fn(),
      readCommitment: vi.fn(),
      readWorkLinkPayloadHash: vi.fn(),
      readActionWindow: vi.fn(),
      readCycleWindow: vi.fn(),
      send,
    });
    expect(result).toEqual({ status: "recovered", entityId: 33n });
    expect(send).not.toHaveBeenCalled();
  });

  it("fails terminally when a non-zero lookup does not match the persisted payload", async () => {
    const result = await executeCommitmentJob(job, {
      readSeriesId: vi.fn().mockResolvedValue(33n),
      readSeries: vi.fn().mockResolvedValue({
        poolId: 8n,
        createdBy: HOLDER,
        metadataCID: "bafy-series",
        creationPayloadHash: hashSeriesCreationPayload(8n, "bafy-series"),
      }),
      readPoolGarden: vi.fn().mockResolvedValue(GARDEN),
      readCommitmentId: vi.fn(),
      readCommitment: vi.fn(),
      readWorkLinkPayloadHash: vi.fn(),
      readActionWindow: vi.fn(),
      readCycleWindow: vi.fn(),
      send: vi.fn(),
    });
    expect(result).toEqual({ status: "identity-conflict", reason: "series-payload-mismatch" });
  });

  it("does not rebroadcast while a first send is awaiting read-through materialization", async () => {
    const send = vi.fn();
    const result = await executeCommitmentJob(
      { ...job, submittedTxHash: `0x${"56".repeat(32)}` },
      dependencies({ readSeriesId: vi.fn().mockResolvedValue(0n), send })
    );
    expect(result).toEqual({ status: "waiting", reason: "pending-first-send" });
    expect(send).not.toHaveBeenCalled();
  });
});

describe("commitment creation recovery", () => {
  const job = (payload = commitmentPayload()): CommitmentJob<"commitment"> => ({
    id: "job-commitment",
    kind: "commitment",
    payload,
    chainId: 42161,
    moduleAddress: MODULE,
    userAddress: HOLDER,
  });

  it("waits for a series dependency without reading or sending the commitment", async () => {
    const readCommitmentId = vi.fn();
    const send = vi.fn();
    const result = await executeCommitmentJob(
      job(
        commitmentPayload({
          commitmentSeriesId: 0n,
          commitmentSeriesClientId: "series-local-1",
        })
      ),
      dependencies({
        resolveSeriesId: vi.fn().mockResolvedValue(null),
        readCommitmentId,
        send,
      })
    );
    expect(result).toEqual({ status: "waiting", reason: "series-not-materialized" });
    expect(readCommitmentId).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("binds an exact canonical commitment and rejects the same key with another payload", async () => {
    const payload = commitmentPayload();
    const exact = await executeCommitmentJob(
      job(payload),
      dependencies({
        readCommitmentId: vi.fn().mockResolvedValue(91n),
        readCommitment: vi.fn().mockResolvedValue({
          poolId: payload.poolId,
          creator: HOLDER,
          creationPayloadHash: hashCommitmentCreationPayload(payload),
        }),
      })
    );
    const conflict = await executeCommitmentJob(
      job(payload),
      dependencies({
        readCommitmentId: vi.fn().mockResolvedValue(91n),
        readCommitment: vi.fn().mockResolvedValue({
          poolId: payload.poolId,
          creator: HOLDER,
          creationPayloadHash: hashCommitmentCreationPayload(
            commitmentPayload({ declaredUnitValue: 26n })
          ),
        }),
      })
    );
    expect(exact).toEqual({ status: "recovered", entityId: 91n });
    expect(conflict).toEqual({
      status: "identity-conflict",
      reason: "commitment-payload-mismatch",
    });
  });

  it("holds a submitted commitment until the canonical lookup materializes", async () => {
    const send = vi.fn();
    const result = await executeCommitmentJob(
      { ...job(), submittedTxHash: `0x${"78".repeat(32)}` },
      dependencies({ send })
    );
    expect(result).toEqual({ status: "waiting", reason: "pending-first-send" });
    expect(send).not.toHaveBeenCalled();
  });
});

describe("work-link recovery", () => {
  const payload: WorkLinkJobPayload = {
    clientOperationId: "work-link-local-1",
    commitmentId: 9n,
    workUID: `0x${"ab".repeat(32)}`,
    requirementIndex: 2,
    gardenAddress: GARDEN,
    operationKey: createWorkLinkOperationKey({
      chainId: 42161,
      moduleAddress: MODULE,
      caller: HOLDER,
      clientOperationId: "work-link-local-1",
    }),
  };

  it("treats an exact prior operation as complete even after a later unlink", async () => {
    const result = await executeCommitmentJob(
      {
        id: "job-work",
        kind: "workLink",
        payload,
        chainId: 42161,
        moduleAddress: MODULE,
        userAddress: HOLDER,
      },
      {
        readSeriesId: vi.fn(),
        readSeries: vi.fn(),
        readPoolGarden: vi.fn(),
        readCommitmentId: vi.fn(),
        readCommitment: vi.fn(),
        readWorkLinkPayloadHash: vi
          .fn()
          .mockResolvedValue(hashWorkLinkPayload(payload.commitmentId, payload.workUID, 2)),
        readWorkLinkCommitmentState: vi.fn().mockResolvedValue({
          state: 4,
          contributorsFrozen: true,
        }),
        readActionWindow: vi.fn(),
        readCycleWindow: vi.fn(),
        send: vi.fn(),
      }
    );
    expect(result).toEqual({ status: "recovered" });
  });

  it("rejects operation-key reuse for a different Work-link payload", async () => {
    const result = await executeCommitmentJob(
      {
        id: "job-work",
        kind: "workLink",
        payload,
        chainId: 42161,
        moduleAddress: MODULE,
        userAddress: HOLDER,
      },
      dependencies({
        readWorkLinkPayloadHash: vi
          .fn()
          .mockResolvedValue(hashWorkLinkPayload(payload.commitmentId, payload.workUID, 3)),
        readWorkLinkCommitmentState: vi.fn().mockResolvedValue({
          state: 4,
          contributorsFrozen: true,
        }),
      })
    );
    expect(result).toEqual({
      status: "identity-conflict",
      reason: "work-link-payload-mismatch",
    });
  });

  it("waits rather than declaring membership loss when the role read is unavailable", async () => {
    const result = await executeCommitmentJob(
      {
        id: "job-work",
        kind: "workLink",
        payload,
        chainId: 42161,
        moduleAddress: MODULE,
        userAddress: HOLDER,
      },
      dependencies({ hasMembership: vi.fn().mockResolvedValue(null) })
    );
    expect(result).toEqual({ status: "waiting", reason: "membership-unavailable" });
  });
});

describe("membership preflight covers every membership-gated act", () => {
  const SENT = `0x${"12".repeat(32)}`;
  const gated = [
    {
      kind: "claim" as const,
      payload: { commitmentId: 9n, kind: 1, gardenContext: GARDEN, gardenAddress: GARDEN },
    },
    {
      kind: "evidence" as const,
      payload: {
        commitmentId: 9n,
        cid: "bafy-proof",
        creditedContributors: [HOLDER],
        gardenAddress: GARDEN,
      },
    },
    {
      kind: "workLink" as const,
      payload: {
        clientOperationId: "work-link-local-1",
        commitmentId: 9n,
        workUID: `0x${"ab".repeat(32)}` as const,
        requirementIndex: 0,
        operationKey: createWorkLinkOperationKey({
          chainId: 42161,
          moduleAddress: MODULE,
          caller: HOLDER,
          clientOperationId: "work-link-local-1",
        }),
        gardenAddress: GARDEN,
      },
    },
    {
      kind: "confirmation" as const,
      payload: { action: "confirm" as const, commitmentId: 9n, gardenAddress: GARDEN },
    },
  ];
  const jobFor = (entry: (typeof gated)[number]): CommitmentJob =>
    ({
      id: `job-${entry.kind}`,
      kind: entry.kind,
      payload: entry.payload,
      chainId: 42161,
      moduleAddress: MODULE,
      userAddress: HOLDER,
    }) as CommitmentJob;

  it.each(
    gated
  )("holds a $kind job as waiting while the account has no hat in its garden", async (entry) => {
    const send = vi.fn();
    const hasMembership = vi.fn().mockResolvedValue(false);
    const result = await executeCommitmentJob(jobFor(entry), dependencies({ hasMembership, send }));

    expect(result).toEqual(
      entry.kind === "workLink"
        ? { status: "identity-conflict", reason: "membership-lost" }
        : { status: "waiting", reason: "membership-unavailable" }
    );
    expect(hasMembership).toHaveBeenCalledWith(GARDEN, HOLDER);
    expect(send).not.toHaveBeenCalled();
  });

  it.each(gated)("sends a $kind job once membership is confirmed", async (entry) => {
    const send = vi.fn().mockResolvedValue(SENT);
    const result = await executeCommitmentJob(
      jobFor(entry),
      dependencies({ hasMembership: vi.fn().mockResolvedValue(true), send })
    );

    expect(result).toEqual({ status: "sent", txHash: SENT });
    expect(send).toHaveBeenCalledTimes(1);
  });

  // The app's Confirm, the admin promise dialog's ordinary Confirm and Review's own
  // rows all queue the flag isConfirmerByAccount gives. A confirmation the chain takes
  // by account (CreditLib.isOrdinaryConfirmer) must not wait on a role lost after it
  // was queued; one it takes through the garden's Hat keeps the gated wait above.
  it.each<[string, "sends" | "waits", Partial<CommitmentReadModel>]>([
    ["a Request's creator", "sends", { direction: "REQUEST", creator: HOLDER }],
    [
      "the person who took up an Offer",
      "sends",
      { direction: "OFFER", counterpartyKind: "INDIVIDUAL", counterparty: HOLDER },
    ],
    ["a named confirmer", "sends", { confirmers: [HOLDER] }],
    [
      "a steward of the garden that took up an Offer",
      "waits",
      { direction: "OFFER", counterpartyKind: "GARDEN", counterparty: GARDEN },
    ],
  ])("after the garden role is gone, %s's queued confirmation %s", async (_who, outcome, terms) => {
    const confirmation = {
      id: "job-confirmation",
      kind: "confirmation",
      payload: {
        action: "confirm",
        commitmentId: 9n,
        gardenAddress: GARDEN,
        membershipNotRequired: isConfirmerByAccount(commitmentFixture(terms), HOLDER),
      },
      chainId: 42161,
      moduleAddress: MODULE,
      userAddress: HOLDER,
    } as CommitmentJob;
    const send = vi.fn().mockResolvedValue(SENT);
    const hasMembership = vi.fn().mockResolvedValue(false);

    const result = await executeCommitmentJob(confirmation, dependencies({ hasMembership, send }));

    expect(result).toEqual(
      outcome === "sends"
        ? { status: "sent", txHash: SENT }
        : { status: "waiting", reason: "membership-unavailable" }
    );
    expect(hasMembership).toHaveBeenCalledTimes(outcome === "sends" ? 0 : 1);
  });

  it("still sends a job queued before the garden rode along, rather than stranding it", async () => {
    // Persisted before 2026-08-21: no gardenAddress on the record. It keeps
    // the behaviour it was queued with, a send with no preflight, instead of
    // waiting on a garden it cannot name.
    const legacy = {
      id: "job-legacy",
      kind: "confirmation",
      payload: { action: "confirm", commitmentId: 9n },
      chainId: 42161,
      moduleAddress: MODULE,
      userAddress: HOLDER,
    } as unknown as CommitmentJob;
    const send = vi.fn().mockResolvedValue(SENT);
    const hasMembership = vi.fn().mockResolvedValue(false);

    const result = await executeCommitmentJob(legacy, dependencies({ hasMembership, send }));

    expect(result).toEqual({ status: "sent", txHash: SENT });
    expect(hasMembership).not.toHaveBeenCalled();
  });
});

describe("proof is attached only once it has a CID", () => {
  it("holds an evidence job whose document has not been published yet", async () => {
    const send = vi.fn();
    const result = await executeCommitmentJob(
      {
        id: "job-proof",
        kind: "evidence",
        payload: {
          clientEvidenceId: "proof-1",
          commitmentId: 9n,
          creditedContributors: [HOLDER],
          gardenAddress: GARDEN,
          note: "Beds cleared",
        },
        chainId: 42161,
        moduleAddress: MODULE,
        userAddress: HOLDER,
      },
      dependencies({ hasMembership: vi.fn().mockResolvedValue(true), send })
    );

    expect(result).toEqual({ status: "waiting", reason: "evidence-unpublished" });
    expect(send).not.toHaveBeenCalled();
  });
});

describe("queue identity for acts that name a commitment", () => {
  async function drain() {
    for (const job of await jobQueueDB.getAllJobsUnfiltered()) {
      await jobQueueDB.deleteJob(job.id);
    }
  }
  beforeEach(drain);
  afterEach(drain);

  const meta = { chainId: 42161 };

  it("returns the existing job when the same claim is enqueued twice", async () => {
    const payload = { commitmentId: 9n, kind: 1, gardenContext: GARDEN, gardenAddress: GARDEN };
    const first = await jobQueue.addJob("claim", payload, HOLDER, meta);
    const second = await jobQueue.addJob("claim", { ...payload }, HOLDER, meta);

    expect(second).toBe(first);
    expect(await jobQueueDB.getJobs({ userAddress: HOLDER, kind: "claim" })).toHaveLength(1);
  });

  it("does not persist a confirmation without a chosen action", async () => {
    const payload = { commitmentId: 9n, gardenAddress: GARDEN };
    // @ts-expect-error Simulate an untyped caller at the queue boundary.
    await expect(jobQueue.addJob("confirmation", payload, HOLDER, meta)).rejects.toThrow(
      /confirmation action/i
    );
    expect(await jobQueueDB.getJobs({ userAddress: HOLDER, kind: "confirmation" })).toEqual([]);
  });

  it("returns the existing job when the same confirmation is enqueued twice", async () => {
    const payload = { action: "confirm" as const, commitmentId: 9n, gardenAddress: GARDEN };
    const first = await jobQueue.addJob("confirmation", payload, HOLDER, meta);
    const second = await jobQueue.addJob("confirmation", { ...payload }, HOLDER, meta);

    expect(second).toBe(first);
    expect(await jobQueueDB.getJobs({ userAddress: HOLDER, kind: "confirmation" })).toHaveLength(1);
  });

  it("keeps submit and confirm on one commitment as two different acts", async () => {
    const submit = await jobQueue.addJob(
      "confirmation",
      { action: "submit", commitmentId: 9n, gardenAddress: GARDEN },
      HOLDER,
      meta
    );
    const confirm = await jobQueue.addJob(
      "confirmation",
      { action: "confirm", commitmentId: 9n, gardenAddress: GARDEN },
      HOLDER,
      meta
    );

    expect(confirm).not.toBe(submit);
  });

  it("refuses a different payload behind the same identity instead of replacing it", async () => {
    const payload = commitmentPayload({ creationRequestKey: ZERO_HASH });
    await jobQueue.addJob("commitment", payload, HOLDER, meta);

    await expect(
      jobQueue.addJob("commitment", { ...payload, targetUnits: 11n }, HOLDER, meta)
    ).rejects.toThrow(/offline_job_identity_conflict/);
  });

  describe("a creation placed again", () => {
    // As the composer builds it: the words ride the job, and the CID is still empty.
    const composed = (overrides: Partial<CommitmentCreationPayload> = {}) =>
      commitmentPayload({
        creationRequestKey: ZERO_HASH,
        metadataCID: "",
        metadata: { version: 1, title: "Ten hours of weeding" },
        ...overrides,
      });

    /** The first press, after a send that failed once the executor had published the words. */
    async function queueFailedFirstPress() {
      const first = await jobQueue.addJob("commitment", composed(), HOLDER, meta);
      const stored = (await jobQueueDB.getJob(first))!;
      await jobQueueDB.updateJob({
        ...stored,
        attempts: 1,
        lastError: "Network switch rejected.",
        payload: { ...(stored.payload as object), metadataCID: "bafy-published" },
      });
      return first;
    }

    it("is the queued job, sent as it was queued, when only the clock and the published words differ", async () => {
      const first = await queueFailedFirstPress();

      // Ninety seconds later the same answers build a later deadline and no CID.
      const again = await jobQueue.addJob(
        "commitment",
        composed({ dueDate: 2_000_000_090n }),
        HOLDER,
        meta
      );

      expect(again).toBe(first);
      const queued = await jobQueueDB.getJobs({ userAddress: HOLDER, kind: "commitment" });
      expect(queued).toHaveLength(1);
      expect(queued[0]?.payload).toMatchObject({
        dueDate: 2_000_000_000n,
        metadataCID: "bafy-published",
      });
    });

    it.each([
      ["an answer changed", { dueDate: 2_000_000_090n, targetUnits: 11n }],
      ["the words changed", { metadata: { version: 1, title: "Twelve hours of weeding" } }],
      ["the deadline moved by a day", { dueDate: 2_000_086_400n }],
      ["the deadline moved earlier", { dueDate: 1_999_999_999n }],
    ] as const)("is refused when %s, and the queued job is left as it was", async (_case, change) => {
      const first = await queueFailedFirstPress();

      await expect(jobQueue.addJob("commitment", composed(change), HOLDER, meta)).rejects.toThrow(
        /offline_job_identity_conflict/
      );

      const queued = await jobQueueDB.getJobs({ userAddress: HOLDER, kind: "commitment" });
      expect(queued.map((job) => job.id)).toEqual([first]);
      expect(queued[0]?.payload).toMatchObject({ dueDate: 2_000_000_000n, targetUnits: 10n });
    });
  });

  it("refuses the same claim under a different garden rather than quietly taking the second", async () => {
    const payload = { commitmentId: 9n, kind: 1, gardenContext: GARDEN, gardenAddress: GARDEN };
    await jobQueue.addJob("claim", payload, HOLDER, meta);

    await expect(
      jobQueue.addJob("claim", { ...payload, gardenAddress: OTHER }, HOLDER, meta)
    ).rejects.toThrow(/offline_job_identity_conflict/);
  });

  it("lets a terminally failed act be enqueued afresh rather than deduped against the corpse", async () => {
    const payload = { commitmentId: 9n, kind: 1, gardenContext: GARDEN, gardenAddress: GARDEN };
    const first = await jobQueue.addJob("claim", payload, HOLDER, meta);
    const stored = await jobQueueDB.getJob(first);
    await jobQueueDB.updateJob({ ...stored!, attempts: 5 });

    const retry = await jobQueue.addJob("claim", { ...payload }, HOLDER, meta);

    expect(retry).not.toBe(first);
  });
});

describe("a dead creation can be retried or discarded, never quietly", () => {
  async function drain() {
    for (const job of await jobQueueDB.getAllJobsUnfiltered()) {
      await jobQueueDB.deleteJob(job.id);
    }
  }
  beforeEach(drain);
  afterEach(drain);

  const meta = { chainId: 42161 };

  it("retrying resets the attempts and clears the last error, keeping the same record", async () => {
    const id = await jobQueue.addJob(
      "commitment",
      commitmentPayload({ creationRequestKey: ZERO_HASH }),
      HOLDER,
      meta
    );
    const stored = (await jobQueueDB.getJob(id))!;
    await jobQueueDB.updateJob({
      ...stored,
      attempts: 5,
      lastError: "revert",
      meta: { ...stored.meta, waitingForDependency: true },
    });

    await jobQueue.retryJob(id);

    const retried = (await jobQueueDB.getJob(id))!;
    expect(retried.attempts).toBe(0);
    expect(retried.lastError).toBeUndefined();
    expect(retried.meta?.waitingForDependency).toBe(false);
    // Same job, same identity: a retry is not a second commitment.
    expect(retried.payload).toEqual(stored.payload);
  });

  it("discarding removes the local record and nothing else", async () => {
    const id = await jobQueue.addJob(
      "commitment",
      commitmentPayload({ creationRequestKey: ZERO_HASH }),
      HOLDER,
      meta
    );
    await jobQueue.discardJob(id);

    expect(await jobQueueDB.getJob(id)).toBeUndefined();
  });
});
