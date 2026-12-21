import { describe, expect, it, vi } from "vitest";
import type { TransactionSender } from "../modules/transactions/types";
import {
  cancelBudget,
  cancelSendMode,
  isCancelableCommitment,
  sendCancelCommitments,
} from "../modules/commitment-pooling/copy-edit-send";

const MODULE = "0x1111111111111111111111111111111111111111" as const;

describe("bulk commitment cancellation", () => {
  it("allows canceling OFFERED, REQUESTED, and ACCEPTED commitments only", () => {
    expect(isCancelableCommitment({ onchainState: "OFFERED" })).toBe(true);
    expect(isCancelableCommitment({ onchainState: "REQUESTED" })).toBe(true);
    expect(isCancelableCommitment({ onchainState: "ACCEPTED" })).toBe(true);
    expect(isCancelableCommitment({ onchainState: "READY_FOR_CONFIRMATION" })).toBe(false);
    expect(isCancelableCommitment({ onchainState: "FULFILLED" })).toBe(false);
    expect(isCancelableCommitment({ onchainState: "CANCELLED" })).toBe(false);
    expect(isCancelableCommitment({ onchainState: "EXPIRED" })).toBe(false);
  });

  it("bundles cancellations into one atomic batch when the sender supports it", async () => {
    const sendAtomicBatch = vi.fn(async (_calls: unknown[]) => ({
      hash: "0xbatch" as `0x${string}`,
      confirmation: "confirmed" as const,
    }));
    const sender = {
      authMode: "wallet",
      canSendAtomicBatch: vi.fn(async () => true),
      sendAtomicBatch,
      sendContractCall: vi.fn(),
    } as unknown as TransactionSender;

    expect(await cancelSendMode(sender, 42161)).toBe("bundle");
    const result = await sendCancelCommitments({
      sender,
      chainId: 42161,
      moduleAddress: MODULE,
      commitmentIds: [11n, 12n, 13n],
      reasonCID: "bafy-reason",
    });

    expect(sendAtomicBatch).toHaveBeenCalledTimes(1);
    expect(sendAtomicBatch.mock.calls[0]?.[0]).toHaveLength(3);
    expect(result.every((entry) => entry.status === "changed")).toBe(true);
  });

  it("falls back to sequential one-by-one calls for plain EOA wallets and reports missed promises", async () => {
    const sendContractCall = vi
      .fn()
      .mockResolvedValueOnce({ hash: "0x1", confirmation: "confirmed" })
      .mockRejectedValueOnce(new Error("User rejected the request"));
    const sender = {
      authMode: "wallet",
      canSendAtomicBatch: vi.fn(async () => false),
      sendContractCall,
    } as unknown as TransactionSender;

    expect(await cancelSendMode(sender, 42161)).toBe("one-by-one");
    expect(cancelBudget(42161)?.maxCalls).toBe(50);

    const result = await sendCancelCommitments({
      sender,
      chainId: 42161,
      moduleAddress: MODULE,
      commitmentIds: [21n, 22n],
      reasonCID: "bafy-reason",
    });

    expect(sendContractCall).toHaveBeenCalledTimes(2);
    expect(result[0]).toMatchObject({ commitmentId: 21n, status: "changed", txHash: "0x1" });
    expect(result[1]).toMatchObject({
      commitmentId: 22n,
      status: "not-changed",
      miss: "declined",
    });
  });

  it("honors oneByOne override even when the sender supports atomic batching", async () => {
    const sendAtomicBatch = vi.fn();
    const sendContractCall = vi.fn(async () => ({
      hash: "0xseq" as `0x${string}`,
      confirmation: "confirmed" as const,
    }));
    const sender = {
      authMode: "passkey",
      canSendAtomicBatch: vi.fn(async () => true),
      sendAtomicBatch,
      sendContractCall,
    } as unknown as TransactionSender;

    expect(cancelBudget(999999)).toBeNull();

    const result = await sendCancelCommitments({
      sender,
      chainId: 42161,
      moduleAddress: MODULE,
      commitmentIds: [31n, 32n],
      reasonCID: "bafy-retry",
      oneByOne: true,
    });

    expect(sendAtomicBatch).not.toHaveBeenCalled();
    expect(sendContractCall).toHaveBeenCalledTimes(2);
    expect(result.every((entry) => entry.status === "changed")).toBe(true);
  });
});
