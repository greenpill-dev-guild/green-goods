import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Address,
  encodeFunctionData,
  encodePacked,
  getAddress,
  type Hex,
  parseAbi,
} from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Approval, GuardRefusal } from "./production-qa-guard";
import {
  type GateRoute,
  type LandedOperation,
  PasskeyGate,
  type PasskeyTarget,
} from "./qa-passkey-gate";
import { ENTRY_POINT_07 } from "./qa-user-operation";

// Synthetic fixtures only: addresses that belong to no garden, account or contract in use.
const ACCOUNT = getAddress("0x00000000000000000000000000000000000000a1");
const GARDEN = "0x00000000000000000000000000000000000000b2";
const POOL = getAddress("0x00000000000000000000000000000000000000c3");
const OTHER = getAddress("0x00000000000000000000000000000000000000d4");
const PAYMASTER = "0x00000000000000000000000000000000000000e5";
const CLAIM = "0x7da91c730000000000000000000000000000000000000000000000000000000000000005" as Hex;
const HASH = `0x${"ab".repeat(32)}` as Hex;
const TX = `0x${"cd".repeat(32)}` as Hex;
const BUNDLER = "https://api.pimlico.io/v2/42161/rpc?apikey=test";

const kernel = parseAbi(["function execute(bytes32 execMode, bytes executionCalldata)"]);
const callData = (to: Address, data: Hex) =>
  encodeFunctionData({
    abi: kernel,
    functionName: "execute",
    args: [`0x${"00".repeat(32)}`, encodePacked(["address", "uint256", "bytes"], [to, 0n, data])],
  });
const operation = (over: Record<string, unknown> = {}) => ({
  sender: ACCOUNT,
  nonce: "0x0",
  callData: callData(POOL, CLAIM),
  callGasLimit: "0x1",
  verificationGasLimit: "0x1",
  preVerificationGas: "0x1",
  maxFeePerGas: "0x1",
  maxPriorityFeePerGas: "0x1",
  paymaster: PAYMASTER,
  signature: "0x01",
  ...over,
});
const body = (method: string, over: Record<string, unknown> = {}) =>
  JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method,
    params:
      method === "pm_getPaymasterStubData"
        ? [operation(over), ENTRY_POINT_07, "0xa4b1", {}]
        : [operation(over), ENTRY_POINT_07],
  });

/** A route the gate can answer, recording what it did. */
function fakeRoute(postData: string, answer: () => Promise<string> = async () => "{}") {
  const did: string[] = [];
  const route = {
    request: () => ({ postData: () => postData, url: () => BUNDLER }),
    continue: vi.fn(async () => void did.push("continue")),
    abort: vi.fn(async (code?: string) => void did.push(`abort ${code}`)),
    fetch: vi.fn(async () => {
      const text = await answer();
      did.push("fetch");
      return { text: async () => text, status: () => 200 };
    }),
    fulfill: vi.fn(async () => void did.push("fulfill")),
  };
  return { route: route as unknown as GateRoute, did };
}

describe("the QA passkey gate", () => {
  let dir: string;
  let target: PasskeyTarget;
  let landed: Map<Hex, LandedOperation>;
  let notes: { refused: string[]; allowed: string[] };
  const record = () => ({
    refused: (reason: string) => notes.refused.push(reason),
    allowed: (reason: string) => notes.allowed.push(reason),
  });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "qa-passkey-gate-"));
    landed = new Map();
    notes = { refused: [], allowed: [] };
    const approval: Approval = {
      id: "approval-test-1",
      approvedBy: "afo",
      approvedAt: "2026-12-06T12:00:00Z",
      expiresAt: "2999-01-01T00:00:00Z",
      cases: [
        {
          caseId: "PWA-120",
          machine: "jarvis",
          origin: "https://beta.greengoods.app",
          chainId: 42161,
          gardenAddress: GARDEN,
          signerRole: "passkey",
          signerAddress: ACCOUNT,
          maxBroadcasts: 1,
          maxFeeWei: "0",
        },
      ],
    };
    target = {
      caseId: "PWA-120",
      machine: "jarvis",
      chainId: 42161,
      ledgerDir: dir,
      jobId: "j-1",
      approval,
    };
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function gate() {
    return new PasskeyGate(
      target,
      async () => ({ origin: "https://beta.greengoods.app/home/x", gardenAddress: GARDEN }),
      {
        blockNumber: async () => 1_000n,
        findOperation: async (hash) => landed.get(hash) ?? null,
      }
    );
  }

  const claims = () =>
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => JSON.parse(readFileSync(join(entry.parentPath, entry.name), "utf8")));

  it("refuses every UserOperation before authorize, and leaves the bundler's reads to the guard", async () => {
    const g = gate();
    const read = fakeRoute(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "pimlico_getUserOperationGasPrice",
        params: [],
      })
    );
    expect(await g.route(read.route, record())).toBe(false);
    expect(read.did).toEqual([]);
    const send = fakeRoute(body("eth_sendUserOperation"));
    expect(await g.route(send.route, record())).toBe(true);
    expect(send.did).toEqual(["abort blockedbyclient"]);
    expect(notes.refused).toEqual([
      "JSON-RPC eth_sendUserOperation to the bundler: the case has not been authorized",
    ]);
    expect(claims()).toEqual([]);
  });

  it("authorizes only the passkey account the App signed in as, when the approval names it", async () => {
    await expect(gate().authorize([POOL], null)).rejects.toThrow(GuardRefusal);
    await expect(gate().authorize([POOL], OTHER)).rejects.toMatchObject({ code: "wrong-signer" });
    await expect(gate().authorize([], ACCOUNT)).rejects.toThrow("names the contracts");
    target.approval.cases[0].signerRole = "gardener";
    await expect(gate().authorize([POOL], ACCOUNT)).rejects.toMatchObject({
      code: "wrong-signer",
    });
    target.approval.cases[0].signerRole = "passkey";
    const g = gate();
    await g.authorize([POOL], ACCOUNT);
    expect(g.isAuthorized).toBe(true);
    expect(g.account).toBe(ACCOUNT);
  });

  it("lets the approved estimation through and refuses another contract, sender or call", async () => {
    const g = gate();
    await g.authorize([POOL], ACCOUNT, (data) => data === CLAIM);
    const ok = fakeRoute(body("pm_getPaymasterStubData", { paymaster: undefined }));
    expect(await g.route(ok.route, record())).toBe(true);
    expect(ok.did).toEqual(["continue"]);
    for (const over of [
      { callData: callData(OTHER, CLAIM) },
      { sender: OTHER },
      { callData: callData(POOL, "0x1234") },
    ]) {
      const refused = fakeRoute(body("eth_estimateUserOperationGas", over));
      expect(await g.route(refused.route, record())).toBe(true);
      expect(refused.did).toEqual(["abort blockedbyclient"]);
    }
    expect(notes.refused).toHaveLength(3);
    expect(claims()).toEqual([]);
  });

  it("claims a broadcast, reconciles it with the bundler's hash, and refuses one over the count", async () => {
    const g = gate();
    await g.authorize([POOL], ACCOUNT);
    const first = fakeRoute(body("eth_sendUserOperation"), async () =>
      JSON.stringify({ jsonrpc: "2.0", id: 1, result: HASH })
    );
    expect(await g.route(first.route, record())).toBe(true);
    expect(first.did).toEqual(["fetch", "fulfill"]);
    expect(g.sent).toEqual([HASH]);
    expect(claims()).toMatchObject([{ jobId: "j-1", reconciled: { hash: HASH } }]);
    const second = fakeRoute(body("eth_sendUserOperation"));
    await g.route(second.route, record());
    expect(second.did).toEqual(["abort blockedbyclient"]);
    expect(notes.refused[0]).toMatch(/already sent its 1 approved broadcast/);
    expect(claims()).toHaveLength(1);
  });

  it("refuses a broadcast the account would pay for above the fee cap", async () => {
    const g = gate();
    await g.authorize([POOL], ACCOUNT);
    const unsponsored = fakeRoute(body("eth_sendUserOperation", { paymaster: undefined }));
    await g.route(unsponsored.route, record());
    expect(unsponsored.did).toEqual(["abort blockedbyclient"]);
    expect(notes.refused[0]).toMatch(/above the approved 0 wei/);
    expect(claims()).toEqual([]);
  });

  it("reconciles a refused broadcast as nothing sent, and keeps a lost answer's claim open", async () => {
    target.approval.cases[0].maxBroadcasts = 2;
    const g = gate();
    await g.authorize([POOL], ACCOUNT);
    const refused = fakeRoute(body("eth_sendUserOperation"), async () =>
      JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32500, message: "AA23" } })
    );
    await g.route(refused.route, record());
    expect(refused.did).toEqual(["fetch", "fulfill"]);
    expect(claims()).toMatchObject([{ reconciled: { nothingSent: true } }]);
    const lost = fakeRoute(body("eth_sendUserOperation"), async () => {
      throw new Error("socket hang up");
    });
    await g.route(lost.route, record());
    expect(lost.did).toEqual(["abort failed"]);
    expect(claims().filter((claim) => claim.reconciled === undefined)).toHaveLength(1);
    expect(g.sent).toEqual([]);
    await expect(g.confirm(10, 1)).rejects.toThrow(/lost its answer/);
  });

  it("confirms from the EntryPoint's event and fails on a revert, another sender or no landing", async () => {
    const g = gate();
    await g.authorize([POOL], ACCOUNT);
    const send = fakeRoute(body("eth_sendUserOperation"), async () =>
      JSON.stringify({ jsonrpc: "2.0", id: 1, result: HASH })
    );
    await g.route(send.route, record());
    await expect(g.confirm(10, 1)).rejects.toThrow(/did not land/);
    landed.set(HASH, { success: false, sender: ACCOUNT, transactionHash: TX });
    await expect(g.confirm(10, 1)).rejects.toThrow(/reverted/);
    landed.set(HASH, { success: true, sender: OTHER, transactionHash: TX });
    await expect(g.confirm(10, 1)).rejects.toThrow(/another account/);
    landed.set(HASH, { success: true, sender: ACCOUNT, transactionHash: TX });
    await g.confirm(10, 1);
    expect(g.landed).toEqual([TX]);
  });

  it("holds the bundler unreachable while the case keeps it down, sending nothing", async () => {
    const g = gate();
    await g.authorize([POOL], ACCOUNT);
    g.setBundlerDown(true);
    for (const method of ["pimlico_getUserOperationGasPrice", "eth_sendUserOperation"]) {
      const down = fakeRoute(body(method));
      expect(await g.route(down.route, record())).toBe(true);
      expect(down.did).toEqual(["abort failed"]);
    }
    expect(g.outages).toBe(2);
    g.setBundlerDown(false);
    const up = fakeRoute(body("eth_estimateUserOperationGas"));
    await g.route(up.route, record());
    expect(up.did).toEqual(["continue"]);
    expect(claims()).toEqual([]);
  });
});
