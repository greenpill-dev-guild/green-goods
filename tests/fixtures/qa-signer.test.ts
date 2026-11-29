import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Approval } from "./production-qa-guard";
import { QA_KEY_ENV, QaSigner, SendRefused, takeQaKeys, type WriteTarget } from "./qa-signer";

// Synthetic fixtures only: a throwaway key and addresses that belong to no garden or tester.
const KEY = `0x${"11".repeat(32)}`;
const GARDEN = "0x00000000000000000000000000000000000000a1";
const CONTRACT = "0x00000000000000000000000000000000000000c3";
const RPC = "https://rpc.example.test";

/** Answers JSON-RPC by method, the way an Arbitrum node would for a quiet account. */
function fakeRpc(overrides: Record<string, (params: unknown[]) => unknown> = {}) {
  const calls: string[] = [];
  const answers: Record<string, (params: unknown[]) => unknown> = {
    eth_chainId: () => "0xa4b1",
    eth_getTransactionCount: () => "0x3",
    eth_estimateGas: () => "0x186a0", // 100,000
    eth_maxPriorityFeePerGas: () => "0x0",
    eth_getBlockByNumber: () => ({ baseFeePerGas: "0x989680", number: "0x1" }), // 0.01 gwei
    eth_sendRawTransaction: () => `0x${"ab".repeat(32)}`,
    eth_getTransactionByHash: () => null,
    ...overrides,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as { id: number; method: string; params: unknown[] };
      calls.push(body.method);
      const answer = answers[body.method];
      if (!answer) throw new Error(`fake RPC has no answer for ${body.method}`);
      const result = answer(body.params);
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }), {
        headers: { "content-type": "application/json" },
      });
    })
  );
  return calls;
}

describe("the QA signer", () => {
  let dir: string;
  let target: WriteTarget;
  let signerAddress: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "qa-signer-"));
    const env: NodeJS.ProcessEnv = { [QA_KEY_ENV.gardener]: KEY };
    const gardener = takeQaKeys(env).gardener;
    if (!gardener) throw new Error("no gardener");
    signerAddress = gardener.address;
    const approval: Approval = {
      id: "approval-test-1",
      approvedBy: "afo",
      approvedAt: "2026-11-27T12:00:00Z",
      expiresAt: "2999-01-01T00:00:00Z",
      cases: [
        {
          caseId: "PWA-077",
          machine: "jarvis",
          origin: "https://beta.greengoods.app",
          chainId: 42161,
          gardenAddress: GARDEN,
          signerRole: "gardener",
          signerAddress,
          maxBroadcasts: 2,
          maxFeeWei: "50000000000000",
        },
      ],
    };
    target = {
      caseId: "PWA-077",
      machine: "jarvis",
      chainId: 42161,
      ledgerDir: dir,
      jobId: "j-1",
      approval,
    };
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    rmSync(dir, { recursive: true, force: true });
  });

  const observeOk = async () => ({
    origin: "https://beta.greengoods.app/work",
    gardenAddress: GARDEN,
  });

  function signer(observe = observeOk) {
    const env: NodeJS.ProcessEnv = { [QA_KEY_ENV.gardener]: KEY };
    const account = takeQaKeys(env).gardener;
    if (!account) throw new Error("no gardener");
    return new QaSigner(account, target, observe, RPC);
  }

  const claims = () =>
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => JSON.parse(readFileSync(join(entry.parentPath, entry.name), "utf8")));

  it("takes keys out of the environment and names a bad one by role only", () => {
    const env: NodeJS.ProcessEnv = {
      [QA_KEY_ENV.steward]: KEY.slice(2),
      [QA_KEY_ENV.gardener]: "0x1234",
    };
    expect(() => takeQaKeys(env)).toThrow("The QA gardener key is not a 32-byte hex private key");
    expect(env[QA_KEY_ENV.steward]).toBeUndefined();
    expect(env[QA_KEY_ENV.gardener]).toBeUndefined();
  });

  it("refuses to send before authorization, to other contracts, from other accounts or with value", async () => {
    fakeRpc();
    const qa = signer();
    await expect(qa.sendTransaction({ to: CONTRACT, data: "0x" })).rejects.toBeInstanceOf(
      SendRefused
    );
    await qa.authorize([CONTRACT]);
    await expect(qa.sendTransaction({ to: GARDEN, data: "0x" })).rejects.toMatchObject({
      code: 4001,
    });
    await expect(
      qa.sendTransaction({ from: CONTRACT, to: CONTRACT, data: "0x" })
    ).rejects.toMatchObject({ code: 4100 });
    await expect(qa.sendTransaction({ to: CONTRACT, value: "0x1" })).rejects.toMatchObject({
      code: 4001,
    });
    expect(claims()).toEqual([]);
  });

  it("refuses to authorize a garden the approval does not name", async () => {
    fakeRpc();
    const qa = signer(async () => ({
      origin: "https://beta.greengoods.app",
      gardenAddress: CONTRACT,
    }));
    await expect(qa.authorize([CONTRACT])).rejects.toMatchObject({ code: "wrong-garden" });
  });

  it("claims, signs, broadcasts and reconciles one transaction", async () => {
    const calls = fakeRpc();
    const qa = signer();
    await qa.authorize([CONTRACT]);
    const hash = await qa.sendTransaction({
      from: signerAddress,
      to: CONTRACT,
      data: "0xdeadbeef",
    });
    expect(hash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(qa.sent).toEqual([hash]);
    expect(calls).toContain("eth_sendRawTransaction");
    expect(claims()).toEqual([expect.objectContaining({ jobId: "j-1", reconciled: { hash } })]);
  });

  it("leaves the claim unreconciled when the broadcast's fate is unknown", async () => {
    fakeRpc({
      eth_sendRawTransaction: () => {
        throw new Error("socket hang up");
      },
    });
    const qa = signer();
    await qa.authorize([CONTRACT]);
    await expect(qa.sendTransaction({ to: CONTRACT, data: "0x" })).rejects.toThrow();
    expect(claims()).toEqual([expect.not.objectContaining({ reconciled: expect.anything() })]);
    expect(qa.sent).toEqual([]);
  });
});
