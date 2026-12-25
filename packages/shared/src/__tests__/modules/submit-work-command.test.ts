/** @vitest-environment node */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { onlineManager } from "@tanstack/react-query";

const defaultAdapters = vi.hoisted(() => ({
  simulate: vi.fn(),
  enqueue: vi.fn(),
  process: vi.fn(),
  direct: vi.fn(),
}));

vi.mock("../../modules/work/simulate", () => ({
  simulateWorkSubmission: defaultAdapters.simulate,
}));
vi.mock("../../modules/work/work-submission", () => ({
  submitWorkToQueue: defaultAdapters.enqueue,
}));
vi.mock("../../modules/job-queue", () => ({
  jobQueue: { processJob: defaultAdapters.process },
}));
vi.mock("../../modules/work/wallet-submission", () => ({
  submitWorkDirectly: defaultAdapters.direct,
}));

import {
  buildOptimisticWork,
  createDefaultSubmitWorkPorts,
  isNetworkError,
  submitWork,
  type SubmitWorkCommand,
  type SubmitWorkPorts,
} from "../../modules/work/submit-work-command";
import { Domain } from "../../types/domain";
import { WorkSubmissionError } from "../../modules/work/wallet-submission/types";
import {
  ConnectionNeededError,
  WalletReconnectRequiredError,
} from "../../utils/errors/unsent-failures";
import {
  createMockAction,
  createMockWorkDraft,
  MOCK_ADDRESSES,
} from "../test-utils/mock-factories";
import { createMockTransactionSender } from "../test-utils/transaction-fakes";

const DIRECT_HASH = "0x1111" as const;
const QUEUED_HASH = "0xoffline_job-1" as const;
const PROCESSED_HASH = "0x2222" as const;

const baseCommand: SubmitWorkCommand = {
  authMode: "wallet",
  gardenAddress: MOCK_ADDRESSES.garden,
  actionUID: 1,
  actions: [createMockAction({ id: "1", title: "Repair paths" })],
  userAddress: MOCK_ADDRESSES.user,
  chainId: 11155111,
  draft: createMockWorkDraft({ feedback: "Repaired the north path" }),
  images: [],
  allowOfflineQueue: true,
};

type PortOverrides = {
  online?: boolean;
  sender?: SubmitWorkPorts["sender"];
  simulate?: SubmitWorkPorts["simulate"];
  enqueue?: SubmitWorkPorts["queue"]["enqueue"];
  process?: SubmitWorkPorts["queue"]["process"];
  direct?: SubmitWorkPorts["direct"]["submitWork"];
};

function createPorts(overrides: PortOverrides = {}) {
  const simulate = overrides.simulate ?? vi.fn<SubmitWorkPorts["simulate"]>().mockResolvedValue();
  const enqueue =
    overrides.enqueue ??
    vi.fn<SubmitWorkPorts["queue"]["enqueue"]>().mockResolvedValue({
      txHash: QUEUED_HASH,
      jobId: "job-1",
      clientWorkId: "client-work-1",
    });
  const process =
    overrides.process ??
    vi.fn<SubmitWorkPorts["queue"]["process"]>().mockResolvedValue({
      success: true,
      txHash: PROCESSED_HASH,
      skipped: false,
    });
  const direct =
    overrides.direct ??
    vi.fn<SubmitWorkPorts["direct"]["submitWork"]>().mockResolvedValue(DIRECT_HASH);
  const onWalletStage = vi.fn<NonNullable<SubmitWorkPorts["onWalletStage"]>>();
  const onQueueFallback = vi.fn<NonNullable<SubmitWorkPorts["onQueueFallback"]>>();
  const ports: SubmitWorkPorts = {
    connectivity: {
      isOnline: () => overrides.online ?? true,
      confirm: async () => overrides.online ?? true,
    },
    clock: { now: () => 1_756_000_123_456 },
    simulate,
    queue: { enqueue, process },
    direct: { submitWork: direct },
    sender:
      overrides.sender === undefined
        ? createMockTransactionSender({ result: { hash: PROCESSED_HASH, sponsored: true } })
        : overrides.sender,
    suspendPreparation: async () => () => undefined,
    onWalletStage,
    onQueueFallback,
  };
  return { ports, simulate, enqueue, process, direct, onWalletStage, onQueueFallback };
}

describe("submitWork", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    defaultAdapters.simulate.mockResolvedValue(undefined);
    defaultAdapters.enqueue.mockResolvedValue({
      txHash: QUEUED_HASH,
      jobId: "job-default",
      clientWorkId: "client-default",
    });
    defaultAdapters.process.mockResolvedValue({ success: true, txHash: PROCESSED_HASH });
    defaultAdapters.direct.mockResolvedValue(DIRECT_HASH);
  });

  it.each([
    ["gardenAddress", null, "Garden must be selected before submitting work"],
    ["actionUID", null, "Action must be selected before submitting work"],
    ["userAddress", null, "User address is required for work submission"],
  ] as const)("validates %s before using any port", async (field, value, message) => {
    const { ports, simulate, enqueue, direct } = createPorts();
    await expect(submitWork({ ...baseCommand, [field]: value }, ports)).rejects.toThrow(message);
    expect(simulate).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
    expect(direct).not.toHaveBeenCalled();
  });

  it("rejects an offline wallet before enqueue when queue fallback is disabled", async () => {
    const { ports, enqueue } = createPorts({ online: false });
    await expect(submitWork({ ...baseCommand, allowOfflineQueue: false }, ports)).rejects.toThrow(
      ConnectionNeededError
    );
    expect(enqueue).not.toHaveBeenCalled();
  });

  it.each([
    { authMode: "wallet", online: false, sender: undefined, refusal: ConnectionNeededError },
    { authMode: "passkey", online: false, sender: undefined, refusal: ConnectionNeededError },
    { authMode: "embedded", online: true, sender: null, refusal: "submission-sender-unavailable" },
  ] as const)("refuses a retained $authMode submission it cannot send now, before admitting it", async ({
    authMode,
    online,
    sender,
    refusal,
  }) => {
    const { ports, process, direct } = createPorts({ online, sender });
    const admit = vi.fn<NonNullable<SubmitWorkPorts["queue"]["admit"]>>();
    ports.queue.admit = admit;
    await expect(
      submitWork(
        { ...baseCommand, authMode, allowOfflineQueue: false, retainSubmission: true },
        ports
      )
    ).rejects.toThrow(refusal);
    expect(admit).not.toHaveBeenCalled();
    expect(process).not.toHaveBeenCalled();
    expect(direct).not.toHaveBeenCalled();
  });

  it("keeps a retained send on record awaiting, unchecked, while the connection is unconfirmed", async () => {
    const { ports, process, direct } = createPorts({ online: false });
    const admit = vi.fn<NonNullable<SubmitWorkPorts["queue"]["admit"]>>();
    ports.queue.admit = admit;
    ports.queue.sendOnRecord = async (input) => ({
      jobId: "job-sent",
      clientWorkId: input.clientWorkId,
      txHash: QUEUED_HASH,
    });
    await expect(
      submitWork(
        { ...baseCommand, authMode: "passkey", allowOfflineQueue: false, retainSubmission: true },
        ports
      )
    ).resolves.toMatchObject({
      kind: "awaiting-confirmation",
      reason: "connection-unconfirmed",
      jobId: "job-sent",
    });
    expect(admit).not.toHaveBeenCalled();
    expect(process).not.toHaveBeenCalled();
    expect(direct).not.toHaveBeenCalled();
  });

  it("queues an offline wallet without simulation or inline processing", async () => {
    const { ports, simulate, enqueue, process, direct } = createPorts({ online: false });
    const outcome = await submitWork(baseCommand, ports);
    expect(outcome).toMatchObject({ kind: "queued", txHash: QUEUED_HASH });
    expect(simulate).not.toHaveBeenCalled();
    expect(enqueue).toHaveBeenCalledOnce();
    expect(process).not.toHaveBeenCalled();
    expect(direct).not.toHaveBeenCalled();
  });

  it("submits an online wallet directly and forwards wallet stages", async () => {
    const direct = vi.fn<SubmitWorkPorts["direct"]["submitWork"]>(async (_input, onStage) => {
      onStage?.("wallet", "Confirm in your wallet");
      return DIRECT_HASH;
    });
    const { ports, enqueue, onWalletStage } = createPorts({ direct });
    await expect(submitWork(baseCommand, ports)).resolves.toMatchObject({
      kind: "direct",
      txHash: DIRECT_HASH,
    });
    expect(onWalletStage).toHaveBeenCalledWith("wallet", "Confirm in your wallet");
    expect(enqueue).not.toHaveBeenCalled();
  });

  // PRD-1499: the App opens on a remembered wallet account before its wallet answers.
  describe("a wallet that has not answered", () => {
    function unansweredWallet() {
      const sender = createMockTransactionSender({ authMode: "wallet" });
      sender.readyToSign = () => false;
      sender.assertReadyToSign = vi.fn(() => {
        throw new WalletReconnectRequiredError(true);
      });
      return sender;
    }

    it.each([
      { path: "admitted to the queue", admits: true },
      { path: "sent directly", admits: false },
    ])("is asked to reconnect before the work is $path", async ({ admits }) => {
      const { ports, enqueue, direct, onWalletStage } = createPorts({ sender: unansweredWallet() });
      const admit = vi.fn<NonNullable<SubmitWorkPorts["queue"]["admit"]>>();
      if (admits) ports.queue.admit = admit;

      await expect(submitWork(baseCommand, ports)).rejects.toBeInstanceOf(
        WalletReconnectRequiredError
      );
      expect(admit).not.toHaveBeenCalled();
      expect(enqueue).not.toHaveBeenCalled();
      expect(direct).not.toHaveBeenCalled();
      expect(onWalletStage).not.toHaveBeenCalled();
    });

    it("still saves offline work on the device, where nothing needs the wallet yet", async () => {
      const { ports, enqueue, direct } = createPorts({ online: false, sender: unansweredWallet() });
      await expect(submitWork(baseCommand, ports)).resolves.toMatchObject({ kind: "queued" });
      expect(enqueue).toHaveBeenCalledOnce();
      expect(direct).not.toHaveBeenCalled();
    });

    it("admits work to wait on a connection the browser reports but the origin has not confirmed", async () => {
      const sender = unansweredWallet();
      const { ports } = createPorts({ sender });
      ports.connectivity = { isOnline: () => true, confirm: async () => false };
      // Stop at admission: what follows it is the queued path's own concern.
      const admit = vi
        .fn<NonNullable<SubmitWorkPorts["queue"]["admit"]>>()
        .mockRejectedValue(new Error("admitted"));
      ports.queue.admit = admit;

      await expect(submitWork(baseCommand, ports)).rejects.toThrow("admitted");
      expect(admit).toHaveBeenCalledOnce();
      expect(sender.assertReadyToSign).not.toHaveBeenCalled();
    });

    it("goes on to check a resumed submission whose send is already on record", async () => {
      const sender = unansweredWallet();
      const { ports } = createPorts({ sender });
      const admit = vi
        .fn<NonNullable<SubmitWorkPorts["queue"]["admit"]>>()
        .mockRejectedValue(new Error("admitted"));
      ports.queue.admit = admit;
      const resumed = {
        ...baseCommand,
        draft: createMockWorkDraft({
          uploadCheckpoint: {
            submittedAt: "2026-11-15",
            files: {},
            transactionHash: `0x${"cd".repeat(32)}`,
          },
        }),
      };

      await expect(submitWork(resumed, ports)).rejects.toThrow("admitted");
      expect(admit).toHaveBeenCalledOnce();
      expect(sender.assertReadyToSign).not.toHaveBeenCalled();
    });
  });

  it("queues transient upload failures for retry", async () => {
    const error = new WorkSubmissionError(
      "Gateway timeout",
      "upload",
      "batch-1",
      new Error("network gateway timeout")
    );
    const { ports, enqueue } = createPorts({
      direct: vi.fn<SubmitWorkPorts["direct"]["submitWork"]>().mockRejectedValue(error),
    });
    await expect(submitWork(baseCommand, ports)).resolves.toMatchObject({ kind: "queued" });
    expect(enqueue).toHaveBeenCalled();
    expect(isNetworkError(error)).toBe(true);
  });

  it("keeps expired wallet requests on the direct retry path", async () => {
    const error = new WorkSubmissionError(
      "Wallet request expired",
      "transaction",
      "batch-2",
      new Error("request expired")
    );
    const { ports, enqueue } = createPorts({
      direct: vi.fn<SubmitWorkPorts["direct"]["submitWork"]>().mockRejectedValue(error),
    });
    await expect(submitWork(baseCommand, ports)).rejects.toBe(error);
    expect(enqueue).not.toHaveBeenCalled();
    expect(isNetworkError(error)).toBe(false);
  });

  it.each([
    "fetch",
    "timeout",
    "socket",
    "connection",
    "gateway",
  ])("classifies %s failures as queue-eligible connectivity errors", (message) => {
    expect(isNetworkError(new Error(message))).toBe(true);
  });

  it("rejects unrelated non-Error values as connectivity failures", () => {
    expect(isNetworkError("permission denied")).toBe(false);
  });

  it("rethrows an online wallet network error when queue fallback is disabled", async () => {
    const error = new Error("network connection failed");
    const { ports, enqueue, onQueueFallback } = createPorts({
      direct: vi.fn<SubmitWorkPorts["direct"]["submitWork"]>().mockRejectedValue(error),
    });
    await expect(submitWork({ ...baseCommand, allowOfflineQueue: false }, ports)).rejects.toBe(
      error
    );
    expect(enqueue).not.toHaveBeenCalled();
    expect(onQueueFallback).not.toHaveBeenCalled();
  });

  it("publishes one optimistic row before queueing an online wallet network failure", async () => {
    const error = new Error("network connection failed");
    const { ports, enqueue, onQueueFallback } = createPorts({
      direct: vi.fn<SubmitWorkPorts["direct"]["submitWork"]>().mockRejectedValue(error),
    });
    await expect(submitWork(baseCommand, ports)).resolves.toMatchObject({
      kind: "queued",
      txHash: QUEUED_HASH,
    });
    expect(onQueueFallback).toHaveBeenCalledWith(
      expect.objectContaining({
        ...buildOptimisticWork({ ...baseCommand, clientWorkId: "ignored" }, ports.clock),
        metadata: expect.stringContaining('"clientWorkId"'),
      })
    );
    expect(onQueueFallback.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(enqueue).mock.invocationCallOrder[0]!
    );
  });

  it.each([
    "passkey",
    "embedded",
    null,
  ] as const)("rejects %s mode without durable admission when queue fallback is disabled", async (authMode) => {
    const { ports, simulate, enqueue } = createPorts();
    await expect(
      submitWork({ ...baseCommand, authMode, allowOfflineQueue: false }, ports)
    ).rejects.toThrow("submission-requires-admission");
    expect(simulate).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("queues a non-wallet offline submission without simulation or processing", async () => {
    const { ports, simulate, process } = createPorts({ online: false });
    await expect(submitWork({ ...baseCommand, authMode: "passkey" }, ports)).resolves.toMatchObject(
      { kind: "queued", txHash: QUEUED_HASH }
    );
    expect(simulate).not.toHaveBeenCalled();
    expect(process).not.toHaveBeenCalled();
  });

  it("simulates, queues, and returns the inline processed hash for an online sender", async () => {
    const { ports, simulate, enqueue, process } = createPorts();
    await expect(submitWork({ ...baseCommand, authMode: "passkey" }, ports)).resolves.toMatchObject(
      { kind: "processed", txHash: PROCESSED_HASH, sponsored: true }
    );
    expect(simulate).toHaveBeenCalledOnce();
    expect(enqueue).toHaveBeenCalledOnce();
    expect(process).toHaveBeenCalledWith("job-1", ports.sender);
  });

  it("uses the action id fallback when simulation has no action title", async () => {
    const { ports, simulate } = createPorts();
    await submitWork(
      {
        ...baseCommand,
        authMode: "passkey",
        actions: [createMockAction({ id: "1", title: "" })],
      },
      ports
    );
    expect(simulate).toHaveBeenCalledWith(expect.objectContaining({ actionTitle: "Action 1" }));
  });

  it("builds an empty-title optimistic row for a draft without optional text", () => {
    const { ports } = createPorts();
    expect(
      buildOptimisticWork(
        {
          ...baseCommand,
          actions: [createMockAction({ id: "1", title: "" })],
          draft: createMockWorkDraft({ feedback: undefined, details: undefined }),
        },
        ports.clock
      )
    ).toMatchObject({ title: "", feedback: "" });
  });

  it("retains the durable queued submission after an inline processing failure", async () => {
    const { ports } = createPorts({
      process: vi.fn<SubmitWorkPorts["queue"]["process"]>().mockResolvedValue({
        success: false,
        error: "relayer unavailable",
        skipped: false,
      }),
    });
    await expect(
      submitWork({ ...baseCommand, authMode: "embedded" }, ports)
    ).resolves.toMatchObject({ kind: "queued", jobId: "job-1", clientWorkId: "client-work-1" });
  });

  it("keeps the queued hash when inline processing is skipped", async () => {
    const { ports } = createPorts({
      process: vi.fn<SubmitWorkPorts["queue"]["process"]>().mockResolvedValue({
        success: false,
        error: "offline",
        skipped: true,
      }),
    });
    await expect(submitWork({ ...baseCommand, authMode: null }, ports)).resolves.toMatchObject({
      kind: "queued",
      txHash: QUEUED_HASH,
    });
  });

  it("keeps the queued hash when no inline sender is available", async () => {
    const { ports, process } = createPorts({ sender: null });
    await expect(submitWork({ ...baseCommand, authMode: "passkey" }, ports)).resolves.toMatchObject(
      { kind: "queued", txHash: QUEUED_HASH, sponsored: false }
    );
    expect(process).not.toHaveBeenCalled();
  });

  it("binds the lazy default adapters without changing their call contracts", async () => {
    onlineManager.setOnline(false);
    Object.defineProperty(globalThis.navigator, "onLine", {
      configurable: true,
      value: false,
    });
    const sender = createMockTransactionSender();
    const onWalletStage = vi.fn();
    const onQueueFallback = vi.fn();
    const ports = createDefaultSubmitWorkPorts({
      sender,
      onWalletStage,
      onQueueFallback,
      simulationDeps: { getPublicClient: () => undefined },
    });
    const resolved = {
      ...baseCommand,
      gardenAddress: MOCK_ADDRESSES.garden,
      actionUID: 1,
      userAddress: MOCK_ADDRESSES.user,
      clientWorkId: "client-default",
    };

    expect(ports.connectivity.isOnline()).toBe(false);
    onlineManager.setOnline(true);
    expect(ports.clock.now()).toBeGreaterThan(0);
    expect(ports.sender).toBe(sender);
    expect(ports.onWalletStage).toBe(onWalletStage);
    expect(ports.onQueueFallback).toBe(onQueueFallback);

    await ports.simulate({
      draft: resolved.draft,
      gardenAddress: resolved.gardenAddress,
      actionUID: resolved.actionUID,
      actionTitle: "Repair paths",
      chainId: resolved.chainId,
      images: resolved.images,
      accountAddress: resolved.userAddress,
    });
    await expect(ports.queue.enqueue(resolved)).resolves.toMatchObject({ jobId: "job-default" });
    await expect(ports.queue.process("job-default", sender)).resolves.toMatchObject({
      txHash: PROCESSED_HASH,
    });
    await expect(ports.direct.submitWork(resolved, onWalletStage)).resolves.toBe(DIRECT_HASH);

    expect(defaultAdapters.simulate).toHaveBeenCalledWith(
      expect.objectContaining({ actionTitle: "Repair paths" }),
      expect.objectContaining({ getPublicClient: expect.any(Function) })
    );
    expect(defaultAdapters.enqueue).toHaveBeenCalledWith(
      resolved.draft,
      resolved.gardenAddress,
      resolved.actionUID,
      resolved.actions,
      resolved.chainId,
      resolved.images,
      resolved.userAddress,
      expect.objectContaining({ newClientWorkId: expect.any(Function) })
    );
    // Only a Submit tap reaches the process port, so its send is explicit.
    expect(defaultAdapters.process).toHaveBeenCalledWith("job-default", {
      transactionSender: sender,
      explicit: true,
    });
    expect(defaultAdapters.direct).toHaveBeenCalledWith(
      resolved.draft,
      resolved.gardenAddress,
      resolved.actionUID,
      "Repair paths",
      resolved.chainId,
      resolved.images,
      expect.objectContaining({
        onProgress: onWalletStage,
        clientWorkId: "client-default",
        userAddress: baseCommand.userAddress,
        domain: Domain.AGRO,
        actionSlug: "agro.planting_event",
      })
    );
  });

  it("sends a wallet work without a domain or slug when its Action's domain is unknown", async () => {
    const ports = createDefaultSubmitWorkPorts({ sender: null });
    await ports.direct.submitWork({
      ...baseCommand,
      actions: [createMockAction({ id: "1", domain: null })],
      gardenAddress: MOCK_ADDRESSES.garden,
      actionUID: 1,
      userAddress: MOCK_ADDRESSES.user,
      clientWorkId: "client-default",
    });
    const options = defaultAdapters.direct.mock.calls[0].at(-1);
    expect(options).not.toHaveProperty("domain");
    expect(options).not.toHaveProperty("actionSlug");
  });

  it("sends an admitted job with what it was stored with, not what the actions list says now", async () => {
    const ports = createDefaultSubmitWorkPorts({ sender: null });
    await ports.direct.submitWork({
      ...baseCommand,
      gardenAddress: MOCK_ADDRESSES.garden,
      actionUID: 1,
      userAddress: MOCK_ADDRESSES.user,
      clientWorkId: "client-default",
      storedActionFields: {},
    });
    const options = defaultAdapters.direct.mock.calls[0].at(-1);
    expect(options).not.toHaveProperty("domain");
    expect(options).not.toHaveProperty("actionSlug");
  });

  it("generates one clientWorkId before transport selection and preserves it on fallback", async () => {
    const direct = vi
      .fn<SubmitWorkPorts["direct"]["submitWork"]>()
      .mockRejectedValue(new Error("network connection failed"));
    const enqueue = vi.fn<SubmitWorkPorts["queue"]["enqueue"]>(async (input) => ({
      txHash: QUEUED_HASH,
      jobId: "job-1",
      clientWorkId: input.clientWorkId,
    }));
    const { ports, onQueueFallback } = createPorts({ direct, enqueue });
    ports.newClientWorkId = () => "stable-work-id";

    const outcome = await submitWork(baseCommand, ports);

    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ clientWorkId: "stable-work-id" })
    );
    expect(outcome).toMatchObject({ clientWorkId: "stable-work-id" });
    const optimistic = onQueueFallback.mock.calls[0]?.[0];
    expect(optimistic?.metadata).toContain('"clientWorkId":"stable-work-id"');
  });
});

it("hands an offline broadcast to confirmation-only queue ownership", async () => {
  const { ports } = createPorts({ online: false });
  const hash = `0x${"12".repeat(32)}` as const;
  const outcome = await submitWork(
    {
      ...baseCommand,
      clientWorkId: "existing",
      draft: {
        ...baseCommand.draft,
        uploadCheckpoint: { submittedAt: "2026-09-09T00:00:00Z", files: {}, transactionHash: hash },
      },
    },
    ports
  );
  expect(outcome).toMatchObject({ kind: "awaiting-confirmation" });
  expect(ports.direct.submitWork).not.toHaveBeenCalled();
  expect(ports.simulate).not.toHaveBeenCalled();
  expect(ports.queue.enqueue).toHaveBeenCalledWith(
    expect.objectContaining({
      clientWorkId: "existing",
      draft: expect.objectContaining({
        uploadCheckpoint: expect.objectContaining({ transactionHash: hash }),
      }),
    })
  );
});
