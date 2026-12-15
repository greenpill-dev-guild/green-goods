import { AbiCoder, getAddress, getCreateAddress, Interface, keccak256, toBeHex, ZeroAddress } from "ethers";
import { describe, expect, it } from "vitest";
import accessManaged from "../../config/source-upgrade-pooling-work-cap.json";
import draft from "../../config/source-upgrade-release.json";
import { accessManagedSection, assertLiveSafeAuthority, sourceExecutedSafeCall } from "./source-upgrade-access-managed";
import {
  SOURCE_ACCESS_MANAGER,
  SOURCE_PROXY_UPGRADE,
  sourceAccessManagedBoundaryDue,
  sourceAccessManagedWindow,
  sourceSafeCall,
} from "./source-upgrade-access-manager";
import {
  SOURCE_EXECUTION_FILE_NAME,
  SOURCE_EXECUTION_FILES,
  sourceExecutionFiles,
} from "./source-upgrade-execution-store";
import { linkBytecode, materializeLibraryRuntime } from "./release-manifest";
import {
  buildSourceUpgradePlan,
  inspectSourceUpgradeManifest,
  type SourceUpgradeArtifacts,
  sourceProxyOwner,
  validateSourceUpgradePlan,
} from "./source-upgrade-release";
import { assertLiveSourceStatePreserved } from "./source-upgrade-simulation";
import type { VoucherArtifact } from "./voucher-release";

const address = (n: number) => getAddress(toBeHex(n, 20));
const commit = "c".repeat(40);
const ROOT = "src/modules/CommitmentPooling.sol:CommitmentPoolingModule";
const KEPT = "src/lib/CommitmentPooling/KeptLib.sol:KeptLib";
const CHANGED = "src/lib/CommitmentPooling/ChangedLib.sol:ChangedLib";
const DEPENDENT = "src/lib/CommitmentPooling/DependentLib.sol:DependentLib";
type Refs = VoucherArtifact["bytecode"]["linkReferences"];
function artifact(key: string, body: string, refs: Refs = {}, library = true): VoucherArtifact {
  const [source, name] = key.split(":");
  // Like via-IR libraries, the runtime opens with PUSH32 of its own address, left as an immutable.
  const runtime = library ? `7f${"00".repeat(32)}${body}` : body;
  return {
    abi: [],
    bytecode: { object: `0x${"00".repeat(60)}`, linkReferences: refs },
    deployedBytecode: {
      object: `0x${runtime}${"00".repeat(80)}`,
      linkReferences: Object.fromEntries(
        Object.entries(refs).map(([s, libs]) => [
          s,
          Object.fromEntries(
            Object.entries(libs).map(([n, slots]) => [
              n,
              slots.map((slot) => ({ ...slot, start: slot.start + (library ? 33 : 0) })),
            ]),
          ),
        ]),
      ),
      immutableReferences: library ? { library_deploy_address: [{ start: 1, length: 32 }] } : {},
    },
    metadata: {
      compiler: { version: "0.8.28+commit.fixture" },
      settings: {
        compilationTarget: { [source]: name },
        optimizer: { enabled: true, runs: 1 },
        viaIR: true,
        evmVersion: "cancun",
      },
    },
  };
}
/** Fixture runtimes keep each link slot clear of a library's self-address word. */
function artifacts(changedBody = "aa"): SourceUpgradeArtifacts {
  const link = (key: string, start: number) => ({
    [key.split(":")[0]]: { [key.split(":")[1]]: [{ start, length: 20 }] },
  });
  return {
    [ROOT]: artifact(ROOT, "bb", { ...link(KEPT, 1), ...link(CHANGED, 22) }, false),
    [KEPT]: artifact(KEPT, "11"),
    [CHANGED]: artifact(CHANGED, changedBody),
  };
}
/** The live runtime of a library this fixture would deploy at `at`. */
function liveRuntimeHash(a: VoucherArtifact, at: string) {
  const runtime = a.deployedBytecode.object.slice(2);
  // Bytes 1..32 hold the address, left-padded to the immutable's 32-byte word.
  const stamped = `${runtime.slice(0, 2)}${"00".repeat(12)}${at.slice(2).toLowerCase()}${runtime.slice(66)}`;
  return keccak256(`0x${stamped}`);
}
function manifest(a = artifacts()) {
  const m = structuredClone(accessManaged) as Record<string, any>;
  m.deployer = address(91);
  m.nonce = 5;
  m.authority.nonce = 7;
  m.pooling.libraries = {
    [KEPT]: { address: address(201), runtimeCodeHash: liveRuntimeHash(a[KEPT], address(201)) },
    // Pinned with the hash of an older build, so this build must redeploy it.
    [CHANGED]: { address: address(202), runtimeCodeHash: toBeHex(9, 32) },
  };
  return m;
}

describe("access-managed Pooling source upgrade plan", () => {
  it("pins the live authority, delay and expiry of the committed Pooling-only release", () => {
    const { manifest: m, missing } = inspectSourceUpgradeManifest(accessManaged);
    expect(missing).toEqual([]);
    expect(m.settlement).toBeNull();
    expect(m.authority.accessManager).toEqual({
      address: "0xfBf07b2d0e5eA8249756F205e5214B9d7cDF4e66",
      roleId: 0,
      executionDelaySeconds: 86400,
      scheduleExpirySeconds: 604800,
    });
    expect(sourceProxyOwner(m)).toBe("0xfBf07b2d0e5eA8249756F205e5214B9d7cDF4e66");
    expect(sourceProxyOwner(inspectSourceUpgradeManifest(draft).manifest)).toBe(getAddress(draft.authority.address));
    expect(Object.keys(m.pooling.libraries ?? {})).toHaveLength(14);
  });

  it("reuses unchanged live libraries, redeploys changed ones and their dependents on consecutive nonces", () => {
    const a = artifacts();
    a[DEPENDENT] = artifact(DEPENDENT, "22", {
      [CHANGED.split(":")[0]]: { ChangedLib: [{ start: 1, length: 20 }] },
    });
    a[ROOT].bytecode.linkReferences![DEPENDENT.split(":")[0]] = {
      DependentLib: [{ start: 42, length: 20 }],
    };
    a[ROOT].deployedBytecode.linkReferences![DEPENDENT.split(":")[0]] = {
      DependentLib: [{ start: 42, length: 20 }],
    };
    a[ROOT].bytecode.object = `0x${"00".repeat(70)}`;
    const m = manifest(a);
    // DependentLib's live code is exactly this build linked to the live ChangedLib (202). It is reused
    // while ChangedLib is, and must redeploy once ChangedLib does, because its link then moves.
    const dependent = a[DEPENDENT].deployedBytecode;
    m.pooling.libraries[DEPENDENT] = {
      address: address(203),
      runtimeCodeHash: keccak256(
        materializeLibraryRuntime(
          linkBytecode(dependent.object, dependent.linkReferences, { [CHANGED]: address(202) }),
          dependent.immutableReferences,
          address(203),
        ),
      ),
    };
    const unchanged = structuredClone(m);
    unchanged.pooling.libraries[CHANGED].runtimeCodeHash = liveRuntimeHash(a[CHANGED], address(202));
    expect(buildSourceUpgradePlan(unchanged, a, commit).deployments.map((d) => d.key)).toEqual([ROOT]);
    const plan = buildSourceUpgradePlan(m, a, commit);
    expect(plan.kind).toBe("ACCESS_MANAGED_SOURCE_UPGRADE");
    expect(plan.reusedLibraries).toEqual([
      { key: KEPT, address: address(201), runtimeHash: m.pooling.libraries[KEPT].runtimeCodeHash },
    ]);
    expect(plan.deployments.map((d) => [d.key, d.nonce])).toEqual([
      [CHANGED, 5],
      [DEPENDENT, 6],
      [ROOT, 7],
    ]);
    expect(plan.deployments.map((d) => d.address)).toEqual(
      [5, 6, 7].map((nonce) => getCreateAddress({ from: address(91), nonce })),
    );
    // The implementation links the reused library at its live address and the new ones at theirs.
    const implementation = plan.deployments[2].data.slice(2);
    expect(implementation.slice(2, 42)).toBe(address(201).slice(2).toLowerCase());
    expect(implementation.slice(84, 124)).toBe(plan.deployments[1].address.slice(2).toLowerCase());
    expect(plan.ownerCalls).toEqual([]);
    expect(plan.endState).toBe("unpaused-access-managed");
    validateSourceUpgradePlan(plan, m, a, commit);
  });

  it("schedules and executes upgradeTo through the AccessManager as two direct Safe calls", () => {
    const m = manifest();
    const plan = buildSourceUpgradePlan(m, artifacts(), commit);
    const section = plan.accessManaged!;
    const implementation = plan.deployments.at(-1)!.address;
    const upgrade = SOURCE_PROXY_UPGRADE.encodeFunctionData("upgradeTo", [implementation]);
    expect(section).toMatchObject({
      accessManager: getAddress(m.authority.accessManager.address),
      safe: getAddress(m.authority.address),
      proxy: getAddress(m.pooling.proxy),
      previousImplementation: getAddress(m.pooling.implementation),
      implementation,
      upgradeData: upgrade,
      executionDelaySeconds: 86400,
      scheduleExpirySeconds: 604800,
    });
    expect(section.operationId).toBe(
      keccak256(
        AbiCoder.defaultAbiCoder().encode(
          ["address", "address", "bytes"],
          [m.authority.address, m.pooling.proxy, upgrade],
        ),
      ),
    );
    expect(SOURCE_ACCESS_MANAGER.decodeFunctionData("schedule", section.schedule.data).toArray()).toEqual([
      getAddress(m.pooling.proxy),
      upgrade,
      0n,
    ]);
    expect(SOURCE_ACCESS_MANAGER.decodeFunctionData("execute", section.execute.data).toArray()).toEqual([
      getAddress(m.pooling.proxy),
      upgrade,
    ]);
    for (const [call, nonce] of [
      [section.schedule, 7],
      [section.execute, 8],
    ] as const)
      expect(call).toMatchObject({ to: section.accessManager, value: "0", operation: 0, safeNonce: nonce });
  });

  it("derives the SafeTx hashes the live Safe computed for the planned 500-work boundaries", () => {
    // Read from the Green Goods Safe's own getTransactionHash on an Arbitrum fork (block 533459976)
    // for the committed manifest's plan: implementation 0x6e3B…d8bb, Safe nonces 65 and 66.
    const safe = accessManaged.authority.address;
    const upgrade = SOURCE_PROXY_UPGRADE.encodeFunctionData("upgradeTo", [
      "0x6e3B041560C7348318d549c779f35Cd7c936d8bb",
    ]);
    const to = accessManaged.authority.accessManager.address;
    const proxy = accessManaged.pooling.proxy;
    expect(
      sourceSafeCall(safe, to, SOURCE_ACCESS_MANAGER.encodeFunctionData("schedule", [proxy, upgrade, 0]), 65)
        .safeTransactionHash,
    ).toBe("0x558ad2d11642fb72aa9e0f21ad05cf3b733b0cb32db81849a7fd12eb5c1eb41e");
    const execute = SOURCE_ACCESS_MANAGER.encodeFunctionData("execute", [proxy, upgrade]);
    expect(sourceSafeCall(safe, to, execute, 66).safeTransactionHash).toBe(
      "0x706cf061c4ca6e89c82fd84e825dafa1262f6e90bb51958ed8ac73201da5846b",
    );
  });

  it("names the AccessManager's exact execute window and the boundary due at each time", () => {
    expect(sourceAccessManagedWindow(1_000, 604_800)).toMatchObject({
      earliestExecuteAt: 1_000,
      latestExecuteAt: 605_799,
    });
    expect(() => sourceAccessManagedWindow(0, 604_800)).toThrow("schedule");
    expect(sourceAccessManagedBoundaryDue(0, 5_000, 604_800).boundary).toBe("schedule");
    expect(sourceAccessManagedBoundaryDue(1_000, 999, 604_800).boundary).toBe("wait");
    expect(sourceAccessManagedBoundaryDue(1_000, 1_000, 604_800).boundary).toBe("execute");
    expect(sourceAccessManagedBoundaryDue(1_000, 605_799, 604_800).boundary).toBe("execute");
    // getSchedule reads 0 once a schedule expires, so a live one past its window is a broken read.
    expect(() => sourceAccessManagedBoundaryDue(1_000, 605_800, 604_800)).toThrow("expired");
  });

  it("adopts the boundary at whichever nonce the Safe consumed, and only that boundary", () => {
    const section = buildSourceUpgradePlan(manifest(), artifacts(), commit).accessManaged!;
    const events = new Interface([
      "event ExecutionSuccess(bytes32 indexed txHash,uint256 payment)",
      "event ExecutionFailure(bytes32 indexed txHash,uint256 payment)",
    ]);
    const log = (hash: string, name = "ExecutionSuccess") => ({
      address: section.safe,
      ...events.encodeEventLog(name, [hash, 0]),
    });
    // Signed at 9 though exported at 7: the Safe app picked the nonce after two queued transactions.
    const at9 = sourceSafeCall(section.safe, section.schedule.to, section.schedule.data, 9);
    expect(sourceExecutedSafeCall(section.safe, section.schedule, 9, 10, [log(at9.safeTransactionHash)])).toEqual(at9);
    expect(() => sourceExecutedSafeCall(section.safe, section.schedule, 8, 9, [log(at9.safeTransactionHash)])).toThrow(
      "no nonce",
    );
    expect(() => sourceExecutedSafeCall(section.safe, section.execute, 9, 10, [log(at9.safeTransactionHash)])).toThrow(
      "no nonce",
    );
    expect(() => sourceExecutedSafeCall(section.safe, section.schedule, 9, 9, [])).toThrow("consumed no Safe nonce");
    // A bulk execute or bundling relayer runs another queued Safe transaction in the same receipt.
    const other = sourceSafeCall(section.safe, address(5), "0x", 8).safeTransactionHash;
    expect(
      sourceExecutedSafeCall(section.safe, section.schedule, 8, 10, [log(other), log(at9.safeTransactionHash)]),
    ).toEqual(at9);
    expect(() =>
      sourceExecutedSafeCall(section.safe, section.schedule, 9, 10, [log(at9.safeTransactionHash, "ExecutionFailure")]),
    ).toThrow("failed");
  });

  it("lets the Safe's members rotate while keeping its code, guards and two-signature floor", () => {
    const pins = { runtimeHash: toBeHex(1, 32), singleton: address(2), singletonRuntimeHash: toBeHex(3, 32) };
    const safe = {
      ...pins,
      owners: [address(31), address(32), address(33)],
      threshold: 2,
      nonce: 70,
      guard: ZeroAddress,
      moduleGuard: ZeroAddress,
      modules: [],
    };
    assertLiveSafeAuthority(safe, pins);
    expect(() => assertLiveSafeAuthority({ ...safe, threshold: 1 }, pins)).toThrow("two signatures");
    expect(() => assertLiveSafeAuthority({ ...safe, guard: address(9) }, pins)).toThrow("guard");
    expect(() => assertLiveSafeAuthority({ ...safe, singleton: address(8) }, pins)).toThrow("singleton");
  });

  it("keeps an access-managed release's CREATE journal apart from the shared paused one", () => {
    const paused = { kind: "PAUSED_EXISTING_SOURCE_UPGRADES" as const, releaseId: "voucher-source-upgrades" };
    expect(sourceExecutionFiles(paused)).toBe(SOURCE_EXECUTION_FILES);
    const files = sourceExecutionFiles({ kind: "ACCESS_MANAGED_SOURCE_UPGRADE", releaseId: accessManaged.releaseId });
    expect(files.journal).toBe("42161-pooling-linked-work-cap-500-source-upgrade-execution.json");
    for (const name of [...Object.values(files), ...Object.values(SOURCE_EXECUTION_FILES)])
      expect(SOURCE_EXECUTION_FILE_NAME.test(name)).toBe(true);
    expect(SOURCE_EXECUTION_FILE_NAME.test("pooling-linked-work-cap-500.safe-schedule.json")).toBe(false);
  });

  it.each([
    ["settlement", (m: Record<string, any>) => (m.settlement = structuredClone(draft.settlement))],
    ["zero delay", (m: Record<string, any>) => (m.authority.accessManager.executionDelaySeconds = 0)],
    ["unknown manager field", (m: Record<string, any>) => (m.authority.accessManager.when = 1)],
    ["manager is the Safe", (m: Record<string, any>) => (m.authority.accessManager.address = m.authority.address)],
    [
      "library outside Pooling",
      (m: Record<string, any>) =>
        (m.pooling.libraries["src/lib/Other.sol:OtherLib"] = {
          address: address(210),
          runtimeCodeHash: toBeHex(6, 32),
        }),
    ],
    [
      "duplicate library address",
      (m: Record<string, any>) => (m.pooling.libraries[CHANGED].address = m.pooling.libraries[KEPT].address),
    ],
    ["library is the proxy", (m: Record<string, any>) => (m.pooling.libraries[KEPT].address = m.pooling.proxy)],
  ])("rejects a manifest with %s", (_label, mutate) => {
    const m = manifest();
    mutate(m);
    expect(() => inspectSourceUpgradeManifest(m)).toThrow();
  });

  it("refuses a library pin this build does not link", () => {
    const m = manifest();
    m.pooling.libraries["src/lib/CommitmentPooling/GoneLib.sol:GoneLib"] = {
      address: address(209),
      runtimeCodeHash: toBeHex(7, 32),
    };
    expect(() => buildSourceUpgradePlan(m, artifacts(), commit)).toThrow("not a library of this build");
  });

  it("leaves a paused release's plan shape untouched when it pins no libraries", () => {
    const m = {
      ...structuredClone(draft),
      deployer: address(91),
      nonce: 5,
      authority: { ...draft.authority, nonce: 7 },
      settlement: null,
    };
    const a = artifacts();
    delete a[CHANGED];
    a[ROOT] = artifact(ROOT, "bb", { [KEPT.split(":")[0]]: { KeptLib: [{ start: 1, length: 20 }] } }, false);
    const plan = buildSourceUpgradePlan(m, a, commit);
    expect(Object.keys(plan)).not.toContain("reusedLibraries");
    expect(Object.keys(plan)).not.toContain("accessManaged");
    expect(plan.kind).toBe("PAUSED_EXISTING_SOURCE_UPGRADES");
    // No access-managed rehearsal or Safe export may run a paused plan.
    expect(() => accessManagedSection(plan)).toThrow("requires an access-managed plan");
    const managed = buildSourceUpgradePlan(manifest(), artifacts(), commit);
    expect(accessManagedSection(managed)).toBe(managed.accessManaged);
  });
});

describe("live Pooling state preservation", () => {
  const keys = [
    "owner",
    "hatsModule",
    "gardenToken",
    "commitmentRegistry",
    "actionRegistry",
    "workApprovalResolver",
    "eas",
    "workSchemaUID",
    "workApprovalSchemaUID",
    "legacyAssessmentSchemaUID",
    "assessmentV3SchemaUID",
    "nextPoolId",
    "nextCycleId",
    "nextCommitmentId",
    "nextCommitmentSeriesId",
    "protocolPoolId",
    "rootGarden",
  ];
  const snapshot = (overrides: Record<string, string> = {}) =>
    Object.fromEntries(keys.map((key) => [key, overrides[key] ?? toBeHex(4, 32)]));
  it("lets counters grow while configuration stays exact, within a bound when one is given", () => {
    assertLiveSourceStatePreserved(snapshot({ nextCommitmentId: toBeHex(9, 32) }), snapshot(), "pooling");
    assertLiveSourceStatePreserved(snapshot({ nextCommitmentId: toBeHex(36, 32) }), snapshot(), "pooling", 32n);
    expect(() =>
      assertLiveSourceStatePreserved(snapshot({ nextCommitmentId: toBeHex(37, 32) }), snapshot(), "pooling", 32n),
    ).toThrow("one block");
  });
  it.each([
    ["a counter went backwards", { nextCommitmentId: toBeHex(3, 32) }],
    ["configuration changed", { eas: toBeHex(BigInt(ZeroAddress) + 5n, 32) }],
  ])("refuses when %s", (_label, overrides) => {
    expect(() => assertLiveSourceStatePreserved(snapshot(overrides), snapshot(), "pooling")).toThrow();
  });
  it("refuses a getter inventory that shrank", () => {
    const { rootGarden: _dropped, ...current } = snapshot();
    expect(() => assertLiveSourceStatePreserved(current, snapshot(), "pooling")).toThrow("inventory");
  });
});
