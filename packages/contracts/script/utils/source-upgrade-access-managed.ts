import {
  type BlockTag,
  concat,
  Contract,
  getAddress,
  Interface,
  JsonRpcProvider,
  keccak256,
  type TransactionReceipt,
  toQuantity,
  ZeroAddress,
  zeroPadValue,
} from "ethers";
import { assertIsolatedRpc, minedIsolatedReceipt, startIsolatedFork } from "./isolated-fork";
import {
  rebindSourceSafeCall,
  SOURCE_ACCESS_MANAGER,
  SOURCE_PROXY_UPGRADE,
  type SourceAccessManagedUpgrade,
  type SourceSafeCall,
  sourceAccessManagedWindow,
} from "./source-upgrade-access-manager";
import type { SourceSafePins, SourceSafeState } from "./source-upgrade-execution-types";
import { sourceUpgradeStateReaders } from "./source-upgrade-readback";
import {
  SOURCE_IMPLEMENTATION_SLOT,
  SOURCE_UPGRADE_TARGETS,
  type SourceUpgradeArtifacts,
  type SourceUpgradeManifest,
  type SourceUpgradePlan,
  validateSourceUpgradePlan,
} from "./source-upgrade-release";
import { materializeSourceUpgradeRuntimes, type SourceUpgradeCompilerJobs } from "./source-upgrade-runtime";
import {
  assertSourceSafeSuccess,
  SOURCE_SAFE_EXECUTION,
  sourceSafeExecutionEvents,
} from "./source-upgrade-safe-execution";
import {
  assertLiveSourceStatePreserved,
  readSourcePeerPins,
  snapshotSourceUpgradeState,
} from "./source-upgrade-simulation";
import { voucherDigest } from "./voucher-release";

/** The pilot's season goal: one promise of 120 buckets, three times the live build's 40-work cap. */
export const SOURCE_LINKED_WORK_REHEARSAL = 120;
/** The cap the reviewed source sets (`CommonLib.MAX_LINKED_WORKS_PER_COMMITMENT`). */
export const SOURCE_LINKED_WORK_CAP = 500n;
const SAFE = new Interface([
  "function approveHash(bytes32 hashToApprove)",
  "function nonce() view returns(uint256)",
  "function getTransactionHash(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce) view returns(bytes32)",
]);
const ETHER = 10n ** 18n;

export type AccessManagedRehearsalPath = "owner-impersonation" | "safe-signatures";

function check(condition: unknown, label: string): asserts condition {
  if (!condition) throw new Error(`Access-managed source upgrade ${label}`);
}
function same(actual: unknown, expected: unknown, label: string) {
  check(String(actual).toLowerCase() === String(expected).toLowerCase(), `${label} mismatch`);
}
export function accessManagedSection(plan: SourceUpgradePlan): SourceAccessManagedUpgrade {
  check(
    plan.kind === "ACCESS_MANAGED_SOURCE_UPGRADE" &&
      plan.accessManaged !== undefined &&
      plan.ownerCalls.length === 0 &&
      plan.endState === "unpaused-access-managed",
    "requires an access-managed plan",
  );
  return plan.accessManaged;
}

type Reader = Pick<JsonRpcProvider, "call" | "getCode" | "getStorage">;
async function read(
  provider: Reader,
  to: string,
  abi: Interface,
  method: string,
  args: unknown[],
  blockTag?: BlockTag,
) {
  return abi.decodeFunctionResult(
    method,
    await provider.call({ to, data: abi.encodeFunctionData(method, args), blockTag }),
  );
}

/**
 * The AccessManager facts both Safe boundaries rely on: `upgradeTo` maps to the pinned role, the Safe
 * holds that role with the pinned delay, the target is open, and schedules expire when the pin says.
 */
export async function assertSourceAccessManager(provider: Reader, m: SourceUpgradeManifest, blockTag?: BlockTag) {
  const manager = m.authority.accessManager;
  check(manager, "requires an AccessManager pin");
  check((await provider.getCode(manager.address, blockTag)) !== "0x", "AccessManager has no code");
  const selector = SOURCE_PROXY_UPGRADE.getFunction("upgradeTo")!.selector;
  const role = await read(
    provider,
    manager.address,
    SOURCE_ACCESS_MANAGER,
    "getTargetFunctionRole",
    [m.pooling.proxy, selector],
    blockTag,
  );
  same(role[0], manager.roleId, "upgradeTo role");
  const membership = await read(
    provider,
    manager.address,
    SOURCE_ACCESS_MANAGER,
    "hasRole",
    [manager.roleId, m.authority.address],
    blockTag,
  );
  check(membership[0] === true, "Safe does not hold the upgrade role");
  same(membership[1], manager.executionDelaySeconds, "Safe execution delay");
  const closed = await read(
    provider,
    manager.address,
    SOURCE_ACCESS_MANAGER,
    "isTargetClosed",
    [m.pooling.proxy],
    blockTag,
  );
  check(closed[0] === false, "Pooling target is closed");
  const expiration = await read(provider, manager.address, SOURCE_ACCESS_MANAGER, "expiration", [], blockTag);
  same(expiration[0], manager.scheduleExpirySeconds, "schedule expiration");
  const permission = await read(
    provider,
    manager.address,
    SOURCE_ACCESS_MANAGER,
    "canCall",
    [m.authority.address, m.pooling.proxy, selector],
    blockTag,
  );
  check(permission[0] === false, "Safe may upgrade without a delay");
  same(permission[1], manager.executionDelaySeconds, "Safe upgrade delay");
}

/** Live Pooling facts before any boundary: implementation, code, owner, unpaused, and the reused libraries. */
export async function assertAccessManagedPooling(
  provider: Reader,
  m: SourceUpgradeManifest,
  abi: Interface,
  blockTag?: BlockTag,
) {
  const manager = m.authority.accessManager;
  check(manager, "requires an AccessManager pin");
  same(
    getAddress(`0x${(await provider.getStorage(m.pooling.proxy, SOURCE_IMPLEMENTATION_SLOT, blockTag)).slice(-40)}`),
    getAddress(m.pooling.implementation),
    "Pooling implementation",
  );
  same(
    keccak256(await provider.getCode(m.pooling.implementation, blockTag)),
    m.pooling.implementationCodeHash,
    "Pooling implementation code",
  );
  same((await read(provider, m.pooling.proxy, abi, "owner", [], blockTag))[0], manager.address, "Pooling owner");
  check((await read(provider, m.pooling.proxy, abi, "paused", [], blockTag))[0] === false, "Pooling is paused");
  for (const [key, pin] of Object.entries(m.pooling.libraries ?? {}))
    same(keccak256(await provider.getCode(pin.address, blockTag)), pin.runtimeCodeHash, `${key} live runtime`);
  return {
    linkedWorkCap: BigInt(
      (await read(provider, m.pooling.proxy, abi, "MAX_LINKED_WORKS_PER_COMMITMENT", [], blockTag))[0],
    ),
  };
}

/**
 * Creates one DomainImpact promise of 120 works on the live Pooling proxy, as the creator of the
 * newest live DomainImpact promise in an open pool. The live build refuses it (cap 40); the upgraded
 * build must accept it. Linking works past 40 is proven by the 120-work Solidity fork rehearsal.
 */
async function findLiveCreator(provider: JsonRpcProvider, proxy: string, abi: Interface) {
  const next = Number((await read(provider, proxy, abi, "nextCommitmentId", []))[0]);
  for (let id = next - 1; id > 0 && id >= next - 200; id--) {
    const commitment = (await read(provider, proxy, abi, "getCommitment", [id]))[0];
    // CommitmentType.DomainImpact is 0; claim types and policies follow the reviewed 120-work rehearsal.
    if (Number(commitment.commitmentType) !== 0 || commitment.requirements.length === 0) continue;
    const pool = (await read(provider, proxy, abi, "getPool", [commitment.poolId]))[0];
    // PoolType.Garden is 0 and PoolState.Open is 3.
    if (Number(pool.poolType) !== 0 || Number(pool.state) !== 3) continue;
    return {
      commitmentId: id,
      creator: getAddress(commitment.creator),
      poolId: BigInt(commitment.poolId),
      actionUID: BigInt(commitment.requirements[0].actionUID),
    };
  }
  throw new Error("Access-managed source upgrade found no live DomainImpact creator in an open garden pool");
}
function linkedWorkPromise(source: Awaited<ReturnType<typeof findLiveCreator>>, key: string) {
  return {
    poolId: source.poolId,
    cycleId: 0,
    creationRequestKey: keccak256(Buffer.from(key)),
    commitmentSeriesId: 0,
    // Offer, DomainImpact, Individual, Open, LeadManaged: the reviewed 120-work rehearsal's shape.
    direction: 0,
    commitmentType: 0,
    claimType: 1,
    claimMode: 0,
    contributorPolicy: 1,
    onBehalfOf: ZeroAddress,
    domainTags: [],
    requirements: [{ actionUID: source.actionUID, requiredCount: SOURCE_LINKED_WORK_REHEARSAL }],
    unitLabel: "buckets",
    targetUnits: SOURCE_LINKED_WORK_REHEARSAL,
    requiresAssessment: false,
    dueDate: 0,
    metadataCID: "ipfs://linked-work-cap-rehearsal",
    needUID: `0x${"00".repeat(32)}`,
    counterCommitmentId: 0,
    confirmers: [],
    confirmationThreshold: 0,
    protocolFallbackEnabled: false,
    consideration: { rail: 0, source: ZeroAddress, token: ZeroAddress, amount: 0 },
    declaredUnitValue: 0,
    declaredValueBasis: "",
  };
}

async function impersonate(provider: JsonRpcProvider, account: string) {
  await provider.send("anvil_impersonateAccount", [account]);
  await provider.send("anvil_setBalance", [account, toQuantity(100n * ETHER)]);
}
async function send(provider: JsonRpcProvider, from: string, to: string | null, data: string, gas?: bigint) {
  const limit =
    gas ?? ((await provider.estimateGas({ from, ...(to ? { to } : {}), data, value: 0n })) * 130n + 99n) / 100n;
  const hash = await provider.send("eth_sendTransaction", [
    { from, ...(to ? { to } : {}), data, value: "0x0", gas: toQuantity(limit) },
  ]);
  return minedIsolatedReceipt(provider, hash);
}
async function mineAt(provider: JsonRpcProvider, timestamp: number) {
  await provider.send("evm_setNextBlockTimestamp", [toQuantity(timestamp)]);
  await provider.send("evm_mine", []);
}
/** The custom error a call reverts with, decoded by `abi`, or undefined when the call succeeds. */
async function refusal(provider: JsonRpcProvider, from: string, to: string, data: string, abi: Interface) {
  try {
    await provider.call({ from, to, data });
    return undefined;
  } catch (error) {
    const reason = error as { data?: unknown; info?: { error?: { data?: unknown } } };
    const revert = [reason.data, reason.info?.error?.data].find((value) => typeof value === "string" && value !== "0x");
    // Anything else, a transport error included, is not the refusal the rehearsal must prove.
    if (typeof revert !== "string") throw error;
    const parsed = abi.parseError(revert);
    if (!parsed) throw error;
    return parsed;
  }
}
const LINKED_WORK_LIMIT = new Interface(["error TooManyLinkedWorks(uint256 requested,uint256 max)"]);
function logs(receipt: TransactionReceipt) {
  return receipt.logs.map((log) => ({
    address: log.address,
    topics: [...log.topics],
    data: log.data,
  }));
}
function managerEvent(receipt: TransactionReceipt, manager: string, name: string) {
  const found = receipt.logs
    .filter((log) => log.address.toLowerCase() === manager.toLowerCase())
    .map((log) => SOURCE_ACCESS_MANAGER.parseLog(log))
    .filter((event) => event?.name === name);
  check(found.length === 1, `expects one ${name}`);
  return found[0]!;
}

/**
 * The Safe's side of a boundary: impersonated, or `execTransaction` with two owners' prevalidated
 * signatures. Approvals mine their own blocks, so they happen before a boundary's timestamp is set.
 */
function safeBoundaries(provider: JsonRpcProvider, safe: string, owners: string[], path: AccessManagedRehearsalPath) {
  const signers = owners.slice(0, 2).sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1));
  return {
    async approve(call: SourceSafeCall) {
      if (path === "owner-impersonation") return;
      const onChainHash = (
        await read(provider, safe, SAFE, "getTransactionHash", [
          call.to,
          0,
          call.data,
          0,
          0,
          0,
          0,
          ZeroAddress,
          ZeroAddress,
          call.safeNonce,
        ])
      )[0];
      same(onChainHash, call.safeTransactionHash, "SafeTx hash a signer sees");
      for (const owner of signers) {
        await impersonate(provider, owner);
        const approval = await send(
          provider,
          owner,
          safe,
          SAFE.encodeFunctionData("approveHash", [call.safeTransactionHash]),
          100_000n,
        );
        check(approval.status === 1, "fork hash approval failed");
      }
    },
    async send(call: SourceSafeCall) {
      if (path === "owner-impersonation") return send(provider, safe, call.to, call.data, 2_000_000n);
      const signatures = concat(
        signers.map((owner) => concat([zeroPadValue(owner, 32), zeroPadValue("0x00", 32), "0x01"])),
      );
      return send(
        provider,
        signers[0],
        safe,
        SOURCE_SAFE_EXECUTION.encodeFunctionData("execTransaction", [
          call.to,
          0,
          call.data,
          0,
          0,
          0,
          0,
          ZeroAddress,
          ZeroAddress,
          signatures,
        ]),
        2_000_000n,
      );
    },
  };
}

/**
 * The Safe that holds the upgrade role, as a live release checks it: the pinned Safe code, no guard
 * or module, and a threshold of at least two. Owner membership is operational and may rotate while
 * the schedule waits; the AccessManager role, checked separately, is what authorizes the upgrade.
 */
export function assertLiveSafeAuthority(state: SourceSafeState, pins?: SourceSafePins) {
  if (pins)
    for (const key of ["runtimeHash", "singleton", "singletonRuntimeHash"] as const)
      same(state[key], pins[key], `Safe ${key}`);
  check(state.threshold >= 2 && state.owners.length >= state.threshold, "Safe needs at least two signatures");
  same(state.guard, ZeroAddress, "Safe guard");
  same(state.moduleGuard, ZeroAddress, "Safe module guard");
  check(state.modules.length === 0, "Safe has modules");
}

/** Counter growth one Arbitrum block of ordinary Pooling traffic can explain; a shifted slot would not fit. */
const SOURCE_BLOCK_COUNTER_GROWTH = 32n;

/**
 * The boundary call a receipt executed: the one nonce in the range the Safe consumed in that block
 * whose SafeTx hash the Safe reports as a successful, unpaid execution. Other Safe executions that a
 * relayer or a bulk execute put in the same transaction are allowed; a failure of this hash is not.
 */
export function sourceExecutedSafeCall(
  safe: string,
  call: SourceSafeCall,
  fromNonce: number,
  toNonce: number,
  logs: Array<{ address: string; topics: string[]; data: string }>,
) {
  check(Number.isSafeInteger(fromNonce) && toNonce > fromNonce, "receipt block consumed no Safe nonce");
  const events = sourceSafeExecutionEvents(logs, safe);
  const named = (name: string, hash: string) =>
    events.filter((event) => event.name === name && String(event.args.txHash).toLowerCase() === hash);
  const matches: SourceSafeCall[] = [];
  for (let nonce = fromNonce; nonce < toNonce; nonce++) {
    const candidate = rebindSourceSafeCall(safe, call, nonce);
    const hash = candidate.safeTransactionHash.toLowerCase();
    check(named("ExecutionFailure", hash).length === 0, "receipt reports this boundary's Safe execution failed");
    const successes = named("ExecutionSuccess", hash);
    if (!successes.length) continue;
    check(successes.length === 1 && successes[0]!.args.payment === 0n, "boundary Safe success event");
    matches.push(candidate);
  }
  check(matches.length === 1, "receipt executes this boundary at no nonce the Safe consumed");
  return matches[0]!;
}

/**
 * Verifies a mined Safe boundary from its receipt alone, whoever relayed it: the exact SafeTx at the
 * nonce the Safe consumed, the AccessManager's event and stored schedule, and the state the boundary
 * must leave. An execute is compared with the block before it, the closest state the old build ran:
 * configuration and voucher peers exact, counters within one block's traffic. The live adopt mode and
 * the Safe-signature rehearsal both run this.
 */
export async function verifyAccessManagedBoundaryReceipt(input: {
  provider: JsonRpcProvider;
  manifest: SourceUpgradeManifest;
  section: SourceAccessManagedUpgrade;
  abi: Interface;
  boundary: "schedule" | "execute";
  transactionHash: string;
  installedRuntime: string;
  safePins?: SourceSafePins;
}) {
  const { provider, manifest: m, section, abi, boundary } = input;
  const readers = sourceUpgradeStateReaders({ provider, manifest: m, abis: { pooling: abi } });
  const receipt = await provider.getTransactionReceipt(input.transactionHash);
  check(receipt && receipt.status === 1, "boundary receipt is missing or reverted");
  same((await provider.getBlock(receipt.blockNumber))?.hash, receipt.blockHash, "canonical receipt block");
  const block = receipt.blockNumber;
  const before = await readers.getSafeState(block - 1);
  const after = await readers.getSafeState(block);
  const executed = sourceExecutedSafeCall(section.safe, section[boundary], before.nonce, after.nonce, logs(receipt));
  assertLiveSafeAuthority(after, input.safePins);
  await assertSourceAccessManager(provider, m, block);
  const events = receipt.logs
    .filter((log) => log.address.toLowerCase() === section.accessManager.toLowerCase())
    .map((log) => SOURCE_ACCESS_MANAGER.parseLog(log))
    .filter((event) => String(event?.args.operationId).toLowerCase() === section.operationId.toLowerCase());
  check(events.length === 1, "expects one AccessManager event for the operation");
  const event = events[0]!;
  const stored = Number(
    (
      await read(provider, section.accessManager, SOURCE_ACCESS_MANAGER, "getSchedule", [section.operationId], block)
    )[0],
  );
  if (boundary === "schedule") {
    check(event.name === "OperationScheduled", "schedule receipt has no OperationScheduled");
    same(event.args.caller, section.safe, "scheduling caller");
    same(event.args.target, section.proxy, "scheduled target");
    same(event.args.data, section.upgradeData, "scheduled data");
    const scheduledAt = Number(event.args.schedule);
    same(scheduledAt, (await provider.getBlock(block))!.timestamp + section.executionDelaySeconds, "schedule delay");
    same(stored, scheduledAt, "stored schedule");
    return {
      receipt,
      executed,
      result: { scheduledAt, ...sourceAccessManagedWindow(scheduledAt, section.scheduleExpirySeconds) },
    };
  }
  check(event.name === "OperationExecuted", "execute receipt has no OperationExecuted");
  same(stored, 0, "consumed schedule");
  const upgraded = receipt.logs
    .filter((log) => log.address.toLowerCase() === section.proxy.toLowerCase())
    .map((log) => SOURCE_PROXY_UPGRADE.parseLog(log))
    .filter((parsed) => parsed?.name === "Upgraded");
  check(upgraded.length === 1, "expects one Upgraded event");
  same(upgraded[0]!.args.implementation, section.implementation, "Upgraded implementation");
  same(keccak256(await provider.getCode(section.implementation, block)), input.installedRuntime, "installed runtime");
  const prior = await readers.getProxyState("pooling", block - 1);
  const state = await readers.getProxyState("pooling", block);
  same(prior.implementation, section.previousImplementation, "implementation before execute");
  same(state.implementation, section.implementation, "implementation after execute");
  check(prior.paused === false && state.paused === false, "Pooling paused around the execute");
  same(state.owner, section.accessManager, "Pooling owner");
  assertLiveSourceStatePreserved(state.preserved, prior.preserved, "pooling", SOURCE_BLOCK_COUNTER_GROWTH);
  same(
    voucherDigest(await readSourcePeerPins(provider, section.proxy, abi, block)),
    voucherDigest(await readSourcePeerPins(provider, section.proxy, abi, block - 1)),
    "voucher peer pins",
  );
  const cap = (await read(provider, section.proxy, abi, "MAX_LINKED_WORKS_PER_COMMITMENT", [], block))[0];
  same(cap, SOURCE_LINKED_WORK_CAP, "linked-work cap");
  return {
    receipt,
    executed,
    result: {
      implementation: section.implementation,
      runtimeHash: input.installedRuntime,
      linkedWorkCap: String(cap),
      preserved: state.preserved,
    },
  };
}

/**
 * Rehearses the whole Pooling-only upgrade on a process-owned Arbitrum fork: every planned CREATE as
 * the deployer, the Safe's schedule, the refused early and expired executes, the Safe's execute at
 * the earliest second the AccessManager allows, and the end state. Only the owned loopback mutates.
 */
export async function simulateAccessManagedSourceUpgrade(
  plan: SourceUpgradePlan,
  m: SourceUpgradeManifest,
  artifacts: SourceUpgradeArtifacts,
  upstream: string,
  jobs: SourceUpgradeCompilerJobs,
  path: AccessManagedRehearsalPath,
  safePins?: SourceSafePins,
) {
  validateSourceUpgradePlan(plan, m, artifacts, plan.sourceCommit);
  const section = accessManagedSection(plan);
  check(path === "owner-impersonation" || safePins, "Safe signature rehearsal requires the committed Safe pins");
  const runtimes = materializeSourceUpgradeRuntimes(plan, m, artifacts, jobs);
  const fork = await startIsolatedFork(upstream, 42161);
  assertIsolatedRpc(fork.rpc);
  const provider = new JsonRpcProvider(fork.rpc, undefined, {
    cacheTimeout: -1,
    batchStallTime: 0,
  });
  provider.pollingInterval = 10;
  const abi = new Interface(artifacts[SOURCE_UPGRADE_TARGETS.pooling].abi);
  const manager = section.accessManager;
  try {
    check((await provider.getCode(m.deployer!)) === "0x", "deployment sender must be an EOA without code");
    for (const tag of ["latest", "pending"])
      same(Number(await provider.send("eth_getTransactionCount", [m.deployer, tag])), m.nonce, `deployer ${tag} nonce`);
    const readers = sourceUpgradeStateReaders({ provider, manifest: m, abis: { pooling: abi } });
    const forkHead = (await provider.getBlock("latest"))!;
    const safe = await readers.getSafeState(forkHead.number);
    assertLiveSafeAuthority(safe, safePins);
    // The Safe may move between the manifest's observation and signing; the SafeTx rebinds to it.
    check(safe.nonce >= m.authority.nonce!, "Safe nonce went backwards");
    await assertSourceAccessManager(provider, m);
    const baseline = await assertAccessManagedPooling(provider, m, abi);
    // Negative control: the live build must refuse the same 120-work promise the upgrade must admit.
    const source = await findLiveCreator(provider, m.pooling.proxy, abi);
    const creation = abi.encodeFunctionData("createCommitment", [
      linkedWorkPromise(source, `${plan.releaseId}:linked-work-cap`),
    ]);
    const refusedBefore = await refusal(provider, source.creator, m.pooling.proxy, creation, LINKED_WORK_LIMIT);
    check(refusedBefore?.name === "TooManyLinkedWorks", "live build did not refuse a 120-work promise for its size");
    same(refusedBefore.args[0], SOURCE_LINKED_WORK_REHEARSAL, "refused requirement");
    same(refusedBefore.args[1], baseline.linkedWorkCap, "live linked-work cap");
    same(
      (await read(provider, manager, SOURCE_ACCESS_MANAGER, "getSchedule", [section.operationId]))[0],
      0,
      "existing schedule",
    );

    await impersonate(provider, m.deployer!);
    const deployments = [];
    for (const [index, tx] of plan.deployments.entries()) {
      same(await provider.getCode(tx.address), "0x", "unused CREATE address");
      const receipt = await send(provider, tx.from, null, tx.data);
      check(receipt.status === 1, "CREATE reverted");
      same(receipt.contractAddress, tx.address, "CREATE address");
      const runtime = runtimes.deployments[index];
      same(keccak256(await provider.getCode(tx.address)), runtime.runtimeHash, `${tx.key} exact runtime`);
      deployments.push({
        key: tx.key,
        kind: tx.kind,
        address: tx.address,
        nonce: tx.nonce,
        transactionHash: receipt.hash,
        gasUsed: String(receipt.gasUsed),
        runtimeHash: runtime.runtimeHash,
        compilerJobHash: runtime.compilerJobHash,
      });
    }
    const candidate = new Contract(section.implementation, abi, provider);
    same(await candidate.proxiableUUID(), SOURCE_IMPLEMENTATION_SLOT, "UUPS slot");
    same(await candidate.MAX_LINKED_WORKS_PER_COMMITMENT(), SOURCE_LINKED_WORK_CAP, "new build linked-work cap");

    const asSafe = safeBoundaries(provider, m.authority.address, safe.owners, path);
    if (path === "owner-impersonation") await impersonate(provider, m.authority.address);
    const schedule = rebindSourceSafeCall(m.authority.address, section.schedule, safe.nonce);
    await asSafe.approve(schedule);
    const scheduled = await asSafe.send(schedule);
    check(scheduled.status === 1, "schedule reverted");
    if (path === "safe-signatures")
      assertSourceSafeSuccess(logs(scheduled), m.authority.address, schedule.safeTransactionHash);
    const event = managerEvent(scheduled, manager, "OperationScheduled");
    same(event.args.operationId, section.operationId, "scheduled operation");
    same(event.args.caller, m.authority.address, "scheduling caller");
    same(event.args.target, section.proxy, "scheduled target");
    same(event.args.data, section.upgradeData, "scheduled data");
    const scheduledBlock = (await provider.getBlock(scheduled.blockNumber))!;
    const scheduledAt = Number(event.args.schedule);
    same(scheduledAt, scheduledBlock.timestamp + section.executionDelaySeconds, "schedule time");
    same(
      (await read(provider, manager, SOURCE_ACCESS_MANAGER, "getSchedule", [section.operationId]))[0],
      scheduledAt,
      "stored schedule",
    );
    const window = sourceAccessManagedWindow(scheduledAt, section.scheduleExpirySeconds);
    // The live adopt mode's verification, run on this fork's own Safe receipts.
    const installedRuntime = runtimes.deployments.find(
      (row) => row.key === SOURCE_UPGRADE_TARGETS.pooling,
    )!.runtimeHash;
    const adopt = async (boundary: "schedule" | "execute", transactionHash: string) =>
      (
        await verifyAccessManagedBoundaryReceipt({
          provider,
          manifest: m,
          section,
          abi,
          boundary,
          transactionHash,
          installedRuntime,
          safePins,
        })
      ).result;
    const adoption: Record<string, unknown> = {};
    if (path === "safe-signatures") adoption.schedule = await adopt("schedule", scheduled.hash);

    const execute = rebindSourceSafeCall(
      m.authority.address,
      section.execute,
      path === "safe-signatures" ? safe.nonce + 1 : section.execute.safeNonce,
    );
    await asSafe.approve(execute);
    const directExecute = SOURCE_ACCESS_MANAGER.encodeFunctionData("execute", [section.proxy, section.upgradeData]);
    const refused = async (name: string, label: string) =>
      check(
        (await refusal(provider, m.authority.address, manager, directExecute, SOURCE_ACCESS_MANAGER))?.name === name,
        label,
      );
    await refused("AccessManagerNotReady", "execute did not wait for the delay");
    let earlySafeAttempt: string | undefined;
    if (path === "safe-signatures") {
      // A Safe call with no gas refund and safeTxGas 0 reverts whole, so the nonce stays for the real execute.
      const early = await asSafe.send(execute);
      check(early.status === 0, "early Safe execute did not revert");
      same(
        (await read(provider, m.authority.address, SAFE, "nonce", []))[0],
        execute.safeNonce,
        "Safe nonce after early execute",
      );
      earlySafeAttempt = early.hash;
    }
    await mineAt(provider, window.earliestExecuteAt - 1);
    await refused("AccessManagerNotReady", "execute ran one second early");
    const beforeExpiry = await provider.send("evm_snapshot", []);
    await mineAt(provider, window.latestExecuteAt);
    check(
      (await refusal(provider, m.authority.address, manager, directExecute, SOURCE_ACCESS_MANAGER)) === undefined,
      "execute refused on its last valid second",
    );
    await mineAt(provider, window.latestExecuteAt + 1);
    await refused("AccessManagerExpired", "execute ran after the schedule expired");
    check(await provider.send("evm_revert", [beforeExpiry]), "fork snapshot revert failed");

    const preserved = await snapshotSourceUpgradeState(provider, section.proxy, abi, "pooling");
    const peers = await readSourcePeerPins(provider, section.proxy, abi);
    await provider.send("evm_setNextBlockTimestamp", [toQuantity(window.earliestExecuteAt)]);
    const executed = await asSafe.send(execute);
    check(executed.status === 1, "execute reverted");
    if (path === "safe-signatures")
      assertSourceSafeSuccess(logs(executed), m.authority.address, execute.safeTransactionHash);
    same(
      managerEvent(executed, manager, "OperationExecuted").args.operationId,
      section.operationId,
      "executed operation",
    );
    const upgraded = executed.logs
      .filter((log) => log.address.toLowerCase() === section.proxy.toLowerCase())
      .map((log) => SOURCE_PROXY_UPGRADE.parseLog(log))
      .filter((parsed) => parsed?.name === "Upgraded");
    check(upgraded.length === 1, "expects one Upgraded event");
    same(upgraded[0]!.args.implementation, section.implementation, "Upgraded implementation");
    same((await provider.getBlock(executed.blockNumber))!.timestamp, window.earliestExecuteAt, "execute time");

    same(
      getAddress(`0x${(await provider.getStorage(section.proxy, SOURCE_IMPLEMENTATION_SLOT)).slice(-40)}`),
      section.implementation,
      "final implementation",
    );
    const core = new Contract(section.proxy, abi, provider);
    check((await core.paused()) === false, "Pooling ended paused");
    same(await core.owner(), manager, "final owner");
    const after = await snapshotSourceUpgradeState(provider, section.proxy, abi, "pooling");
    same(voucherDigest(after), voucherDigest(preserved), "preserved Pooling state");
    same(
      voucherDigest(await readSourcePeerPins(provider, section.proxy, abi)),
      voucherDigest(peers),
      "voucher peer pins",
    );
    same(await core.MAX_LINKED_WORKS_PER_COMMITMENT(), SOURCE_LINKED_WORK_CAP, "upgraded linked-work cap");
    same(
      (await read(provider, manager, SOURCE_ACCESS_MANAGER, "getSchedule", [section.operationId]))[0],
      0,
      "consumed schedule",
    );
    await assertSourceAccessManager(provider, m);
    if (path === "safe-signatures")
      same(
        (await read(provider, m.authority.address, SAFE, "nonce", []))[0],
        safe.nonce + 2,
        "Safe nonce after both boundaries",
      );
    if (path === "safe-signatures") adoption.execute = await adopt("execute", executed.hash);

    // Last, so the preserved-state comparison above sees no rehearsal write.
    await impersonate(provider, source.creator);
    const created = await send(provider, source.creator, section.proxy, creation);
    check(created.status === 1, "120-work promise creation reverted after the upgrade");
    const commitmentId = Number(BigInt(preserved.nextCommitmentId));
    const requirement = (await read(provider, section.proxy, abi, "getRequirement", [commitmentId, 0]))[0];
    same(requirement.requiredCount, SOURCE_LINKED_WORK_REHEARSAL, "120-work requirement");

    return {
      schemaVersion: 1,
      kind: "ACCESS_MANAGED_SOURCE_UPGRADE_REHEARSAL",
      path,
      planHash: voucherDigest(plan),
      sourceCommit: plan.sourceCommit,
      manifestHash: voucherDigest(m),
      runtimeBindingHash: runtimes.bindingHash,
      forkBlock: fork.forkBlock,
      forkBlockHash: fork.forkBlockHash,
      deployments,
      reusedLibraries: plan.reusedLibraries ?? [],
      safe: { address: m.authority.address, planNonce: m.authority.nonce, forkNonce: safe.nonce },
      schedule: {
        ...schedule,
        transactionHash: scheduled.hash,
        gasUsed: String(scheduled.gasUsed),
        scheduledAt,
        ...window,
      },
      execute: {
        ...execute,
        earlySafeAttempt,
        transactionHash: executed.hash,
        gasUsed: String(executed.gasUsed),
        executedAt: window.earliestExecuteAt,
      },
      upgrade: {
        proxy: section.proxy,
        previousImplementation: section.previousImplementation,
        implementation: section.implementation,
        operationId: section.operationId,
        paused: false,
        linkedWorkCapBefore: String(baseline.linkedWorkCap),
        linkedWorkCapAfter: String(SOURCE_LINKED_WORK_CAP),
        preserved: after,
      },
      ...(path === "safe-signatures" ? { adoption } : {}),
      linkedWorkRehearsal: {
        creator: source.creator,
        poolId: String(source.poolId),
        actionUID: String(source.actionUID),
        commitmentId,
        requiredCount: SOURCE_LINKED_WORK_REHEARSAL,
        refusedBeforeUpgrade: `TooManyLinkedWorks(${refusedBefore.args[0]}, ${refusedBefore.args[1]})`,
        transactionHash: created.hash,
      },
      liveBroadcast: false,
      activationIncluded: false,
      proofClass:
        path === "safe-signatures"
          ? "owned fork; exact SafeTx hashes; two original-owner approveHash calls and prevalidated signatures on fork only; no real owner signature or live broadcast"
          : "owned fork; deployer and Safe impersonation; no Safe signatures or live broadcast",
    };
  } finally {
    provider.destroy();
    await fork.stop();
  }
}
