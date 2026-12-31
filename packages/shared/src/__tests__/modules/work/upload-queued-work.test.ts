/** @vitest-environment node */
import { webcrypto } from "node:crypto";
import { type AbiParameter, decodeAbiParameters, type Hex } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EASConfig } from "../../../config/blockchain";
import { initializeIpfsFromEnv } from "../../../modules/data/ipfs/client";
import {
  type ContractCall,
  ReceiptWaitLimitError,
  TransactionRevertedError,
  type TransactionSender,
} from "../../../modules/transactions/types";
import { SimulationRejected } from "../../../modules/work/simulation-rejected";
import { UploadPolicyRequiredError } from "../../../modules/work/upload-policy";
import {
  UploadItemAlreadyDone,
  UploadItemUnchecked,
} from "../../../modules/work/upload-item-refusals";
import { uploadKindOf } from "../../../modules/work/upload-kinds";
import {
  uploadQueuedWork,
  type UploadQueuedWorkPorts,
} from "../../../modules/work/upload-queued-work";
import { queuedUploadStatus } from "../../../modules/work/upload-state";
import { retainedWorkBroadcast } from "../../../modules/work/work-confirmation";
import type { Job, SendCheckpoint, WorkJobPayload } from "../../../types/job-queue";
import type { WorkUploadCheckpoint } from "../../../types/work-media";
import {
  bytesOf,
  cameraPhoto,
  cleanPhoto,
  leakedCameraDetails,
  photoFile,
} from "../../test-utils/photo-fixtures";
import { leakedRecorderDetails, videoFile, videoVariants } from "../../test-utils/video-fixtures";
import {
  QUEUED_JOB_GARDEN,
  QUEUED_JOB_USER,
  queuedDecisionJob,
  queuedTakeUpChain,
  queuedWorkJob,
} from "../../test-utils/queued-jobs";
import { createMockTransactionSender } from "../../test-utils/transaction-fakes";
import { sendLockName, stubWebLocks } from "../../test-utils/web-locks";

// The suite-wide EAS SDK double encodes nothing. Here a work attestation carries its
// fields, so the media it names can be read back out of the call that goes out.
vi.mock("@ethereum-attestation-service/eas-sdk", async (importOriginal) => {
  const { encodeAbiParameters } = await vi.importActual<typeof import("viem")>("viem");
  class SchemaEncoder {
    encodeData(fields: Array<{ name: string; type: string; value: unknown }>) {
      return encodeAbiParameters(
        fields.map(({ name, type }) => ({ name, type })) as AbiParameter[],
        fields.map(({ value }) => value) as never
      );
    }
  }
  return { ...(await importOriginal<Record<string, unknown>>()), SchemaEncoder };
});

const USER = QUEUED_JOB_USER;
const GARDEN = QUEUED_JOB_GARDEN;
const OPERATION = `0x${"cd".repeat(32)}` as const;
const TX = `0x${"ab".repeat(32)}` as const;
const EAS_CONFIG = {
  EAS: { address: "0x5555555555555555555555555555555555555555" },
  WORK: { uid: `0x${"66".repeat(32)}`, schema: "" },
  WORK_APPROVAL: { uid: `0x${"77".repeat(32)}`, schema: "" },
  ASSESSMENT: { uid: `0x${"00".repeat(32)}`, schema: "" },
  ASSESSMENT_V3: { uid: `0x${"00".repeat(32)}`, schema: "" },
  SCHEMA_REGISTRY: { address: "0x8888888888888888888888888888888888888888" },
} satisfies EASConfig;
const READY = { preparation: { status: "ready", checkedAt: "2026-09-17T09:00:00.000Z" } };

// Each item's feedback is its own, so it can be recognised in the call that goes out.
let sequence = 0;
function work(meta: Job["meta"] = READY): Job {
  sequence += 1;
  return queuedWorkJob({
    id: `work-${sequence}`,
    meta,
    payload: {
      feedback: `work ${sequence}`,
      clientWorkId: `client-${sequence}`,
      uploadCheckpoint: { submittedAt: "2026-09-17T09:00:00.000Z", files: {} },
    },
  });
}

function decision(): Job {
  sequence += 1;
  return queuedDecisionJob({ id: `decision-${sequence}`, meta: READY });
}

function harness(jobs: Job[], overrides: Partial<UploadQueuedWorkPorts> = {}) {
  const store = new Map(jobs.map((job) => [job.id, structuredClone(job)]));
  const released = vi.fn();
  const resumed = vi.fn();
  const ports: UploadQueuedWorkPorts = {
    confirmOnline: vi.fn(async () => true),
    suspendPreparation: vi.fn(async () => resumed),
    listJobs: async () => [...store.values()].map((job) => structuredClone(job)),
    getJob: async (id) => structuredClone(store.get(id)),
    acquire: async (ids) =>
      new Map(ids.map((id) => [id, { token: id, assertOwned: vi.fn(), release: released }])),
    hold: () => () => undefined,
    save: vi.fn(async (_claim, id, amend) => {
      const stored = store.get(id);
      if (!stored) throw new Error("submission-ownership-changed");
      amend(stored);
    }),
    // Each kind's own attestation is proven in upload-kinds.test.ts; here a job's
    // data only has to be recognisable in the call that goes out.
    attestation: vi.fn(async (job: Job) => ({
      schema: (job.kind === "work" ? EAS_CONFIG.WORK.uid : EAS_CONFIG.WORK_APPROVAL.uid) as Hex,
      gardenAddress: GARDEN as Hex,
      attestationData:
        job.kind === "work"
          ? (`0x${Buffer.from((job.payload as WorkJobPayload).feedback).toString("hex")}` as Hex)
          : (`0x${"ee".repeat(8)}` as Hex),
    })),
    easConfig: () => EAS_CONFIG,
    simulate: vi.fn(async () => undefined),
    processJob: vi.fn(async () => ({ success: true, txHash: TX })),
    now: () => Date.parse("2026-09-17T10:00:00.000Z"),
    receiptWaitLimitMs: 120_000,
    receiptWaitLimitReached: vi.fn(),
    ...overrides,
  };
  return { ports, store, released, resumed };
}

const upload = (ports: UploadQueuedWorkPorts, sender: TransactionSender) =>
  uploadQueuedWork({ userAddress: USER, chainId: 42161, sender }, ports);

const sendOf = (store: Map<string, Job>, id: string): SendCheckpoint | undefined => {
  const job = store.get(id)!;
  return job.kind === "work"
    ? (job.payload as WorkJobPayload).uploadCheckpoint
    : (job.payload as { sendCheckpoint?: SendCheckpoint }).sendCheckpoint;
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Upload all", () => {
  it("uploads only the selected decision when opened from its work detail", async () => {
    const first = decision();
    const second = decision();
    const { ports } = harness([first, second]);
    const sender = createMockTransactionSender();

    await expect(
      uploadQueuedWork({ userAddress: USER, chainId: 42161, sender, jobIds: [second.id] }, ports)
    ).resolves.toEqual({ status: "uploaded", sent: 1, flagged: 0 });
    expect(ports.attestation).toHaveBeenCalledOnce();
    expect(ports.attestation).toHaveBeenCalledWith(
      expect.objectContaining({ id: second.id }),
      expect.anything()
    );
    expect(ports.processJob).toHaveBeenCalledWith(second.id, {
      transactionSender: sender,
      explicit: true,
    });
    expect(ports.processJob).not.toHaveBeenCalledWith(first.id, expect.anything());
  });

  it("leaves a prepared work behind its take-up, and sends it once the take-up has landed", async () => {
    const chain = queuedTakeUpChain();
    const { ports, store } = harness([chain.claim, { ...chain.work, meta: READY }]);
    const sender = createMockTransactionSender();

    await expect(upload(ports, sender)).resolves.toEqual({ status: "nothing-ready" });
    expect(sender.sendContractCall).not.toHaveBeenCalled();

    store.delete(chain.claim.id);
    await expect(upload(ports, sender)).resolves.toEqual({
      status: "uploaded",
      sent: 1,
      flagged: 0,
    });
  });

  // Upload all sends outside the processor, so it tells each item's screen itself (PRD-1552).
  it("tells each item's screen where the one send stands, and lets go once each is finished", async () => {
    const jobs = [work(), work()];
    const seen: Array<[string, string | null]> = [];
    const reportStage = vi.fn((job: Job, stage: string | null) => seen.push([job.id, stage]));
    const processJob = vi.fn(async (id: string) => {
      seen.push([id, "finished"]);
      return { success: true, txHash: TX };
    });
    const { ports } = harness(jobs, { reportStage, processJob });
    const sender = createMockTransactionSender({ authMode: "wallet" });
    vi.mocked(sender.sendContractCall).mockImplementation(async (_call, options) => {
      await options?.onBeforeBroadcast?.();
      await options?.onBroadcast?.(TX);
      return { hash: TX, sponsored: false };
    });

    await expect(upload(ports, sender)).resolves.toMatchObject({ status: "uploaded", sent: 2 });
    // Each item keeps saying confirming until the queue has finished it, never sent and stuck.
    expect(seen).toEqual([
      [jobs[0]!.id, "wallet"],
      [jobs[1]!.id, "wallet"],
      [jobs[0]!.id, "confirming"],
      [jobs[1]!.id, "confirming"],
      [jobs[0]!.id, "finished"],
      [jobs[0]!.id, null],
      [jobs[1]!.id, "finished"],
      [jobs[1]!.id, null],
    ]);
  });

  // The confirmation pass may already hold an item: it lets go when it finishes, not Upload all.
  it("leaves an item another holder is finishing at confirming for that holder to let go", async () => {
    const jobs = [work(), work()];
    const reportStage = vi.fn();
    const processJob = vi.fn(async (id: string) =>
      id === jobs[1]!.id
        ? { success: false, skipped: true, error: "already-processing" }
        : { success: true, txHash: TX }
    );
    const { ports } = harness(jobs, { reportStage, processJob });
    const sender = createMockTransactionSender({ authMode: "wallet" });
    vi.mocked(sender.sendContractCall).mockImplementation(async (_call, options) => {
      await options?.onBroadcast?.(TX);
      return { hash: TX, sponsored: false };
    });

    await upload(ports, sender);
    const lettingGo = reportStage.mock.calls.filter(([, stage]) => stage === null);
    expect(lettingGo.map(([job]) => job.id)).toEqual([jobs[0]!.id]);
  });

  it("refuses on an unconfirmed connection before claiming anything", async () => {
    const { ports } = harness([work()], { confirmOnline: vi.fn(async () => false) });
    const sender = createMockTransactionSender();

    await expect(upload(ports, sender)).resolves.toEqual({ status: "connection-unconfirmed" });
    expect(ports.suspendPreparation).not.toHaveBeenCalled();
    expect(sender.sendContractCall).not.toHaveBeenCalled();
  });

  it("sends every ready work and decision as one UserOperation, recording the send on each first", async () => {
    const jobs = [work(), work(), decision()];
    const { ports, store, released, resumed } = harness(jobs);
    const sender = createMockTransactionSender();
    const recordedBeforeSend: Array<SendCheckpoint | undefined> = [];
    vi.mocked(sender.sendContractCall).mockImplementation(async (call, options) => {
      await options?.onBeforeBroadcast?.({ kind: "user-operation", hash: OPERATION });
      recordedBeforeSend.push(...jobs.map(({ id }) => sendOf(store, id)));
      await options?.onBroadcastReference?.({ kind: "user-operation", hash: OPERATION });
      await options?.onBroadcast?.(TX);
      expect(call.functionName).toBe("multiAttest");
      return { hash: TX, sponsored: true };
    });

    await expect(upload(ports, sender)).resolves.toEqual({
      status: "uploaded",
      sent: 3,
      flagged: 0,
    });

    expect(sender.sendContractCall).toHaveBeenCalledOnce();
    const [call] = vi.mocked(sender.sendContractCall).mock.calls[0];
    expect(call).toMatchObject({ account: USER, chainId: 42161 });
    expect(
      (call.args[0] as Array<{ schema: string; data: unknown[] }>).map((group) => [
        group.schema,
        group.data.length,
      ])
    ).toEqual([
      [EAS_CONFIG.WORK.uid, 2],
      [EAS_CONFIG.WORK_APPROVAL.uid, 1],
    ]);
    // Every item carried the intent before the operation could reach the network.
    expect(recordedBeforeSend).toEqual(
      jobs.map(() =>
        expect.objectContaining({
          broadcastPending: true,
          broadcast: { kind: "user-operation", hash: OPERATION },
        })
      )
    );
    for (const { id } of jobs) {
      expect(sendOf(store, id)).toMatchObject({ transactionHash: TX, broadcastPending: false });
      expect(ports.processJob).toHaveBeenCalledWith(id, {
        transactionSender: sender,
        explicit: true,
      });
    }
    expect(released).toHaveBeenCalledTimes(3);
    expect(resumed).toHaveBeenCalledOnce();
  });

  it("sends a wallet's items as one transaction, and splits a long queue into calls within the limit", async () => {
    const wallet = harness(Array.from({ length: 12 }, () => work()));
    const walletSender = createMockTransactionSender({ authMode: "wallet" });

    await upload(wallet.ports, walletSender);
    expect(walletSender.sendContractCall).toHaveBeenCalledTimes(2);

    const passkey = harness(Array.from({ length: 7 }, () => work()));
    const passkeySender = createMockTransactionSender();
    await upload(passkey.ports, passkeySender);
    const sizes = vi
      .mocked(passkeySender.sendContractCall)
      .mock.calls.map(
        ([call]) => (call.args[0] as Array<{ data: unknown[] }>)[0]?.data?.length ?? 1
      );
    expect(sizes).toEqual([5, 2]);
  });

  it("sends only ready items", async () => {
    const ready = work();
    const blocked = work({
      preparation: { status: "blocked", reason: "ActionExpired", checkedAt: "x" },
    });
    const preparing = work({});
    const { ports } = harness([ready, blocked, preparing]);
    const sender = createMockTransactionSender();

    await expect(upload(ports, sender)).resolves.toMatchObject({ status: "uploaded", sent: 1 });
    expect(sender.sendContractCall.mock.calls[0][0].functionName).toBe("attest");
  });

  it.each([
    ["a completed job", { synced: true }],
    ["another account", { userAddress: GARDEN }],
    ["another chain", { chainId: 11155111 }],
  ] as const)("skips %s found when re-reading under the claim", async (_case, change) => {
    const queued = work();
    const { ports, released } = harness([queued], {
      getJob: async () => ({ ...queued, ...change }),
    });
    const sender = createMockTransactionSender();
    await expect(upload(ports, sender)).resolves.toMatchObject({ status: "nothing-sent" });
    expect(ports.attestation).not.toHaveBeenCalled();
    expect(sender.sendContractCall).not.toHaveBeenCalled();
    expect(released).toHaveBeenCalledOnce();
  });

  it("leaves another account's decision out of an embedded upload", async () => {
    const own = decision();
    const { ports } = harness([own, { ...decision(), userAddress: GARDEN }]);
    const sender = createMockTransactionSender({ authMode: "embedded" });
    await expect(upload(ports, sender)).resolves.toMatchObject({ status: "uploaded", sent: 1 });
    expect(ports.processJob).toHaveBeenCalledOnce();
    expect(vi.mocked(ports.processJob).mock.calls[0][0]).toBe(own.id);
  });

  it.each([
    "prompt",
    "chain read",
    "intent write",
  ])("stops before broadcast when the account changes during the %s", async (phase) => {
    let switched = false;
    const queued = work();
    const { ports, store, released } = harness([queued], {
      readChainHead: async () => {
        if (phase === "chain read") switched = true;
        return { number: 100n, timestamp: 1234 };
      },
    });
    const sender = createMockTransactionSender();
    const save = ports.save;
    ports.save = async (...args) => {
      const result = await save(...args);
      if (phase === "intent write") switched = true;
      return result;
    };
    const sent = vi.fn();
    sender.assertOwnership = vi.fn(async () => {
      if (switched) throw new Error("submission-ownership-changed");
    });
    sender.sendContractCall.mockImplementation(async (_call, options) => {
      await options?.assertOwnership?.();
      if (phase === "prompt") switched = true;
      await options?.onBeforeBroadcast?.();
      sent();
      return { hash: TX, sponsored: true };
    });
    await expect(upload(ports, sender)).resolves.toMatchObject({ status: "failed", sent: 0 });
    expect(sender.assertOwnership).toHaveBeenCalledWith(USER, 42161);
    expect(sent).not.toHaveBeenCalled();
    expect(queuedUploadStatus(store.get(queued.id)!)).toEqual({ state: "ready" });
    expect(released).toHaveBeenCalledOnce();
  });

  it("leaves ready work on another chain out of the selected chain's send", async () => {
    const selected = work();
    const otherChain = work();
    otherChain.chainId = 11155111;
    const { ports } = harness([selected, otherChain]);
    const acquire = vi.spyOn(ports, "acquire");
    const sender = createMockTransactionSender();

    await expect(upload(ports, sender)).resolves.toEqual({
      status: "uploaded",
      sent: 1,
      flagged: 0,
    });
    expect(acquire).toHaveBeenCalledWith([selected.id]);
    expect(ports.processJob).toHaveBeenCalledWith(selected.id, {
      transactionSender: sender,
      explicit: true,
    });
    expect(ports.processJob).not.toHaveBeenCalledWith(otherChain.id, expect.anything());
  });

  it("flags the item the chain refuses and sends the rest", async () => {
    const [good, ended] = [work(), work()];
    const { ports, store } = harness([good, ended], {
      simulate: vi.fn(async (call: ContractCall) => {
        const refused =
          call.functionName === "multiAttest" ||
          JSON.stringify(call.args, (_key, value) =>
            typeof value === "bigint" ? value.toString() : value
          ).includes(Buffer.from((ended.payload as WorkJobPayload).feedback).toString("hex"));
        if (refused) throw new SimulationRejected("Action ended", "ActionExpired", true);
      }),
    });
    const sender = createMockTransactionSender();

    await expect(upload(ports, sender)).resolves.toEqual({
      status: "uploaded",
      sent: 1,
      flagged: 1,
    });
    expect(store.get(ended.id)?.meta?.preparation).toMatchObject({
      status: "blocked",
      reason: "ActionExpired",
    });
    expect(sender.sendContractCall).toHaveBeenCalledOnce();
  });

  it("records an item as flagged only once its flag is saved", async () => {
    const [good, refused] = [work(), work()];
    const recordItem = vi.fn();
    const { ports } = harness([good, refused], { recordItem });
    const attestation = ports.attestation;
    ports.attestation = vi.fn(async (job: Job, options) => {
      if (job.id === refused.id) throw new UploadPolicyRequiredError();
      return attestation(job, options);
    }) as typeof ports.attestation;
    const save = ports.save;
    ports.save = vi.fn(async (claim, id, amend) => {
      if (id === refused.id) throw new Error("storage full");
      return save(claim, id, amend);
    }) as typeof ports.save;

    await uploadQueuedWork(
      {
        userAddress: USER,
        chainId: 42161,
        sender: createMockTransactionSender(),
        attemptId: "tap-1",
      },
      ports
    );

    // The flag was never saved, so the item stays ready and is not recorded as flagged.
    expect(recordItem.mock.calls.some(([job]) => job.id === refused.id)).toBe(false);
  });

  it("records each item it tried under the tap's attempt, and how each ended (PRD-1508)", async () => {
    const [good, ended] = [work(), work()];
    const recordItem = vi.fn();
    const { ports } = harness([good, ended], {
      recordItem,
      simulate: vi.fn(async (call: ContractCall) => {
        const refused =
          call.functionName === "multiAttest" ||
          JSON.stringify(call.args, (_key, value) =>
            typeof value === "bigint" ? value.toString() : value
          ).includes(Buffer.from((ended.payload as WorkJobPayload).feedback).toString("hex"));
        if (refused) throw new SimulationRejected("Action ended", "ActionExpired", true);
      }),
    });

    await uploadQueuedWork(
      {
        userAddress: USER,
        chainId: 42161,
        sender: createMockTransactionSender(),
        attemptId: "tap-1",
      },
      ports
    );

    expect(recordItem.mock.calls.map(([job, record]) => [job.id, record])).toEqual([
      [good.id, { attemptId: "tap-1", ending: undefined }],
      [ended.id, { attemptId: "tap-1", ending: undefined }],
      [ended.id, { attemptId: "tap-1", ending: "flagged" }],
      [good.id, { attemptId: "tap-1", ending: "sent" }],
    ]);
  });

  it("sends nothing when the upload check cannot reach the chain", async () => {
    const { ports } = harness([work(), work()], {
      simulate: vi.fn(async () => {
        throw new SimulationRejected("Check failed", "unknown", false);
      }),
    });
    const sender = createMockTransactionSender();

    await expect(upload(ports, sender)).resolves.toMatchObject({ status: "failed" });
    expect(sender.sendContractCall).not.toHaveBeenCalled();
  });

  it("clears the send when the call reverts, flags what the chain now refuses, and keeps the rest ready", async () => {
    const [good, ended] = [work(), work()];
    let sent = false;
    const { ports, store } = harness([good, ended], {
      simulate: vi.fn(async (call: ContractCall) => {
        const endedData = Buffer.from((ended.payload as WorkJobPayload).feedback).toString("hex");
        const carriesEnded = JSON.stringify(call.args, (_k, v) =>
          typeof v === "bigint" ? v.toString() : v
        ).includes(endedData);
        if (sent && call.functionName === "attest" && carriesEnded)
          throw new SimulationRejected("Action ended", "ActionExpired", true);
      }),
    });
    const sender = createMockTransactionSender();
    vi.mocked(sender.sendContractCall).mockImplementation(async (_call, options) => {
      await options?.onBeforeBroadcast?.({ kind: "user-operation", hash: OPERATION });
      await options?.onBroadcastReference?.({ kind: "user-operation", hash: OPERATION });
      sent = true;
      throw new TransactionRevertedError(OPERATION, "UserOperation execution reverted");
    });

    await expect(upload(ports, sender)).resolves.toEqual({
      status: "reverted",
      sent: 0,
      flagged: 1,
    });
    for (const { id } of [good, ended]) {
      expect(sendOf(store, id)).not.toHaveProperty("broadcast");
      expect(sendOf(store, id)).not.toHaveProperty("broadcastPending");
      expect(retainedWorkBroadcast(id)).toBeUndefined();
    }
    expect(store.get(good.id)?.meta?.preparation).toMatchObject({ status: "ready" });
    expect(ports.processJob).not.toHaveBeenCalled();
  });

  it("clears the intent and stops when the person declines", async () => {
    const [first, second] = [work(), work()];
    const { ports, store } = harness([first, second]);
    const sender = createMockTransactionSender({ authMode: "wallet" });
    vi.mocked(sender.sendContractCall).mockImplementation(async (_call, options) => {
      await options?.onBeforeBroadcast?.();
      throw Object.assign(new Error("User rejected the request."), { code: 4001 });
    });

    await expect(upload(ports, sender)).resolves.toEqual({
      status: "declined",
      sent: 0,
      flagged: 0,
    });
    expect(sendOf(store, first.id)).not.toHaveProperty("broadcastPending");
    expect(store.get(first.id)?.meta?.preparation).toMatchObject({ status: "ready" });
  });

  it("gives each item one ending: one flagged before a failed check keeps its flag", async () => {
    const recordItem = vi.fn();
    const [ended, unknown] = [work(), work()];
    const feedbackOf = (job: Job) =>
      Buffer.from((job.payload as WorkJobPayload).feedback).toString("hex");
    const { ports } = harness([ended, unknown], {
      recordItem,
      simulate: vi.fn(async (call: ContractCall) => {
        const args = JSON.stringify(call.args, (_key, value) =>
          typeof value === "bigint" ? value.toString() : value
        );
        if (
          call.functionName === "multiAttest" &&
          args.includes(feedbackOf(unknown)) &&
          args.includes(feedbackOf(ended))
        )
          throw new SimulationRejected("Action ended", "ActionExpired", true);
        if (args.includes(feedbackOf(ended)))
          throw new SimulationRejected("Action ended", "ActionExpired", true);
        throw new Error("rpc unavailable");
      }),
    });

    await upload(ports, createMockTransactionSender());

    const endings = recordItem.mock.calls.filter(([, record]) => record.ending);
    expect(endings.map(([job, record]) => [job.id, record.ending])).toEqual([
      [ended.id, "flagged"],
      [unknown.id, "failed"],
    ]);
  });

  it("records a declined tap's items as declined, not as lost", async () => {
    const recordItem = vi.fn();
    const [first, second] = [work(), work()];
    const { ports } = harness([first, second], { recordItem });
    const sender = createMockTransactionSender({ authMode: "wallet" });
    vi.mocked(sender.sendContractCall).mockRejectedValue(
      Object.assign(new Error("User rejected the request."), { code: 4001 })
    );

    await upload(ports, sender);

    const endings = recordItem.mock.calls.filter(([, record]) => record.ending);
    expect(endings.map(([job, record]) => [job.id, record.ending])).toEqual([
      [first.id, "declined"],
      [second.id, "declined"],
    ]);
  });

  it("waits the queue's limit for the call's receipt, and records the wait that ran out", async () => {
    // Upload all sends outside the processor, so it states the limit and keeps the record
    // itself, once per kind the call carried (PRD-1551).
    const items = [work(), decision()];
    const { ports, store } = harness(items);
    const sender = createMockTransactionSender({ authMode: "wallet" });
    vi.mocked(sender.sendContractCall).mockImplementation(async (_call, options) => {
      await options?.onBeforeBroadcast?.();
      await options?.onBroadcast?.(TX);
      throw new ReceiptWaitLimitError(options?.receiptWaitLimitMs ?? 0, { hash: TX });
    });

    await expect(upload(ports, sender)).resolves.toMatchObject({ status: "send-unconfirmed" });
    expect(vi.mocked(sender.sendContractCall).mock.calls[0]?.[1]?.receiptWaitLimitMs).toBe(120_000);
    expect(vi.mocked(ports.receiptWaitLimitReached).mock.calls).toEqual([
      ["work", { limitMs: 120_000, explicit: true, authMode: "wallet" }],
      ["approval", { limitMs: 120_000, explicit: true, authMode: "wallet" }],
    ]);
    // Still on record, so the queue confirms it rather than sending it again.
    for (const { id } of items) expect(sendOf(store, id)).toMatchObject({ transactionHash: TX });
  });

  it("keeps the recorded send when the answer is lost, for the queue to confirm", async () => {
    const item = work();
    const { ports, store } = harness([item]);
    const sender = createMockTransactionSender();
    vi.mocked(sender.sendContractCall).mockImplementation(async (_call, options) => {
      await options?.onBeforeBroadcast?.({ kind: "user-operation", hash: OPERATION });
      throw Object.assign(new Error("The request took too long"), { name: "TimeoutError" });
    });

    await expect(upload(ports, sender)).resolves.toMatchObject({ status: "send-unconfirmed" });
    expect(sendOf(store, item.id)).toMatchObject({
      broadcastPending: true,
      broadcast: { kind: "user-operation", hash: OPERATION },
    });
  });

  it("sends an embedded wallet's items one at a time through the queue", async () => {
    const jobs = [work(), decision()];
    const { ports } = harness(jobs);
    const sender = createMockTransactionSender({ authMode: "embedded" });

    await expect(upload(ports, sender)).resolves.toEqual({
      status: "uploaded",
      sent: 2,
      flagged: 0,
    });
    expect(sender.sendContractCall).not.toHaveBeenCalled();
    expect(ports.processJob).toHaveBeenCalledTimes(2);
  });

  it("keeps sending an embedded wallet's remaining items past one the queue retired", async () => {
    const [first, second, third] = [work(), work(), work()];
    const { ports } = harness([first, second, third]);
    const sender = createMockTransactionSender({ authMode: "embedded" });
    vi.mocked(ports.processJob).mockImplementation(async (jobId) =>
      jobId === second.id
        ? { success: false, error: "unavailable:work-transaction-reverted" }
        : { success: true, txHash: TX }
    );

    await expect(upload(ports, sender)).resolves.toEqual({
      status: "uploaded",
      sent: 2,
      flagged: 1,
    });
    expect(ports.processJob).toHaveBeenCalledTimes(3);
  });

  it("stops an embedded wallet's run when the person cancels the send", async () => {
    const [first, second, third] = [work(), work(), work()];
    const { ports } = harness([first, second, third]);
    const sender = createMockTransactionSender({ authMode: "embedded" });
    vi.mocked(ports.processJob).mockImplementation(async (jobId) =>
      jobId === second.id
        ? { success: false, error: "send-cancelled" }
        : { success: true, txHash: TX }
    );

    await expect(upload(ports, sender)).resolves.toEqual({
      status: "declined",
      sent: 1,
      flagged: 0,
    });
    expect(ports.processJob).not.toHaveBeenCalledWith(third.id, expect.anything());
    expect(sender.sendContractCall).not.toHaveBeenCalled();
  });

  it("stops an embedded wallet's run when the send itself fails, keeping what went", async () => {
    const [first, second, third] = [work(), work(), work()];
    const { ports } = harness([first, second, third]);
    const sender = createMockTransactionSender({ authMode: "embedded" });
    vi.mocked(ports.processJob).mockImplementation(async (jobId) =>
      jobId === second.id
        ? { success: false, error: "Network request failed" }
        : { success: true, txHash: TX }
    );

    await expect(upload(ports, sender)).resolves.toEqual({
      status: "failed",
      sent: 1,
      flagged: 0,
      error: "Network request failed",
    });
    expect(ports.processJob).not.toHaveBeenCalledWith(third.id, expect.anything());
  });

  it("reports nothing to upload", async () => {
    const { ports } = harness([work({})]);
    const sender = createMockTransactionSender();

    await expect(upload(ports, sender)).resolves.toEqual({ status: "nothing-ready" });
  });

  it("says nothing was sent when every ready item is held elsewhere", async () => {
    // Another tab, or the confirmation pass, holds the claims: the tap must not
    // report an upload of nothing as a success.
    const { ports } = harness([work(), work()], { acquire: async () => new Map() });
    const sender = createMockTransactionSender();

    await expect(upload(ports, sender)).resolves.toEqual({ status: "nothing-sent", flagged: 0 });
    expect(sender.sendContractCall).not.toHaveBeenCalled();
  });

  it("retains unsent work as blocked after garden departure without asking the signer", async () => {
    const saved = work();
    const { ports, store } = harness([saved], {
      simulate: vi.fn(async () => {
        throw new SimulationRejected("Not a garden member", "NotGardenMember", true);
      }),
    });
    const sender = createMockTransactionSender();
    await expect(upload(ports, sender)).resolves.toEqual({ status: "nothing-sent", flagged: 1 });
    expect(store.get(saved.id)?.meta?.preparation).toMatchObject({
      status: "blocked",
      reason: "NotGardenMember",
    });
    expect(store.get(saved.id)?.payload).toEqual(saved.payload);
    expect(sender.sendContractCall).not.toHaveBeenCalled();
  });

  it("says nothing was sent, and what needs attention, when the only ready item is refused at the tap", async () => {
    const ended = work();
    const { ports, store } = harness([ended], {
      simulate: vi.fn(async () => {
        throw new SimulationRejected("Action ended", "ActionExpired", true);
      }),
    });
    const sender = createMockTransactionSender();

    await expect(upload(ports, sender)).resolves.toEqual({ status: "nothing-sent", flagged: 1 });
    expect(store.get(ended.id)?.meta?.preparation).toMatchObject({
      status: "blocked",
      reason: "ActionExpired",
    });
    expect(sender.sendContractCall).not.toHaveBeenCalled();
  });

  it("never sends a call the chain refuses as a whole when no single item explains it", async () => {
    const jobs = [work(), work()];
    const { ports, store } = harness(jobs, {
      simulate: vi.fn(async (call: ContractCall) => {
        if (call.functionName === "multiAttest")
          throw new SimulationRejected("Refused together", "reverted", true);
      }),
    });
    const sender = createMockTransactionSender();

    await expect(upload(ports, sender)).resolves.toMatchObject({
      status: "failed",
      sent: 0,
      flagged: 0,
    });
    expect(sender.sendContractCall).not.toHaveBeenCalled();
    for (const { id } of jobs) expect(sendOf(store, id)).not.toHaveProperty("broadcastPending");
  });

  it("flags every item when a revert has no single culprit, so the same call never goes out again", async () => {
    const jobs = [work(), work()];
    const { ports, store } = harness(jobs);
    const sender = createMockTransactionSender();
    vi.mocked(sender.sendContractCall).mockImplementation(async (_call, options) => {
      await options?.onBeforeBroadcast?.({ kind: "user-operation", hash: OPERATION });
      await options?.onBroadcastReference?.({ kind: "user-operation", hash: OPERATION });
      throw new TransactionRevertedError(OPERATION, "UserOperation execution reverted");
    });

    await expect(upload(ports, sender)).resolves.toEqual({
      status: "reverted",
      sent: 0,
      flagged: 2,
    });
    for (const { id } of jobs) {
      expect(store.get(id)?.meta?.preparation).toMatchObject({
        status: "blocked",
        reason: "batch-reverted",
      });
      expect(sendOf(store, id)).not.toHaveProperty("broadcast");
    }
  });

  it("keeps its claims alive for the whole send, and lets go of them after", async () => {
    const jobs = [work(), work()];
    const stopHolding = vi.fn();
    const hold = vi.fn((_claims: unknown[]) => stopHolding);
    const { ports, released } = harness(jobs, { hold });
    const sender = createMockTransactionSender();
    vi.mocked(sender.sendContractCall).mockImplementation(async () => {
      // A prompt can sit open past a claim's lifetime: renewal is running, and
      // nothing is released, while the person decides.
      expect(hold).toHaveBeenCalledOnce();
      expect(stopHolding).not.toHaveBeenCalled();
      expect(released).not.toHaveBeenCalled();
      return { hash: TX, sponsored: true };
    });

    await upload(ports, sender);

    expect(hold.mock.calls[0][0]).toHaveLength(2);
    expect(stopHolding).toHaveBeenCalledOnce();
    expect(released).toHaveBeenCalledTimes(2);
  });

  it("sends nothing when its claim is lost before the intent is on record", async () => {
    const jobs = [work(), work()];
    const { ports, store } = harness(jobs);
    vi.mocked(ports.save).mockImplementation(async (_claim, id, amend) => {
      if (id === jobs[1].id) throw new Error("submission-ownership-changed");
      amend(store.get(id)!);
    });
    const sender = createMockTransactionSender();
    let broadcast = false;
    vi.mocked(sender.sendContractCall).mockImplementation(async (_call, options) => {
      await options?.onBeforeBroadcast?.({ kind: "user-operation", hash: OPERATION });
      broadcast = true;
      return { hash: TX, sponsored: true };
    });

    await expect(upload(ports, sender)).rejects.toThrow("submission-ownership-changed");
    // The failed write stopped the send before the network, and the item that
    // did take the intent is sendable again.
    expect(broadcast).toBe(false);
    expect(sendOf(store, jobs[0].id)).not.toHaveProperty("broadcastPending");
  });

  it("prepares an item again when its saved uploads cannot be read back, and sends the rest", async () => {
    const [good, unreadable] = [work(), work()];
    const { ports, store } = harness([good, unreadable]);
    const attest = vi.mocked(ports.attestation).getMockImplementation()!;
    vi.mocked(ports.attestation).mockImplementation(async (job, context) => {
      if (job.id === unreadable.id) throw new Error("upload could not be read back");
      return attest(job, context);
    });
    const sender = createMockTransactionSender();

    await expect(upload(ports, sender)).resolves.toEqual({
      status: "uploaded",
      sent: 1,
      flagged: 0,
    });
    expect(store.get(unreadable.id)?.meta).not.toHaveProperty("preparation");
    expect(store.get(good.id)?.meta?.preparation).toMatchObject({ status: "ready" });
  });

  it("leaves a decision on a work decided elsewhere out of the call, for the queue to clear", async () => {
    const [kept, decided] = [work(), decision()];
    const { ports, store, released } = harness([kept, decided]);
    const attest = vi.mocked(ports.attestation).getMockImplementation()!;
    vi.mocked(ports.attestation).mockImplementation(async (job, context) => {
      if (job.id === decided.id) throw new UploadItemAlreadyDone("work-already-decided");
      return attest(job, context);
    });
    vi.mocked(ports.processJob).mockImplementation(async (jobId) =>
      jobId === decided.id
        ? { success: false, error: "unavailable:work-already-decided", alreadyDone: true }
        : { success: true, txHash: TX }
    );
    const sender = createMockTransactionSender();

    // Nothing needs the person's attention: the queue says it was already reviewed.
    await expect(upload(ports, sender)).resolves.toEqual({
      status: "uploaded",
      sent: 1,
      flagged: 0,
    });
    expect(sender.sendContractCall).toHaveBeenCalledOnce();
    expect(sendOf(store, decided.id)).toBeUndefined();
    // The queue clears it once this tap has let go of it, rereading the chain as it does.
    const clearing = vi.mocked(ports.processJob).mock.invocationCallOrder[
      vi.mocked(ports.processJob).mock.calls.findIndex(([id]) => id === decided.id)
    ];
    expect(clearing).toBeGreaterThan(released.mock.invocationCallOrder[0]);
    expect(ports.processJob).toHaveBeenCalledWith(
      decided.id,
      expect.objectContaining({ explicit: true })
    );
  });

  it("says nothing went, and that nothing is left, when the only decision was already decided", async () => {
    const decided = decision();
    const { ports } = harness([decided]);
    vi.mocked(ports.attestation).mockRejectedValue(
      new UploadItemAlreadyDone("work-already-decided")
    );
    vi.mocked(ports.processJob).mockResolvedValue({
      success: false,
      error: "unavailable:work-already-decided",
      alreadyDone: true,
    });
    const sender = createMockTransactionSender();

    // The queue cleared it, so "your items are still on this device" would be false.
    await expect(upload(ports, sender)).resolves.toEqual({
      status: "nothing-sent",
      flagged: 0,
      settled: 1,
    });
    expect(sender.sendContractCall).not.toHaveBeenCalled();

    const embedded = createMockTransactionSender({ authMode: "embedded" });
    await expect(upload(ports, embedded)).resolves.toEqual({
      status: "nothing-sent",
      flagged: 0,
      settled: 1,
    });
  });

  it("still says items are on the device when one was already decided and another stays", async () => {
    const [decided, unchecked] = [decision(), decision()];
    const { ports } = harness([decided, unchecked]);
    vi.mocked(ports.attestation).mockImplementation(async (job) => {
      throw job.id === decided.id
        ? new UploadItemAlreadyDone("work-already-decided")
        : new UploadItemUnchecked(new Error("timed out"));
    });
    vi.mocked(ports.processJob).mockResolvedValue({
      success: false,
      error: "unavailable:work-already-decided",
      alreadyDone: true,
    });

    // Only when every ready item was settled is the queue's notice the whole answer.
    await expect(upload(ports, createMockTransactionSender())).resolves.toEqual({
      status: "nothing-sent",
      flagged: 0,
    });
  });

  it("holds back, unsent and ready, a decision whose work could not be checked", async () => {
    const [kept, unchecked] = [work(), decision()];
    const { ports, store } = harness([kept, unchecked]);
    const attest = vi.mocked(ports.attestation).getMockImplementation()!;
    vi.mocked(ports.attestation).mockImplementation(async (job, context) => {
      if (job.id === unchecked.id) throw new UploadItemUnchecked(new Error("timed out"));
      return attest(job, context);
    });
    const sender = createMockTransactionSender();

    await expect(upload(ports, sender)).resolves.toEqual({
      status: "uploaded",
      sent: 1,
      flagged: 0,
    });
    expect(sendOf(store, unchecked.id)).toBeUndefined();
    expect(store.get(unchecked.id)?.meta?.preparation).toMatchObject({ status: "ready" });
    expect(ports.processJob).not.toHaveBeenCalledWith(unchecked.id, expect.anything());
  });

  it("counts nothing for attention when an embedded wallet's decision turns out already decided", async () => {
    const [first, decided] = [work(), decision()];
    const { ports } = harness([first, decided]);
    const sender = createMockTransactionSender({ authMode: "embedded" });
    vi.mocked(ports.processJob).mockImplementation(async (jobId) =>
      jobId === decided.id
        ? { success: false, error: "unavailable:work-already-decided", alreadyDone: true }
        : { success: true, txHash: TX }
    );

    // The queue cleared it from Your Work, so nothing is left there to attend to.
    await expect(upload(ports, sender)).resolves.toEqual({
      status: "uploaded",
      sent: 1,
      flagged: 0,
    });
  });

  it("keeps work ahead of decisions across the call limit, and reports what went before a later prompt is declined", async () => {
    const jobs = [work(), work(), work(), work(), decision(), decision(), decision()];
    const { ports } = harness(jobs);
    const sender = createMockTransactionSender();
    const calls: Array<Array<[string, number]>> = [];
    vi.mocked(sender.sendContractCall).mockImplementation(async (call, options) => {
      if (calls.length === 1) {
        await options?.onBeforeBroadcast?.({ kind: "user-operation", hash: OPERATION });
        throw new DOMException("Not allowed by the user.", "NotAllowedError");
      }
      calls.push(
        (call.args[0] as Array<{ schema: string; data: unknown[] }>).map((group) => [
          group.schema,
          group.data.length,
        ])
      );
      return { hash: TX, sponsored: true };
    });

    await expect(upload(ports, sender)).resolves.toEqual({
      status: "declined",
      sent: 5,
      flagged: 0,
    });
    expect(calls).toEqual([
      [
        [EAS_CONFIG.WORK.uid, 4],
        [EAS_CONFIG.WORK_APPROVAL.uid, 1],
      ],
    ]);
  });

  it("holds every item's send while the call is out, and leaves one another tab holds to it", async () => {
    const [first, second, third] = [work(), work(), decision()];
    const { ports, store } = harness([first, second, third]);
    // Another tab is mid-send on the second, perhaps frozen with its prompt open.
    const held = new Set([sendLockName(second.id)]);
    stubWebLocks(held);
    const heldDuringSend: string[] = [];
    const calls: Array<Array<[string, number]>> = [];
    const sender = createMockTransactionSender();
    vi.mocked(sender.sendContractCall).mockImplementation(async (call, options) => {
      await options?.onBeforeBroadcast?.({ kind: "user-operation", hash: OPERATION });
      heldDuringSend.push(...held);
      calls.push(
        (call.args[0] as Array<{ schema: string; data: unknown[] }>).map((group) => [
          group.schema,
          group.data.length,
        ])
      );
      await options?.onBroadcast?.(TX);
      return { hash: TX, sponsored: true };
    });

    try {
      await expect(upload(ports, sender)).resolves.toEqual({
        status: "uploaded",
        sent: 2,
        flagged: 0,
      });
      expect(heldDuringSend).toEqual(
        expect.arrayContaining([sendLockName(first.id), sendLockName(third.id)])
      );
      // The call carried the first work and the decision; the other tab keeps the second.
      expect(calls).toEqual([
        [
          [EAS_CONFIG.WORK.uid, 1],
          [EAS_CONFIG.WORK_APPROVAL.uid, 1],
        ],
      ]);
      expect(sendOf(store, second.id)?.broadcastPending).toBeUndefined();
      expect(ports.processJob).not.toHaveBeenCalledWith(second.id, expect.anything());
      expect(held).toEqual(new Set([sendLockName(second.id)]));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the nonce the call's transaction used on every item once its receipt does not come", async () => {
    const jobs = [work(), decision()];
    // Read off the transaction itself while the network holds it, once for the call.
    const readTransactionNonce = vi.fn(async () => 7);
    const { ports, store } = harness(jobs, { readTransactionNonce });
    const sender = createMockTransactionSender({ authMode: "wallet" });
    vi.mocked(sender.sendContractCall).mockImplementation(async (_call, options) => {
      await options?.onBeforeBroadcast?.();
      await options?.onBroadcast?.(TX);
      throw new Error("receipt timeout");
    });

    await expect(upload(ports, sender)).resolves.toMatchObject({ status: "send-unconfirmed" });
    for (const { id } of jobs)
      expect(sendOf(store, id)).toMatchObject({
        transactionHash: TX,
        transactionNonce: { hash: TX, nonce: 7 },
      });
    expect(readTransactionNonce).toHaveBeenCalledOnce();
    expect(readTransactionNonce).toHaveBeenCalledWith(TX, 42161);
  });

  it("keeps the chain's head with every item's intent, and sends without it when the chain cannot say", async () => {
    const sender = createMockTransactionSender({ authMode: "wallet" });
    vi.mocked(sender.sendContractCall).mockImplementation(async (_call, options) => {
      await options?.onBeforeBroadcast?.();
      await options?.onBroadcast?.(TX);
      throw new Error("receipt timeout");
    });
    // Read once for the call, just before it goes out: a lost call is then
    // timed on the chain's clock.
    const kept = [work(), decision()];
    const readChainHead = vi.fn(async () => ({ number: 100n, timestamp: 1_234 }));
    const keeping = harness(kept, { readChainHead });
    await expect(upload(keeping.ports, sender)).resolves.toMatchObject({
      status: "send-unconfirmed",
    });
    for (const { id } of kept)
      expect(sendOf(keeping.store, id)).toMatchObject({
        intentBlock: 100n,
        intentChainTime: 1_234,
      });
    expect(readChainHead).toHaveBeenCalledOnce();
    expect(readChainHead).toHaveBeenCalledWith(42161);

    // The lookup falls back to the device's clock, so a failed read never stops the call.
    const unread = work();
    const failing = harness([unread], {
      readChainHead: vi.fn(async () => {
        throw new Error("rpc unavailable");
      }),
    });
    await expect(upload(failing.ports, sender)).resolves.toMatchObject({
      status: "send-unconfirmed",
    });
    expect(sendOf(failing.store, unread.id)).toMatchObject({ transactionHash: TX });
    expect(sendOf(failing.store, unread.id)?.intentChainTime).toBeUndefined();
  });
});

describe("Upload all publishing a photo", () => {
  const SIGNER = "https://agent.greengoods.test/api/uploads/sign";
  const UPLOAD = "https://uploads.pinata.test/v3/files/signed";
  const GATEWAY = "https://pinata.example";
  const WORK_FIELDS = [
    { name: "actionUID", type: "uint256" },
    { name: "title", type: "string" },
    { name: "feedback", type: "string" },
    { name: "metadata", type: "string" },
    { name: "media", type: "string[]" },
  ] as const;

  /** Pinata at its HTTP edge: each file it received, under a CID drawn from its bytes. */
  async function pinningService() {
    const pinned = new Map<string, File>();
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url === SIGNER) return Response.json({ ok: true, url: UPLOAD });
      if (url === UPLOAD) {
        const file = (init?.body as FormData).get("file") as File;
        const digest = await webcrypto.subtle.digest("SHA-256", await file.arrayBuffer());
        const cid = `bafkrei${Buffer.from(digest).toString("hex")}`;
        pinned.set(cid, file);
        return Response.json({ data: { cid } });
      }
      // The gateway check that follows each upload.
      if (url.startsWith(`${GATEWAY}/ipfs/`)) return new Response("ok");
      throw new Error(`Unexpected request to ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    await initializeIpfsFromEnv({
      MODE: "test",
      VITE_API_BASE_URL: "https://agent.greengoods.test",
      VITE_PINATA_GATEWAY_URL: GATEWAY,
    });
    return { pinned, fetchMock };
  }

  /** A work queued with one photo, its attestation built the way the app builds it. */
  function queuedWithPhoto(photo: File, uploaded: WorkUploadCheckpoint["files"] = {}) {
    const queued = queuedWorkJob({
      id: "work-photo",
      meta: READY,
      payload: {
        // Where the gardener stood, as precisely as the device knew it.
        location: { lat: 52.37403, lng: 4.88969 },
        uploadCheckpoint: { submittedAt: "2026-09-17T09:00:00.000Z", files: uploaded },
      },
    });
    const { ports, store } = harness([queued]);
    ports.attestation = (job, { chainId, claim, authMode }) =>
      uploadKindOf(job)!.attestation(job, {
        chainId,
        claim,
        authMode,
        save: ports.save,
        dependencies: { images: async () => [{ file: photo }], easConfig: () => EAS_CONFIG },
      });
    return { ports, store };
  }

  /** The fields of the one work attestation the call carried. */
  function attested(sender: TransactionSender) {
    const [call] = vi.mocked(sender.sendContractCall).mock.calls[0];
    return decodeAbiParameters(WORK_FIELDS, (call.args[0] as { data: { data: Hex } }).data.data);
  }

  beforeEach(() => {
    // Photos are binary, so they are hashed with real WebCrypto, not the setup's text-only stand-in.
    vi.stubGlobal("crypto", { ...crypto, subtle: webcrypto.subtle });
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await initializeIpfsFromEnv({});
  });

  it("pins a photo under 1 MB without its location or camera details, and attests exactly those bytes", async () => {
    const { pinned } = await pinningService();
    const picked = photoFile(cameraPhoto("image/jpeg"), "beds.jpg", "image/jpeg");
    expect(picked.size).toBeLessThan(1_000_000);
    const { ports } = queuedWithPhoto(picked);
    const sender = createMockTransactionSender();

    await expect(upload(ports, sender)).resolves.toEqual({
      status: "uploaded",
      sent: 1,
      flagged: 0,
    });

    // The media the attestation names are the bytes Pinata received.
    const [, , , metadataCid, media] = attested(sender);
    expect(media).toHaveLength(1);
    const published = pinned.get(media[0])!;
    expect([published.name, published.type]).toEqual(["beds.jpg", "image/jpeg"]);
    expect(leakedCameraDetails(await bytesOf(published))).toEqual([]);
    expect(await bytesOf(published)).toEqual(cleanPhoto("image/jpeg", { orientation: 6 }));
    // The garden keeps its own record of where the work happened, rounded.
    expect(JSON.parse(await pinned.get(metadataCid)!.text())).toMatchObject({
      location: { lat: 52.374, lng: 4.89 },
      attachments: [{ cid: media[0], type: "image/jpeg" }],
    });
    // Nothing else reached Pinata: no copy of the photo as the camera wrote it.
    expect([...pinned.values()].map((file) => file.name).sort()).toEqual([
      "beds.jpg",
      "metadata.json",
    ]);
  });

  it("pins a phone's video without its location, device or capture time, and attests exactly those bytes", async () => {
    const { pinned } = await pinningService();
    const { recorded, published } = videoVariants()[0];
    const { ports } = queuedWithPhoto(videoFile(recorded, "beds.mp4", "video/mp4"));
    const sender = createMockTransactionSender();

    await expect(upload(ports, sender)).resolves.toMatchObject({ status: "uploaded", sent: 1 });

    const [, , , , media] = attested(sender);
    const video = pinned.get(media[0])!;
    expect([video.name, video.type]).toEqual(["beds.mp4", "video/mp4"]);
    expect(leakedRecorderDetails(await bytesOf(video))).toEqual([]);
    expect(await bytesOf(video)).toEqual(published);
  });

  it("pins a photo prepared before stripping again, and attests the stripped bytes", async () => {
    const { pinned } = await pinningService();
    const picked = photoFile(cameraPhoto("image/jpeg"), "beds.jpg", "image/jpeg");
    // An earlier build pinned the photo as picked, under the hash of those bytes.
    const digest = await webcrypto.subtle.digest("SHA-256", await picked.arrayBuffer());
    const asPicked = Buffer.from(digest).toString("hex");
    const { ports } = queuedWithPhoto(picked, {
      [asPicked]: { attachmentId: "photo-1", contentHash: asPicked, cid: "bafy-as-picked" },
    });
    const sender = createMockTransactionSender();

    await expect(upload(ports, sender)).resolves.toMatchObject({ status: "uploaded", sent: 1 });

    const [, , , , media] = attested(sender);
    expect(media).not.toContain("bafy-as-picked");
    expect(await bytesOf(pinned.get(media[0])!)).toEqual(
      cleanPhoto("image/jpeg", { orientation: 6 })
    );
  });

  it("holds a queued photo it cannot publish, named, and pins and sends nothing", async () => {
    const { fetchMock } = await pinningService();
    const { ports, store } = queuedWithPhoto(
      new File(["jpeg"], "beds.jpg", { type: "image/jpeg" })
    );
    const sender = createMockTransactionSender();

    await expect(upload(ports, sender)).resolves.toEqual({ status: "nothing-sent", flagged: 1 });
    // Not back to preparing, which would refuse it again on every retry: it waits on the photo.
    expect(queuedUploadStatus(store.get("work-photo")!)).toEqual({
      state: "photo-needs-attention",
      photo: "beds.jpg",
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sender.sendContractCall).not.toHaveBeenCalled();
  });
});
