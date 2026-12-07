import type { BrowserContext } from "@playwright/test";
import { answerSiwe, installQaWallet } from "./qa-wallet";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Address,
  type Hex,
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  parseAbi,
  parseTransaction,
  toFunctionSelector,
  verifyTypedData,
} from "viem";
import {
  withdrawalAsset,
  withdrawalGarden,
  WITHDRAWAL_PATH,
  WITHDRAWAL_HUB,
} from "./qa-withdrawal";
import { createSiweMessage } from "viem/siwe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Approval, GuardRefusal } from "./production-qa-guard";
import { QA_KEY_ENV, QaSigner, SendRefused, takeQaKeys, type WriteTarget } from "./qa-signer";
import { buildGardenJoinProofMessage } from "../../packages/shared/src/public-contracts/join-request-auth";
import { buildProfileAvatarMessage } from "../../packages/shared/src/public-contracts/profile-avatar";

// Synthetic fixtures only: a throwaway key and addresses that belong to no garden or tester.
const KEY = `0x${"11".repeat(32)}`;
const GARDEN = "0x00000000000000000000000000000000000000a1";
const CONTRACT = "0x00000000000000000000000000000000000000c3";
const RPC = "https://rpc.example.test";

/** An answer the fake node gives as a JSON-RPC error: the node refused the request. */
class NodeRefusal {
  constructor(readonly message: string) {}
}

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
      const reply =
        result instanceof NodeRefusal
          ? { jsonrpc: "2.0", id: body.id, error: { code: -32000, message: result.message } }
          : { jsonrpc: "2.0", id: body.id, result };
      return new Response(JSON.stringify(reply), {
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

  it("refuses another operation on an allowed contract before claiming a broadcast", async () => {
    fakeRpc();
    const qa = signer();
    await qa.authorize([CONTRACT], [], async (data) => data === "0x1234");
    await expect(qa.sendTransaction({ to: CONTRACT, data: "0x1235" })).rejects.toMatchObject({
      code: 4001,
    });
    expect(claims()).toEqual([]);
    expect(qa.sent).toEqual([]);
  });

  it("issues one scoped join proof and disables sends during a signature-only step", async () => {
    const calls = fakeRpc();
    const qa = signer(),
      grant = target.approval.cases[0];
    const intent = { kind: "steward_access", action: "list" } as const;
    const issuedAt = Math.floor(Date.now() / 1000);
    const message = buildGardenJoinProofMessage(
      {
        version: 1,
        chainId: 42161,
        gardenAddress: GARDEN,
        accountAddress: getAddress(signerAddress),
        action: "list",
        kind: "steward_access",
        nonce: `0x${"a1".repeat(32)}`,
        issuedAt,
        expiresAt: issuedAt + 300,
      },
      { state: "pending", limit: 25 }
    );
    const params = [message, signerAddress];
    await expect(qa.authorize([], [], undefined, intent)).rejects.toMatchObject({
      code: "wrong-target",
    });
    grant.joinProofs = [intent];
    grant.maxFeeWei = "0";
    grant.maxBroadcasts = 0;
    await qa.authorize([], [], undefined, intent);
    expect(await qa.answerJoinProof("https://other.example", params)).toBeNull();
    expect(
      await qa.answerJoinProof(grant.origin, [message + "\nKind: garden_membership", signerAddress])
    ).toBeNull();
    const answers = await Promise.all([
      qa.answerJoinProof(grant.origin, params),
      qa.answerJoinProof(grant.origin, params),
    ]);
    expect(answers.filter((x) => x?.ok)).toHaveLength(1);
    expect(await qa.answerJoinProof(grant.origin, params)).toBeNull();
    await expect(qa.sendTransaction({ to: GARDEN, data: "0x" })).rejects.toMatchObject({
      code: 4001,
    });
    expect(calls).not.toContain("eth_sendRawTransaction");
    expect(claims()).toEqual([]);
  });

  it("signs each approved profile photo message once, in order, and never broadcasts", async () => {
    const calls = fakeRpc();
    const qa = signer(),
      grant = target.approval.cases[0];
    const issuedAt = Math.floor(Date.now() / 1000);
    const avatar = (avatarUri: string | null, expectedVersion: number) => [
      buildProfileAvatarMessage({
        chainId: 42161,
        address: signerAddress,
        avatarUri,
        expectedVersion,
        issuedAt,
      }),
      signerAddress,
    ];
    const save = avatar("ipfs://bafkreibem5blmzdv6n74z3jyjlomuoeqbomswxy72tvbygx5yni3m3l3bi", 0);
    const remove = avatar(null, 1);
    await expect(
      qa.authorize([], [], undefined, undefined, ["set", "clear"])
    ).rejects.toMatchObject({ code: "wrong-target" });
    grant.profileAvatar = ["set", "clear"];
    grant.maxFeeWei = "0";
    grant.maxBroadcasts = 0;
    await expect(qa.authorize([], [], undefined, undefined, ["clear"])).rejects.toMatchObject({
      code: "wrong-target",
    });
    await qa.authorize([], [], undefined, undefined, ["set", "clear"]);
    // Another origin, or the removal before the save, is not signed.
    expect(await qa.answerProfileAvatar("https://other.example", save)).toBeNull();
    expect(await qa.answerProfileAvatar(grant.origin, remove)).toBeNull();
    const answers = await Promise.all([
      qa.answerProfileAvatar(grant.origin, save),
      qa.answerProfileAvatar(grant.origin, save),
    ]);
    expect(answers.filter((answer) => answer?.ok)).toHaveLength(1);
    expect(await qa.answerProfileAvatar(grant.origin, save)).toBeNull();
    expect((await qa.answerProfileAvatar(grant.origin, remove))?.ok).toBe(true);
    expect(await qa.answerProfileAvatar(grant.origin, remove)).toBeNull();
    expect(qa.signed).toEqual(["profile photo set", "profile photo clear"]);
    await expect(qa.sendTransaction({ to: GARDEN, data: "0x" })).rejects.toMatchObject({
      code: 4001,
    });
    expect(calls).not.toContain("eth_sendRawTransaction");
    expect(claims()).toEqual([]);
  });

  it("records undecodable calldata as a refused wallet send without preparing or claiming", async () => {
    const calls = fakeRpc();
    const qa = signer();
    await qa.authorize(
      [CONTRACT],
      [],
      (data) => decodeFunctionData({ abi: erc20Abi, data }).functionName === "approve"
    );
    const exposeBinding = vi.fn();
    const onRefused = vi.fn();
    const context = { exposeBinding, addInitScript: vi.fn() } as unknown as BrowserContext;
    const config = await installQaWallet(context, qa.address, 42161, onRefused, qa);
    const send = exposeBinding.mock.calls.find(([name]) => name === config.signing?.binding)?.[1];
    expect(send).toBeTypeOf("function");
    const result = await send(
      { frame: { url: () => "https://greengoods.app" } },
      "eth_sendTransaction",
      [{ to: CONTRACT, data: "0x12" }]
    );
    expect(result).toMatchObject({ ok: false, code: 4001 });
    expect(onRefused).toHaveBeenCalledWith(expect.stringContaining("eth_sendTransaction"));
    expect(calls).not.toContain("eth_estimateGas");
    expect(claims()).toEqual([]);
    expect(qa.sent).toEqual([]);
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

  it("gives back-to-back and concurrent sends distinct nonces while the node still reports the old count", async () => {
    target.approval.cases[0].maxBroadcasts = 6;
    const sentNonces: number[] = [];
    let pending = "0x3";
    let refuse = false;
    fakeRpc({
      // The node keeps answering the count it had before this case's broadcasts.
      eth_getTransactionCount: () => pending,
      eth_sendRawTransaction: ([serialized]) => {
        if (refuse) {
          refuse = false;
          return new NodeRefusal("replacement transaction underpriced");
        }
        sentNonces.push(parseTransaction(serialized as Hex).nonce!);
        return `0x${"ab".repeat(32)}`;
      },
    });
    const qa = signer();
    await qa.authorize([CONTRACT]);
    const send = () => qa.sendTransaction({ to: CONTRACT, data: "0xdeadbeef" });
    await send();
    await send();
    const [first, second] = sentNonces;
    expect(first).toBeGreaterThanOrEqual(3);
    expect(second).toBe(first + 1);

    // Two sends at once take turns, so they never read the same next nonce.
    await Promise.all([send(), send()]);
    expect(sentNonces.slice(2)).toEqual([first + 2, first + 3]);

    // A send the node refused did not use its nonce, so the next send takes it again.
    refuse = true;
    await expect(send()).rejects.toThrow();
    await send();
    expect(sentNonces.at(-1)).toBe(first + 4);

    // When the node is ahead (another wallet used the account), its count wins.
    pending = "0x64";
    await send();
    expect(sentNonces.at(-1)).toBe(100);
    // Seven sends, each about a second against the fake node.
  }, 30_000);

  describe("one-shot ADM-067 signing", () => {
    const page = WITHDRAWAL_HUB + WITHDRAWAL_PATH + "?gardenId=" + withdrawalGarden;
    const amount = 1_000_000_000_000n;
    const withdrawAbi = parseAbi(["function withdraw(uint256,address,address,uint256,address[])"]);
    const call = (
      owner: Address,
      receiver = owner,
      assets = amount,
      loss = 100n,
      queue: Address[] = []
    ) =>
      encodeFunctionData({
        abi: withdrawAbi,
        functionName: "withdraw",
        args: [assets, receiver, owner, loss, queue],
      });
    const makeSigner = () =>
      signer(async () => ({ origin: page, gardenAddress: withdrawalGarden }));
    function node(overrides: Parameters<typeof fakeRpc>[0] = {}, available = amount) {
      const results: Record<string, Hex> = {
        "getVaultForAsset(address,address)": encodeAbiParameters([{ type: "address" }], [CONTRACT]),
        "asset()": encodeAbiParameters([{ type: "address" }], [withdrawalAsset]),
        "isStewardOf(address,address)": encodeAbiParameters([{ type: "bool" }], [true]),
        "isOwnerOf(address,address)": encodeAbiParameters([{ type: "bool" }], [false]),
        "maxWithdraw(address,uint256,address[])": encodeAbiParameters(
          [{ type: "uint256" }],
          [available]
        ),
      };
      return fakeRpc({
        eth_blockNumber: () => "0x1",
        eth_call: ([request]) => {
          const { data } = request as { data: Hex };
          const key = Object.keys(results).find((sig) => data.startsWith(toFunctionSelector(sig)));
          if (!key) throw new Error("unexpected read");
          return results[key];
        },
        ...overrides,
      });
    }
    beforeEach(() => {
      target.caseId = "ADM-067";
      Object.assign(target.approval.cases[0], {
        caseId: target.caseId,
        origin: WITHDRAWAL_HUB,
        gardenAddress: withdrawalGarden,
        signerRole: "steward",
        maxBroadcasts: 1,
        maxFeeWei: "20000000000000",
        withdrawalVault: CONTRACT,
      });
    });
    const request = () => ({
      from: signerAddress,
      to: CONTRACT,
      data: call(signerAddress as Address),
    });

    it("signs canonical calldata on Arbitrum within the hard cap and recovers the same hash across jobs and renewed grants", async () => {
      let raw: Hex | undefined;
      const calls = node({
        eth_sendRawTransaction: ([serialized]) => {
          raw = serialized as Hex;
          return `0x${"ab".repeat(32)}`;
        },
      });
      const first = makeSigner();
      await first.authorize([CONTRACT]);
      const submissions = await Promise.allSettled([
        first.sendTransaction(request(), page),
        first.sendTransaction(request(), page),
      ]);
      expect(submissions.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const tx = parseTransaction(raw!);
      expect(tx).toMatchObject({
        type: "eip1559",
        chainId: 42161,
        data: call(signerAddress as Address, signerAddress as Address, amount, 0n),
      });
      expect(tx.to?.toLowerCase()).toBe(CONTRACT.toLowerCase());
      expect(tx.gas! * tx.maxFeePerGas!).toBeLessThanOrEqual(20_000_000_000_000n);
      target.jobId = "next-job";
      target.approval.id = "renewed";
      const restarted = makeSigner();
      await restarted.authorize([CONTRACT]);
      expect(restarted.sent).toEqual(first.sent);
      await expect(restarted.sendTransaction(request(), page)).rejects.toMatchObject({
        code: "duplicate",
      });
      expect(calls.filter((m) => m === "eth_sendRawTransaction")).toHaveLength(1);
    });

    it("refuses other selectors, trailing bytes, receiver, owner, amount, queue, loss, chain, value and frame before reserving a send", async () => {
      const calls = node();
      const qa = makeSigner();
      await qa.authorize([CONTRACT]);
      const owner = signerAddress as Address;
      for (const change of [
        {
          data: encodeFunctionData({
            abi: erc20Abi,
            functionName: "transfer",
            args: [owner, amount],
          }),
        },
        { data: request().data + "00" },
        { data: call(owner, CONTRACT) },
        { data: call(CONTRACT, owner) },
        { data: call(owner, owner, amount + 1n) },
        { data: call(owner, owner, amount - 1n) },
        { data: call(owner, owner, amount, 101n) },
        { data: call(owner, owner, amount, 100n, [owner]) },
        { chainId: "0x1" },
        { value: "0x1" },
        { to: GARDEN },
        { from: GARDEN },
      ])
        await expect(qa.sendTransaction({ ...request(), ...change }, page)).rejects.toThrow();
      for (const origin of [
        undefined,
        "https://other.example.test",
        WITHDRAWAL_HUB,
        page.replace(withdrawalGarden, CONTRACT),
      ])
        await expect(qa.sendTransaction(request(), origin)).rejects.toThrow();
      expect(claims()).toEqual([]);
      expect(calls).not.toContain("eth_sendRawTransaction");
    });

    it("requires a scoped grant and verifies the live chain and position", async () => {
      const qa = makeSigner();
      node({ eth_chainId: () => "0x64" });
      await expect(qa.authorize([CONTRACT])).rejects.toMatchObject({ code: "wrong-chain" });
      node({}, 0n);
      await expect(qa.authorize([CONTRACT])).rejects.toMatchObject({ code: "not-approved" });
      node();
      await expect(qa.authorize([GARDEN])).rejects.toMatchObject({ code: "wrong-target" });
      for (const change of [
        { maxBroadcasts: 2 },
        { maxFeeWei: "20000000000001" },
        { withdrawalVault: undefined },
        { signatures: [{ kind: "typedData", primaryType: "Permit" }] },
        { signerRole: "gardener" },
      ]) {
        const original = target.approval.cases[0];
        target.approval.cases[0] = { ...original, ...change } as typeof original;
        await expect(makeSigner().authorize([CONTRACT])).rejects.toMatchObject({
          code: "not-approved",
        });
        target.approval.cases[0] = original;
      }
      expect(claims()).toEqual([]);
    });

    it("rejects a prepared network fee above the cap before signing", async () => {
      let estimates = 0;
      const calls = node({ eth_estimateGas: () => (++estimates === 1 ? "0x186a0" : "0x400000") });
      const qa = makeSigner();
      await qa.authorize([CONTRACT]);
      await expect(qa.sendTransaction(request(), page)).rejects.toMatchObject({
        code: "over-limit",
      });
      expect(calls).not.toContain("eth_sendRawTransaction");
      expect(claims()).toEqual([]);
    });

    it("retains the signed hash after a lost RPC response and never replaces it", async () => {
      node({
        eth_sendRawTransaction: () => {
          throw new Error("connection lost");
        },
      });
      const qa = makeSigner();
      await qa.authorize([CONTRACT]);
      await expect(qa.sendTransaction(request(), page)).rejects.toThrow();
      const [record] = claims();
      expect(record.signedHash).toMatch(/^0x[0-9a-f]{64}$/);
      expect(record.reconciled).toBeUndefined();
      const recovered = makeSigner();
      await recovered.authorize([CONTRACT]);
      expect(recovered.sent).toEqual([record.signedHash]);
      await expect(recovered.sendTransaction(request(), page)).rejects.toMatchObject({
        code: "duplicate",
      });
    });

    it("does not broadcast when the grant expires during the signing RPC", async () => {
      const expiry = new Date("2026-12-01T00:00:00Z");
      target.approval.expiresAt = expiry.toISOString();
      let sawReservedClaim = false;
      const calls = node({
        eth_chainId: () => {
          if (claims().length === 1) {
            sawReservedClaim = true;
            vi.setSystemTime(expiry);
          }
          return "0xa4b1";
        },
      });
      vi.useFakeTimers({ toFake: ["Date"] });
      try {
        vi.setSystemTime(new Date(expiry.getTime() - 1));
        const qa = makeSigner();
        await qa.authorize([CONTRACT]);
        await expect(qa.sendTransaction(request(), page)).rejects.toMatchObject({
          code: "expired",
        });
        expect(sawReservedClaim).toBe(true);
        expect(calls).not.toContain("eth_sendRawTransaction");
        expect(claims()).toEqual([
          expect.objectContaining({
            signedHash: expect.stringMatching(/^0x[0-9a-f]{64}$/),
            reconciled: { nothingSent: true },
          }),
        ]);

        target.approval.id = "renewed";
        target.approval.expiresAt = "2026-12-02T00:00:00Z";
        const restarted = makeSigner();
        await restarted.authorize([CONTRACT]);
        expect(restarted.sent).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    });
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
