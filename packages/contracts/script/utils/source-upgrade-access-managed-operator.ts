import fs from "node:fs";
import path from "node:path";
import { getAddress, Interface, type JsonRpcProvider, keccak256, ZeroAddress } from "ethers";
import { writeReleaseJsonAtomic } from "./release-artifacts";
import { releaseJsonPath } from "./release-inputs";
import {
  accessManagedSection,
  assertAccessManagedPooling,
  assertSourceAccessManager,
  SOURCE_LINKED_WORK_CAP,
} from "./source-upgrade-access-managed";
import {
  rebindSourceSafeCall,
  SOURCE_ACCESS_MANAGER,
  SOURCE_PROXY_UPGRADE,
  type SourceSafeCall,
  sourceAccessManagedBoundaryDue,
  sourceAccessManagedWindow,
} from "./source-upgrade-access-manager";
import { safeTransactionBuilderFile } from "./source-upgrade-batch";
import { createSourceExecutionStore, sourceExecutionFiles } from "./source-upgrade-execution-store";
import type { SourceExecutionContext } from "./source-upgrade-execution-types";
import { createSourceUpgradeReadback } from "./source-upgrade-readback";
import { SOURCE_IMPLEMENTATION_SLOT, SOURCE_UPGRADE_TARGETS, type SourceUpgradePlan } from "./source-upgrade-release";
import { assertSourceSafeAuthority, assertSourceSafeSuccess } from "./source-upgrade-safe-execution";
import {
  assertLiveSourceStatePreserved,
  readSourcePeerPins,
  snapshotSourceUpgradeState,
} from "./source-upgrade-simulation";
import { voucherDigest } from "./voucher-release";

type Boundary = "schedule" | "execute";
const SAFE_HASH = new Interface([
  "function getTransactionHash(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,uint256) view returns(bytes32)",
]);
function check(condition: unknown, label: string): asserts condition {
  if (!condition) throw new Error(`Access-managed Safe boundary ${label}`);
}
function same(actual: unknown, expected: unknown, label: string) {
  check(String(actual).toLowerCase() === String(expected).toLowerCase(), `${label} mismatch`);
}

const BUILDER_TEXT: Record<Boundary, { name: string; description: string }> = {
  schedule: {
    name: "Green Goods Pooling upgrade 1 of 2: schedule",
    description:
      "One zero-value CALL to the AccessManager: schedule(Pooling, upgradeTo(new implementation), 0). Compare the SafeTx hash and nonce before signing. Executable 24 hours after it lands; nothing pauses.",
  },
  execute: {
    name: "Green Goods Pooling upgrade 2 of 2: execute",
    description:
      "One zero-value CALL to the AccessManager: execute(Pooling, upgradeTo(new implementation)). Valid from 24 hours after the schedule until it expires 7 days later. Compare the SafeTx hash and nonce before signing.",
  },
};
function builder(safe: string, boundary: Boundary, call: SourceSafeCall, ready: boolean) {
  const text = BUILDER_TEXT[boundary];
  return safeTransactionBuilderFile(
    safe,
    ready
      ? text
      : {
          name: `DRAFT - ${text.name}`,
          description: "DRAFT: addresses are predictions. Do not sign before every CREATE receipt is verified.",
        },
    [call],
  );
}

/** Both Safe boundaries at the plan's nonces, for review before any CREATE lands; never for signing. */
export function accessManagedBuilderFiles(plan: SourceUpgradePlan, ready: boolean) {
  const section = accessManagedSection(plan);
  return {
    schemaVersion: 1,
    kind: "ACCESS_MANAGED_SOURCE_SAFE_BOUNDARIES",
    planHash: voucherDigest(plan),
    ready,
    timing: {
      executionDelaySeconds: section.executionDelaySeconds,
      scheduleExpirySeconds: section.scheduleExpirySeconds,
      note: "The execute nonce assumes the Safe signs nothing in between; export-safe-batch rebinds both to the live nonce.",
    },
    schedule: {
      call: section.schedule,
      builder: builder(section.safe, "schedule", section.schedule, ready),
    },
    execute: {
      call: section.execute,
      builder: builder(section.safe, "execute", section.execute, ready),
    },
  };
}

/** Counter growth one Arbitrum block of ordinary Pooling traffic can explain; a shifted slot would not fit. */
const SOURCE_BLOCK_COUNTER_GROWTH = 32n;

/**
 * The boundary call a receipt executed: the one nonce in the range the Safe consumed in that block
 * whose SafeTx hash is in the Safe's own success event.
 */
export function sourceExecutedSafeCall(
  safe: string,
  call: SourceSafeCall,
  fromNonce: number,
  toNonce: number,
  logs: Array<{ address: string; topics: string[]; data: string }>,
) {
  check(Number.isSafeInteger(fromNonce) && toNonce > fromNonce, "receipt block consumed no Safe nonce");
  const own = logs.filter((log) => log.address.toLowerCase() === safe.toLowerCase());
  const named = (hash: string) =>
    own.some(
      (log) =>
        log.topics.some((topic) => topic.toLowerCase() === hash) || log.data.toLowerCase().includes(hash.slice(2)),
    );
  const matches: SourceSafeCall[] = [];
  for (let nonce = fromNonce; nonce < toNonce; nonce++) {
    const candidate = rebindSourceSafeCall(safe, call, nonce);
    if (named(candidate.safeTransactionHash.toLowerCase())) matches.push(candidate);
  }
  check(matches.length === 1, "receipt executes this boundary at no nonce the Safe consumed");
  assertSourceSafeSuccess(logs, safe, matches[0]!.safeTransactionHash);
  return matches[0]!;
}

type Input = {
  options: Record<string, string | boolean | undefined>;
  context: SourceExecutionContext;
  directory: string;
  provider: JsonRpcProvider;
  abi: Interface | undefined;
  revision: string;
  regenerateBindings: Parameters<typeof createSourceUpgradeReadback>[0]["regenerateBindings"];
};

/**
 * export-safe-batch: once every CREATE is verified, reads the chain and exports the one Safe boundary
 * that is due (schedule, or execute inside its window) at the live Safe nonce. adopt-safe-batch: checks
 * a mined receipt of an exported boundary, whoever relayed it, and the state it must leave.
 * Neither signs nor sends.
 */
export async function runAccessManagedSafeOperator(input: Input) {
  const { context: c, directory, provider, options: o } = input;
  const section = accessManagedSection(c.plan);
  const m = c.manifest;
  const abi = input.abi;
  check(abi, "requires the Pooling ABI");
  const required = (key: string) => {
    check(typeof o[key] === "string" && o[key], `requires --${key}`);
    return o[key] as string;
  };
  const read = (file: string) => JSON.parse(fs.readFileSync(releaseJsonPath(directory, file), "utf8"));
  for (const file of [sourceExecutionFiles(c.plan).lock, sourceExecutionFiles(c.plan).recoveryLock])
    check(!fs.existsSync(path.join(directory, file)), "resolve the existing CREATE execution lock first");
  const creates = createSourceExecutionStore({ directory, context: c }).readJournal();
  check(
    creates.completed.length === c.plan.deployments.length && !creates.pending,
    "needs every CREATE checkpoint before a Safe boundary",
  );
  const port = createSourceUpgradeReadback({
    ...input,
    abis: { pooling: abi },
    journal: () => creates,
  });
  await port.revalidateBindings();
  const head = await provider.getBlock("latest");
  check(head?.hash, "needs a canonical head");
  const at = head.number;
  // Each CREATE was verified when it landed. Its code must still be exactly that runtime; the CREATE
  // prefix check is not reused here because it expects the old implementation, which execute replaces.
  for (const [index, evidence] of creates.completed.entries()) {
    const deployment = c.plan.deployments[index];
    check(evidence.step === index + 1, "CREATE checkpoint order");
    same(evidence.runtimeHash, c.runtime.deployments[index].runtimeHash, `${deployment.key} checkpoint runtime`);
    same(
      keccak256(await provider.getCode(deployment.address, at)),
      evidence.runtimeHash,
      `${deployment.key} live runtime`,
    );
  }
  const safe = await port.getSafeState(at);
  assertSourceSafeAuthority(safe, m.authority, c.envelope.safePins);
  await assertSourceAccessManager(provider, m, at);
  const scheduledAt = Number(
    SOURCE_ACCESS_MANAGER.decodeFunctionResult(
      "getSchedule",
      await provider.call({
        to: section.accessManager,
        data: SOURCE_ACCESS_MANAGER.encodeFunctionData("getSchedule", [section.operationId]),
        blockTag: at,
      }),
    )[0],
  );
  const implementation = getAddress(
    `0x${(await provider.getStorage(section.proxy, SOURCE_IMPLEMENTATION_SLOT, at)).slice(-40)}`,
  );

  if (o.mode === "export-safe-batch") {
    const rehearsal = read(required("batch-rehearsal"));
    for (const [actual, expected, label] of [
      [rehearsal.kind, "ACCESS_MANAGED_SOURCE_UPGRADE_REHEARSAL", "rehearsal kind"],
      [rehearsal.path, "safe-signatures", "rehearsal path"],
      [rehearsal.planHash, voucherDigest(c.plan), "rehearsal plan"],
      [rehearsal.runtimeBindingHash, c.runtime.bindingHash, "rehearsal runtime"],
      [rehearsal.liveBroadcast, false, "rehearsal broadcast"],
    ])
      same(actual, expected, String(label));
    if (implementation === section.implementation)
      return { state: "already-executed", implementation, liveBroadcast: false };
    same(implementation, section.previousImplementation, "live implementation");
    await assertAccessManagedPooling(provider, m, abi, at);
    const due = sourceAccessManagedBoundaryDue(scheduledAt, head.timestamp, section.scheduleExpirySeconds);
    if (due.boundary === "wait")
      return { state: "scheduled-waiting", ...due.window, now: head.timestamp, liveBroadcast: false };
    const boundary: Boundary = due.boundary;
    const window = due.boundary === "execute" ? due.window : undefined;
    const call = rebindSourceSafeCall(section.safe, section[boundary], safe.nonce);
    const onChain = SAFE_HASH.decodeFunctionResult(
      "getTransactionHash",
      await provider.call({
        to: section.safe,
        data: SAFE_HASH.encodeFunctionData("getTransactionHash", [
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
        ]),
        blockTag: at,
      }),
    )[0];
    same(onChain, call.safeTransactionHash, "canonical SafeTx hash");
    const record = {
      schemaVersion: 1,
      kind: "ACCESS_MANAGED_SOURCE_SAFE_BOUNDARY",
      boundary,
      toolingRevision: input.revision,
      planHash: voucherDigest(c.plan),
      envelopeHash: voucherDigest(c.envelope),
      createPrefixHash: voucherDigest(creates.completed),
      rehearsalHash: voucherDigest(rehearsal),
      observation: { blockNumber: at, blockHash: head.hash, timestamp: head.timestamp },
      safe: section.safe,
      operationId: section.operationId,
      ...(window ? { window } : {}),
      call,
      builder: builder(section.safe, boundary, call, true),
      liveBroadcast: false,
    };
    await port.revalidateBindings();
    same((await provider.getBlock(at))?.hash, head.hash, "export block changed");
    const base = path.join(directory, `${c.plan.releaseId}.safe-${boundary}`);
    if (typeof o.output === "string")
      same(releaseJsonPath(directory, o.output), `${base}.json`, "owned Safe boundary output path");
    const inputs = ["plan", "rehearsal", "envelope", "batch-rehearsal"]
      .filter((key) => typeof o[key] === "string")
      .map((key) => releaseJsonPath(directory, o[key] as string));
    check(
      ![`${base}.json`, `${base}.builder.json`].some((output) => inputs.includes(output)),
      "output would replace a reviewed input",
    );
    writeReleaseJsonAtomic(`${base}.json`, record);
    writeReleaseJsonAtomic(`${base}.builder.json`, record.builder);
    return {
      state: `safe-${boundary}-exported`,
      output: path.relative(path.dirname(path.dirname(directory)), `${base}.json`),
      builder: path.relative(path.dirname(path.dirname(directory)), `${base}.builder.json`),
      safeNonce: call.safeNonce,
      safeTransactionHash: call.safeTransactionHash,
      ...(window ? { window } : {}),
      liveBroadcast: false,
    };
  }

  check(o.mode === "adopt-safe-batch", "supports export-safe-batch and adopt-safe-batch only");
  const installedRuntime = c.runtime.deployments.find((row) => row.key === SOURCE_UPGRADE_TARGETS.pooling)!.runtimeHash;
  const record = read(required("batch"));
  same(record.kind, "ACCESS_MANAGED_SOURCE_SAFE_BOUNDARY", "record kind");
  same(record.planHash, voucherDigest(c.plan), "record plan");
  same(record.createPrefixHash, voucherDigest(creates.completed), "record CREATE prefix");
  const boundary = record.boundary as Boundary;
  check(boundary === "schedule" || boundary === "execute", "unknown boundary");
  // The record fixes the boundary's call; the Safe app may still have executed it at another nonce.
  same(
    voucherDigest(record.call),
    voucherDigest(rebindSourceSafeCall(section.safe, section[boundary], record.call.safeNonce)),
    "exported call",
  );
  const hash = required("receipt");
  const receipt = await provider.getTransactionReceipt(hash);
  check(receipt && receipt.status === 1, "receipt is missing or reverted");
  same((await provider.getBlock(receipt.blockNumber))?.hash, receipt.blockHash, "noncanonical receipt");
  const block = receipt.blockNumber;
  // A relayer may wrap execTransaction; the Safe's own success event names the exact SafeTx.
  const logs = receipt.logs.map((log) => ({
    address: log.address,
    topics: [...log.topics],
    data: log.data,
  }));
  const before = await port.getSafeState(block - 1);
  const after = await port.getSafeState(block);
  const expected = sourceExecutedSafeCall(section.safe, section[boundary], before.nonce, after.nonce, logs);
  assertSourceSafeAuthority(after, m.authority, c.envelope.safePins);
  await assertSourceAccessManager(provider, m, block);
  const events = receipt.logs
    .filter((log) => log.address.toLowerCase() === section.accessManager.toLowerCase())
    .map((log) => SOURCE_ACCESS_MANAGER.parseLog(log))
    .filter((event) => event?.args.operationId?.toLowerCase() === section.operationId.toLowerCase());
  check(events.length === 1, "expects one AccessManager event for the operation");
  const stored = Number(
    SOURCE_ACCESS_MANAGER.decodeFunctionResult(
      "getSchedule",
      await provider.call({
        to: section.accessManager,
        data: SOURCE_ACCESS_MANAGER.encodeFunctionData("getSchedule", [section.operationId]),
        blockTag: block,
      }),
    )[0],
  );
  let result: Record<string, unknown>;
  if (boundary === "schedule") {
    check(events[0]!.name === "OperationScheduled", "schedule receipt has no OperationScheduled");
    same(events[0]!.args.caller, section.safe, "scheduling caller");
    same(events[0]!.args.target, section.proxy, "scheduled target");
    same(events[0]!.args.data, section.upgradeData, "scheduled data");
    const scheduled = Number(events[0]!.args.schedule);
    const mined = await provider.getBlock(block);
    same(scheduled, mined!.timestamp + section.executionDelaySeconds, "schedule delay");
    same(stored, scheduled, "stored schedule");
    result = {
      scheduledAt: scheduled,
      ...sourceAccessManagedWindow(scheduled, section.scheduleExpirySeconds),
    };
  } else {
    check(events[0]!.name === "OperationExecuted", "execute receipt has no OperationExecuted");
    same(stored, 0, "consumed schedule");
    const upgraded = receipt.logs
      .filter((log) => log.address.toLowerCase() === section.proxy.toLowerCase())
      .map((log) => SOURCE_PROXY_UPGRADE.parseLog(log))
      .filter((event) => event?.name === "Upgraded");
    check(upgraded.length === 1, "expects one Upgraded event");
    same(upgraded[0]!.args.implementation, section.implementation, "Upgraded implementation");
    same(keccak256(await provider.getCode(section.implementation, block)), installedRuntime, "installed runtime");
    // The block before the execute is the closest state that ran the old build: configuration and the
    // voucher peers must match it exactly, and counters may only reflect that block's own traffic.
    const prior = await port.getProxyState("pooling", block - 1);
    same(prior.implementation, section.previousImplementation, "implementation before execute");
    const state = await port.getProxyState("pooling", block);
    same(state.implementation, section.implementation, "implementation after execute");
    check(state.paused === false && prior.paused === false, "Pooling paused around the execute");
    same(state.owner, section.accessManager, "Pooling owner");
    assertLiveSourceStatePreserved(state.preserved, prior.preserved, "pooling", SOURCE_BLOCK_COUNTER_GROWTH);
    assertLiveSourceStatePreserved(state.preserved, c.envelope.baseline.sources.pooling!.preserved, "pooling");
    same(
      voucherDigest(await readSourcePeerPins(provider, section.proxy, abi, block)),
      voucherDigest(await readSourcePeerPins(provider, section.proxy, abi, block - 1)),
      "voucher peer pins",
    );
    const cap = abi.decodeFunctionResult(
      "MAX_LINKED_WORKS_PER_COMMITMENT",
      await provider.call({
        to: section.proxy,
        data: abi.encodeFunctionData("MAX_LINKED_WORKS_PER_COMMITMENT"),
        blockTag: block,
      }),
    )[0];
    same(cap, SOURCE_LINKED_WORK_CAP, "linked-work cap");
    result = {
      implementation: section.implementation,
      runtimeHash: installedRuntime,
      linkedWorkCap: String(cap),
      preserved: await snapshotSourceUpgradeState(provider, section.proxy, abi, "pooling", block),
    };
  }
  const adoption = {
    schemaVersion: 1,
    kind: "ACCESS_MANAGED_SOURCE_SAFE_ADOPTION",
    boundary,
    recordHash: voucherDigest(record),
    transactionHash: receipt.hash,
    blockNumber: block,
    blockHash: receipt.blockHash,
    safeNonce: expected.safeNonce,
    safeTransactionHash: expected.safeTransactionHash,
    ...result,
    liveBroadcast: false,
  };
  const output = path.join(directory, `${c.plan.releaseId}.safe-${boundary}.adopted.json`);
  writeReleaseJsonAtomic(output, adoption);
  return { state: `safe-${boundary}-verified`, ...adoption };
}
