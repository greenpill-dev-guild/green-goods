import { execFile } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { promisify } from "node:util";
import os from "node:os";
import path from "node:path";
import { AbiCoder, type JsonRpcProvider, type TransactionReceipt, type TransactionResponse } from "ethers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OPERATOR } from "../cli/operations.mjs";
import * as cast from "./cast-env";
import { buildReadOnlyCastEnv, execCastCaptured } from "./cast-env";
import { CONTRACTS_ROOT } from "./paths";
import {
  positiveStewardUint,
  readCanonicalStewardReceipt,
  stewardCreateArgs,
  stewardExecutionStore,
  submitStewardCreate,
  validateStewardExecution,
  validateStewardReceipt,
  validateStewardRehearsal,
  type StewardExecution,
  type StewardRehearsal,
} from "./steward-safe-execution";
import { voucherDigest } from "./voucher-release";
import { withStewardActivationRoster } from "./steward-safe-activation";
import family from "../../config/aiyeloja-steward-safe-release.json";
import { inspectStewardManifest, type StewardArtifacts, type StewardPlan } from "./steward-safe-release";
import { checkStewardPeer } from "./steward-safe-readback";

const hash = `0x${"ab".repeat(32)}`;
const address = (n: number) => `0x${String(n).padStart(40, "0")}`;
const plan: StewardPlan = {
  schemaVersion: 1,
  kind: "ROSTER_STEWARD_SAFE",
  sourceCommit: "a".repeat(40),
  releaseId: "fixture-garden",
  manifestHash: hash,
  artifactHashes: {},
  activationIncluded: false,
  liveBroadcast: false,
  observerRegistration: { chainId: 42161, to: address(8), value: "0", data: "0x12", authority: "owner" },
  transactions: (["arbitrum", "gnosis"] as const).map((network, i) => ({
    network,
    chainId: i ? 100 : 42161,
    from: OPERATOR,
    nonce: 10,
    address: address(i + 2),
    to: null,
    value: "0",
    contract: "fixture",
    data: "0x1234",
  })),
};
function fixture() {
  const rehearsal: StewardRehearsal = {
    sourceCommit: plan.sourceCommit,
    releaseId: plan.releaseId,
    planHash: voucherDigest(plan),
    liveBroadcast: false,
    activationIncluded: false,
    rows: plan.transactions.map((tx) => ({
      network: tx.network,
      chainId: tx.chainId,
      address: tx.address,
      gasUsed: "100",
      forkBlock: 123,
      forkBlockHash: hash,
      transactionHash: hash,
      runtimeHash: hash,
      safe: { address: address(4), validSigners: 0, spendingEnabled: false },
      activationIncluded: false,
      observerRegistered: false,
      transportDelivered: false,
      funding: "synthetic",
    })),
  };
  const execution: StewardExecution = {
    schemaVersion: 1,
    planHash: voucherDigest(plan),
    rehearsalHash: voucherDigest(rehearsal),
    network: "arbitrum",
    gasLimit: "130",
    maxFeeWei: "2",
    maxPriorityFeeWei: "1",
    maximumCostWei: "260",
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
  };
  return { rehearsal, execution };
}
const receiptHash = `0x${"cd".repeat(32)}`;
const receiptEvidence = { receiptBlock: 42, receiptBlockHash: hash, readback: { safe: { address: address(4) } } };
const runBun = promisify(execFile);
const dirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
describe("bounded dual-Safe release execution", () => {
  it("rejects a consumed peer nonce or Hats root before deploying an immutable pair", async () => {
    const manifest = inspectStewardManifest(family).manifest;
    let pendingNonce = 10;
    let counter = (BigInt(manifest.expectedTopHat!) >> 224n) - 1n;
    const provider = {
      getNetwork: async () => ({ chainId: 100n }),
      getCode: async () => "0x",
      getTransactionCount: async (_address: string, tag: string) => (tag === "pending" ? pendingNonce : 10),
      call: async () => AbiCoder.defaultAbiCoder().encode(["uint256"], [counter]),
      estimateGas: async () => 100n,
    } as unknown as JsonRpcProvider;
    const check = () => checkStewardPeer(plan, manifest, {} as StewardArtifacts, "gnosis", provider, hash);
    await expect(check()).resolves.toBeUndefined();
    pendingNonce = 11;
    await expect(check()).rejects.toThrow("peer pending nonce");
    pendingNonce = 10;
    counter++;
    await expect(check()).rejects.toThrow("peer next Hats root");
  });
  it("keeps the private readiness roster separate from deployment inputs and rejects unrelated authority", () => {
    const manifest = inspectStewardManifest(family).manifest;
    const roster = { garden: manifest.garden, stewardHat: manifest.stewardHat, accounts: [address(8), address(9)] };
    expect(withStewardActivationRoster(manifest, roster).confirmedStewards).toEqual(roster.accounts);
    expect(manifest.confirmedStewards).toEqual([]);
    for (const patch of [
      { garden: address(77) },
      { stewardHat: "99" },
      { accounts: [address(8), address(8)] },
      { accounts: ["invalid"] },
      { unknown: true },
    ])
      expect(() => withStewardActivationRoster(manifest, { ...roster, ...patch })).toThrow();
  });
  it("binds both empty Safe rehearsals, exact plan, fee ceiling and lifetime", () => {
    const { rehearsal, execution } = fixture();
    expect(() => validateStewardExecution(plan, rehearsal, execution)).not.toThrow();
    for (const patch of [
      { gasLimit: "99" },
      { maximumCostWei: "1" },
      { maxPriorityFeeWei: "3" },
      { maxPriorityFeeWei: "-1" },
      { planHash: hash },
      { network: "celo" },
      { expiresAt: "invalid" },
      { expiresAt: new Date(Date.now() - 1).toISOString() },
    ])
      expect(() => validateStewardExecution(plan, rehearsal, { ...execution, ...patch } as StewardExecution)).toThrow();
    // Receipt recovery is valid after expiry; a new broadcast is not.
    expect(() =>
      validateStewardExecution(plan, rehearsal, { ...execution, expiresAt: "2020-01-01T00:00:00Z" }, false),
    ).not.toThrow();
  });
  it("rejects missing, duplicate, altered or already-active fork proof", () => {
    for (const mutate of [
      (r: StewardRehearsal) => {
        r.rows.pop();
      },
      (r: StewardRehearsal) => {
        r.rows[1] = r.rows[0];
      },
      (r: StewardRehearsal) => {
        r.rows[0].safe!.validSigners = 1;
      },
      (r: StewardRehearsal) => {
        r.rows[0].address = address(99);
      },
      (r: StewardRehearsal) => {
        r.planHash = hash;
      },
      (r: StewardRehearsal) => {
        r.rows[0].forkBlockHash = "0x";
      },
    ]) {
      const { rehearsal } = fixture();
      mutate(rehearsal);
      expect(() => validateStewardRehearsal(plan, rehearsal)).toThrow();
    }
  });
  it("rejects invalid or unbounded budget integers", () => {
    for (const value of ["0", "-1", "1e9", "0x10", "01", 2, String(1n << 256n)])
      expect(() => positiveStewardUint(value)).toThrow();
  });
  it("sends only the exact zero-value CREATE using the fixed keystore with explicit caps", () => {
    const { execution } = fixture(),
      args = stewardCreateArgs(plan, execution, "http://localhost:8545");
    expect(args).toContain("--async");
    expect(args.slice(args.indexOf("--from"), args.indexOf("--from") + 2)).toEqual(["--from", OPERATOR]);
    expect(args).toContain("2wei");
    const changed = structuredClone(plan);
    changed.transactions[0].from = address(99);
    expect(() => stewardCreateArgs(changed, execution, "rpc")).toThrow("fixed operator");
  });
  it("passes the pinned Cast CREATE parser without unlocking a signer", () => {
    const { execution } = fixture();
    const args = stewardCreateArgs(plan, execution, "http://127.0.0.1:1");
    // --help runs the real parser, then exits before wallet access or RPC.
    // Parent flags placed after the --create subcommand fail with exit 2.
    const help = execCastCaptured(
      [...args, "--help"],
      { cwd: CONTRACTS_ROOT, env: buildReadOnlyCastEnv() },
      "Cast CREATE parser",
    );
    expect(help).toContain("Usage:");
  });
  it("accepts only the successful canonical exact CREATE within the reviewed budget", () => {
    const { execution } = fixture();
    const tx = {
      ...plan.transactions[0],
      chainId: 42161n,
      hash,
      value: 0n,
      gasLimit: 130n,
      maxFeePerGas: 2n,
    } as unknown as TransactionResponse;
    const receipt = {
      status: 1,
      hash,
      blockHash: hash,
      contractAddress: plan.transactions[0].address,
      gasUsed: 100n,
      gasPrice: 2n,
    } as TransactionReceipt;
    expect(() => validateStewardReceipt(plan, execution, tx, receipt, hash)).not.toThrow();
    for (const patch of [
      { from: address(9) },
      { nonce: 11 },
      { data: "0xabcd" },
      { value: 1n },
      { to: address(9) },
      { chainId: 100n },
      { gasLimit: 131n },
      { maxFeePerGas: 3n },
      { maxPriorityFeePerGas: 2n },
    ])
      expect(() =>
        validateStewardReceipt(plan, execution, { ...tx, ...patch } as TransactionResponse, receipt, hash),
      ).toThrow();
    for (const patch of [
      { status: 0 },
      { contractAddress: address(9) },
      { gasPrice: 3n },
      { hash: `0x${"cd".repeat(32)}` },
    ])
      expect(() =>
        validateStewardReceipt(plan, execution, tx, { ...receipt, ...patch } as TransactionReceipt, hash),
      ).toThrow();
    expect(() => validateStewardReceipt(plan, execution, tx, receipt, null)).toThrow();
  });
  it("checks expiry again before the durable broadcast claim", () => {
    const { execution, rehearsal } = fixture();
    const directory = mkdtempSync(path.join(os.tmpdir(), "steward-release-test-"));
    dirs.push(directory);
    const store = stewardExecutionStore(directory, plan, execution);
    const { signal } = new AbortController();
    const expires = Date.parse(execution.expiresAt);
    const clock = vi.spyOn(Date, "now").mockReturnValue(expires - 1);
    try {
      validateStewardExecution(plan, rehearsal, execution);
      clock.mockReturnValue(expires);
      expect(() => store.claimBroadcast(rehearsal, signal)).toThrow("Steward execution expired");
      expect(store.read()).toBeNull();

      clock.mockReturnValue(expires - 1);
      const canceled = new AbortController();
      canceled.abort();
      expect(() => store.claimBroadcast(rehearsal, canceled.signal)).toThrow();
      expect(store.read()).toBeNull();
      store.claimBroadcast(rehearsal, signal);
      expect(store.read()?.state).toBe("submitting");
    } finally {
      clock.mockRestore();
    }
  });

  it("checks the local unlocked signer before creating an intent or sending", () => {
    const { rehearsal, execution } = fixture();
    const directory = mkdtempSync(path.join(os.tmpdir(), "steward-release-test-"));
    dirs.push(directory);
    const store = stewardExecutionStore(directory, plan, execution);
    const { signal } = new AbortController();
    const launch = vi.spyOn(cast, "execCastCaptured");
    const submit = () =>
      submitStewardCreate(plan, rehearsal, execution, store, {
        environment: {},
        rpc: "http://127.0.0.1:1",
        signal,
      });

    launch
      .mockImplementationOnce(() => {
        throw new Error("test unlock failure");
      })
      .mockReturnValueOnce(address(99));
    expect(submit).toThrow("test unlock failure");
    expect(submit).toThrow("signer mismatch");
    expect(store.read()).toBeNull();
    expect(launch.mock.calls.map(([args]) => args)).toEqual([
      ["wallet", "address", "--account", "green-goods-deployer"],
      ["wallet", "address", "--account", "green-goods-deployer"],
    ]);
  });

  it("keeps a complete exclusive intent if an RPC submission may have started", () => {
    const { rehearsal, execution } = fixture();
    const directory = mkdtempSync(path.join(os.tmpdir(), "steward-release-test-"));
    dirs.push(directory);
    const store = stewardExecutionStore(directory, plan, execution);
    const { signal } = new AbortController();
    vi.spyOn(cast, "execCastCaptured")
      .mockReturnValueOnce(OPERATOR)
      .mockImplementationOnce(([command]) => {
        expect(command).toBe("send");
        expect(readdirSync(directory)).toEqual([`create-42161-${address(2)}.journal.json`]);
        expect(stewardExecutionStore(directory, plan, execution).read()?.state).toBe("submitting");
        throw new Error("submission response lost");
      });
    expect(() =>
      submitStewardCreate(plan, rehearsal, execution, store, {
        environment: {},
        rpc: "http://127.0.0.1:1",
        signal,
      }),
    ).toThrow("submission response lost");
    expect(stewardExecutionStore(directory, plan, execution).read()?.state).toBe("submitting");
    expect(() => store.claim()).toThrow("Existing deployment intent");
  });

  it("rechecks the canonical block after awaited readback and rejects a reorg", async () => {
    const { execution } = fixture();
    const tx = {
      ...plan.transactions[0],
      chainId: 42161n,
      hash: receiptHash,
      value: 0n,
      gasLimit: 130n,
      maxFeePerGas: 2n,
    } as unknown as TransactionResponse;
    const receipt = {
      status: 1,
      hash: receiptHash,
      blockHash: hash,
      blockNumber: 42,
      contractAddress: plan.transactions[0].address,
      gasUsed: 100n,
      gasPrice: 2n,
    } as TransactionReceipt;
    const getBlock = vi.fn().mockResolvedValueOnce({ hash }).mockResolvedValueOnce({ hash: receiptHash });
    const readback = async () => {
      expect(getBlock).toHaveBeenCalledTimes(1);
      return receiptEvidence;
    };
    await expect(
      readCanonicalStewardReceipt(plan, execution, hash, tx, receipt, { getBlock }, readback),
    ).rejects.toThrow("requested transaction hash");
    expect(getBlock).not.toHaveBeenCalled();
    await expect(
      readCanonicalStewardReceipt(plan, execution, receiptHash, tx, receipt, { getBlock }, readback),
    ).rejects.toThrow("block changed during deployment readback");
    expect(getBlock.mock.calls).toEqual([[42], [42]]);
    getBlock.mockClear().mockResolvedValue({ hash });
    await expect(
      readCanonicalStewardReceipt(plan, execution, receiptHash, tx, receipt, { getBlock }, readback),
    ).resolves.toEqual(receiptEvidence);
  });

  it("recovers a published hash without evidence and never downgrades an adopted receipt", () => {
    const { execution } = fixture(),
      directory = mkdtempSync(path.join(os.tmpdir(), "steward-release-test-"));
    dirs.push(directory);
    const store = stewardExecutionStore(directory, plan, execution);
    store.claim();
    store.record(receiptHash);
    const resumed = stewardExecutionStore(directory, plan, execution);
    expect(resumed.read()?.state).toBe("submitted");
    expect(() => resumed.adopt(hash, receiptEvidence)).toThrow("hash mismatch");
    resumed.adopt(receiptHash, receiptEvidence);
    expect(store.record(receiptHash)).toMatchObject({ state: "verified", evidence: receiptEvidence });
    expect(resumed.adopt(receiptHash, { ...receiptEvidence, readback: { safe: null } }).evidence).toEqual(
      receiptEvidence,
    );
    expect(() => resumed.adopt(receiptHash, { ...receiptEvidence, receiptBlockHash: receiptHash })).toThrow(
      "different canonical block",
    );
    expect(() => stewardExecutionStore(directory, plan, { ...execution, gasLimit: "150" }).read()).toThrow(
      "different reviewed inputs",
    );
  });

  it("reads legacy inline states and preserves first verified evidence without rewriting the journal", () => {
    const { execution } = fixture(),
      directory = mkdtempSync(path.join(os.tmpdir(), "steward-release-test-"));
    dirs.push(directory);
    const file = path.join(directory, `create-42161-${address(2)}.journal.json`);
    const binding = { planHash: voucherDigest(plan), executionHash: voucherDigest(execution) };
    const store = stewardExecutionStore(directory, plan, execution);
    const legacyVerified = { ...binding, state: "verified", hash: receiptHash, evidence: receiptEvidence };
    for (const row of [
      { ...binding, state: "submitting" },
      { ...binding, state: "submitted", hash: receiptHash },
      legacyVerified,
    ]) {
      writeFileSync(file, JSON.stringify(row));
      expect(store.read()).toEqual(row);
    }
    const original = readFileSync(file, "utf8");
    expect(store.adopt(receiptHash, receiptEvidence)).toEqual(legacyVerified);
    expect(readFileSync(file, "utf8")).toBe(original);
    writeFileSync(file, JSON.stringify({ ...binding, state: "verified", hash: receiptHash }));
    expect(() => store.read()).toThrow("Invalid steward journal record");
    const backup = path.join(directory, "original.json");
    writeFileSync(backup, original);
    rmSync(file);
    symlinkSync(backup, file);
    expect(() => store.read()).toThrow("Invalid steward journal file");
  });

  it("keeps verification monotonic across independent broadcast and adoption processes", async () => {
    const { execution } = fixture(),
      directory = mkdtempSync(path.join(os.tmpdir(), "steward-release-test-"));
    dirs.push(directory);
    const store = stewardExecutionStore(directory, plan, execution);
    store.claim();
    const worker = `
      const { stewardExecutionStore } = await import(process.argv[1]);
      const { directory, plan, execution, receiptHash, evidence } = JSON.parse(process.argv[2]);
      const store = stewardExecutionStore(directory, plan, execution);
      if (evidence) store.adopt(receiptHash, evidence);
      else store.record(receiptHash);
    `;
    const args = { directory, plan, execution, receiptHash };
    const module = new URL("./steward-safe-execution.ts", import.meta.url).href;
    await Promise.all([
      runBun("bun", ["-e", worker, module, JSON.stringify(args)]),
      runBun("bun", ["-e", worker, module, JSON.stringify({ ...args, evidence: receiptEvidence })]),
    ]);
    expect(store.read()).toMatchObject({ state: "verified", hash: receiptHash, evidence: receiptEvidence });
    expect(store.record(receiptHash)).toMatchObject({ state: "verified", evidence: receiptEvidence });
  });
});
