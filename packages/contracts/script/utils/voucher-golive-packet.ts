import { getAddress, getCreateAddress, Interface, isAddress, MaxUint256, ZeroAddress } from "ethers";
import { buildCLCGardenPlan, inspectCLCGardenManifest } from "./clc-garden-release";
import { CLC_TOKEN_ABI } from "./clc-release";
import { voucherDigest } from "./voucher-release";

/**
 * The Tech and Sun voucher go-live packet on Gnosis (PRD-1100): the rehearsed TAS pool steps from
 * `config/clc-garden-exchanges.json`, the reserve's mint and reward allowance, and the in-place
 * upgrade of the two voucher endpoints (escrow and reward adapter) to the code merged in PRD-1598
 * and PRD-1599. This module only expands the committed manifests into the ordered, reviewable
 * transactions; it never signs or sends.
 *
 * Endpoint scheduling: both endpoints are owned by the Green Goods AccessManager. The live endpoint
 * code has `UPGRADE_DELAY = 0`, so this first upgrade can call `scheduleUpgrade` and `upgradeTo`
 * back to back; the upgraded code waits 24 hours for every later upgrade. The AccessManager still
 * gives the Green Goods Safe a 24-hour execution delay on the admin role that holds
 * `scheduleUpgrade`, `upgradeTo` and `unpause` (only `pause` is immediate), so the upgrade takes two
 * Safe transactions: one that schedules those calls on the AccessManager, and one at least that
 * delay later (and before the scheduled calls expire) that pauses, upgrades and resumes.
 */

export const VOUCHER_GOLIVE_MANIFEST = "config/voucher-golive-packet.json";
export const VOUCHER_GOLIVE_PLAN = "deployments/tx-plans/100-voucher-golive-packet.json";
/** Safe's MultiSendCallOnly v1.4.1, deployed on Gnosis; each Safe boundary is one batched transaction. */
export const MULTISEND_CALL_ONLY = "0x9641d764fc13c8B624c04430C7356C1C7C8102e2";
// The CLC planner's deployment calldata does not depend on the source commit; only its plan metadata does.
const CLC_CALLDATA_COMMIT = "0".repeat(40);
const ENDPOINTS = ["GnosisVoucherEscrow", "GnosisVoucherAdapter"] as const;
type EndpointName = (typeof ENDPOINTS)[number];

const ENDPOINT_ABI = new Interface([
  "function pause()",
  "function unpause()",
  "function scheduleUpgrade(address)",
  "function upgradeTo(address)",
]);
const ACCESS_MANAGER_ABI = new Interface([
  "function schedule(address target,bytes data,uint48 when) returns(bytes32,uint32)",
  "function execute(address target,bytes data) payable returns(uint32)",
]);
const TOKEN_ABI = new Interface(CLC_TOKEN_ABI);

interface Pinned {
  address: string;
  runtimeCodeHash: string;
}
export interface VoucherGoLiveManifest {
  schemaVersion: 1;
  kind: "VOUCHER_GOLIVE_PACKET";
  releaseId: string;
  chainId: 100;
  clcManifest: "config/clc-garden-exchanges.json";
  reserve: {
    issuerSafe: string;
    token: string;
    decimals: 6;
    supplyBeforeMint: string;
    balanceBeforeMint: string;
    mint: string;
    rewardAllowance: string;
  };
  endpointUpgrade: {
    deployer: string;
    nonce: number;
    router: string;
    accessManager: string;
    safe: string;
    safeExecutionDelaySeconds: number;
    scheduleExpirySeconds: number;
    libraries: { VoucherRedemptionTransfers: Pinned };
    endpoints: { contract: EndpointName; proxy: string; liveImplementation: Pinned }[];
  };
  reservePolicy: {
    ceiling: string | null;
    allowanceCeiling: string | null;
    reference: string | null;
    digest: string | null;
  };
}
export interface GoLiveCall {
  label: string;
  to: string;
  value: "0";
  data: string;
}
export interface GoLiveDeployment {
  contract: "VoucherEscrowLib" | EndpointName;
  nonce: number;
  address: string;
  constructorArgs: string[];
  libraries: Record<string, string>;
}
export type GoLiveBoundary =
  | {
      id: "tas-pool-deployments";
      signer: "deployer";
      from: string;
      transactions: (GoLiveCall & { nonce: number; creates: string })[];
      waitsOn: string[];
    }
  | {
      id: "endpoint-implementations";
      signer: "deployer";
      from: string;
      deployments: GoLiveDeployment[];
      waitsOn: string[];
    }
  | {
      id: "tas-reserve-and-pool" | "tas-reward-allowance" | "endpoint-upgrade-schedule" | "endpoint-upgrade-execute";
      signer: "safe";
      safe: string;
      batch: typeof MULTISEND_CALL_ONLY;
      calls: GoLiveCall[];
      timing?: { after: "endpoint-upgrade-schedule"; notBeforeSeconds: number; expiresAfterSeconds: number };
      waitsOn: string[];
    };
export interface VoucherGoLivePlan {
  schemaVersion: 1;
  kind: "VOUCHER_GOLIVE_PACKET_PLAN";
  releaseId: string;
  chainId: 100;
  manifestHash: string;
  clcManifestHash: string;
  tasPool: Record<"index" | "limiter" | "quoter" | "feePolicy" | "protocolFee" | "pool", string>;
  boundaries: GoLiveBoundary[];
  pending: string[];
  liveBroadcast: false;
}

function record(value: unknown, keys: string[], label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`Invalid ${label}`);
  const actual = Object.keys(value).sort().join();
  if (actual !== [...keys].sort().join()) throw new Error(`Invalid ${label} fields`);
  return value as Record<string, unknown>;
}
function address(value: unknown, label: string): string {
  if (typeof value !== "string" || !isAddress(value) || getAddress(value) === ZeroAddress)
    throw new Error(`Invalid ${label}`);
  return getAddress(value);
}
function units(value: unknown, label: string): bigint {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/.test(value) || BigInt(value) >= MaxUint256)
    throw new Error(`Invalid ${label}`);
  return BigInt(value);
}
function hash(value: unknown, label: string): string {
  if (typeof value !== "string" || !/^0x[0-9a-f]{64}$/.test(value)) throw new Error(`Invalid ${label}`);
  return value;
}
function seconds(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || (value as number) <= 0) throw new Error(`Invalid ${label}`);
  return value as number;
}
function pinned(value: unknown, label: string): Pinned {
  const pin = record(value, ["address", "runtimeCodeHash"], label);
  return { address: address(pin.address, `${label}.address`), runtimeCodeHash: hash(pin.runtimeCodeHash, label) };
}

/**
 * Checks the packet manifest against the TAS pool manifest and lists the inputs still pending. The
 * reserve policy follows Shared's `parseVoucherReservePolicy` (version 1): `decimals` and both
 * ceilings in base units, the reward allowance ceiling separate from the issuance ceiling (decided
 * 7 December 2026), pinned by HTTPS reference and the keccak256 of the published bytes.
 */
export function inspectVoucherGoLiveManifest(value: unknown, clcManifest: unknown) {
  const m = record(
    value,
    ["schemaVersion", "kind", "releaseId", "chainId", "clcManifest", "reserve", "endpointUpgrade", "reservePolicy"],
    "go-live manifest",
  );
  if (
    m.schemaVersion !== 1 ||
    m.kind !== "VOUCHER_GOLIVE_PACKET" ||
    m.chainId !== 100 ||
    typeof m.releaseId !== "string" ||
    !/^[a-z0-9][a-z0-9-]{0,79}$/.test(m.releaseId) ||
    m.clcManifest !== "config/clc-garden-exchanges.json"
  )
    throw new Error("Invalid go-live packet identity");
  const clc = inspectCLCGardenManifest(clcManifest);
  if (clc.deploymentMissing.length) throw new Error(`Missing TAS pool inputs: ${clc.deploymentMissing.join(", ")}`);
  const pending = [...clc.activationMissing.map((item) => `clc.${item}`)];

  const reserve = record(
    m.reserve,
    ["issuerSafe", "token", "decimals", "supplyBeforeMint", "balanceBeforeMint", "mint", "rewardAllowance"],
    "reserve",
  );
  if (address(reserve.issuerSafe, "reserve.issuerSafe") !== getAddress(clc.manifest.local.owner))
    throw new Error("The TAS reserve is the TAS pool owner Safe");
  address(reserve.token, "reserve.token");
  if (reserve.decimals !== 6) throw new Error("TSV has six decimals");
  const supply = units(reserve.supplyBeforeMint, "reserve.supplyBeforeMint");
  const balance = units(reserve.balanceBeforeMint, "reserve.balanceBeforeMint");
  const mint = units(reserve.mint, "reserve.mint");
  const allowance = units(reserve.rewardAllowance, "reserve.rewardAllowance");
  const listing = clc.manifest.local.listings[0];
  if (mint === 0n || allowance === 0n) throw new Error("The reserve mint and reward allowance are positive");
  if (balance > supply) throw new Error("The reserve cannot hold more than the supply");
  // The reward allowance stays at or below what the reserve holds once the pool is stocked (7 Dec 2026).
  const stock = listing.inventory === null ? null : BigInt(listing.inventory);
  if (stock !== null && allowance > balance + mint - stock)
    throw new Error("Reward allowance exceeds the reserve left after funding");

  const upgrade = record(
    m.endpointUpgrade,
    [
      "deployer",
      "nonce",
      "router",
      "accessManager",
      "safe",
      "safeExecutionDelaySeconds",
      "scheduleExpirySeconds",
      "libraries",
      "endpoints",
    ],
    "endpointUpgrade",
  );
  if (address(upgrade.deployer, "endpointUpgrade.deployer") !== getAddress(clc.manifest.deployer!))
    throw new Error("One deployer sends the whole packet");
  if (upgrade.nonce !== clc.manifest.nonce! + 6)
    throw new Error("Endpoint implementations follow the six TAS pool deployments");
  for (const key of ["router", "accessManager", "safe"]) address(upgrade[key], `endpointUpgrade.${key}`);
  seconds(upgrade.safeExecutionDelaySeconds, "endpointUpgrade.safeExecutionDelaySeconds");
  seconds(upgrade.scheduleExpirySeconds, "endpointUpgrade.scheduleExpirySeconds");
  const libraries = record(upgrade.libraries, ["VoucherRedemptionTransfers"], "endpointUpgrade.libraries");
  pinned(libraries.VoucherRedemptionTransfers, "endpointUpgrade.libraries.VoucherRedemptionTransfers");
  if (!Array.isArray(upgrade.endpoints) || upgrade.endpoints.length !== ENDPOINTS.length)
    throw new Error("Upgrade both Gnosis voucher endpoints");
  upgrade.endpoints.forEach((raw, i) => {
    const endpoint = record(raw, ["contract", "proxy", "liveImplementation"], "endpoint");
    if (endpoint.contract !== ENDPOINTS[i]) throw new Error("Endpoints upgrade escrow first, then adapter");
    address(endpoint.proxy, `${ENDPOINTS[i]}.proxy`);
    pinned(endpoint.liveImplementation, `${ENDPOINTS[i]}.liveImplementation`);
  });

  const policy = record(m.reservePolicy, ["ceiling", "allowanceCeiling", "reference", "digest"], "reservePolicy");
  if (policy.ceiling === null) pending.push("reservePolicy.ceiling");
  else if (units(policy.ceiling, "reservePolicy.ceiling") < supply + mint)
    throw new Error("The issuance ceiling must cover the supply after the reserve mint");
  if (policy.allowanceCeiling === null) pending.push("reservePolicy.allowanceCeiling");
  else if (units(policy.allowanceCeiling, "reservePolicy.allowanceCeiling") < allowance)
    throw new Error("The reward allowance must stay at or below the policy's reward allowance ceiling");
  if (policy.reference === null) pending.push("reservePolicy.reference");
  else {
    const url = typeof policy.reference === "string" ? new URL(policy.reference) : null;
    if (!url || url.protocol !== "https:" || url.username || url.password)
      throw new Error("Invalid reservePolicy.reference");
  }
  if (policy.digest === null) pending.push("reservePolicy.digest");
  else hash(policy.digest, "reservePolicy.digest");
  return { manifest: structuredClone(value) as VoucherGoLiveManifest, clc, pending };
}

const call = (label: string, to: string, data: string): GoLiveCall => ({ label, to: getAddress(to), value: "0", data });

export function buildVoucherGoLivePlan(value: unknown, clcManifest: unknown): VoucherGoLivePlan {
  const { manifest: m, pending } = inspectVoucherGoLiveManifest(value, clcManifest);
  const tas = buildCLCGardenPlan(clcManifest, CLC_CALLDATA_COMMIT);
  const deployer = getAddress(m.endpointUpgrade.deployer);
  const tasSafe = getAddress(m.reserve.issuerSafe);
  const token = getAddress(m.reserve.token);
  const policyPending = pending.filter((item) => item.startsWith("reservePolicy."));
  const listingPending = pending.filter((item) => item.startsWith("clc."));

  const nonce = m.endpointUpgrade.nonce;
  const at = (offset: number) => getCreateAddress({ from: deployer, nonce: nonce + offset });
  const escrowLib = at(0);
  const next: Record<EndpointName, string> = { GnosisVoucherEscrow: at(1), GnosisVoucherAdapter: at(2) };
  const router = getAddress(m.endpointUpgrade.router);
  const deployments: GoLiveDeployment[] = [
    { contract: "VoucherEscrowLib", nonce, address: escrowLib, constructorArgs: [], libraries: {} },
    {
      contract: "GnosisVoucherEscrow",
      nonce: nonce + 1,
      address: next.GnosisVoucherEscrow,
      constructorArgs: [router],
      libraries: {
        VoucherEscrowLib: escrowLib,
        VoucherRedemptionTransfers: getAddress(m.endpointUpgrade.libraries.VoucherRedemptionTransfers.address),
      },
    },
    {
      contract: "GnosisVoucherAdapter",
      nonce: nonce + 2,
      address: next.GnosisVoucherAdapter,
      constructorArgs: [router],
      libraries: {},
    },
  ];

  const reserveCalls: GoLiveCall[] = [
    call("mint TSV to the TAS reserve", token, TOKEN_ABI.encodeFunctionData("mintTo", [tasSafe, m.reserve.mint])),
  ];
  for (const tx of [...tas.configurationTransactions, ...tas.fundingTransactions]) {
    if (tx.data === null || tx.to === null) throw new Error(`Missing TAS pool input for ${tx.operation}`);
    reserveCalls.push(call(tx.operation, tx.to, tx.data));
  }
  const adapter = m.endpointUpgrade.endpoints.find((e) => e.contract === "GnosisVoucherAdapter")!.proxy;
  const allowanceCalls = [
    call(
      "set the reward adapter's TSV allowance",
      token,
      TOKEN_ABI.encodeFunctionData("approve", [getAddress(adapter), m.reserve.rewardAllowance]),
    ),
  ];

  const manager = getAddress(m.endpointUpgrade.accessManager);
  const endpointCall = (proxy: string, method: string, args: unknown[] = []) =>
    ({ proxy: getAddress(proxy), data: ENDPOINT_ABI.encodeFunctionData(method, args) }) as const;
  const delayed = m.endpointUpgrade.endpoints.flatMap((e) => [
    { label: `${e.contract}.scheduleUpgrade`, ...endpointCall(e.proxy, "scheduleUpgrade", [next[e.contract]]) },
    { label: `${e.contract}.upgradeTo`, ...endpointCall(e.proxy, "upgradeTo", [next[e.contract]]) },
  ]);
  const resumes = m.endpointUpgrade.endpoints.map((e) => ({
    label: `${e.contract}.unpause`,
    ...endpointCall(e.proxy, "unpause"),
  }));
  const pauses = m.endpointUpgrade.endpoints.map((e) => ({
    label: `${e.contract}.pause`,
    ...endpointCall(e.proxy, "pause"),
  }));
  const schedule = [...delayed, ...resumes].map((op) =>
    call(`schedule ${op.label}`, manager, ACCESS_MANAGER_ABI.encodeFunctionData("schedule", [op.proxy, op.data, 0])),
  );
  const execute = [...pauses, ...delayed, ...resumes].map((op) =>
    call(`execute ${op.label}`, manager, ACCESS_MANAGER_ABI.encodeFunctionData("execute", [op.proxy, op.data])),
  );

  return {
    schemaVersion: 1,
    kind: "VOUCHER_GOLIVE_PACKET_PLAN",
    releaseId: m.releaseId,
    chainId: 100,
    manifestHash: voucherDigest(m),
    clcManifestHash: tas.manifestHash,
    tasPool: tas.pools.techAndSun.addresses,
    boundaries: [
      {
        id: "tas-pool-deployments",
        signer: "deployer",
        from: deployer,
        transactions: tas.transactions.map((tx) => ({
          label: tx.component,
          nonce: tx.nonce,
          to: tx.to,
          value: tx.value,
          data: tx.data,
          creates: tx.address,
        })),
        waitsOn: [],
      },
      { id: "endpoint-implementations", signer: "deployer", from: deployer, deployments, waitsOn: [] },
      {
        id: "tas-reserve-and-pool",
        signer: "safe",
        safe: tasSafe,
        batch: MULTISEND_CALL_ONLY,
        calls: reserveCalls,
        waitsOn: listingPending,
      },
      {
        id: "tas-reward-allowance",
        signer: "safe",
        safe: tasSafe,
        batch: MULTISEND_CALL_ONLY,
        calls: allowanceCalls,
        // A raise stays refused until the published policy names the reward allowance ceiling.
        waitsOn: policyPending,
      },
      {
        id: "endpoint-upgrade-schedule",
        signer: "safe",
        safe: getAddress(m.endpointUpgrade.safe),
        batch: MULTISEND_CALL_ONLY,
        calls: schedule,
        waitsOn: [],
      },
      {
        id: "endpoint-upgrade-execute",
        signer: "safe",
        safe: getAddress(m.endpointUpgrade.safe),
        batch: MULTISEND_CALL_ONLY,
        calls: execute,
        timing: {
          after: "endpoint-upgrade-schedule",
          notBeforeSeconds: m.endpointUpgrade.safeExecutionDelaySeconds,
          expiresAfterSeconds: m.endpointUpgrade.safeExecutionDelaySeconds + m.endpointUpgrade.scheduleExpirySeconds,
        },
        waitsOn: [],
      },
    ],
    pending,
    liveBroadcast: false,
  };
}
