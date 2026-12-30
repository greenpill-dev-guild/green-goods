/** @vitest-environment node */

import { createSmartAccountClient, type SmartAccountClient } from "permissionless";
import { type Hex, http } from "viem";
import { entryPoint07Address, type SmartAccount } from "viem/account-abstraction";
import { celo } from "viem/chains";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mayStillLand } from "../../../utils/errors/tx-error-classifier";
import { reconcileTransaction, sendCheckpointedCall } from "../confirmation";
import { PasskeySender } from "../passkey-sender";
import {
  type BroadcastReference,
  type ContractCall,
  TransactionConfirmationPendingError,
  TransactionRevertedError,
} from "../types";

const operation = `0x${"cd".repeat(32)}` as const;
const transaction = `0x${"ab".repeat(32)}` as const;
const call: ContractCall = {
  address: "0x1111111111111111111111111111111111111111",
  abi: [
    { type: "function", name: "doWork", stateMutability: "nonpayable", inputs: [], outputs: [] },
  ],
  functionName: "doWork",
  args: [],
};
function fixture(success: boolean) {
  const client = {
    account: { address: "0x2222222222222222222222222222222222222222" },
    chain: { id: 11155111 },
    sendTransaction: vi.fn().mockResolvedValue(transaction),
    getUserOperationReceipt: vi.fn().mockResolvedValue({
      userOpHash: operation,
      sender: "0x2222222222222222222222222222222222222222",
      success,
      logs: [],
      receipt: { status: "success", transactionHash: transaction },
    }),
    sendUserOperation: vi.fn().mockResolvedValue(operation),
    waitForUserOperationReceipt: vi.fn().mockResolvedValue({
      userOpHash: operation,
      sender: "0x2222222222222222222222222222222222222222",
      success,
      logs: [],
      receipt: { status: "success", transactionHash: transaction },
    }),
  };
  return {
    client,
    sender: new PasskeySender(client as unknown as SmartAccountClient, {
      assertWriteSafety: async () => {},
    }),
  };
}
describe("Passkey execution confirmation", () => {
  it("retains failure when the enclosing transaction succeeded", async () => {
    const { sender } = fixture(false);
    await expect(sender.sendContractCall(call)).rejects.toThrow();
  });
  it("persists the operation before waiting and reserves hash callbacks for transactions", async () => {
    const { client, sender } = fixture(true);
    const broadcast = vi.fn();
    const onBroadcastReference = vi.fn(async () => {
      expect(client.waitForUserOperationReceipt).not.toHaveBeenCalled();
    });
    const result = await sender.sendContractCall(call, {
      onBroadcast: broadcast,
      onBroadcastReference,
    } as Parameters<PasskeySender["sendContractCall"]>[1]);
    expect(onBroadcastReference).toHaveBeenCalledWith({
      kind: "user-operation",
      hash: operation,
      chainId: 11155111,
    });
    expect(broadcast).toHaveBeenCalledWith(transaction);
    expect(result.hash).toBe(transaction);
  });
  it("does not wait for a receipt when saving the operation fails", async () => {
    const { client, sender } = fixture(true);
    await expect(
      sender.sendContractCall(call, {
        onBroadcastReference: async () => {
          throw new Error("quota");
        },
      } as Parameters<PasskeySender["sendContractCall"]>[1])
    ).rejects.toThrow("quota");
    expect(client.waitForUserOperationReceipt).not.toHaveBeenCalled();
  });
  it("keeps the accepted real sender operation after its receipt RPC times out", async () => {
    const { client, sender } = fixture(true);
    client.waitForUserOperationReceipt.mockRejectedValueOnce(new Error("Receipt timeout"));
    let persisted: unknown;
    const result = await sendCheckpointedCall(
      sender,
      call,
      (value) => {
        persisted = value;
      },
      vi.fn()
    );
    expect(result).toMatchObject({
      confirmation: "pending",
      hash: operation,
      broadcastReference: { kind: "user-operation", hash: operation, chainId: 11155111 },
    });
    expect(persisted).toEqual(result);
    expect(
      await reconcileTransaction(sender, JSON.parse(JSON.stringify(persisted)), vi.fn())
    ).toEqual({ status: "confirmed", transactionHash: transaction });
    expect(client.sendUserOperation).toHaveBeenCalledOnce();
  });
});

const ACCOUNT = "0x2222222222222222222222222222222222222222" as const;
type Answer = (init: RequestInit) => Response | Promise<Response>;
const reply = (body: object, status = 200) =>
  new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, ...body }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const rpc =
  (body: object, status?: number): Answer =>
  () =>
    reply(body, status);
const refusal = (code: number, message: string, status?: number) =>
  rpc({ error: { code, message } }, status);
/** Never answers; viem's own request timeout ends it. */
const silence: Answer = (init) =>
  new Promise((_resolve, reject) => {
    init.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
  });
const dropped: Answer = () => Promise.reject(new TypeError("Failed to fetch"));
const noReceipt = rpc({ result: null });

/** The account's real bundler client, over a network that answers each method as told. */
function bundler(answers: Record<string, Answer> = {}) {
  const asked: { method: string; params: unknown[] }[] = [];
  const gas = { callGasLimit: "0xc350", verificationGasLimit: "0xea60", preVerificationGas: "0x1" };
  const paymasterGas = { paymasterVerificationGasLimit: "0x1", paymasterPostOpGasLimit: "0x1" };
  const network: Record<string, Answer> = {
    pm_getPaymasterStubData: rpc({
      result: { paymaster: ACCOUNT, paymasterData: "0x", ...paymasterGas, isFinal: true },
    }),
    eth_estimateUserOperationGas: rpc({ result: { ...gas, ...paymasterGas } }),
    eth_sendUserOperation: rpc({ result: operation }),
    eth_getUserOperationReceipt: noReceipt,
    ...answers,
  };
  const sign = vi.fn(async () => "0x5555" as Hex);
  const account = {
    address: ACCOUNT,
    type: "smart",
    entryPoint: { address: entryPoint07Address, version: "0.7" },
    encodeCalls: async () => "0xdeadbeef",
    getFactoryArgs: async () => ({}),
    getNonce: async () => 7n,
    getStubSignature: async () => "0x5555",
    signUserOperation: sign,
  } as unknown as SmartAccount;
  const client = createSmartAccountClient({
    account,
    chain: celo,
    paymaster: true,
    bundlerTransport: http("https://bundler.example/rpc", {
      fetchFn: async (_url, init) => {
        const request = JSON.parse(String(init?.body));
        asked.push(request);
        return network[request.method](init!);
      },
    }),
    userOperation: {
      estimateFeesPerGas: async () => ({ maxFeePerGas: 2n, maxPriorityFeePerGas: 1n }),
    },
  }) as SmartAccountClient;
  const reported: string[] = [];
  let signed: BroadcastReference | undefined;
  const send = async (recordAccepted = () => {}) => {
    const ending = new PasskeySender(client, { assertWriteSafety: async () => {} })
      .sendContractCall(call, {
        onBeforeBroadcast: async (reference) => {
          reported.push("intent");
          signed = reference;
        },
        onBroadcastReference: async () => {
          recordAccepted();
          reported.push("accepted");
        },
        onBroadcast: async () => void reported.push("landed"),
      })
      .then(
        (result) => ({ result, error: undefined }),
        (error: unknown) => ({ result: undefined, error })
      );
    // The request's own timeout and then the search for a receipt, which has to end by itself.
    await vi.advanceTimersByTimeAsync(45_000);
    return ending;
  };
  return {
    send,
    sign,
    reported,
    signed: () => signed,
    times: (method: string) => asked.filter((request) => request.method === method).length,
    receiptFor: (success: boolean) => {
      const answer: Answer = (init) => {
        const [userOpHash] = JSON.parse(String(init.body)).params;
        return reply({
          result: {
            userOpHash,
            sender: ACCOUNT,
            success,
            logs: [],
            receipt: { status: "0x1", transactionHash: transaction, logs: [] },
          },
        });
      };
      network.eth_getUserOperationReceipt = answer;
    },
  };
}

describe("a send the bundler never answered", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it.each<[string, Answer]>([
    ["times out", silence],
    ["loses its connection", dropped],
    ["meets a failing gateway", () => new Response("Bad gateway", { status: 502 })],
    ["is timed out by the gateway", () => new Response("Request timeout", { status: 408 })],
    ["meets a failing bundler", refusal(-32603, "Internal error", 500)],
  ])("stays unconfirmed under its operation hash when it %s", async (_case, answer) => {
    const network = bundler({ eth_sendUserOperation: answer });

    const { error } = await network.send();

    expect(error).toBeInstanceOf(TransactionConfirmationPendingError);
    // What every send screen asks before it offers the same send again.
    expect(mayStillLand(error)).toBe(true);
    const reference = network.signed()!;
    expect(reference).toMatchObject({ kind: "user-operation", chainId: celo.id });
    expect(error).toMatchObject({
      submission: {
        hash: reference.hash,
        confirmation: "pending",
        broadcastReference: reference,
      },
    });
    expect(network.times("eth_sendUserOperation")).toBe(1);
    expect(network.times("eth_getUserOperationReceipt")).toBeGreaterThan(0);
    // Nothing proved the bundler took it, so no caller is told it did.
    expect(network.reported).toEqual(["intent"]);
  });

  it("ends as sent when its receipt shows it landed", async () => {
    const network = bundler({ eth_sendUserOperation: silence });
    network.receiptFor(true);

    expect(await network.send()).toMatchObject({ result: { hash: transaction, sponsored: true } });
    expect(network.times("eth_sendUserOperation")).toBe(1);
    expect(network.reported).toEqual(["intent", "accepted", "landed"]);
  });

  it("stays unconfirmed, never failed, when a landed send cannot be recorded", async () => {
    const network = bundler({ eth_sendUserOperation: silence });
    network.receiptFor(true);
    const full = new Error("Storage quota");

    const { error } = await network.send(() => {
      throw full;
    });

    expect(mayStillLand(error)).toBe(true);
    expect(error).toMatchObject({ cause: full, submission: { hash: network.signed()!.hash } });
  });

  it("ends as reverted when its receipt shows that", async () => {
    const network = bundler({ eth_sendUserOperation: silence });
    network.receiptFor(false);

    const { error } = await network.send();

    expect(error).toBeInstanceOf(TransactionRevertedError);
    expect(error).toMatchObject({ hash: network.signed()!.hash });
  });

  it.each<[string, Record<string, Answer>]>([
    [
      "the sponsor refuses",
      { pm_getPaymasterStubData: refusal(-32602, "sponsorshipPolicy is not for this chain") },
    ],
    ["the sponsor never answers", { pm_getPaymasterStubData: silence }],
    [
      "the estimate reverts",
      { eth_estimateUserOperationGas: refusal(-32521, "execution reverted") },
    ],
  ])("fails, unsigned and unsent, when %s", async (_case, answers) => {
    const network = bundler(answers);

    const { error } = await network.send();

    expect(error).toBeInstanceOf(Error);
    expect(mayStillLand(error)).toBe(false);
    expect(network.sign).not.toHaveBeenCalled();
    expect(network.times("eth_sendUserOperation")).toBe(0);
  });

  it("fails, unsent, when the prompt is declined", async () => {
    const network = bundler();
    const declined = new DOMException("The operation was not allowed.", "NotAllowedError");
    network.sign.mockRejectedValue(declined);

    expect(await network.send()).toMatchObject({ error: declined });
    expect(network.times("eth_sendUserOperation")).toBe(0);
  });

  it.each<[string, Answer]>([
    ["rejects the operation", refusal(-32500, "AA21 didn't pay prefund")],
    ["turns the request away", () => new Response("Too many requests", { status: 429 })],
    ["says it is over its limit", refusal(-32005, "Too many requests", 429)],
  ])("fails without looking for a receipt when the bundler %s", async (_case, answer) => {
    const network = bundler({ eth_sendUserOperation: answer });

    const { error } = await network.send();

    expect(error).toBeInstanceOf(Error);
    expect(mayStillLand(error)).toBe(false);
    expect(network.reported).toEqual(["intent"]);
    expect(network.times("eth_getUserOperationReceipt")).toBe(0);
  });
});
