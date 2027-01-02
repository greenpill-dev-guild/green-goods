/**
 * @vitest-environment happy-dom
 *
 * Upload all, composed: the real queue, IndexedDB, claims, preparation, Upload
 * all with its default ports, and the queue's own processJob. Only the network
 * edges are faked. Each of those modules has its own tests; the defects this
 * flow has had lived between them, where both sides were mocked.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../config/wallet-config", () => ({ getWagmiConfig: () => ({}) }));
vi.mock("@wagmi/core", () => ({
  getBlock: vi.fn(async () => ({ number: 100n, timestamp: 1_750_000_000n })),
  getPublicClient: vi.fn(() => ({ readContract: vi.fn() })),
  getTransactionReceipt: vi.fn(async () => ({ status: "success" })),
}));
vi.mock("../../../modules/app/posthog", () => ({ track: vi.fn() }));
vi.mock("../../../modules/data/eas-sent-attestations", () => ({
  getWorkSubmissionsSince: vi.fn(async () => []),
  getWorkDecisionsSince: vi.fn(async () => []),
}));
// Each decision is read on chain right before it goes; these works are still undecided.
vi.mock("../../../modules/work/review-chain", () => ({
  createReviewChain: () => ({ isDecided: async () => false }),
}));
vi.mock("../../../modules/work/simulate", () => ({
  simulateWorkSubmission: vi.fn(async () => undefined),
  simulateApprovalSubmission: vi.fn(async () => undefined),
  simulateQueuedAttestations: vi.fn(async () => undefined),
}));
vi.mock("../../../utils/eas/encoders", () => ({
  encodeWorkData: vi.fn(async () => "0xabcdef"),
  encodeWorkApprovalData: vi.fn(() => "0x123456"),
}));
vi.mock("../../../modules/work/heic-conversion", () => ({
  convertHeicPhoto: vi.fn(async () => ({ status: "unavailable" })),
}));
vi.mock("../../../config/blockchain", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../config/blockchain")>()),
  getEASConfig: vi.fn(() => ({
    EAS: { address: "0x5555555555555555555555555555555555555555" },
    WORK: { uid: `0x${"66".repeat(32)}`, schema: "" },
    WORK_APPROVAL: { uid: `0x${"77".repeat(32)}`, schema: "" },
    ASSESSMENT: { uid: `0x${"00".repeat(32)}`, schema: "" },
    SCHEMA_REGISTRY: { address: "0x8888888888888888888888888888888888888888" },
  })),
}));

import { jobQueue, jobQueueDB, jobQueueEventBus } from "../../../modules/job-queue";
import { acquireAvailableWorkJobs, holdWorkClaims } from "../../../modules/job-queue/work-claims";
import type { TransactionSendOptions } from "../../../modules/transactions/types";
import { prepareQueuedJob } from "../../../modules/work/prepare-queued-work";
import {
  createDefaultSubmitWorkPorts,
  type SubmitWorkCommand,
  submitWork,
} from "../../../modules/work/submit-work-command";
import {
  createUploadPreparation,
  setActiveUploadPreparation,
  scheduleUploadPreparation,
  type UploadPreparationPorts,
} from "../../../modules/work/upload-preparation";
import { uploadQueuedWork } from "../../../modules/work/upload-queued-work";
import { createDefaultUploadQueuedWorkPorts } from "../../../modules/work/upload-queued-work-defaults";
import { queuedUploadStatus } from "../../../modules/work/upload-state";
import { forgetWorkBroadcast } from "../../../modules/work/work-confirmation";
import type { Address } from "../../../types/domain";
import type { ApprovalJobPayload, WorkJobPayload } from "../../../types/job-queue";
import { createMockTransactionSender } from "../../test-utils/transaction-fakes";
import { uploadConsent } from "../../test-utils/upload-policy";

const USER = "0x1111111111111111111111111111111111111111" as Address;
const GARDEN = "0x2222222222222222222222222222222222222222" as Address;
const CHAIN = 11155111;
const OPERATION = `0x${"cd".repeat(32)}` as const;
const TX = `0x${"ab".repeat(32)}` as const;

const queueWork = (feedback: string) =>
  jobQueue.addJob(
    "work",
    {
      title: "Weeding",
      uploadConsent: uploadConsent(USER),
      actionUID: 1,
      gardenAddress: GARDEN,
      feedback,
      clientWorkId: crypto.randomUUID(),
    } satisfies WorkJobPayload,
    USER,
    { chainId: CHAIN }
  );

const queueDecision = () =>
  jobQueue.addJob(
    "approval",
    {
      actionUID: 1,
      workUID: `0x${"44".repeat(32)}`,
      gardenAddress: GARDEN,
      gardenerAddress: GARDEN,
      approved: true,
      confidence: 2,
      verificationMethod: 1,
    } satisfies ApprovalJobPayload,
    USER,
    { chainId: CHAIN }
  );

/** Background preparation, one item at a time under its own claim, as the app runs it. */
async function prepare(ids: string[]) {
  const results: string[] = [];
  for (const id of ids) {
    const claim = (await acquireAvailableWorkJobs([id], { background: true })).get(id);
    if (!claim) throw new Error(`could not claim ${id}`);
    try {
      const job = await jobQueueDB.getJob(id);
      results.push(await prepareQueuedJob(job!, CHAIN, claim));
    } finally {
      await claim.release();
    }
  }
  return results;
}

/** A sender that reports the way PasskeySender does, and can reconcile its operation. */
function passkeySender(send: (options: TransactionSendOptions | undefined) => Promise<void>) {
  const sender = createMockTransactionSender();
  vi.mocked(sender.sendContractCall).mockImplementation(async (_call, options) => {
    await send(options);
    return { hash: TX, sponsored: true };
  });
  sender.reconcileBroadcast = vi.fn(async () => ({
    status: "confirmed" as const,
    transactionHash: TX,
  }));
  return sender;
}

const broadcast = async (options: TransactionSendOptions | undefined) => {
  await options?.onBeforeBroadcast?.({ kind: "user-operation", hash: OPERATION });
  await options?.onBroadcastReference?.({ kind: "user-operation", hash: OPERATION });
};

const upload = async (sender: ReturnType<typeof createMockTransactionSender>) =>
  uploadQueuedWork(
    { userAddress: USER, chainId: CHAIN, sender },
    await createDefaultUploadQueuedWorkPorts()
  );

const stillQueued = async () =>
  (await jobQueueDB.getJobs({ userAddress: USER, synced: false })).map(
    (job) => `${job.kind}:${queuedUploadStatus(job).state}`
  );

let unmountPreparation = () => undefined as void;

/** Background preparation as useWorkUploadPreparation mounts it: every admission wakes it. */
function mountPreparation(overrides: Partial<UploadPreparationPorts> = {}) {
  const prepared: string[] = [];
  const preparation = createUploadPreparation({
    userAddress: USER,
    chainId: CHAIN,
    confirmOnline: async () => true,
    isVisible: () => true,
    isDataSaverOn: () => false,
    listJobs: () => jobQueueDB.getJobs({ userAddress: USER, synced: false }),
    getJob: (id) => jobQueueDB.getJob(id),
    acquire: (ids) => acquireAvailableWorkJobs(ids, { background: true }),
    hold: holdWorkClaims,
    prepare: (job, chainId, claim) => {
      prepared.push(job.id);
      return prepareQueuedJob(job, chainId, claim);
    },
    recover: async () => undefined,
    now: () => Date.now(),
    // The hook sends these to telemetry, which this test leaves out.
    record: () => undefined,
    ...overrides,
  });
  setActiveUploadPreparation(preparation);
  const stopWaking = jobQueueEventBus.on("job:added", () => preparation.schedule());
  unmountPreparation = () => {
    stopWaking();
    preparation.stop();
    setActiveUploadPreparation(undefined);
  };
  return prepared;
}

const submission = (authMode: "passkey" | "wallet"): SubmitWorkCommand => ({
  clientWorkId: crypto.randomUUID(),
  authMode,
  gardenAddress: GARDEN,
  actionUID: 1,
  actions: [],
  userAddress: USER,
  chainId: CHAIN,
  draft: {
    uploadConsent: uploadConsent(USER),
    actionUID: 1,
    title: "Weeding",
    feedback: "north beds",
    details: {},
    media: [],
    timeSpentMinutes: 30,
  },
  images: [],
  allowOfflineQueue: true,
});

beforeEach(() => {
  Object.defineProperty(globalThis.navigator, "onLine", {
    configurable: true,
    value: true,
    writable: true,
  });
});

afterEach(async () => {
  unmountPreparation();
  unmountPreparation = () => undefined;
  for (const job of await jobQueue.getJobs(USER)) await jobQueueDB.deleteJob(job.id);
});

describe("Upload all, composed with the real queue", () => {
  it("recovers one broadcast after reconnecting and switching away and back", async () => {
    const id = await queueWork("east beds");
    await prepare([id]);
    const queued = (await jobQueueDB.getJob(id))!;
    const { clientWorkId } = queued.payload as WorkJobPayload;
    const first = passkeySender(async (options) => {
      await broadcast(options);
      throw new Error("Response lost");
    });
    await expect(upload(first)).resolves.toMatchObject({ status: "send-unconfirmed" });
    expect(first.sendContractCall).toHaveBeenCalledOnce();

    forgetWorkBroadcast(id);
    (await jobQueueDB.init()).close();
    const restored = passkeySender(broadcast);
    const ports = await createDefaultUploadQueuedWorkPorts();
    const other = "0x3333333333333333333333333333333333333333" as Address;
    expect(await jobQueue.getJobs(other)).toEqual([]);
    await expect(
      uploadQueuedWork({ userAddress: other, chainId: CHAIN, sender: restored }, ports)
    ).resolves.toEqual({ status: "nothing-ready" });
    expect(await stillQueued()).toEqual(["work:sent"]);
    await expect(upload(restored)).resolves.toEqual({ status: "nothing-ready" });
    await expect(jobQueue.processJob(id, { transactionSender: restored })).resolves.toMatchObject({
      success: true,
      txHash: TX,
    });
    expect(restored.reconcileBroadcast).toHaveBeenCalledOnce();
    expect(restored.sendContractCall).not.toHaveBeenCalled();
    expect(await stillQueued()).toEqual([]);
    expect(await jobQueueDB.getWorkCompletion(USER, CHAIN, clientWorkId!)).toMatchObject({
      transactionHash: TX,
    });
    expect(await jobQueueDB.getWorkCompletion(other, CHAIN, clientWorkId!)).toBeUndefined();
    expect(await jobQueueDB.addJob(queued)).toBe(id);
    expect(await stillQueued()).toEqual([]);
  });

  it("keeps both items ready after a partial intent write fails, then retries once", async () => {
    const ids = [await queueWork("east beds"), await queueDecision()];
    await prepare(ids);
    const ports = await createDefaultUploadQueuedWorkPorts();
    const save = ports.save;
    let writes = 0;
    ports.save = async (...args) => {
      if (++writes === 2) throw new Error("Storage full");
      await save(...args);
    };
    const sent = vi.fn();
    const sender = passkeySender(async (options) => {
      await broadcast(options);
      sent();
      await options?.onBroadcast?.(TX);
    });
    await expect(
      uploadQueuedWork({ userAddress: USER, chainId: CHAIN, sender }, ports)
    ).resolves.toMatchObject({
      status: "failed",
      sent: 0,
    });
    expect(sent).not.toHaveBeenCalled();
    expect((await stillQueued()).sort()).toEqual(["approval:ready", "work:ready"]);
    expect(await (await jobQueueDB.init()).execution_claims.bulkGet(ids)).toEqual([
      undefined,
      undefined,
    ]);
    await expect(upload(sender)).resolves.toMatchObject({ status: "uploaded", sent: 2 });
    expect(sent).toHaveBeenCalledOnce();
    expect(await stillQueued()).toEqual([]);
  });

  it("leaves another holder's job untouched until the claim is released", async () => {
    const id = await queueWork("west beds");
    await prepare([id]);
    const sender = passkeySender(broadcast);
    expect(await jobQueueDB.acquireExecutionClaim([id], "other-tab")).toBe(true);
    try {
      await expect(upload(sender)).resolves.toMatchObject({ status: "nothing-sent" });
      expect(sender.sendContractCall).not.toHaveBeenCalled();
      expect(await stillQueued()).toEqual(["work:ready"]);
    } finally {
      await jobQueueDB.releaseExecutionClaim([id], "other-tab");
    }
    await expect(upload(sender)).resolves.toMatchObject({ status: "uploaded", sent: 1 });
    expect(sender.sendContractCall).toHaveBeenCalledOnce();
  });

  it("prepares work and a decision, sends them in one call, and finishes each through the queue", async () => {
    const ids = [await queueWork("east beds"), await queueWork("west beds"), await queueDecision()];

    expect(await prepare(ids)).toEqual(["ready", "ready", "ready"]);
    const sender = passkeySender(async (options) => {
      await broadcast(options);
      await options?.onBroadcast?.(TX);
    });

    await expect(upload(sender)).resolves.toEqual({ status: "uploaded", sent: 3, flagged: 0 });
    expect(sender.sendContractCall).toHaveBeenCalledOnce();
    expect(vi.mocked(sender.sendContractCall).mock.calls[0][0].functionName).toBe("multiAttest");
    expect(await stillQueued()).toEqual([]);
  });

  it("confirms a recovered work in the background after its answer is lost", async () => {
    // Recovery, a declined prompt and a reopened send all leave the hold that
    // recoverStuckWork sets. Upload all records the send without touching it.
    const id = await queueWork("recovered");
    await jobQueueDB.amendJob(id, (job) => {
      job.meta = { ...job.meta, requiresExplicitSend: true, recoveryVersion: 1 };
    });
    expect(await prepare([id])).toEqual(["ready"]);

    // Broadcast, then the wait for the receipt times out on a slow connection.
    const sender = passkeySender(async (options) => {
      await broadcast(options);
      throw Object.assign(new Error("Timed out waiting for the receipt"), {
        name: "TimeoutError",
      });
    });
    await expect(upload(sender)).resolves.toMatchObject({ status: "send-unconfirmed" });
    expect(await stillQueued()).toEqual(["work:sent"]);

    // The confirmation pass, exactly as useQueueConfirmationSync calls it: no `explicit`.
    await expect(jobQueue.processJob(id, { transactionSender: sender })).resolves.toMatchObject({
      success: true,
      txHash: TX,
    });
    expect(sender.sendContractCall).toHaveBeenCalledOnce();
    expect(await stillQueued()).toEqual([]);
  });

  it("leaves everything ready when the prompt is declined, and sends it on the next tap", async () => {
    const ids = [await queueWork("east beds"), await queueDecision()];
    await prepare(ids);
    const declining = passkeySender(async () => {
      throw new DOMException("Not allowed by the user.", "NotAllowedError");
    });

    await expect(upload(declining)).resolves.toEqual({ status: "declined", sent: 0, flagged: 0 });
    expect((await stillQueued()).sort()).toEqual(["approval:ready", "work:ready"]);

    const sender = passkeySender(async (options) => {
      await broadcast(options);
      await options?.onBroadcast?.(TX);
    });
    await expect(upload(sender)).resolves.toEqual({ status: "uploaded", sent: 2, flagged: 0 });
    expect(await stillQueued()).toEqual([]);
  });
});

// Admitting a Submit wakes background preparation, which used to claim the work
// first and leave an online Submit waiting for Upload all.
describe("an online Submit while background preparation runs", () => {
  it("sends passkey work at once", async () => {
    const prepared = mountPreparation();
    const sender = passkeySender(async (options) => {
      await broadcast(options);
      await options?.onBroadcast?.(TX);
    });

    const outcome = await submitWork(
      submission("passkey"),
      createDefaultSubmitWorkPorts({ sender })
    );

    expect(outcome.kind).toBe("processed");
    expect(sender.sendContractCall).toHaveBeenCalledOnce();
    expect(prepared).toEqual([]);
    expect(await stillQueued()).toEqual([]);
  });

  it("sends wallet work at once", async () => {
    const prepared = mountPreparation();
    const ports = createDefaultSubmitWorkPorts({
      sender: createMockTransactionSender({ authMode: "wallet" }),
    });
    const send = vi.fn<typeof ports.direct.submitWork>(async (input) => {
      await input.onBroadcast?.(TX);
      return TX;
    });
    ports.direct.submitWork = send;

    await expect(submitWork(submission("wallet"), ports)).resolves.toMatchObject({
      kind: "direct",
      txHash: TX,
    });
    expect(send).toHaveBeenCalledOnce();
    expect(prepared).toEqual([]);
    expect(await stillQueued()).toEqual([]);
  });

  it.each([
    "passkey",
    "wallet",
  ] as const)("sends a declined %s retry after draining the background claim", async (authMode) => {
    const input = submission(authMode);
    const sender = passkeySender(async (options) => {
      await broadcast(options);
      await options?.onBroadcast?.(TX);
    });
    const ports = createDefaultSubmitWorkPorts({ sender });
    ports.connectivity.confirm = async () => false;
    const queued = await submitWork(input, ports);
    if (queued.kind !== "queued") throw new Error("expected durable offline admission");
    const job = await jobQueueDB.getJob(queued.jobId);
    if (!job) throw new Error("expected queued job");
    await jobQueueDB.updateJob({ ...job, meta: { ...job.meta, requiresExplicitSend: true } });
    let entered!: () => void;
    const claimed = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    mountPreparation({
      acquire: async (ids) => {
        const claims = await acquireAvailableWorkJobs(ids, { background: true });
        entered();
        await gate;
        return claims;
      },
    });
    scheduleUploadPreparation();
    await claimed;
    ports.connectivity.confirm = async () => true;
    const send = vi.fn<typeof ports.direct.submitWork>(async (command) => {
      await command.onBroadcast?.(TX);
      return TX;
    });
    ports.direct.submitWork = send;
    const retry = submitWork(input, ports);
    // Let Submit reach the held claim before the background acquisition finishes.
    await new Promise((resolve) => setTimeout(resolve, 0));
    release();
    await expect(retry).resolves.toMatchObject({
      kind: authMode === "wallet" ? "direct" : "processed",
      txHash: TX,
    });
    expect(authMode === "wallet" ? send : sender.sendContractCall).toHaveBeenCalledOnce();
    expect(await stillQueued()).toEqual([]);
  });

  it("hands work it leaves queued to preparation", async () => {
    mountPreparation();
    const declining = passkeySender(async () => {
      throw new DOMException("Not allowed by the user.", "NotAllowedError");
    });

    await expect(
      submitWork(submission("passkey"), createDefaultSubmitWorkPorts({ sender: declining }))
    ).rejects.toThrow();
    await vi.waitFor(async () => expect(await stillQueued()).toEqual(["work:ready"]));
  });
});
