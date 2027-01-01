import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PUBLIC_AGENT_ROUTES } from "@green-goods/shared/public-contracts/routes";
import {
  describeStewardAudio,
  reflectionPurpose,
  WEEKLY_STEWARD_PILOT,
} from "@green-goods/shared/public-contracts/steward-pilot";
import { Hono } from "hono";
import {
  encodeAbiParameters,
  encodeFunctionData,
  encodePacked,
  encodeEventTopics,
  erc20Abi,
  parseAbi,
  toHex,
  zeroAddress,
  zeroHash,
  type Hex,
} from "viem";
import { entryPoint07Address, entryPoint07Abi } from "viem/account-abstraction";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryPublicRateLimiter } from "../api/public-protection";
import { registerStewardReflectionRoute } from "../api/routes/steward-reflection";
import { closeDB, getDB, initDB } from "../services/db";
import { initSchema } from "../services/db/schema";

const diagnostics = vi.hoisted(() => vi.fn());
vi.mock("../services/analytics", async (original) => ({
  ...(await original<typeof import("../services/analytics")>()),
  captureAgentException: diagnostics,
}));
const rpc = vi.hoisted(() => ({
  waitForTransactionReceipt: vi.fn(),
  getTransaction: vi.fn(),
  getBlock: vi.fn(),
}));
vi.mock("viem", async (original) => ({
  ...(await original<typeof import("viem")>()),
  createPublicClient: () => rpc,
}));
const jar = "0x1111111111111111111111111111111111111111";
const account = "0x2222222222222222222222222222222222222222";
const txHash = toHex(1, { size: 32 });
const reflection = {
  story: "We started a nursery.",
  nonce: "a".repeat(32),
  communityNeeds: 18,
  existingPlans: 3,
  unexpectedChallenges: 9,
  connecting: 15,
  practical: 12,
  sharing: 3,
  progress: 0,
};
const origin = "https://greengoods.app";
const withdraw = (purpose: string) =>
  encodeFunctionData({
    abi: parseAbi(["function withdraw(uint256,string)"]),
    functionName: "withdraw",
    args: [24000000n, purpose],
  });
const direct = (purpose: string) => ({
  from: account,
  to: jar,
  value: 0n,
  input: withdraw(purpose),
});
const payment = {
  logIndex: 1,
  address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
  data: toHex(24_000_000n, { size: 32 }),
  topics: encodeEventTopics({
    abi: erc20Abi,
    eventName: "Transfer",
    args: { from: jar, to: account },
  }),
};
describe("weekly steward reflections", () => {
  let dir: string;
  let path: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "steward-reflection-"));
    path = join(dir, "agent.db");
    initDB(path);
    vi.stubEnv("STEWARD_PILOT_JAR", jar);
    rpc.waitForTransactionReceipt.mockResolvedValue({
      transactionHash: txHash,
      status: "success",
      logs: [payment],
    });
    rpc.getTransaction.mockResolvedValue(direct(reflectionPurpose(reflection, jar, account)));
    rpc.getBlock.mockResolvedValue({ timestamp: 1000n });
  });
  afterEach(async () => {
    await closeDB();
    rmSync(dir, { recursive: true, force: true });
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });
  function submit(
    overrides: Record<string, unknown> = {},
    file?: Blob,
    limiter = new InMemoryPublicRateLimiter()
  ) {
    const app = new Hono();
    registerStewardReflectionRoute(app, {
      auth: async (_c, next) => next(),
      deps: {
        isAIReady: () => true,
        allowedOrigins: new Set([origin]),
        publicRateLimiter: limiter,
      },
    });
    const submission = JSON.stringify({ account, jar, txHash, reflection, ...overrides });
    if (file) {
      const form = new FormData();
      form.set("submission", submission);
      form.set("audio", file, "voice");
      return app.request(PUBLIC_AGENT_ROUTES.stewardReflection, {
        method: "POST",
        headers: { origin },
        body: form,
      });
    }
    return app.request(PUBLIC_AGENT_ROUTES.stewardReflection, {
      method: "POST",
      headers: { origin, "Content-Type": "application/json" },
      body: submission,
    });
  }
  it.each([
    "receipt",
    "storage",
  ])("reports the %s stage without exposing the story", async (stage) => {
    const failure = new Error(reflection.story);
    if (stage === "receipt") rpc.waitForTransactionReceipt.mockRejectedValueOnce(failure);
    else
      vi.spyOn(getDB(), "saveStewardReflection").mockImplementationOnce(() => {
        throw failure;
      });
    const response = await submit();
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain(reflection.story);
    expect(diagnostics).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ source: "stewardReflection." + stage, status: 503 })
    );
    expect(diagnostics.mock.calls[0][0].message).not.toContain(reflection.story);
  });
  it("accepts uppercase receipt hashes and still rejects a different receipt", async () => {
    const hash = toHex(0xab, { size: 32 });
    const txHash = hash.replace("ab", "AB");
    rpc.waitForTransactionReceipt.mockResolvedValueOnce({
      transactionHash: hash,
      status: "success",
      logs: [payment],
    });
    expect((await submit({ txHash })).status).toBe(200);
    expect(rpc.getTransaction).toHaveBeenCalledWith({ hash });
    expect((await submit({ txHash })).status).toBe(400);
  });
  it("allows ten stewards on one connection to check, submit and retry, while still rate limiting", async () => {
    const limiter = new InMemoryPublicRateLimiter();
    for (let i = 0; i < 10; i++) {
      expect((await submit({ check: true }, undefined, limiter)).status).toBe(200);
      expect((await submit({}, undefined, limiter)).status).toBe(200);
      expect((await submit({}, undefined, limiter)).status).toBe(200);
    }
    expect((await submit({ check: true }, undefined, limiter)).status).toBe(429);
  });
  it("accepts only the exact withdrawal on the paying account's successful Kernel operation", async () => {
    const purpose = reflectionPurpose(reflection, jar, account);
    const op = (sender: Hex, reason: string) => ({
      sender,
      nonce: 1n,
      initCode: "0x" as Hex,
      signature: "0x12" as Hex,
      paymasterAndData: "0x" as Hex,
      gasFees: zeroHash,
      accountGasLimits: zeroHash,
      preVerificationGas: 0n,
      callData: encodeFunctionData({
        abi: parseAbi(["function execute(bytes32,bytes)"]),
        functionName: "execute",
        args: [
          zeroHash,
          encodePacked(["address", "uint256", "bytes"], [jar, 0n, withdraw(reason)]),
        ],
      }),
    });
    const transaction = (reason: string) => ({
      to: entryPoint07Address,
      value: 0n,
      input: encodeFunctionData({
        abi: entryPoint07Abi,
        functionName: "handleOps",
        args: [[op(account, reason), op(jar, purpose)], zeroAddress],
      }),
    });
    const event = (success: boolean) => ({
      address: entryPoint07Address,
      logIndex: 2,
      topics: encodeEventTopics({
        abi: entryPoint07Abi,
        eventName: "UserOperationEvent",
        args: { userOpHash: zeroHash, sender: account, paymaster: zeroAddress },
      }),
      data: encodeAbiParameters(
        [{ type: "uint256" }, { type: "bool" }, { type: "uint256" }, { type: "uint256" }],
        [1n, success, 0n, 0n]
      ),
    });
    const receipt = (success: boolean, logIndex: number) => ({
      transactionHash: txHash,
      status: "success",
      logs: [{ ...payment, logIndex }, event(success)],
    });
    rpc.waitForTransactionReceipt.mockResolvedValue(receipt(true, 1));
    rpc.getTransaction.mockResolvedValue(transaction("Unrelated call in the same bundle"));
    expect((await submit()).status).toBe(400);
    rpc.getTransaction.mockResolvedValue(transaction(purpose));
    rpc.waitForTransactionReceipt.mockResolvedValue(receipt(false, 1));
    expect((await submit()).status).toBe(400);
    rpc.waitForTransactionReceipt.mockResolvedValue(receipt(true, 3));
    expect((await submit()).status).toBe(400);
    rpc.waitForTransactionReceipt.mockResolvedValue(receipt(true, 1));
    expect((await submit()).status).toBe(200);
  });
  it("binds a Safe execution to the exact jar, amount, purpose and successful call", async () => {
    const reason = reflectionPurpose(reflection, jar, account);
    const execution = (operation: number, purpose: string) => ({
      to: account,
      value: 0n,
      input: encodeFunctionData({
        abi: parseAbi([
          "function execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)",
        ]),
        functionName: "execTransaction",
        args: [jar, 0n, withdraw(purpose), operation, 0n, 0n, 0n, zeroAddress, zeroAddress, "0x12"],
      }),
    });
    rpc.getTransaction.mockResolvedValue(execution(0, reason));
    expect((await submit()).status).toBe(400);
    const success = {
      address: account,
      logIndex: 2,
      topics: encodeEventTopics({
        abi: parseAbi(["event ExecutionSuccess(bytes32 indexed txHash,uint256 payment)"]),
        eventName: "ExecutionSuccess",
        args: { txHash: zeroHash },
      }),
      data: toHex(0n, { size: 32 }),
    };
    rpc.waitForTransactionReceipt.mockResolvedValue({
      transactionHash: txHash,
      status: "success",
      logs: [payment, success],
    });
    rpc.getTransaction.mockResolvedValue(execution(1, reason));
    expect((await submit()).status).toBe(400);
    rpc.getTransaction.mockResolvedValue(execution(0, "Some other withdrawal"));
    expect((await submit()).status).toBe(400);
    rpc.getTransaction.mockResolvedValue(execution(0, reason));
    expect((await submit()).status).toBe(200);
  });
  it("keeps one private data point for a confirmed payment, including zero progress", async () => {
    expect((await submit()).status).toBe(200);
    expect((await submit()).status).toBe(200);
    const db = new Database(path, { readonly: true });
    try {
      expect(db.query("SELECT claimedAt,story,progress FROM steward_reflections").all()).toEqual([
        { claimedAt: 1000, story: reflection.story, progress: 0 },
      ]);
    } finally {
      db.close();
    }
  });
  it("rejects unpinned jars and unbalanced answers before RPC", async () => {
    expect((await submit({ jar: account })).status).toBe(400);
    expect((await submit({ reflection: { ...reflection, existingPlans: 0 } })).status).toBe(400);
    expect((await submit({ reflection: { ...reflection, progress: 11 } })).status).toBe(400);
    expect((await submit({ reflection: { ...reflection, connecting: 4 } })).status).toBe(400);
    expect((await submit({ reflection: { ...reflection, practical: undefined } })).status).toBe(
      400
    );
    expect(rpc.waitForTransactionReceipt).not.toHaveBeenCalled();
  });
  it("keeps old stories separate when opening a legacy database twice", () => {
    const db = new Database(":memory:");
    try {
      db.run("CREATE TABLE steward_reflections (story TEXT, observing INTEGER, audioBytes BLOB)");
      db.run("INSERT INTO steward_reflections VALUES ('A meeting',6,X'0102')");
      initSchema(db);
      initSchema(db);
      expect(
        db
          .query(
            "SELECT story, observing, hex(audioBytes) AS bytes FROM steward_reflections_legacy"
          )
          .all()
      ).toEqual([{ story: "A meeting", observing: 6, bytes: "0102" }]);
      expect(db.query("SELECT communityNeeds FROM steward_reflections").all()).toEqual([]);
    } finally {
      db.close();
    }
  });
  it("stores exact thirds on both triangles without changing the progress scale", async () => {
    const equal = {
      ...reflection,
      communityNeeds: 10,
      existingPlans: 10,
      unexpectedChallenges: 10,
      connecting: 10,
      practical: 10,
      sharing: 10,
      progress: 10,
    };
    rpc.getTransaction.mockResolvedValue(direct(reflectionPurpose(equal, jar, account)));
    expect((await submit({ reflection: equal })).status).toBe(200);
    const db = new Database(path, { readonly: true });
    try {
      expect(
        db
          .query(
            "SELECT communityNeeds,existingPlans,unexpectedChallenges,connecting,practical,sharing,progress FROM steward_reflections"
          )
          .all()
      ).toEqual([
        {
          communityNeeds: 10,
          existingPlans: 10,
          unexpectedChallenges: 10,
          connecting: 10,
          practical: 10,
          sharing: 10,
          progress: 10,
        },
      ]);
    } finally {
      db.close();
    }
  });
  const bytes = Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4, 5, 6, 7, 8);
  const voice = { ...reflection, story: "", audio: describeStewardAudio(bytes)! };
  it("saves a voice note and both triangles once, only with its verified claim", async () => {
    const purpose = reflectionPurpose(voice, jar, account);
    rpc.getTransaction.mockResolvedValue(direct(purpose));
    const file = new Blob([bytes], { type: "audio/webm" });
    expect((await submit({ reflection: voice }, file)).status).toBe(200);
    expect((await submit({ reflection: voice }, file)).status).toBe(200);
    expect(
      (await submit({ reflection: { ...voice, connecting: 12, practical: 15 } }, file)).status
    ).toBe(400);
    const db = new Database(path, { readonly: true });
    try {
      expect(
        db
          .query(
            "SELECT story,hex(audioBytes) AS bytes,audioMime,communityNeeds,existingPlans,unexpectedChallenges,connecting,practical,sharing,progress FROM steward_reflections"
          )
          .all()
      ).toEqual([
        {
          story: "",
          bytes: "1A45DFA30102030405060708",
          audioMime: "audio/webm",
          communityNeeds: 18,
          existingPlans: 3,
          unexpectedChallenges: 9,
          connecting: 15,
          practical: 12,
          sharing: 3,
          progress: 0,
        },
      ]);
    } finally {
      db.close();
    }
  });
  it("rejects missing, unexpected, changed or oversized audio before checking a receipt", async () => {
    expect((await submit({ reflection: voice })).status).toBe(400);
    expect((await submit({}, new Blob([bytes]))).status).toBe(400);
    expect((await submit({ reflection: voice }, new Blob([bytes, "extra"]))).status).toBe(400);
    expect(
      (
        await submit(
          { reflection: voice },
          new Blob([new Uint8Array(WEEKLY_STEWARD_PILOT.recordingBytes + 9000)])
        )
      ).status
    ).toBe(413);
    expect(rpc.waitForTransactionReceipt).not.toHaveBeenCalled();
  });
  it("rejects another story for the same claim", async () => {
    expect((await submit({ reflection: { ...reflection, story: "Changed" } })).status).toBe(400);
  });
  it("rejects a transfer to another account or of another amount", async () => {
    expect((await submit({ account: jar })).status).toBe(400);
    rpc.waitForTransactionReceipt.mockResolvedValue({
      transactionHash: txHash,
      status: "success",
      logs: [{ ...payment, data: toHex(1n, { size: 32 }) }],
    });
    expect((await submit()).status).toBe(400);
  });
});
