import type { Address } from "../../types/domain";
import { BOOLEAN_PAUSED_ABI } from "../../utils/blockchain/abis/goodDollar";
import { ZERO_ADDRESS } from "../../utils/blockchain/address";
import { address, integer } from "./data-core";
import type { ZodiacAllowance } from "./pool-funding";

export interface PoolFundingLiveRoute {
  safe: Address;
  rolesModifier: Address;
  allowanceKey: `0x${string}`;
  active: boolean;
}

export const EXECUTOR_ABI = [
  ...BOOLEAN_PAUSED_ABI,
  {
    type: "function",
    name: "gardenRouteOf",
    stateMutability: "view",
    inputs: [{ name: "garden", type: "address" }],
    outputs: [
      {
        name: "",
        type: "tuple",
        components: [
          { name: "safe", type: "address" },
          { name: "rolesModifier", type: "address" },
          { name: "roleKey", type: "bytes32" },
          { name: "allowanceKey", type: "bytes32" },
          { name: "permissionsConfigHash", type: "bytes32" },
          { name: "active", type: "bool" },
        ],
      },
    ],
  },
  {
    type: "function",
    name: "gardenPeriodSpend",
    stateMutability: "view",
    inputs: [{ name: "garden", type: "address" }],
    outputs: [
      {
        name: "",
        type: "tuple",
        components: [
          { name: "periodStartedAt", type: "uint64" },
          { name: "amount", type: "uint256" },
        ],
      },
    ],
  },
  {
    type: "function",
    name: "maxTransferAmount",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "maxBatchAmount",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "maxBatchSize",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint16" }],
  },
  {
    type: "function",
    name: "maxFeeBps",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint16" }],
  },
  {
    type: "function",
    name: "maxFeeAmount",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "periodDuration",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint64" }],
  },
  {
    type: "function",
    name: "maxPeriodAmount",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "nativeFeeBalance",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "isAcknowledgmentFeeReserveLow",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "bool" }],
  },
] as const;

/** The Arbitrum settlement module's record of a dispatched command, read for its executor. */
export const SETTLEMENT_COMMAND_RECORD_ABI = [
  {
    type: "function",
    name: "commandRecord",
    stateMutability: "view",
    inputs: [{ name: "executionKey", type: "bytes32" }],
    outputs: [
      {
        name: "",
        type: "tuple",
        components: [
          { name: "isBatch", type: "bool" },
          { name: "subjectId", type: "uint256" },
          { name: "attempt", type: "uint32" },
          { name: "destinationChainSelector", type: "uint64" },
          { name: "destinationExecutor", type: "address" },
          { name: "destinationGasLimit", type: "uint32" },
          { name: "protocolVersion", type: "uint8" },
          { name: "commandPayloadHash", type: "bytes32" },
          { name: "latestCommandMessageId", type: "bytes32" },
          { name: "acknowledged", type: "bool" },
        ],
      },
    ],
  },
] as const;

/** The route the Arbitrum settlement module sends its next command on. */
export const SETTLEMENT_ROUTE_ABI = [
  {
    type: "function",
    name: "ccipRoute",
    stateMutability: "view",
    inputs: [],
    outputs: [
      {
        name: "",
        type: "tuple",
        components: [
          { name: "destinationChainSelector", type: "uint64" },
          { name: "destinationExecutor", type: "address" },
          { name: "previousDestinationExecutor", type: "address" },
          { name: "previousPeerExpiresAt", type: "uint64" },
          { name: "destinationGasLimit", type: "uint32" },
          { name: "protocolVersion", type: "uint8" },
        ],
      },
    ],
  },
] as const;

export const ROLES_ALLOWANCE_ABI = [
  {
    type: "function",
    name: "allowances",
    stateMutability: "view",
    inputs: [{ name: "key", type: "bytes32" }],
    outputs: [
      { name: "refill", type: "uint128" },
      { name: "maxRefill", type: "uint128" },
      { name: "period", type: "uint64" },
      { name: "balance", type: "uint128" },
      { name: "timestamp", type: "uint64" },
    ],
  },
] as const;

export function routeTuple(value: unknown): PoolFundingLiveRoute | null {
  if (!value || (typeof value !== "object" && !Array.isArray(value))) return null;
  const tuple = value as {
    safe?: unknown;
    rolesModifier?: unknown;
    allowanceKey?: unknown;
    active?: unknown;
    0?: unknown;
    1?: unknown;
    3?: unknown;
    5?: unknown;
  };
  const safe = address(tuple.safe ?? tuple[0]);
  const rolesModifier = address(tuple.rolesModifier ?? tuple[1]);
  const allowanceKey = tuple.allowanceKey ?? tuple[3];
  if (!safe || !rolesModifier || typeof allowanceKey !== "string") return null;
  return {
    safe,
    rolesModifier,
    allowanceKey: allowanceKey.toLowerCase() as `0x${string}`,
    active: (tuple.active ?? tuple[5]) === true,
  };
}

export function allowanceTuple(value: unknown): ZodiacAllowance | null {
  if (!value || (!Array.isArray(value) && typeof value !== "object")) return null;
  const row = value as {
    0?: unknown;
    1?: unknown;
    2?: unknown;
    3?: unknown;
    4?: unknown;
    refill?: unknown;
    maxRefill?: unknown;
    period?: unknown;
    timestamp?: unknown;
    balance?: unknown;
  };
  return {
    refill: integer(row.refill ?? row[0]),
    maxRefill: integer(row.maxRefill ?? row[1]),
    period: integer(row.period ?? row[2]),
    balance: integer(row.balance ?? row[3]),
    timestamp: integer(row.timestamp ?? row[4]),
  };
}

export function periodSpendTuple(
  value: unknown
): { periodStartedAt: bigint; amount: bigint } | null {
  if (!value || (!Array.isArray(value) && typeof value !== "object")) return null;
  const row = value as { 0?: unknown; 1?: unknown; periodStartedAt?: unknown; amount?: unknown };
  return {
    periodStartedAt: integer(row.periodStartedAt ?? row[0]),
    amount: integer(row.amount ?? row[1]),
  };
}

/** The executor a command record names; null for a record the module doesn't hold. */
export function commandRecordExecutor(value: unknown): Address | null {
  if (!value || (!Array.isArray(value) && typeof value !== "object")) return null;
  const record = value as { destinationExecutor?: unknown; 4?: unknown };
  const executor = address(record.destinationExecutor ?? record[4]);
  return executor && executor !== ZERO_ADDRESS ? executor : null;
}

/** What a route or a command record adds to its CCIP fee: where it goes and the gas it asks for. */
export function routePricing(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const { destinationChainSelector: chain, destinationGasLimit: gas } = value as {
    destinationChainSelector?: unknown;
    destinationGasLimit?: unknown;
  };
  return chain && gas ? `${chain}:${gas}` : null;
}

export async function settledRead<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch {
    return null;
  }
}
