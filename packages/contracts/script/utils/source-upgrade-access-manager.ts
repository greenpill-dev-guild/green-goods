import { AbiCoder, getAddress, Interface, keccak256, TypedDataEncoder, ZeroAddress } from "ethers";

/**
 * The AccessManager boundary of a Pooling-only source upgrade. The Pooling proxy's owner is the Green
 * Goods AccessManager, and the AccessManager gives the Green Goods Safe the admin role that maps
 * `upgradeTo` with an execution delay. So the upgrade is two Safe transactions: one that schedules
 * `upgradeTo(newImplementation)` on the AccessManager, and one, once the delay has passed and before
 * the schedule expires, that executes it. Nothing pauses, and nothing here signs or sends.
 */
export const SOURCE_ACCESS_MANAGER = new Interface([
  "function schedule(address target,bytes data,uint48 when) returns(bytes32 operationId,uint32 nonce)",
  "function execute(address target,bytes data) payable returns(uint32)",
  "function getSchedule(bytes32 id) view returns(uint48)",
  "function getNonce(bytes32 id) view returns(uint32)",
  "function hashOperation(address caller,address target,bytes data) view returns(bytes32)",
  "function expiration() view returns(uint32)",
  "function getTargetFunctionRole(address target,bytes4 selector) view returns(uint64)",
  "function hasRole(uint64 roleId,address account) view returns(bool isMember,uint32 executionDelay)",
  "function isTargetClosed(address target) view returns(bool)",
  "function canCall(address caller,address target,bytes4 selector) view returns(bool immediate,uint32 delay)",
  "event OperationScheduled(bytes32 indexed operationId,uint32 indexed nonce,uint48 schedule,address caller,address target,bytes data)",
  "event OperationExecuted(bytes32 indexed operationId,uint32 indexed nonce)",
  "error AccessManagerNotScheduled(bytes32 operationId)",
  "error AccessManagerNotReady(bytes32 operationId)",
  "error AccessManagerExpired(bytes32 operationId)",
]);
export const SOURCE_PROXY_UPGRADE = new Interface([
  "function upgradeTo(address newImplementation)",
  "event Upgraded(address indexed implementation)",
]);
const SAFE_TX_TYPES = {
  SafeTx: [
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "data", type: "bytes" },
    { name: "operation", type: "uint8" },
    { name: "safeTxGas", type: "uint256" },
    { name: "baseGas", type: "uint256" },
    { name: "gasPrice", type: "uint256" },
    { name: "gasToken", type: "address" },
    { name: "refundReceiver", type: "address" },
    { name: "nonce", type: "uint256" },
  ],
};

export interface SourceAccessManagerPin {
  address: string;
  roleId: number;
  executionDelaySeconds: number;
  scheduleExpirySeconds: number;
}
/** One direct, zero-value, unreimbursed Safe call: the fields a signer's wallet shows. */
export interface SourceSafeCall {
  to: string;
  value: "0";
  data: string;
  operation: 0;
  safeTxGas: "0";
  baseGas: "0";
  gasPrice: "0";
  gasToken: string;
  refundReceiver: string;
  safeNonce: number;
  safeTransactionHash: string;
}
export interface SourceAccessManagedUpgrade {
  target: "pooling";
  accessManager: string;
  safe: string;
  roleId: number;
  proxy: string;
  previousImplementation: string;
  implementation: string;
  upgradeData: string;
  operationId: string;
  executionDelaySeconds: number;
  scheduleExpirySeconds: number;
  schedule: SourceSafeCall;
  /** Its nonce assumes the Safe sends nothing between the two boundaries; export rebinds it to the live nonce. */
  execute: SourceSafeCall;
}

/** The EIP-712 SafeTx digest the Safe and every owner wallet compute for this call (Safe 1.3.0 and later). */
export function sourceSafeCall(safe: string, to: string, data: string, safeNonce: number): SourceSafeCall {
  if (!Number.isSafeInteger(safeNonce) || safeNonce < 0) throw new Error("Invalid Safe nonce");
  if (!/^0x(?:[\da-fA-F]{2})*$/.test(data)) throw new Error("Invalid Safe call data");
  const message = {
    to: getAddress(to),
    value: 0,
    data,
    operation: 0,
    safeTxGas: 0,
    baseGas: 0,
    gasPrice: 0,
    gasToken: ZeroAddress,
    refundReceiver: ZeroAddress,
    nonce: safeNonce,
  };
  return {
    to: message.to,
    value: "0",
    data,
    operation: 0,
    safeTxGas: "0",
    baseGas: "0",
    gasPrice: "0",
    gasToken: ZeroAddress,
    refundReceiver: ZeroAddress,
    safeNonce,
    safeTransactionHash: TypedDataEncoder.hash(
      { chainId: 42161, verifyingContract: getAddress(safe) },
      SAFE_TX_TYPES,
      message,
    ),
  };
}

/** `AccessManager.hashOperation(caller, target, data)`, computed without a read. */
export function sourceAccessManagerOperationId(caller: string, target: string, data: string) {
  return keccak256(
    AbiCoder.defaultAbiCoder().encode(["address", "address", "bytes"], [getAddress(caller), getAddress(target), data]),
  );
}

export function buildSourceAccessManagedUpgrade(input: {
  manager: SourceAccessManagerPin;
  safe: string;
  safeNonce: number;
  proxy: string;
  previousImplementation: string;
  implementation: string;
}): SourceAccessManagedUpgrade {
  const { manager, safe, proxy } = input;
  const upgradeData = SOURCE_PROXY_UPGRADE.encodeFunctionData("upgradeTo", [getAddress(input.implementation)]);
  return {
    target: "pooling",
    accessManager: getAddress(manager.address),
    safe: getAddress(safe),
    roleId: manager.roleId,
    proxy: getAddress(proxy),
    previousImplementation: getAddress(input.previousImplementation),
    implementation: getAddress(input.implementation),
    upgradeData,
    operationId: sourceAccessManagerOperationId(safe, proxy, upgradeData),
    executionDelaySeconds: manager.executionDelaySeconds,
    scheduleExpirySeconds: manager.scheduleExpirySeconds,
    // `when = 0` schedules at the earliest time the Safe's execution delay allows.
    schedule: sourceSafeCall(
      safe,
      manager.address,
      SOURCE_ACCESS_MANAGER.encodeFunctionData("schedule", [getAddress(proxy), upgradeData, 0]),
      input.safeNonce,
    ),
    execute: sourceSafeCall(
      safe,
      manager.address,
      SOURCE_ACCESS_MANAGER.encodeFunctionData("execute", [getAddress(proxy), upgradeData]),
      input.safeNonce + 1,
    ),
  };
}

/** The same call at another Safe nonce: the only field a signer's SafeTx may move between plan and export. */
export function rebindSourceSafeCall(safe: string, call: SourceSafeCall, safeNonce: number) {
  return sourceSafeCall(safe, call.to, call.data, safeNonce);
}

/**
 * Which Safe boundary is due. `getSchedule` reads 0 once a schedule expires, so an expired schedule
 * reads as none and the schedule boundary is due again, which the AccessManager allows.
 */
export function sourceAccessManagedBoundaryDue(scheduledAt: number, now: number, expirySeconds: number) {
  if (scheduledAt === 0) return { boundary: "schedule" as const };
  const window = sourceAccessManagedWindow(scheduledAt, expirySeconds);
  if (now < window.earliestExecuteAt) return { boundary: "wait" as const, window };
  if (now > window.latestExecuteAt) throw new Error("AccessManager reported an expired schedule as live");
  return { boundary: "execute" as const, window };
}

/** The execute window the AccessManager enforces: ready at the scheduled time, expired `expiration` seconds later. */
export function sourceAccessManagedWindow(scheduledAt: number, expirySeconds: number) {
  if (!Number.isSafeInteger(scheduledAt) || scheduledAt <= 0) throw new Error("Invalid AccessManager schedule");
  return {
    earliestExecuteAt: scheduledAt,
    // `_isExpired(timepoint)` is `timepoint + expiration <= now`, so the last valid second is one earlier.
    latestExecuteAt: scheduledAt + expirySeconds - 1,
    earliestExecuteIso: new Date(scheduledAt * 1000).toISOString(),
    latestExecuteIso: new Date((scheduledAt + expirySeconds - 1) * 1000).toISOString(),
  };
}
