/** @vitest-environment node */

/**
 * A promise made from a passkey or email account, over the real queue (PRD-1796).
 *
 * `createJobQueue`, the commitment executor and the browser's own queue database run for real.
 * Only the edges are fakes: a signer that asks for approval and then hands its operation to a
 * bundler, in the order the passkey sender does, and a chain that keeps one promise per request
 * key, as the contract does.
 */

import "fake-indexeddb/auto";
import { type Hex, zeroAddress, zeroHash } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  type CommitmentCreationPayload,
  hashCommitmentCreationPayload,
} from "../../modules/commitment-pooling/jobs";
import type { CommitmentChainReads } from "../../modules/job-queue/commitment-chain-reads";
import { jobQueueDB } from "../../modules/job-queue/db";
import { executeCommitmentQueueJob } from "../../modules/job-queue/job-executors";
import { isDiscardableJob } from "../../modules/job-queue/job-recovery";
import { createJobQueue } from "../../modules/job-queue/queue";
import {
  hasRecordedSend,
  mayHaveUnrecordedSend,
  sendCheckpointOf,
} from "../../modules/job-queue/queue-policy";
import { BatchConfirmationPendingError } from "../../modules/transactions/batch-types";
import { createBundlingSender } from "../../modules/transactions/bundling-sender";
import {
  type ContractCall,
  TransactionConfirmationPendingError,
  TransactionRevertedError,
  type TransactionSender,
  type TransactionSendOptions,
} from "../../modules/transactions/types";
import { STRANDED_INTENT_GRACE_MS } from "../../modules/work/stranded-intent";
import { forgetWorkBroadcast } from "../../modules/work/work-confirmation";
import type { Address } from "../../types/domain";
import type { Job } from "../../types/job-queue";
import { createJobQueueDependencies } from "../test-utils/job-queue-fakes";
import { stubWebLocks } from "../test-utils/web-locks";

const MEMBER = "0x1111111111111111111111111111111111111111" as Address;
const GARDEN = "0x2222222222222222222222222222222222222222" as Address;
const CHAIN_ID = 42161;
const TX = `0x${"ab".repeat(32)}` as Hex;
const START = Date.parse("2026-12-24T12:00:00.000Z");
/** A lost send is looked up at most this often. */
const NEXT_LOOK_MS = 5 * 60_000 + 1;

let promises = 0;
function promise(): CommitmentCreationPayload {
  promises += 1;
  return {
    clientCommitmentId: `promise-${promises}`,
    creationRequestKey: `0x${promises.toString(16).padStart(64, "0")}`,
    gardenAddress: GARDEN,
    poolId: 2n,
    cycleId: 0n,
    commitmentSeriesId: 0n,
    direction: 0,
    commitmentType: 0,
    claimType: 1,
    claimMode: 0,
    contributorPolicy: 0,
    onBehalfOf: MEMBER,
    domainTags: [],
    requirements: [],
    unitLabel: "hours",
    targetUnits: 1n,
    requiresAssessment: false,
    dueDate: 0n,
    metadataCID: "bafy-promise",
    needUID: zeroHash,
    counterCommitmentId: 0n,
    confirmers: [],
    confirmationThreshold: 0,
    protocolFallbackEnabled: false,
    consideration: { rail: 0, source: zeroAddress, token: zeroAddress, amount: 0n },
    declaredUnitValue: 0n,
    declaredValueBasis: "",
  };
}

/** How one try ends, in the order a passkey sender can end it. */
type Answer =
  | "declined"
  | "refused"
  | "reverted"
  | "lands"
  /** It went out and lands when the test says so, and its answer never came back. */
  | "unanswered"
  /** Its receipt named another operation, so it proves nothing about this one. */
  | "mismatched";

/** A phone, its queue, its signer and the chain, for one queued promise. */
async function phoneWith(answers: Answer[]) {
  const payload = promise();
  const landed = new Set<string>();
  const inFlight = new Set<string>();
  /** The stored job as it stood each time the bundler was handed an operation. */
  const storedAtSend: (Job | undefined)[] = [];
  let operations = 0;
  const keyOf = (call: ContractCall) =>
    (call.args[0] as Pick<CommitmentCreationPayload, "creationRequestKey">).creationRequestKey;

  const send = async (calls: readonly ContractCall[], options?: TransactionSendOptions) => {
    const answer = answers.shift();
    if (!answer) throw new Error("The person was asked once too often");
    if (answer === "declined") throw new Error("User rejected the request.");
    operations += 1;
    const hash = `0x${operations.toString(16).padStart(64, "f")}` as Hex;
    const operation = { kind: "user-operation" as const, hash, chainId: CHAIN_ID };
    await options?.onBeforeBroadcast?.(operation);
    storedAtSend.push(await jobQueueDB.getJob(jobId));
    if (answer === "refused")
      throw Object.assign(new Error("The operation was refused"), { code: -32500 });
    await options?.onBroadcastReference?.(operation);
    if (answer === "reverted") throw new TransactionRevertedError(hash);
    for (const call of calls) (answer === "lands" ? landed : inFlight).add(keyOf(call));
    if (answer === "unanswered") throw new TransactionConfirmationPendingError();
    if (answer === "mismatched")
      throw new Error("UserOperation receipt does not match the submitted operation");
    await options?.onBroadcast?.(TX);
    return { hash: TX, sponsored: true };
  };
  const sender = {
    authMode: "passkey",
    supportsBatching: false,
    supportsSponsorship: true,
    sendContractCall: vi.fn((call: ContractCall, options?: TransactionSendOptions) =>
      send([call], options)
    ),
    reconcileBroadcast: vi.fn(async () => ({ status: "unresolved" as const })),
  } satisfies TransactionSender;

  const reads = {
    readChainHead: async () => ({ number: 1n, timestamp: Math.floor(Date.now() / 1000) }),
    readSeriesId: async () => 0n,
    readSeries: vi.fn(),
    readPoolGarden: async () => GARDEN,
    readCommitmentId: async (_creator: Address, key: Hex) => (landed.has(key) ? 9n : 0n),
    readCommitment: async () => ({
      poolId: payload.poolId,
      creator: MEMBER,
      creationPayloadHash: hashCommitmentCreationPayload(payload),
    }),
    readWorkLinkPayloadHash: vi.fn(),
    readEvidenceAttached: vi.fn(),
    readActionWindow: vi.fn(),
    readCycleWindow: vi.fn(),
    hasMembership: async () => true,
    assertClaimRewardAgreed: vi.fn(),
    transactionReverted: async () => false,
    hasPendingTransaction: async () => false,
    userOperationMayLand: async () => false,
  } as unknown as CommitmentChainReads;

  /** The app as it opens: a queue over the same stored jobs, with nothing left in memory. */
  const open = () =>
    createJobQueue(
      createJobQueueDependencies({
        store: jobQueueDB,
        clock: { now: () => Date.now() },
        executors: {
          execute: (id, job, chain, wallet) =>
            executeCommitmentQueueJob(id, job, chain, wallet, { reads, demoActive: () => false }),
        },
      })
    );
  let queue = open();
  const jobId = await queue.addJob("commitment", payload, MEMBER, { chainId: CHAIN_ID });
  const tap = (transactionSender: TransactionSender = sender) =>
    queue.processJob(jobId, { transactionSender, explicit: true });
  return {
    jobId,
    sender,
    send,
    storedAtSend,
    tap,
    /** Try Again: a fresh run of tries, then the tap. */
    tryAgain: async () => {
      await queue.retryJob(jobId);
      return tap();
    },
    stored: async () => (await jobQueueDB.getJob(jobId)) as Job,
    discard: () => queue.discardJob(jobId),
    reload: () => {
      forgetWorkBroadcast(jobId);
      queue = open();
    },
    /** What went out reaches the chain. */
    land: () => {
      for (const key of inFlight) landed.add(key);
    },
    landed,
  };
}

const wait = (ms: number) => vi.setSystemTime(Date.now() + ms);

describe("a promise sent from a passkey account", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: START });
    stubWebLocks(new Set());
  });
  afterEach(async () => {
    for (const job of await jobQueueDB.getJobs({ userAddress: MEMBER }))
      await jobQueueDB.deleteJob(job.id);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("is on record before it goes out, and is found on the chain after a reload", async () => {
    const phone = await phoneWith(["unanswered"]);

    await expect(phone.tap()).resolves.toMatchObject({ skipped: true, success: false });
    // The mark was stored before the bundler had the operation, so a phone that died there keeps it.
    expect(phone.storedAtSend).toHaveLength(1);
    expect(hasRecordedSend(phone.storedAtSend[0]!)).toBe(true);

    phone.reload();
    const kept = await phone.stored();
    expect(sendCheckpointOf(kept)?.broadcast).toMatchObject({ kind: "user-operation" });
    expect(kept).toMatchObject({ attempts: 0 });
    expect(kept.lastError).toBeUndefined();
    expect(isDiscardableJob(kept)).toBe(false);
    await expect(phone.discard()).resolves.toBe(false);

    // Still unseen: a check asks for no second approval, and the mark stands.
    await phone.tap();
    expect(isDiscardableJob(await phone.stored())).toBe(false);

    phone.land();
    await expect(phone.tap()).resolves.toMatchObject({ success: true, entityId: 9n });
    expect(phone.sender.sendContractCall).toHaveBeenCalledOnce();
    expect(await jobQueueDB.getJob(phone.jobId)).toBeUndefined();
  });

  it.each([
    "declined",
    "refused",
    "reverted",
  ] as const)("holds nothing after a try that was %s, so it can be sent again or discarded", async (ending) => {
    const phone = await phoneWith([ending, "lands"]);

    await expect(phone.tap()).resolves.toMatchObject({ success: false });
    const kept = await phone.stored();
    expect(hasRecordedSend(kept)).toBe(false);
    expect(isDiscardableJob(kept)).toBe(true);
    // Queued by this version, so having no record means nothing went out.
    expect(mayHaveUnrecordedSend(kept)).toBe(false);
    expect(kept).toMatchObject({ attempts: 1, lastError: expect.any(String) });
    // A background pass still tries it again by itself, as it always has.
    expect(kept.meta?.requiresExplicitSend).toBeUndefined();

    await expect(phone.tryAgain()).resolves.toMatchObject({ txHash: TX });
    await expect(phone.tap()).resolves.toMatchObject({ success: true, entityId: 9n });
    expect(phone.sender.sendContractCall).toHaveBeenCalledTimes(2);
    expect(phone.landed.size).toBe(1);
  });

  it("keeps the mark when the second of two tries in a row gets no answer", async () => {
    const phone = await phoneWith(["declined", "unanswered"]);

    await phone.tap();
    await phone.tryAgain();
    // Try Again on a row the screen had not refreshed: it clears the tries, never the mark.
    await phone.tryAgain();

    const kept = await phone.stored();
    expect(isDiscardableJob(kept)).toBe(false);
    expect(kept.meta?.waitingReason).toBe("awaiting-confirmation");
    expect(phone.sender.sendContractCall).toHaveBeenCalledTimes(2);
  });

  it("keeps the mark when the receipt names another operation", async () => {
    const phone = await phoneWith(["mismatched"]);

    await phone.tap();

    const kept = await phone.stored();
    expect(kept.lastError).toBeUndefined();
    expect(isDiscardableJob(kept)).toBe(false);
  });

  it("asks once when it is tapped twice at the same time", async () => {
    const phone = await phoneWith(["lands"]);

    await Promise.all([phone.tap(), phone.tap()]);

    expect(phone.sender.sendContractCall).toHaveBeenCalledOnce();
    expect(phone.landed.size).toBe(1);
  });

  it.each([
    "alone",
    "in a bundle",
  ] as const)("is offered again once it never landed, when it was sent %s", async (how) => {
    const phone = await phoneWith(["unanswered", "lands"]);
    if (how === "alone") await phone.tap();
    else {
      const bundle = createBundlingSender(
        {
          ...phone.sender,
          sendAtomicBatch: (calls, options) =>
            phone
              .send(calls, {
                ...options,
                onBroadcastReference: async (operation) => {
                  if (operation.kind === "user-operation")
                    await options?.onBatchReference?.({ ...operation, account: MEMBER } as never);
                  await options?.onBroadcastReference?.(operation);
                },
              })
              .catch(() => {
                throw new BatchConfirmationPendingError({
                  status: "unresolved",
                  receipts: [],
                  sponsored: true,
                });
              }),
        },
        [phone.jobId]
      );
      await phone.tap(bundle.senderFor(phone.jobId));
      expect(sendCheckpointOf(await phone.stored())?.batchReference).toBeDefined();
    }

    wait(STRANDED_INTENT_GRACE_MS - 60_000);
    await phone.tap();
    expect(isDiscardableJob(await phone.stored())).toBe(false);

    // Past its window it is looked for twice, since what still held it may only just have let go.
    wait(NEXT_LOOK_MS);
    await phone.tap();
    expect(isDiscardableJob(await phone.stored())).toBe(false);
    wait(NEXT_LOOK_MS);
    await expect(phone.tap()).resolves.toMatchObject({ error: "send-intent-expired" });

    const reopened = await phone.stored();
    expect(isDiscardableJob(reopened)).toBe(true);
    expect(reopened).toMatchObject({ attempts: 0 });
    expect(phone.landed.size).toBe(0);

    await expect(phone.tap()).resolves.toMatchObject({ txHash: TX });
    expect(phone.landed.size).toBe(1);
  });
});
