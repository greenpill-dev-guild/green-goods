import type { Route } from "@playwright/test";
import {
  decodeFunctionData,
  decodeFunctionResult,
  encodeFunctionData,
  encodeFunctionResult,
  erc20Abi,
  type Hex,
  multicall3Abi,
  parseAbi,
} from "viem";
import { describe, expect, it } from "vitest";
import { CHAIN_REGISTRY } from "../../packages/shared/src/utils/blockchain/chain-registry";
import {
  type ChainReads,
  chainHandler,
  planRpc,
  prepareChainReads,
  RPC_HOSTS,
} from "./qa-injection-chain";

const UNSUPPORTED = /^Injected chain state cannot answer this read/;
const USDC = "0xaf88d065e77c8cc2239327c5edb3a432268e5831";
const DAI = "0xda10009cbd5d07dd0cecc66161fc93d7c9000da1";
const MODULE = "0x15c8f6cf25aba2161cc04719b4c4a93c4146935d";
const MULTICALL = "0xca11bde05977b3631167028862be2a173976ca11";
const STEWARD = "0x1111111111111111111111111111111111111111";
const OTHER = "0x2222222222222222222222222222222222222222";

const recordAbi = parseAbi([
  "struct Consideration { uint8 rail; uint256 amount; }",
  "struct Record { uint8 state; Consideration consideration; }",
  "function recordOf(uint256 id) view returns (Record)",
]);

const part: ChainReads = {
  chainId: 42161,
  reads: [
    {
      address: USDC,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [STEWARD],
      result: 25_000_000n,
    },
    {
      address: MODULE,
      abi: recordAbi,
      functionName: "recordOf",
      args: [92n],
      set: { consideration: { rail: 2 } },
    },
  ],
};
const reads = prepareChainReads(part);

const balanceCall = (owner: string) =>
  encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [owner as Hex] });
const recordCall = (id: bigint) =>
  encodeFunctionData({ abi: recordAbi, functionName: "recordOf", args: [id] });
const realRecord = encodeFunctionResult({
  abi: recordAbi,
  functionName: "recordOf",
  result: { state: 5, consideration: { rail: 0, amount: 7n } },
});
const ethCall = (id: number, to: string, data: Hex, block: unknown = "latest") => ({
  jsonrpc: "2.0",
  id,
  method: "eth_call",
  params: [{ to, data }, block],
});
const aggregate = (calls: { target: string; callData: Hex }[]) =>
  encodeFunctionData({
    abi: multicall3Abi,
    functionName: "aggregate3",
    args: [
      calls.map((c) => ({ target: c.target as Hex, allowFailure: true, callData: c.callData })),
    ],
  });
const aggregateResult = (data: Hex) =>
  decodeFunctionResult({ abi: multicall3Abi, functionName: "aggregate3", data });

describe("planRpc", () => {
  it("answers a lone eth_call for the named contract and arguments, and leaves every other request alone", () => {
    const plan = planRpc(ethCall(4, USDC, balanceCall(STEWARD)), 42161, reads)!;
    expect(plan.forward).toBeUndefined();
    const reply = plan.finish(undefined) as { id: number; result: Hex };
    expect(reply.id).toBe(4);
    expect(
      decodeFunctionResult({ abi: erc20Abi, functionName: "balanceOf", data: reply.result })
    ).toBe(25_000_000n);

    const untouched = [
      ethCall(1, USDC, balanceCall(OTHER)),
      ethCall(1, DAI, balanceCall(STEWARD)),
      { jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] },
      {
        jsonrpc: "2.0",
        id: 1,
        method: "eth_estimateGas",
        params: [{ to: USDC, data: balanceCall(STEWARD) }],
      },
    ];
    for (const body of untouched) expect(planRpc(body, 42161, reads)).toBeUndefined();
    // The same read on another chain's node is that chain's real answer.
    expect(planRpc(ethCall(1, USDC, balanceCall(STEWARD)), 42220, reads)).toBeUndefined();
  });

  it("answers a read that names its own chain on that chain's node only", () => {
    const elsewhere = prepareChainReads({
      chainId: 42161,
      reads: [
        {
          chainId: 1,
          address: DAI,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [STEWARD],
          result: 7n,
        },
      ],
    });
    const plan = planRpc(ethCall(3, DAI, balanceCall(STEWARD)), 1, elsewhere)!;
    const reply = plan.finish(undefined) as { result: Hex };
    expect(
      decodeFunctionResult({ abi: erc20Abi, functionName: "balanceOf", data: reply.result })
    ).toBe(7n);
    expect(planRpc(ethCall(3, DAI, balanceCall(STEWARD)), 42161, elsewhere)).toBeUndefined();
  });

  it("answers its part of a JSON-RPC batch, sends the rest to the node and keeps the page's order", () => {
    const body = [
      { jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] },
      ethCall(2, USDC, balanceCall(STEWARD)),
      ethCall(3, MODULE, recordCall(92n)),
    ];
    const plan = planRpc(body, 42161, reads)!;
    expect(plan.forward).toEqual([body[0], body[2]]);
    const reply = plan.finish([
      { jsonrpc: "2.0", id: 3, result: realRecord },
      { jsonrpc: "2.0", id: 1, result: "0x10" },
    ]) as { id: number; result: Hex }[];
    expect(reply.map((r) => r.id)).toEqual([1, 2, 3]);
    expect(reply[0].result).toBe("0x10");
    expect(
      decodeFunctionResult({ abi: erc20Abi, functionName: "balanceOf", data: reply[1].result })
    ).toBe(25_000_000n);
    expect(
      decodeFunctionResult({ abi: recordAbi, functionName: "recordOf", data: reply[2].result })
    ).toEqual({ state: 5, consideration: { rail: 2, amount: 7n } });
    // A batch that carries a write is never touched, so the read-only guard sees all of it.
    expect(
      planRpc(
        [...body, { jsonrpc: "2.0", id: 9, method: "eth_sendRawTransaction", params: ["0x01"] }],
        42161,
        reads
      )
    ).toBeUndefined();
  });

  it("answers reads inside aggregate3 and asks the node only for the calls it does not answer whole", () => {
    const calls = [
      { target: USDC, callData: balanceCall(STEWARD) },
      { target: DAI, callData: balanceCall(STEWARD) },
      { target: MODULE, callData: recordCall(92n) },
    ];
    const plan = planRpc(ethCall(7, MULTICALL, aggregate(calls)), 42161, reads)!;
    const forwarded = plan.forward as { id: number; params: [{ data: Hex }, string] };
    expect(forwarded.id).toBe(7);
    expect(forwarded.params[1]).toBe("latest");
    const sent = decodeFunctionData({ abi: multicall3Abi, data: forwarded.params[0].data })
      .args[0] as readonly { target: string }[];
    expect(sent.map((c) => c.target.toLowerCase())).toEqual([DAI, MODULE]);

    const daiBalance = encodeFunctionResult({
      abi: erc20Abi,
      functionName: "balanceOf",
      result: 3n,
    });
    const reply = plan.finish({
      jsonrpc: "2.0",
      id: 7,
      result: encodeFunctionResult({
        abi: multicall3Abi,
        functionName: "aggregate3",
        result: [
          { success: true, returnData: daiBalance },
          { success: true, returnData: realRecord },
        ],
      }),
    }) as { result: Hex };
    const results = aggregateResult(reply.result);
    expect(results.map((r) => r.success)).toEqual([true, true, true]);
    expect(
      decodeFunctionResult({
        abi: erc20Abi,
        functionName: "balanceOf",
        data: results[0].returnData,
      })
    ).toBe(25_000_000n);
    expect(results[1].returnData).toBe(daiBalance);
    expect(
      decodeFunctionResult({
        abi: recordAbi,
        functionName: "recordOf",
        data: results[2].returnData,
      })
    ).toEqual({ state: 5, consideration: { rail: 2, amount: 7n } });

    // Every call answered here: nothing goes to the node.
    const local = planRpc(ethCall(8, MULTICALL, aggregate([calls[0]])), 42161, reads)!;
    expect(local.forward).toBeUndefined();
    expect(aggregateResult((local.finish(undefined) as { result: Hex }).result)).toHaveLength(1);
  });

  it("refuses a read it cannot answer faithfully", () => {
    const tryAggregate = parseAbi([
      "struct Call { address target; bytes callData; }",
      "function tryAggregate(bool requireSuccess, Call[] calls) returns ((bool success, bytes returnData)[])",
    ]);
    const hidden = encodeFunctionData({
      abi: tryAggregate,
      functionName: "tryAggregate",
      args: [false, [{ target: USDC, callData: balanceCall(STEWARD) }]],
    });
    const refused = [
      ethCall(1, USDC, balanceCall(STEWARD), "0x10"),
      {
        ...ethCall(1, USDC, balanceCall(STEWARD)),
        params: [{ to: USDC, data: balanceCall(STEWARD) }, "latest", { [USDC]: {} }],
      },
      ethCall(1, MULTICALL, hidden),
    ];
    for (const body of refused) expect(() => planRpc(body, 42161, reads)).toThrow(UNSUPPORTED);

    // A changed field on a read that reverted on the real chain has nothing to change.
    const plan = planRpc(
      ethCall(2, MULTICALL, aggregate([{ target: MODULE, callData: recordCall(92n) }])),
      42161,
      reads
    )!;
    const reverted = encodeFunctionResult({
      abi: multicall3Abi,
      functionName: "aggregate3",
      result: [{ success: false, returnData: "0x" }],
    });
    expect(() => plan.finish({ jsonrpc: "2.0", id: 2, result: reverted })).toThrow(UNSUPPORTED);
    expect(() =>
      prepareChainReads({
        chainId: 42161,
        reads: [{ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [STEWARD] }],
      })
    ).toThrow(/exactly one of result and set/);
  });
});

function fakeRoute(body: unknown, node?: (sent: unknown) => unknown) {
  const fulfilled: Record<string, unknown>[] = [];
  const sent: unknown[] = [];
  const route = {
    request: () => ({
      method: () => "POST",
      url: () => "https://arb-mainnet.g.alchemy.com/v2/key",
      postDataJSON: () => body,
      headers: () => ({ origin: "https://beta.hub.greengoods.app" }),
    }),
    fetch: async ({ postData }: { postData: string }) => {
      sent.push(JSON.parse(postData));
      const reply = node!(JSON.parse(postData));
      return { json: async () => reply };
    },
    fulfill: async (options: Record<string, unknown>) => {
      fulfilled.push(options);
    },
    abort: async () => undefined,
  };
  return { route: route as unknown as Route, fulfilled, sent };
}

describe("chainHandler", () => {
  it("claims only known JSON-RPC hosts and serves the page through the route", async () => {
    expect(chainHandler.matches(new URL("https://arb1.arbitrum.io/rpc"))).toBe(true);
    expect(chainHandler.matches(new URL("https://indexer.hyperindex.xyz/x/v1/graphql"))).toBe(
      false
    );

    const local = fakeRoute(ethCall(5, USDC, balanceCall(STEWARD)));
    expect(await chainHandler.answer(local.route, part)).toBe(true);
    expect(local.sent).toEqual([]);
    expect(local.fulfilled[0].headers).toEqual({
      "access-control-allow-origin": "https://beta.hub.greengoods.app",
    });
    expect((local.fulfilled[0].json as { id: number }).id).toBe(5);

    const forwarded = fakeRoute(ethCall(6, MODULE, recordCall(92n)), (sent) => ({
      jsonrpc: "2.0",
      id: (sent as { id: number }).id,
      result: realRecord,
    }));
    expect(await chainHandler.answer(forwarded.route, part)).toBe(true);
    expect(forwarded.sent).toHaveLength(1);
    const answer = forwarded.fulfilled[0].json as { result: Hex };
    expect(
      decodeFunctionResult({ abi: recordAbi, functionName: "recordOf", data: answer.result })
    ).toEqual({ state: 5, consideration: { rail: 2, amount: 7n } });

    const write = fakeRoute({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_sendRawTransaction",
      params: [],
    });
    expect(await chainHandler.answer(write.route, part)).toBe(false);
    expect(write.fulfilled).toEqual([]);
  });

  it("knows every JSON-RPC host the chain registry reads through", () => {
    const hosts = Object.entries(CHAIN_REGISTRY).flatMap(([chainId, config]) =>
      [config.rpcTemplate, config.publicRpcUrl]
        .filter((url): url is string => Boolean(url?.startsWith("https://")))
        .map((url) => [new URL(url).hostname, Number(chainId)] as const)
    );
    expect(hosts.length).toBeGreaterThan(0);
    for (const [host, chainId] of hosts) expect([host, RPC_HOSTS[host]]).toEqual([host, chainId]);
  });
});
