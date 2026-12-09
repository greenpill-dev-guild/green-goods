// What a passkey write case's bundler requests ask for, read without any network or ledger, so the
// QA passkey gate (tests/fixtures/qa-passkey-gate.ts) decides from these alone. A passkey's act is
// a UserOperation the page builds and posts to the bundler itself: the App's passkey account is a
// Kernel v3 account (ERC-7579 `execute`) on EntryPoint 0.7, sponsored by the bundler's paymaster
// (packages/shared/src/modules/auth/passkey-kernel-account.ts, sponsored-smart-account-client.ts).
// The page's virtual authenticator signs whatever the page asks, so the gate is the boundary: an
// operation passes only from the approved account, on the approved chain and EntryPoint, calling
// only the approved contracts with no value. Anything this module cannot read is refused.
import {
  type Address,
  decodeAbiParameters,
  decodeFunctionData,
  getAddress,
  type Hex,
  hexToBigInt,
  isAddress,
  isHex,
  parseAbi,
  size,
  slice,
} from "viem";

export const ENTRY_POINT_07: Address = "0x0000000071727De22E5E9d8BAf0edAc6f37da032";

/** The bundler's broadcast. */
export const SEND_OPERATION = "eth_sendUserOperation";

/**
 * Bundler and paymaster methods that carry a UserOperation, lower case: estimation and sponsorship
 * before the passkey signs, and the broadcast after. Where the chain id sits for the paymaster's.
 */
const OPERATION_METHODS: Record<string, { chainIdAt?: number }> = {
  eth_senduseroperation: {},
  eth_estimateuseroperationgas: {},
  pm_getpaymasterstubdata: { chainIdAt: 2 },
  pm_getpaymasterdata: { chainIdAt: 2 },
  pm_sponsoruseroperation: {},
};

/** One call a UserOperation makes from the account. */
export interface AccountCall {
  to: Address;
  value: bigint;
  data: Hex;
}

/** One JSON-RPC call in a bundler request that carries a UserOperation. */
export interface OperationRequest {
  method: string;
  operation: Record<string, unknown>;
  entryPoint: unknown;
  chainId?: unknown;
}

const kernel = parseAbi(["function execute(bytes32 execMode, bytes executionCalldata)"]);
const executions = [
  {
    type: "tuple[]",
    components: [
      { name: "target", type: "address" },
      { name: "value", type: "uint256" },
      { name: "callData", type: "bytes" },
    ],
  },
] as const;

/**
 * The calls a Kernel v3 account's `callData` makes: ERC-7579 `execute` with a single call (call
 * type 0x00) or a batch (0x01), the default exec type, and an otherwise empty mode. Null for
 * anything else: a delegate or static call, a try-execute, another function, or bytes that do not
 * decode.
 */
export function kernelCalls(callData: unknown): AccountCall[] | null {
  if (typeof callData !== "string" || !isHex(callData)) return null;
  let mode: Hex;
  let execution: Hex;
  try {
    const decoded = decodeFunctionData({ abi: kernel, data: callData });
    [mode, execution] = decoded.args as [Hex, Hex];
  } catch {
    return null;
  }
  // Byte 0 is the call type and byte 1 the exec type; the rest of the mode must be empty.
  const callType = mode.slice(2, 4);
  if (!/^0{60}$/.test(mode.slice(6)) || mode.slice(4, 6) !== "00") return null;
  if (callType === "00") {
    if (size(execution) < 52) return null;
    const to = slice(execution, 0, 20);
    return [
      {
        to: getAddress(to),
        value: hexToBigInt(slice(execution, 20, 52)),
        data: size(execution) > 52 ? slice(execution, 52) : "0x",
      },
    ];
  }
  if (callType === "01") {
    try {
      const [batch] = decodeAbiParameters(executions, execution);
      if (!batch.length) return null;
      return batch.map((call) => ({
        to: getAddress(call.target),
        value: call.value,
        data: call.callData,
      }));
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * The UserOperation-carrying calls in a bundler request body and the names of its other methods,
 * or null when the body is not JSON-RPC.
 */
export function bundlerCalls(
  postData: string | null
): { operations: OperationRequest[]; others: string[] } | null {
  let body: unknown;
  try {
    body = postData ? JSON.parse(postData) : undefined;
  } catch {
    return null;
  }
  const calls = Array.isArray(body) ? body : [body];
  if (
    !calls.length ||
    !calls.every(
      (call) => typeof call === "object" && call !== null && typeof call.method === "string"
    )
  )
    return null;
  const operations: OperationRequest[] = [];
  const others: string[] = [];
  for (const call of calls as { method: string; params?: unknown }[]) {
    const shape = OPERATION_METHODS[call.method.toLowerCase()];
    if (!shape) {
      others.push(call.method);
      continue;
    }
    const params = Array.isArray(call.params) ? call.params : [];
    const operation = params[0];
    operations.push({
      method: call.method,
      operation:
        typeof operation === "object" && operation !== null
          ? (operation as Record<string, unknown>)
          : {},
      entryPoint: params[1],
      ...(shape.chainIdAt !== undefined ? { chainId: params[shape.chainIdAt] } : {}),
    });
  }
  return { operations, others };
}

/** What a passkey write case may send, once authorized. */
export interface OperationScope {
  /** The approved passkey account: every operation's sender. */
  sender: Address;
  chainId: number;
  contracts: ReadonlySet<Address>;
}

export type OperationVerdict =
  | {
      ok: true;
      calls: AccountCall[];
      /** Whether the bundler's paymaster pays; only a broadcast says for certain. */
      sponsored: boolean;
      /** The most the account itself could pay for the broadcast, in wei (0 when sponsored). */
      maxCostWei: bigint;
    }
  | { ok: false; reason: string };

const quantity = (value: unknown): bigint | null =>
  typeof value === "string" && /^0x[0-9a-fA-F]+$/.test(value) ? BigInt(value) : null;

const isZeroAddress = (value: unknown) =>
  typeof value !== "string" || !isAddress(value, { strict: false }) || /^0x0{40}$/i.test(value);

/**
 * Whether one bundler call's UserOperation stays inside the scope: the approved sender, chain and
 * EntryPoint 0.7, and only calls to the approved contracts with no value. The case's own check of
 * each call's data (`acceptsCall`) is applied by the gate on top of this.
 */
export function checkOperation(request: OperationRequest, scope: OperationScope): OperationVerdict {
  const { operation } = request;
  if (typeof request.entryPoint !== "string" || !isAddress(request.entryPoint, { strict: false }))
    return { ok: false, reason: "names no EntryPoint" };
  if (getAddress(request.entryPoint) !== ENTRY_POINT_07)
    return { ok: false, reason: "is for another EntryPoint" };
  if ("chainId" in request && quantity(request.chainId) !== BigInt(scope.chainId))
    return { ok: false, reason: "is for another chain" };
  const sender = operation.sender;
  if (typeof sender !== "string" || !isAddress(sender, { strict: false }))
    return { ok: false, reason: "names no sender" };
  if (getAddress(sender) !== getAddress(scope.sender))
    return { ok: false, reason: "is from another account" };
  // Kernel's v0.6 shape carries initCode; EntryPoint 0.7 operations name factory and factoryData.
  if ("initCode" in operation) return { ok: false, reason: "is not an EntryPoint 0.7 operation" };
  const calls = kernelCalls(operation.callData);
  if (!calls) return { ok: false, reason: "makes calls the gate cannot read" };
  for (const call of calls) {
    if (!scope.contracts.has(call.to))
      return { ok: false, reason: `calls ${call.to}, which this case did not name` };
    if (call.value !== 0n) return { ok: false, reason: "sends value" };
  }
  const sponsored = !isZeroAddress(operation.paymaster);
  if (sponsored) return { ok: true, calls, sponsored, maxCostWei: 0n };
  const gas = [
    operation.callGasLimit,
    operation.verificationGasLimit,
    operation.preVerificationGas,
  ].map(quantity);
  const fee = quantity(operation.maxFeePerGas);
  // Estimation and the paymaster's own calls come before the gas is set; only a broadcast pays.
  if (request.method.toLowerCase() !== SEND_OPERATION.toLowerCase())
    return { ok: true, calls, sponsored, maxCostWei: 0n };
  if (gas.some((part) => part === null) || fee === null)
    return { ok: false, reason: "names no gas or fee, so its cost cannot be checked" };
  const maxCostWei = (gas as bigint[]).reduce((sum, part) => sum + part, 0n) * fee;
  return { ok: true, calls, sponsored, maxCostWei };
}

/** The bundler's answer to a broadcast: the UserOperation hash, a refusal, or neither. */
export function sendOutcome(responseBody: string): { hash: Hex } | { refused: true } | null {
  let answer: unknown;
  try {
    answer = JSON.parse(responseBody);
  } catch {
    return null;
  }
  const one = Array.isArray(answer) && answer.length === 1 ? answer[0] : answer;
  if (typeof one !== "object" || one === null) return null;
  const { result, error } = one as { result?: unknown; error?: unknown };
  if (typeof result === "string" && /^0x[0-9a-fA-F]{64}$/.test(result))
    return { hash: result as Hex };
  if (typeof error === "object" && error !== null) return { refused: true };
  return null;
}
