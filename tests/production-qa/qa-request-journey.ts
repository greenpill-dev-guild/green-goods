import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  createPublicClient,
  getAddress,
  http,
  parseAbi,
  parseEventLogs,
  type Abi,
  type Address,
  type Hex,
} from "viem";
import { arbitrum } from "viem/chains";
import poolAbi from "../../packages/contracts/abis/ICommitmentPoolingModule.json";
import deployment from "../../packages/contracts/deployments/42161-latest.json";
import { canonicalReceipt } from "./qa-receipt";
import { blocked, expect, identityAddress, profile, type QaCase } from "./qa-test";

export const pooling = getAddress(deployment.commitmentPoolingModule);
export const root = getAddress(deployment.rootGarden.address);
export const eas = getAddress(deployment.eas.address);
export const schemas = deployment.schemas;
export const abi = poolAbi as Abi;
export const attestationAbi = parseAbi([
  "function attest((bytes32 schema,(address recipient,uint64 expirationTime,bool revocable,bytes32 refUID,bytes data,uint256 value) data) request) payable returns (bytes32)",
  "event Attested(address indexed recipient,address indexed attester,bytes32 uid,bytes32 indexed schemaUID)",
]);
const roles = parseAbi([
  "function isOperator(address) view returns (bool)",
  "function isOwner(address) view returns (bool)",
]);
const rpc = createPublicClient({ chain: arbitrum, transport: http() });
export function actors() {
  if (profile.chainId !== arbitrum.id || !profile.gardenAddress)
    blocked("Needs the designated Arbitrum delivery garden.");
  const a = identityAddress("steward"),
    b = identityAddress("gardener");
  if (!a || !b || getAddress(a) === getAddress(b))
    blocked("Needs distinct Tester A and Tester B wallets.");
  const garden = getAddress(profile.gardenAddress);
  expect(garden).not.toBe(root);
  return { a: getAddress(a), b: getAddress(b), garden };
}
export async function steward(garden: Address, wallet: Address) {
  const opts = { address: garden, abi: roles, args: [wallet] } as const;
  const [owner, operator] = await Promise.all([
    rpc.readContract({ ...opts, functionName: "isOwner" }),
    rpc.readContract({ ...opts, functionName: "isOperator" }),
  ]);
  return owner || operator;
}
interface Requirement {
  actionUID: bigint;
  requiredCount: number;
  approvedCount: number;
}
interface Reads {
  protocolPoolId: bigint;
  getPool: { garden: Address; state: number };
  getCycle: { poolId: bigint; state: number };
  getCommitment: {
    poolId: bigint;
    cycleId: bigint;
    creator: Address;
    state: number;
    direction: number;
    commitmentType: number;
    claimType: number;
    claimMode: number;
    targetUnits: bigint;
    consideration: { rail: number; amount: bigint };
    requirements: Requirement[];
    confirmationThreshold: number;
    providerGarden: Address;
    counterparty: Address;
    counterpartyKind: number;
    leadProvider: Address;
  };
  getPendingClaim: {
    active: boolean;
    kind: number;
    gardenContext: Address;
    claimant: Address;
    requestedBy: Address;
  };
  getConfirmers: Address[];
  getLinkedWorkUIDs: Hex[];
  getContributor: { active: boolean; approvedWorkCredits: number };
  isContributor: boolean;
  isApprovalCounted: boolean;
  workCommitmentOf: bigint;
}
export function read<M extends keyof Reads>(
  functionName: M,
  ...args: unknown[]
): Promise<Reads[M]> {
  return rpc.readContract({ address: pooling, abi, functionName, args }) as Promise<Reads[M]>;
}

// Only confirmed transactions from this environment, signer, case and job may supply a handoff.
// A concurrent job or last week's fulfilled Request cannot stand in for this run's work.
export function hashes(id: string, garden: Address, signer: Address): Hex[] {
  const job = process.env.GREEN_GOODS_QA_JOB,
    ledger = process.env.GREEN_GOODS_QA_LEDGER;
  if (!job || !ledger) return blocked("Needs Scout's current job and guarded broadcast ledger.");
  const dir = join(ledger, id, [arbitrum.id, garden, signer].join("-").toLowerCase());
  if (!existsSync(dir)) return [];
  const result: Hex[] = [];
  for (const file of readdirSync(dir)
    .filter((f) => /^claim-\d+\.json$/.test(f))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
    const claim = JSON.parse(readFileSync(join(dir, file), "utf8"));
    if (claim.jobId !== job) continue;
    if (!claim.reconciled) blocked(id + " has an unresolved transaction in this job.");
    if (claim.reconciled.nothingSent === true) continue;
    const hash = claim.reconciled.hash;
    expect(hash).toMatch(/^0x[0-9a-fA-F]{64}$/);
    result.push(hash);
  }
  return result;
}
export async function event(hash: Hex, contract: Address, signer: Address, eventName: string) {
  const receipt = await canonicalReceipt(arbitrum, hash);
  expect(getAddress(receipt.from)).toBe(signer);
  expect(getAddress(receipt.to!)).toBe(contract);
  const logs = parseEventLogs({
    abi: contract === eas ? attestationAbi : abi,
    eventName,
    logs: receipt.logs.filter((l) => getAddress(l.address) === contract),
    strict: true,
  });
  expect(logs, eventName + " in this case's transaction").toHaveLength(1);
  return logs[0].args as Record<string, unknown>;
}
export async function request() {
  const { a } = actors();
  const created = requestCreationHashes(a);
  if (!created.length)
    return blocked("Needs this job's confirmed ADM-139 or ADM-217 institutional Request.");
  expect(created).toHaveLength(1);
  const { commitmentId } = await event(created[0], pooling, a, "CommitmentCreated");
  expect(typeof commitmentId).toBe("bigint");
  const id = commitmentId as bigint;
  const row = await read("getCommitment", id);
  expect(row).toMatchObject({
    poolId: await read("protocolPoolId"),
    creator: a,
    direction: 1,
    commitmentType: 0,
    claimType: 0,
    claimMode: 1,
    targetUnits: 1n,
    confirmationThreshold: 1,
  });
  expect(row.requirements).toHaveLength(1);
  expect(row.requirements[0].requiredCount).toBe(1);
  const cycle = await read("getCycle", row.cycleId);
  expect(cycle.poolId).toBe(row.poolId);
  if (cycle.state !== 2) blocked("The current job's protocol cycle must still be open.");
  return { id, row, requirement: row.requirements[0] };
}
export function requestCreationHashes(signer: Address) {
  return [...hashes("ADM-139", root, signer), ...hashes("ADM-217", root, signer)];
}
export function provider(row: Awaited<ReturnType<typeof request>>["row"]) {
  const { garden, b } = actors();
  expect(row).toMatchObject({
    providerGarden: garden,
    counterparty: garden,
    counterpartyKind: 0,
    leadProvider: b,
  });
}
export async function landed(qa: QaCase, count: number) {
  await expect.poll(() => qa.broadcasts.length, { timeout: 150_000 }).toBe(count);
  await qa.confirmBroadcasts();
  return qa.broadcasts[count - 1] as Hex;
}
export async function submittedWork() {
  const { b, garden } = actors();
  const sent = hashes("PWA-048", garden, b);
  if (!sent.length) return blocked("Needs Tester B's submitted Work from PWA-048 in this job.");
  const work = await event(sent[0], eas, b, "Attested");
  expect(work).toMatchObject({ recipient: garden, attester: b, schemaUID: schemas.workSchemaUID });
  return work.uid as Hex;
}
