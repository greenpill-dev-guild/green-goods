import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddress, verifyTypedData } from "viem";
import { createSiweMessage } from "viem/siwe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Approval, GuardRefusal } from "./production-qa-guard";
import { QA_KEY_ENV, QaSigner, SendRefused, takeQaKeys, type WriteTarget } from "./qa-signer";
import { answerSiwe } from "./qa-wallet";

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

  describe("typed data", () => {
    const EAS = "0x00000000000000000000000000000000000000e5";
    const request = (
      primaryType = "Attest",
      chainId: number | string = 42161,
      verifyingContract = EAS
    ) =>
      JSON.stringify({
        domain: { name: "EAS", version: "1.3.0", chainId, verifyingContract },
        types: {
          EIP712Domain: [
            { name: "name", type: "string" },
            { name: "version", type: "string" },
            { name: "chainId", type: "uint256" },
            { name: "verifyingContract", type: "address" },
          ],
          [primaryType]: [{ name: "schema", type: "bytes32" }],
        },
        primaryType,
        message: { schema: `0x${"5a".repeat(32)}` },
      });

    beforeEach(() => {
      target.approval.cases[0].signatures = [
        { kind: "typedData", verifyingContract: EAS, primaryType: "Attest" },
      ];
    });

    it("signs only approved typed data, after authorization, from the case's own origin", async () => {
      fakeRpc();
      const qa = signer();
      const page = "https://beta.greengoods.app/garden";
      await expect(qa.signTypedData(page, [signerAddress, request()])).rejects.toMatchObject({
        code: 4100,
      });
      await qa.authorize([CONTRACT]);
      const signature = await qa.signTypedData(page, [signerAddress, request()]);
      const typed = JSON.parse(request());
      const { EIP712Domain: _domainType, ...types } = typed.types;
      await expect(
        verifyTypedData({ address: signerAddress as `0x${string}`, ...typed, types, signature })
      ).resolves.toBe(true);
      expect(qa.signed).toEqual([`typed data Attest for ${getAddress(EAS)}`]);
      expect(claims()).toEqual([]);
    });

    it("refuses other typed data, another chain, another account or another site", async () => {
      fakeRpc();
      const qa = signer();
      await qa.authorize([CONTRACT]);
      const page = "https://beta.greengoods.app/garden";
      for (const raw of [
        request("Permit"),
        request("Attest", 1),
        request("Attest", 42161, GARDEN),
      ]) {
        await expect(qa.signTypedData(page, [signerAddress, raw])).rejects.toBeInstanceOf(
          GuardRefusal
        );
      }
      await expect(qa.signTypedData(page, [CONTRACT, request()])).rejects.toMatchObject({
        code: 4001,
      });
      await expect(
        qa.signTypedData("https://evil.example/frame", [signerAddress, request()])
      ).rejects.toMatchObject({ code: 4001 });
      await expect(qa.signTypedData(page, [signerAddress, "not json"])).rejects.toMatchObject({
        code: 4001,
      });
      expect(qa.signed).toEqual([]);
    });

    it("binds the signature to the approved chain however the page writes the chain id", async () => {
      fakeRpc();
      const qa = signer();
      await qa.authorize([CONTRACT]);
      const page = "https://beta.greengoods.app/garden";
      for (const chainId of [42161, "42161", "0xa4b1"]) {
        const raw = request("Attest", chainId);
        const signature = await qa.signTypedData(page, [signerAddress, raw]);
        const typed = JSON.parse(raw);
        const { EIP712Domain: _domainType, ...types } = typed.types;
        const bound = { ...typed, types, domain: { ...typed.domain, chainId: 42161 } };
        await expect(
          verifyTypedData({ address: signerAddress as `0x${string}`, ...bound, signature })
        ).resolves.toBe(true);
      }
      const noChain = JSON.parse(request());
      delete noChain.domain.chainId;
      await expect(
        qa.signTypedData(page, [signerAddress, JSON.stringify(noChain)])
      ).rejects.toMatchObject({ code: 4001 });
    });

    it("lists the approval's sign-in hosts, normalized, only while the target check passes", async () => {
      fakeRpc();
      target.approval.cases[0].signatures = [{ kind: "siwe", domain: "Beta.GreenGoods.App" }];
      const qa = signer();
      await expect(qa.approvedSignInSites()).resolves.toEqual([]);
      await qa.authorize([CONTRACT]);
      const sites = await qa.approvedSignInSites();
      expect(sites).toEqual([
        { domain: "beta.greengoods.app", origin: "https://beta.greengoods.app" },
      ]);

      // The wallet's sign-in path accepts the approved host from a frame on it.
      const account = takeQaKeys({ [QA_KEY_ENV.gardener]: KEY }).gardener;
      if (!account) throw new Error("no gardener");
      const now = new Date();
      const text = createSiweMessage({
        domain: "beta.greengoods.app",
        address: account.address,
        uri: "https://beta.greengoods.app/",
        version: "1",
        chainId: 42161,
        nonce: "abcdef12345678",
        issuedAt: now,
      });
      const answer = await answerSiwe(
        account,
        sites,
        "https://beta.greengoods.app/garden",
        [text, account.address],
        () => undefined,
        now
      );
      expect(answer).toMatchObject({ ok: true });

      // Once the approval expires, the host is no longer offered.
      target.approval.expiresAt = "2000-01-01T00:00:00Z";
      await expect(qa.approvedSignInSites()).resolves.toEqual([]);
    });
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
