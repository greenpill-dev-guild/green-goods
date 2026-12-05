import { describe, expect, it } from "vitest";
import { createCommitmentCreationRequestKey } from "../../packages/shared/src/modules/commitment-pooling/job-identity";
import {
  gaveUpAfter,
  isTerminallyFailedJob,
} from "../../packages/shared/src/modules/job-queue/queue-policy";
import type { Address } from "../../packages/shared/src/types/domain";
import type { Job } from "../../packages/shared/src/types/job-queue";
import { encodeForPage, gaveUpSubmit, queuedCreation, queuedWork } from "./qa-injection-device";

const account = "0xAbCdEf0000000000000000000000000000000001";
const garden = "0x00000000000000000000000000000000000000aa";
const module = "0x6BB5b0fd70b6771B0E955Fef37f8Bd2ce911470a" as Address;

describe("device rows", () => {
  it("are the queue's rows, keyed by the lowercase account the queue's index matches", () => {
    for (const row of [
      queuedWork({ account, chainId: 42161, garden, title: "t" }),
      queuedCreation({
        account,
        chainId: 42161,
        garden,
        poolId: 7n,
        title: "t",
        unitLabel: "visits",
      }),
      gaveUpSubmit({ account, chainId: 42161, garden, commitmentId: 9n }),
    ]) {
      expect(row).toMatchObject({ database: "green-goods-job-queue", store: "jobs" });
      expect((row.value as Job).userAddress).toBe(account.toLowerCase());
      expect((row.value as Job).synced).toBe(false);
    }
  });

  it("reads an act that gave up as the queue's terminal failure, and queued items as untried", () => {
    const gaveUp = gaveUpSubmit({ account, chainId: 42161, garden, commitmentId: 9n }).value as Job;
    expect(isTerminallyFailedJob(gaveUp)).toBe(true);
    expect(gaveUpAfter(gaveUp.lastError, gaveUp)).toBe(true);
    for (const row of [
      queuedWork({ account, chainId: 42161, garden, title: "t" }),
      queuedCreation({
        account,
        chainId: 42161,
        garden,
        poolId: 7n,
        title: "t",
        unitLabel: "visits",
      }),
    ]) {
      const job = row.value as Job;
      expect(isTerminallyFailedJob(job)).toBe(false);
      expect(job.attempts).toBe(0);
      expect(job.lastError).toBeUndefined();
    }
  });

  it("gives a queued creation the request key the seed wizard derives, and no consent to upload work", () => {
    const creation = queuedCreation({
      account,
      chainId: 42161,
      garden,
      poolId: 7n,
      title: "t",
      unitLabel: "visits",
    }).value as Job<{ clientCommitmentId: string; creationRequestKey: string; poolId: bigint }>;
    expect(creation.payload.creationRequestKey).toBe(
      createCommitmentCreationRequestKey({
        chainId: 42161,
        moduleAddress: module,
        creator: account.toLowerCase() as Address,
        clientCommitmentId: creation.payload.clientCommitmentId,
      })
    );
    expect(() =>
      queuedCreation({ account, chainId: 1, garden, poolId: 7n, title: "t", unitLabel: "v" })
    ).toThrow(/42161/);
    const work = queuedWork({ account, chainId: 42161, garden, title: "t" }).value as Job<object>;
    expect(work.payload).not.toHaveProperty("uploadConsent");
  });

  it("tags bigints for the page, at any depth, and leaves other values alone", () => {
    expect(encodeForPage({ a: 7n, b: [1n, "x"], c: { d: null, e: 2 } })).toEqual({
      a: { __qaBigInt: "7" },
      b: [{ __qaBigInt: "1" }, "x"],
      c: { d: null, e: 2 },
    });
  });
});
