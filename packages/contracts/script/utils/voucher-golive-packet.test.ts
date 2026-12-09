import { readFileSync } from "node:fs";
import path from "node:path";
import { getAddress, Interface, keccak256 } from "ethers";
import { describe, expect, it, vi } from "vitest";
import clc from "../../config/clc-garden-exchanges.json";
import packet from "../../config/voucher-golive-packet.json";
import committedEndpointRecord from "../../deployments/100-voucher-endpoint-implementations.json";
import {
  reviewedEndpointDeployments,
  submitEndpointCreate,
  verifyEndpointDeploymentRecord,
} from "./voucher-golive-endpoints";
import {
  buildVoucherGoLivePlan,
  inspectVoucherGoLiveManifest,
  VOUCHER_GOLIVE_PLAN,
  type VoucherGoLivePlan,
} from "./voucher-golive-packet";

const manager = new Interface([
  "function schedule(address target,bytes data,uint48 when) returns(bytes32,uint32)",
  "function execute(address target,bytes data) payable returns(uint32)",
]);
const endpoint = new Interface([
  "function pause()",
  "function unpause()",
  "function scheduleUpgrade(address)",
  "function upgradeTo(address)",
]);
const token = new Interface(["function mintTo(address,uint256)", "function approve(address,uint256) returns(bool)"]);
const boundary = (plan: VoucherGoLivePlan, id: string) => plan.boundaries.find((b) => b.id === id)!;
const calls = (plan: VoucherGoLivePlan, id: string) => {
  const b = boundary(plan, id);
  if (b.signer !== "safe") throw new Error("not a Safe boundary");
  return b.calls;
};
const decodeManaged = (data: string) => {
  const parsed = manager.parseTransaction({ data })!;
  const inner = endpoint.parseTransaction({ data: parsed.args[1] })!;
  return `${parsed.name} ${getAddress(parsed.args[0])}.${inner.name}(${inner.args.join(",")})`;
};

describe("voucher go-live endpoint execution", () => {
  const { from, deployments } = reviewedEndpointDeployments(buildVoucherGoLivePlan(packet, clc));
  const runtime = "0x1234";
  const transactions = deployments.map((deployment) => {
    const data = `0x60${deployment.nonce.toString(16)}`;
    return { ...deployment, from, data, creationCodeHash: keccak256(data), runtimeHash: keccak256(runtime) };
  });

  it.each(["nonce check", "gas estimate"])("skips submission when canceled during the %s", async (step) => {
    const controller = new AbortController();
    const cancellation = new Error("operator canceled");
    const tx = transactions[0];
    const submit = vi.fn();
    const pending = submitEndpointCreate(
      {
        send: async () => {
          if (step === "nonce check") controller.abort(cancellation);
          return tx.nonce;
        },
        getCode: async () => "0x",
        estimateGas: async () => {
          if (step === "gas estimate") controller.abort(cancellation);
          return 1n;
        },
      },
      tx,
      2n,
      controller.signal,
      submit,
    );
    await expect(pending).rejects.toBe(cancellation);
    expect(submit).not.toHaveBeenCalled();
  });

  it("reverifies all recorded CREATEs from canonical transactions and rejects changed evidence", async () => {
    const { releaseId, sourceCommit, planHash, manifestHash, deployer } = committedEndpointRecord;
    const release = { releaseId, sourceCommit, planHash, manifestHash, deployer };
    const record = {
      ...committedEndpointRecord,
      contracts: committedEndpointRecord.contracts.map((receipt, index) => ({
        ...receipt,
        contract: transactions[index].contract,
        creationCodeHash: transactions[index].creationCodeHash,
        runtimeHash: transactions[index].runtimeHash,
      })),
    };
    const evidence = record.contracts.map((receipt, index) => ({ receipt, tx: transactions[index] }));
    const byHash = (hash: string) => evidence.find(({ receipt }) => receipt.transactionHash === hash)!;
    const provider = {
      getTransactionReceipt: vi.fn(async (hash: string) => {
        const { receipt } = byHash(hash);
        return { ...receipt, status: 1, contractAddress: receipt.address, fee: BigInt(receipt.actualCostWei) };
      }),
      getTransaction: async (hash: string) => {
        const { tx, receipt } = byHash(hash);
        return { ...tx, chainId: 100n, to: null, value: 0n, blockHash: receipt.blockHash };
      },
      getBlock: async (block: number) => {
        const { receipt } = evidence.find(({ receipt }) => receipt.blockNumber === block)!;
        return { hash: receipt.blockHash, transactions: [receipt.transactionHash] };
      },
      getCode: async () => runtime,
    };
    const client = provider as unknown as Parameters<typeof verifyEndpointDeploymentRecord>[0];
    await expect(verifyEndpointDeploymentRecord(client, release, transactions, record)).resolves.toEqual(
      record.contracts,
    );
    expect(provider.getTransactionReceipt.mock.calls.flat()).toEqual(
      record.contracts.map((row) => row.transactionHash),
    );
    await expect(
      verifyEndpointDeploymentRecord(client, release, transactions, { ...record, planHash: "changed" }),
    ).rejects.toThrow("differ from the committed endpoint deployment record");
  });
});

describe("voucher go-live packet (PRD-1100)", () => {
  it("matches the committed transaction plan", () => {
    const committed = JSON.parse(readFileSync(path.join(__dirname, "../..", VOUCHER_GOLIVE_PLAN), "utf8"));
    expect(committed).toEqual(buildVoucherGoLivePlan(packet, clc));
  });

  it("binds the deploy command's CREATE predictions to the committed endpoint addresses", () => {
    const committed: VoucherGoLivePlan = JSON.parse(
      readFileSync(path.join(__dirname, "../..", VOUCHER_GOLIVE_PLAN), "utf8"),
    );
    const reviewed = reviewedEndpointDeployments(committed);
    expect(reviewed.deployments.map(({ nonce, address }) => [nonce, address])).toEqual([
      [37, "0xdCF7480809a0b98609343EB6dEa62A79e72e2525"],
      [38, "0x32B06BdD3084A5252FFb700f270795ad410d6a1f"],
      [39, "0xfdBe5e8FCb4a2B2F79BBdf4F5aa1F5334726B069"],
    ]);
    reviewed.deployments[1].address = reviewed.deployments[2].address;
    expect(() => reviewedEndpointDeployments(committed)).toThrow("Predicted address differs");
  });

  it("sends the six TAS pool deployments, then the escrow library and both implementations, from one nonce run", () => {
    const plan = buildVoucherGoLivePlan(packet, clc);
    const pool = boundary(plan, "tas-pool-deployments");
    const impls = boundary(plan, "endpoint-implementations");
    if (pool.signer !== "deployer" || !("transactions" in pool) || !("deployments" in impls))
      throw new Error("unexpected boundaries");
    expect(pool.transactions.map((tx) => tx.nonce)).toEqual([31, 32, 33, 34, 35, 36]);
    expect(impls.deployments.map((d) => [d.contract, d.nonce])).toEqual([
      ["VoucherEscrowLib", 37],
      ["GnosisVoucherEscrow", 38],
      ["GnosisVoucherAdapter", 39],
    ]);
    expect(impls.deployments[1].libraries.VoucherEscrowLib).toBe(impls.deployments[0].address);
    expect(plan.liveBroadcast).toBe(false);
  });

  it("mints and stocks the TAS reserve, and keeps the reward allowance as its own boundary", () => {
    const plan = buildVoucherGoLivePlan(packet, clc);
    const reserve = calls(plan, "tas-reserve-and-pool");
    expect(reserve.map((c) => c.label)).toEqual([
      "mint TSV to the TAS reserve",
      "register",
      "setLimitFor",
      "setPriceIndexValue",
      "seal",
      "approvePool",
      "deposit",
    ]);
    expect(token.decodeFunctionData("mintTo", reserve[0].data).map(String)).toEqual([
      packet.reserve.issuerSafe,
      "340000000",
    ]);
    const [allowance] = calls(plan, "tas-reward-allowance");
    expect(token.decodeFunctionData("approve", allowance.data).map(String)).toEqual([
      packet.endpointUpgrade.endpoints[1].proxy,
      "340000000",
    ]);
    expect(boundary(plan, "tas-reward-allowance").waitsOn).toEqual([
      "reservePolicy.ceiling",
      "reservePolicy.allowanceCeiling",
      "reservePolicy.reference",
      "reservePolicy.digest",
    ]);
  });

  it("schedules the delayed endpoint calls on the AccessManager, then pauses, upgrades and resumes in one transaction", () => {
    const plan = buildVoucherGoLivePlan(packet, clc);
    const impls = boundary(plan, "endpoint-implementations");
    if (!("deployments" in impls)) throw new Error("unexpected boundary");
    const [escrow, adapter] = packet.endpointUpgrade.endpoints.map((e) => getAddress(e.proxy));
    const [nextEscrow, nextAdapter] = [impls.deployments[1].address, impls.deployments[2].address];
    const delayed = [
      `${escrow}.scheduleUpgrade(${nextEscrow})`,
      `${escrow}.upgradeTo(${nextEscrow})`,
      `${adapter}.scheduleUpgrade(${nextAdapter})`,
      `${adapter}.upgradeTo(${nextAdapter})`,
    ];
    const resume = [`${escrow}.unpause()`, `${adapter}.unpause()`];
    expect(calls(plan, "endpoint-upgrade-schedule").map((c) => decodeManaged(c.data))).toEqual(
      [...delayed, ...resume].map((op) => `schedule ${op}`),
    );
    expect(calls(plan, "endpoint-upgrade-execute").map((c) => decodeManaged(c.data))).toEqual(
      [`${escrow}.pause()`, `${adapter}.pause()`, ...delayed, ...resume].map((op) => `execute ${op}`),
    );
    const execute = boundary(plan, "endpoint-upgrade-execute");
    expect("timing" in execute && execute.timing).toEqual({
      after: "endpoint-upgrade-schedule",
      notBeforeSeconds: 86_400,
      expiresAfterSeconds: 86_400 + 604_800,
    });
  });

  it("lists the reserve policy and approval evidence as pending, and never invents the reward ceiling", () => {
    const { pending } = inspectVoucherGoLiveManifest(packet, clc);
    expect(pending).toEqual([
      "clc.local.policyApproval.reference",
      "clc.local.policyApproval.digest",
      "clc.local.listings.techAndSun.approval.reference",
      "clc.local.listings.techAndSun.approval.digest",
      "clc.live.techAndSunTwoSignaturePolicy",
      "clc.live.currentAuthorityInventoryAndSourceReadback",
      "clc.live.explicitActivationAuthorization",
      "reservePolicy.ceiling",
      "reservePolicy.allowanceCeiling",
      "reservePolicy.reference",
      "reservePolicy.digest",
    ]);
  });

  it("holds the reward allowance under the policy ceiling and the reserve, and the mint under the issuance ceiling", () => {
    const filled = (policy: Partial<Record<keyof typeof packet.reservePolicy, string>>) => ({
      ...packet,
      reservePolicy: { ...packet.reservePolicy, ...policy },
    });
    expect(() => inspectVoucherGoLiveManifest(filled({ allowanceCeiling: "339999999" }), clc)).toThrow(
      "reward allowance ceiling",
    );
    expect(() => inspectVoucherGoLiveManifest(filled({ ceiling: "359999999" }), clc)).toThrow("issuance ceiling");
    expect(() => inspectVoucherGoLiveManifest(filled({ reference: "http://example.org/policy.json" }), clc)).toThrow(
      "reservePolicy.reference",
    );
    const ready = filled({
      ceiling: "360000000",
      allowanceCeiling: "340000000",
      reference: "https://example.org/fictional-policy.json",
      digest: `0x${"c".repeat(64)}`,
    });
    expect(inspectVoucherGoLiveManifest(ready, clc).pending.filter((p) => p.startsWith("reservePolicy"))).toEqual([]);
    expect(() =>
      inspectVoucherGoLiveManifest({ ...packet, reserve: { ...packet.reserve, rewardAllowance: "340000001" } }, clc),
    ).toThrow("reserve left after funding");
  });

  it("rejects a packet that skips an endpoint, reorders the nonce run or splits the deployer", () => {
    const upgrade = packet.endpointUpgrade;
    expect(() =>
      inspectVoucherGoLiveManifest(
        { ...packet, endpointUpgrade: { ...upgrade, endpoints: [upgrade.endpoints[0]] } },
        clc,
      ),
    ).toThrow("both");
    expect(() => inspectVoucherGoLiveManifest({ ...packet, endpointUpgrade: { ...upgrade, nonce: 36 } }, clc)).toThrow(
      "follow the six",
    );
    expect(() =>
      inspectVoucherGoLiveManifest(
        { ...packet, endpointUpgrade: { ...upgrade, deployer: "0x0000000000000000000000000000000000000042" } },
        clc,
      ),
    ).toThrow("One deployer");
    expect(() => inspectVoucherGoLiveManifest({ ...packet, extra: true }, clc)).toThrow("fields");
  });
});
