import {
  type Address,
  encodeAbiParameters,
  encodeFunctionData,
  encodePacked,
  getAddress,
  type Hex,
  pad,
  parseAbi,
} from "viem";
import { describe, expect, it } from "vitest";
import {
  bundlerCalls,
  checkOperation,
  ENTRY_POINT_07,
  kernelCalls,
  type OperationRequest,
  sendOutcome,
} from "./qa-user-operation";

// Synthetic fixtures only: addresses that belong to no garden, account or contract in use.
const ACCOUNT = getAddress("0x00000000000000000000000000000000000000a1");
const POOL = getAddress("0x00000000000000000000000000000000000000c3");
const OTHER = getAddress("0x00000000000000000000000000000000000000d4");
const PAYMASTER = "0x00000000000000000000000000000000000000e5";
const CLAIM = "0x7da91c730000000000000000000000000000000000000000000000000000000000000005" as Hex;

const kernel = parseAbi(["function execute(bytes32 execMode, bytes executionCalldata)"]);
const mode = (callType: string, execType = "00", rest = "00".repeat(30)) =>
  `0x${callType}${execType}${rest}` as Hex;
const single = (to: Address, value: bigint, data: Hex, execMode = mode("00")) =>
  encodeFunctionData({
    abi: kernel,
    functionName: "execute",
    args: [execMode, encodePacked(["address", "uint256", "bytes"], [to, value, data])],
  });
const batch = (calls: { target: Address; value: bigint; callData: Hex }[]) =>
  encodeFunctionData({
    abi: kernel,
    functionName: "execute",
    args: [
      mode("01"),
      encodeAbiParameters(
        [
          {
            type: "tuple[]",
            components: [
              { name: "target", type: "address" },
              { name: "value", type: "uint256" },
              { name: "callData", type: "bytes" },
            ],
          },
        ],
        [calls]
      ),
    ],
  });

const scope = { sender: ACCOUNT, chainId: 42161, contracts: new Set([POOL]) };
const operation = (over: Record<string, unknown> = {}) => ({
  sender: ACCOUNT,
  nonce: "0x0",
  callData: single(POOL, 0n, CLAIM),
  callGasLimit: "0x10000",
  verificationGasLimit: "0x20000",
  preVerificationGas: "0x30000",
  maxFeePerGas: "0x10",
  maxPriorityFeePerGas: "0x1",
  signature: "0x",
  ...over,
});
const request = (
  method: string,
  over: Record<string, unknown> = {},
  extra: Partial<OperationRequest> = {}
): OperationRequest => ({
  method,
  operation: operation(over),
  entryPoint: ENTRY_POINT_07,
  ...extra,
});

describe("a Kernel account's calls", () => {
  it("reads a single call and a batch as the App's account encodes them", () => {
    expect(kernelCalls(single(POOL, 0n, CLAIM))).toEqual([{ to: POOL, value: 0n, data: CLAIM }]);
    expect(kernelCalls(single(POOL, 7n, "0x"))).toEqual([{ to: POOL, value: 7n, data: "0x" }]);
    expect(
      kernelCalls(
        batch([
          { target: POOL, value: 0n, callData: CLAIM },
          { target: OTHER, value: 1n, callData: "0x1234" },
        ])
      )
    ).toEqual([
      { to: POOL, value: 0n, data: CLAIM },
      { to: OTHER, value: 1n, data: "0x1234" },
    ]);
  });

  it("reads nothing from a delegate or static call, a try-execute, a non-empty mode or other bytes", () => {
    for (const execMode of [
      mode("ff"),
      mode("fe"),
      mode("00", "01"),
      mode("00", "00", `${"00".repeat(29)}01`),
    ])
      expect(kernelCalls(single(POOL, 0n, CLAIM, execMode))).toBeNull();
    expect(kernelCalls(CLAIM)).toBeNull();
    expect(kernelCalls("0xe9ae5c53")).toBeNull();
    expect(kernelCalls(42)).toBeNull();
    expect(kernelCalls(batch([]))).toBeNull();
  });
});

describe("a bundler request's UserOperations", () => {
  it("sorts the calls that carry an operation from the bundler's reads", () => {
    const body = JSON.stringify([
      { jsonrpc: "2.0", id: 1, method: "pimlico_getUserOperationGasPrice", params: [] },
      {
        jsonrpc: "2.0",
        id: 2,
        method: "pm_getPaymasterStubData",
        params: [operation(), ENTRY_POINT_07, "0xa4b1", {}],
      },
    ]);
    const calls = bundlerCalls(body);
    expect(calls?.others).toEqual(["pimlico_getUserOperationGasPrice"]);
    expect(calls?.operations).toEqual([
      {
        method: "pm_getPaymasterStubData",
        operation: operation(),
        entryPoint: ENTRY_POINT_07,
        chainId: "0xa4b1",
      },
    ]);
    expect(bundlerCalls("not json")).toBeNull();
    expect(bundlerCalls(JSON.stringify({ query: "{ x }" }))).toBeNull();
    expect(bundlerCalls(null)).toBeNull();
  });

  it("passes only the approved account's calls to the named contracts, with no value", () => {
    expect(checkOperation(request("eth_estimateUserOperationGas"), scope)).toMatchObject({
      ok: true,
      calls: [{ to: POOL, value: 0n, data: CLAIM }],
    });
    const refusals: [OperationRequest, string][] = [
      [request("eth_sendUserOperation", { sender: OTHER }), "is from another account"],
      [request("eth_sendUserOperation", {}, { entryPoint: OTHER }), "is for another EntryPoint"],
      [request("pm_getPaymasterData", {}, { chainId: "0x1" }), "is for another chain"],
      [
        request("eth_sendUserOperation", { callData: single(OTHER, 0n, CLAIM) }),
        `calls ${OTHER}, which this case did not name`,
      ],
      [request("eth_sendUserOperation", { callData: single(POOL, 1n, CLAIM) }), "sends value"],
      [
        request("eth_sendUserOperation", {
          callData: batch([
            { target: POOL, value: 0n, callData: CLAIM },
            { target: OTHER, value: 0n, callData: CLAIM },
          ]),
        }),
        `calls ${OTHER}, which this case did not name`,
      ],
      [request("eth_sendUserOperation", { initCode: "0x" }), "is not an EntryPoint 0.7 operation"],
      [request("eth_sendUserOperation", { callData: CLAIM }), "makes calls the gate cannot read"],
    ];
    for (const [call, reason] of refusals)
      expect(checkOperation(call, scope)).toEqual({ ok: false, reason });
  });

  it("costs the account nothing when sponsored, and at most its gas times its fee otherwise", () => {
    expect(
      checkOperation(request("eth_sendUserOperation", { paymaster: PAYMASTER }), scope)
    ).toMatchObject({ ok: true, sponsored: true, maxCostWei: 0n });
    expect(checkOperation(request("eth_sendUserOperation"), scope)).toMatchObject({
      ok: true,
      sponsored: false,
      maxCostWei: (0x10000n + 0x20000n + 0x30000n) * 0x10n,
    });
    expect(
      checkOperation(
        request("eth_sendUserOperation", { paymaster: pad("0x0", { size: 20 }) }),
        scope
      )
    ).toMatchObject({ sponsored: false });
    expect(
      checkOperation(request("eth_sendUserOperation", { maxFeePerGas: undefined }), scope)
    ).toEqual({ ok: false, reason: "names no gas or fee, so its cost cannot be checked" });
    // Before the gas is set, estimation is not a broadcast and costs nothing.
    expect(
      checkOperation(request("eth_estimateUserOperationGas", { callGasLimit: undefined }), scope)
    ).toMatchObject({ ok: true, maxCostWei: 0n });
  });

  it("reads a broadcast's answer as a hash, a refusal, or neither", () => {
    const hash = `0x${"ab".repeat(32)}`;
    expect(sendOutcome(JSON.stringify({ jsonrpc: "2.0", id: 1, result: hash }))).toEqual({ hash });
    expect(
      sendOutcome(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32500, message: "AA" } }))
    ).toEqual({ refused: true });
    expect(sendOutcome(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x12" }))).toBeNull();
    expect(sendOutcome("<html>502</html>")).toBeNull();
  });
});
