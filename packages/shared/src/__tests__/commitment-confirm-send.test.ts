/**
 * Confirming several kept promises, over the real queue.
 *
 * `createJobQueue` runs for real here: claims, `processJob`, `retryJob` and
 * `discardJob`. Only the edges are fakes: the executor stands in for the
 * commitment executor (read the chain first, refuse a promise it can no longer
 * confirm, wait on a send whose answer was lost, otherwise send
 * `confirmFulfillment`), and the wallet or passkey records what reached a fake
 * chain, keyed by promise.
 */

import { describe, expect, it, vi } from "vitest";

import {
  bundleWentWrong,
  type ConfirmationRequest,
  confirmationSignatures,
} from "../modules/commitment-pooling/confirm-progress";
import { confirmationBudget, sendConfirmations } from "../modules/commitment-pooling/confirm-send";
import type { JobExecution, JobQueueHandle } from "../modules/job-queue/ports";
import { createJobQueue } from "../modules/job-queue/queue";
import type { AtomicBatchAction } from "../modules/transactions/batch-enablement";
import { BatchConfirmationPendingError } from "../modules/transactions/batch-types";
import type {
  AtomicBatchOptions,
  ContractCall,
  TransactionSender,
  TransactionSendOptions,
} from "../modules/transactions/types";
import type { Address } from "../types/domain";
import type { Job } from "../types/job-queue";
import {
  createInMemoryJobQueueStore,
  createJobQueueDependencies,
} from "./test-utils/job-queue-fakes";

const STEWARD = "0x1111111111111111111111111111111111111111" as Address;
const GARDEN = "0x2222222222222222222222222222222222222222" as Address;
const OTHER_GARDEN = "0x3333333333333333333333333333333333333333" as Address;
const MODULE = "0x9999999999999999999999999999999999999999" as Address;
const TX = `0x${"ab".repeat(32)}` as const;
const DECLINED = () => new Error("User rejected the request.");
const REVERTED = () => new Error("execution reverted: AlreadyConfirmed");

const idsOf = (calls: readonly ContractCall[]) => calls.map((call) => String(call.args[0]));

/** What reached the chain: each promise's confirmation, once. */
function fakeChain() {
  const confirmed = new Set<string>();
  return {
    confirmed,
    land(calls: readonly ContractCall[]) {
      for (const id of idsOf(calls)) confirmed.add(id);
    },
  };
}

function wallet(
  chain: ReturnType<typeof fakeChain>,
  options: { bundles: boolean; refuse?: (calls: readonly ContractCall[]) => Error | null }
) {
  const answer = async (calls: readonly ContractCall[]) => {
    const refusal = options.refuse?.(calls) ?? null;
    if (refusal) throw refusal;
    chain.land(calls);
    return { hash: TX, sponsored: false };
  };
  return {
    authMode: "wallet",
    supportsBatching: false,
    supportsSponsorship: false,
    canSendAtomicBatch: vi.fn(async () => options.bundles),
    sendAtomicBatch: vi.fn((calls: ContractCall[]) => answer(calls)),
    // A wallet asks and broadcasts in one step, so it reaches the boundary just before asking.
    sendContractCall: vi.fn(async (call: ContractCall, sendOptions?: TransactionSendOptions) => {
      await sendOptions?.onBeforeBroadcast?.();
      return answer([call]);
    }),
  } satisfies TransactionSender;
}

/** The prompt a passkey closes without answering, as the browser names it. */
const promptClosed = () =>
  Object.assign(new Error("Failed to request credential."), {
    cause: Object.assign(new Error("The operation either timed out or was not allowed."), {
      name: "NotAllowedError",
    }),
  });

/** A passkey signs before anything goes out, and bundles only an action listed for it. */
function passkey(
  chain: ReturnType<typeof fakeChain>,
  options: {
    listed?: readonly AtomicBatchAction[];
    unsent?: (calls: readonly ContractCall[]) => "prompt-closed" | "past-ceilings" | null;
    /** The bundle went out and landed, but its answer never came back. */
    lost?: boolean;
  } = {}
) {
  return {
    authMode: "passkey",
    supportsBatching: false,
    supportsSponsorship: true,
    canSendAtomicBatch: vi.fn(async (_chainId: number, action?: AtomicBatchAction) =>
      Boolean(action && options.listed?.includes(action))
    ),
    sendAtomicBatch: vi.fn(async (calls: ContractCall[], batch?: AtomicBatchOptions) => {
      const unsent = options.unsent?.(calls);
      if (unsent) {
        batch?.onNeverSent?.();
        throw unsent === "past-ceilings" ? new Error("batch-budget-exceeded") : promptClosed();
      }
      chain.land(calls);
      // The bundler took it; its receipt is still to come.
      await batch?.onAccepted?.();
      if (options.lost) {
        throw new BatchConfirmationPendingError({
          status: "unresolved",
          receipts: [],
          sponsored: true,
        });
      }
      return { hash: TX, sponsored: true };
    }),
    sendContractCall: vi.fn(async (call: ContractCall, sendOptions?: TransactionSendOptions) => {
      if (options.unsent?.([call]) === "prompt-closed") throw promptClosed();
      await sendOptions?.onBeforeBroadcast?.();
      chain.land([call]);
      return { hash: TX, sponsored: true };
    }),
  } satisfies TransactionSender;
}

/**
 * The commitment executor's order for a confirmation: read the chain first, refuse a promise the
 * queue's check says can no longer be confirmed (`refuses`), wait on a send whose answer was lost,
 * otherwise send.
 */
function executorOver(chain: ReturnType<typeof fakeChain>, refuses?: (id: string) => boolean) {
  return {
    execute: vi.fn(async (_jobId: string, job: Job, chainId: number, sender: TransactionSender) => {
      const { commitmentId } = job.payload as { commitmentId: bigint };
      const id = String(commitmentId);
      if (chain.confirmed.has(id)) return { status: "complete" } satisfies JobExecution;
      if (refuses?.(id)) {
        return { status: "unavailable", reason: "not-confirmable" } satisfies JobExecution;
      }
      try {
        const { hash } = await sender.sendContractCall({
          address: MODULE,
          abi: [],
          functionName: "confirmFulfillment",
          args: [commitmentId],
          chainId,
        });
        return { status: "complete", txHash: hash } satisfies JobExecution;
      } catch (error) {
        if (!(error instanceof BatchConfirmationPendingError)) throw error;
        return { status: "waiting", reason: "awaiting-confirmation" } satisfies JobExecution;
      }
    }),
  };
}

function setUp(refuses?: (id: string) => boolean) {
  const chain = fakeChain();
  const store = createInMemoryJobQueueStore();
  const executors = executorOver(chain, refuses);
  const queue: JobQueueHandle = createJobQueue(createJobQueueDependencies({ store, executors }));
  return { chain, store, queue, executors };
}

/** Promises waiting on the steward's garden, numbered from 100. */
const promises = (count: number): ConfirmationRequest[] =>
  Array.from({ length: count }, (_, index) => ({
    commitmentId: BigInt(100 + index),
    gardenAddress: GARDEN,
  }));

const send = (
  setup: ReturnType<typeof setUp>,
  sender: TransactionSender | null,
  commitments: readonly ConfirmationRequest[],
  options: { oneByOne?: boolean } = {}
) =>
  sendConfirmations({
    commitments,
    queue: setup.queue,
    sender,
    owner: STEWARD,
    chainId: 42161,
    ...options,
  });

describe("confirming several kept promises", () => {
  it("asks a listed passkey once per ten, within its ceilings, and confirms each promise", async () => {
    const setup = setUp();
    const sender = passkey(setup.chain, { listed: ["commitment-confirmations"] });
    const rows: string[] = [];

    const result = await sendConfirmations({
      commitments: promises(12),
      queue: setup.queue,
      sender,
      owner: STEWARD,
      chainId: 42161,
      onRow: (row) => rows.push(`${row.commitmentId}:${row.status}`),
    });

    expect(sender.canSendAtomicBatch).toHaveBeenCalledWith(42161, "commitment-confirmations");
    expect(sender.sendAtomicBatch.mock.calls.map(([calls]) => calls.length)).toEqual([10, 2]);
    for (const [, batch] of sender.sendAtomicBatch.mock.calls) {
      expect(batch?.batchBudget).toEqual(confirmationBudget(42161));
    }
    expect(sender.sendContractCall).not.toHaveBeenCalled();
    expect(result.map((row) => row.status)).toEqual(Array(12).fill("confirmed"));
    expect(result.every((row) => row.txHash === TX)).toBe(true);
    expect(rows).toContain("100:wallet");
    expect(setup.chain.confirmed.size).toBe(12);
    expect(await setup.store.getJobs({ userAddress: STEWARD })).toEqual([]);
    expect(confirmationSignatures(12, "bundle")).toBe(2);
  });

  it("asks a passkey once per promise while confirmations aren't listed for it", async () => {
    const setup = setUp();
    const sender = passkey(setup.chain, {
      listed: ["commitment-creations"],
      unsent: (calls) => (idsOf(calls)[0] === "101" ? "prompt-closed" : null),
    });

    const result = await send(setup, sender, promises(3));

    expect(sender.sendAtomicBatch).not.toHaveBeenCalled();
    expect(sender.sendContractCall).toHaveBeenCalledTimes(3);
    expect(result.map((row) => [row.status, row.miss])).toEqual([
      ["confirmed", undefined],
      ["not-sent", "declined"],
      ["confirmed", undefined],
    ]);
    // Declining sent nothing, so nothing of it waits in the queue.
    expect(result[1]?.jobId).toBeNull();
    expect(await setup.store.getJobs({ userAddress: STEWARD })).toEqual([]);
    expect(confirmationSignatures(3, "one-by-one")).toBe(3);
  });

  it("confirms nothing when the bundle is declined, clears it, and the next press asks again", async () => {
    const setup = setUp();
    let declines = 1;
    const sender = wallet(setup.chain, {
      bundles: true,
      refuse: () => (declines-- > 0 ? DECLINED() : null),
    });

    const declined = await send(setup, sender, promises(4));
    expect(declined.map((row) => row.miss)).toEqual(Array(4).fill("declined"));
    expect(setup.chain.confirmed.size).toBe(0);
    expect(await setup.store.getJobs({ userAddress: STEWARD })).toEqual([]);

    const again = await send(setup, sender, promises(4));
    expect(sender.sendAtomicBatch).toHaveBeenCalledTimes(2);
    expect(again.map((row) => row.status)).toEqual(Array(4).fill("confirmed"));
  });

  it("confirms none of a bundle the chain refuses, and the next pass asks once per promise", async () => {
    const setup = setUp();
    const sender = wallet(setup.chain, {
      bundles: true,
      refuse: (calls) => (idsOf(calls).includes("102") ? REVERTED() : null),
    });

    const refused = await send(setup, sender, promises(3));
    // All or nothing: one refusal took the whole bundle with it, and none of it is queued.
    expect(refused.map((row) => [row.status, row.miss])).toEqual(
      Array(3).fill(["not-sent", "refused"])
    );
    expect(setup.chain.confirmed.size).toBe(0);
    expect(await setup.store.getJobs({ userAddress: STEWARD })).toEqual([]);
    expect(bundleWentWrong(refused)).toBe(true);

    const oneByOne = await send(setup, sender, promises(3), { oneByOne: true });
    expect(sender.sendAtomicBatch).toHaveBeenCalledTimes(1);
    expect(sender.sendContractCall).toHaveBeenCalledTimes(3);
    expect(oneByOne.map((row) => [row.status, row.miss])).toEqual([
      ["confirmed", undefined],
      ["confirmed", undefined],
      ["not-sent", "refused"],
    ]);
    expect(confirmationSignatures(3, "bundle", true)).toBe(3);
  });

  it("bundles the rest when the queue refuses one promise before anything is asked", async () => {
    const setup = setUp((id) => id === "101");
    const sender = wallet(setup.chain, { bundles: true });

    const result = await send(setup, sender, promises(3));

    expect(idsOf(sender.sendAtomicBatch.mock.calls[0]![0])).toEqual(["100", "102"]);
    expect(result.map((row) => [row.status, row.miss])).toEqual([
      ["confirmed", undefined],
      ["not-sent", "refused"],
      ["confirmed", undefined],
    ]);
    // The queue turned that one down before anything was asked: bundles still work.
    expect(bundleWentWrong(result)).toBe(false);
  });

  it.each([
    ["in a bundle", true],
    ["one by one", false],
  ])("hears every other promise when one job throws, %s", async (_mode, bundles) => {
    const setup = setUp();
    let started = 0;
    const queue: JobQueueHandle = {
      ...setup.queue,
      processJob: (jobId, options) =>
        ++started === 2
          ? Promise.reject(new Error("store unavailable"))
          : setup.queue.processJob(jobId, options),
    };

    const result = await sendConfirmations({
      commitments: promises(3),
      queue,
      sender: wallet(setup.chain, { bundles }),
      owner: STEWARD,
      chainId: 42161,
    });

    expect(result.map((row) => [row.status, row.miss])).toEqual([
      ["confirmed", undefined],
      ["not-sent", "failed"],
      ["confirmed", undefined],
    ]);
    // Nothing proves the thrown one unsent, so its job stays for the next press.
    expect(await setup.store.getJobs({ userAddress: STEWARD })).toHaveLength(1);
  });

  it("confirms nothing past a passkey's ceilings, and the next pass asks once per promise", async () => {
    const setup = setUp();
    const sender = passkey(setup.chain, {
      listed: ["commitment-confirmations"],
      unsent: (calls) => (calls.length > 1 ? "past-ceilings" : null),
    });

    const past = await send(setup, sender, promises(3));
    expect(past.map((row) => row.miss)).toEqual(Array(3).fill("over-ceilings"));
    expect(await setup.store.getJobs({ userAddress: STEWARD })).toEqual([]);

    const again = await send(setup, sender, promises(3), { oneByOne: true });
    expect(sender.sendAtomicBatch).toHaveBeenCalledTimes(1);
    expect(sender.sendContractCall).toHaveBeenCalledTimes(3);
    expect(again.map((row) => row.status)).toEqual(Array(3).fill("confirmed"));
  });

  it("keeps a bundle queued when its answer is lost, and never sends it twice", async () => {
    const setup = setUp();
    const lost = await send(
      setup,
      passkey(setup.chain, { listed: ["commitment-confirmations"], lost: true }),
      promises(3)
    );
    expect(lost.map((row) => row.status)).toEqual(Array(3).fill("later"));
    // It went out with no hash yet: still on its way, not waiting here to be sent.
    expect(lost.map((row) => row.wentOut)).toEqual(Array(3).fill(true));
    expect(await setup.store.getJobs({ userAddress: STEWARD })).toHaveLength(3);

    // The next press finds the same jobs and reads each from the chain before sending.
    const sender = passkey(setup.chain, { listed: ["commitment-confirmations"] });
    const finished = await send(setup, sender, promises(3));
    expect(sender.sendAtomicBatch).not.toHaveBeenCalled();
    expect(finished.map((row) => row.status)).toEqual(Array(3).fill("confirmed"));
    expect(finished.map((row) => row.jobId)).toEqual(lost.map((row) => row.jobId));
    expect(await setup.store.getJobs({ userAddress: STEWARD })).toEqual([]);
  });

  it("confirms a promise listed under two gardens once, by the reader's own account", async () => {
    const setup = setUp();
    const sender = wallet(setup.chain, { bundles: true });
    const [first] = promises(1);

    const result = await send(setup, sender, [
      first!,
      {
        commitmentId: first!.commitmentId,
        gardenAddress: OTHER_GARDEN,
        membershipNotRequired: true,
      },
    ]);

    expect(result).toHaveLength(1);
    expect(result[0]?.status).toBe("confirmed");
    expect(idsOf(sender.sendAtomicBatch.mock.calls[0]![0])).toEqual(["100"]);
    // The listing the chain takes by account is the one sent: no garden role is waited for.
    const [[, job]] = setup.executors.execute.mock.calls;
    expect(job.payload).toMatchObject({ action: "confirm", membershipNotRequired: true });
  });

  it("reads a job that throws after its bundle was accepted as on its way, not unsent", async () => {
    const setup = setUp();
    let finished = 0;
    const queue: JobQueueHandle = {
      ...setup.queue,
      processJob: (jobId, options) =>
        setup.queue.processJob(jobId, options).then((result) => {
          if (++finished === 2) throw new Error("store unavailable");
          return result;
        }),
    };

    const result = await sendConfirmations({
      commitments: promises(3),
      queue,
      sender: passkey(setup.chain, { listed: ["commitment-confirmations"], lost: true }),
      owner: STEWARD,
      chainId: 42161,
    });

    expect(result.map((row) => [row.status, row.wentOut])).toEqual(Array(3).fill(["later", true]));
    expect(await setup.store.getJobs({ userAddress: STEWARD })).toHaveLength(3);
  });

  it("queues afresh, authorized by account, a waiting confirmation the reader now confirms as their own", async () => {
    const setup = setUp();
    // Queued from a garden row, so it would wait on that garden's role; nothing was sent.
    const [waiting] = await send(setup, null, promises(1));
    expect(waiting?.status).toBe("later");

    const [own] = await send(setup, wallet(setup.chain, { bundles: false }), [
      { commitmentId: 100n, gardenAddress: OTHER_GARDEN, membershipNotRequired: true },
    ]);

    expect(own?.status).toBe("confirmed");
    expect(own?.jobId).not.toBe(waiting?.jobId);
    const ran = setup.executors.execute.mock.calls.map(([, job]) => job.payload);
    expect(ran).toEqual([expect.objectContaining({ membershipNotRequired: true })]);
  });

  it("leaves every confirmation queued on this device without a sender", async () => {
    const setup = setUp();

    const result = await send(setup, null, promises(2));

    expect(result.map((row) => row.status)).toEqual(["later", "later"]);
    expect(await setup.store.getJobs({ userAddress: STEWARD })).toHaveLength(2);
  });

  it("ignores an unsynced confirmation job queued on another chain for the same commitment id", async () => {
    const setup = setUp();
    await setup.queue.addJob(
      "confirmation",
      { action: "confirm", commitmentId: 100n, gardenAddress: GARDEN },
      STEWARD,
      { chainId: 11155111 }
    );
    const sender = wallet(setup.chain, { bundles: false });

    const [outcome] = await send(setup, sender, promises(1));

    expect(outcome?.status).toBe("confirmed");
    const [[, ranJob]] = setup.executors.execute.mock.calls;
    expect(ranJob.chainId).toBe(42161);
  });
});
