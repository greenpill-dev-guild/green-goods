// Injected contract reads for the deployed read suites. A scenario's `extensions.chain` part names
// reads by chain, contract, function and exact arguments, and what each returns: a whole answer, or
// named fields changed on the real answer. The page's JSON-RPC eth_call requests are answered with
// that state wherever the read travels: alone, inside a JSON-RPC batch, or inside a Multicall3
// `aggregate3` call (wagmi batches every readContract into one). Every other call, method and
// argument goes to the real node unchanged.
//
// This handler never answers or alters a request that could write or sign: a message or batch that
// carries one is let through untouched, so the read-only guard in qa-test.ts decides it. A read the
// handler finds inside a call shape it does not decode (another multicall variant, a deployless
// call, a past block, a state override) throws, so the case fails instead of reading a wrong answer.
import type { Route } from "@playwright/test";
import {
  type Abi,
  type AbiFunction,
  decodeFunctionData,
  decodeFunctionResult,
  encodeFunctionData,
  encodeFunctionResult,
  getAbiItem,
  type Hex,
  multicall3Abi,
  toFunctionSelector,
} from "viem";
import type { RequestHandler } from "./qa-injection";

/** One contract read the scenario answers. */
export interface ChainRead {
  /** The chain this read is on, when it is not the part's chain. */
  chainId?: number;
  /** The contract the page calls. */
  address: string;
  /** An ABI that holds the function, such as one under packages/contracts/abis. */
  abi: Abi;
  functionName: string;
  /** The arguments, compared through their ABI encoding; other arguments read the real chain. */
  args?: readonly unknown[];
  /** The whole answer, in viem's shape for the function's outputs. */
  result?: unknown;
  /**
   * Named fields changed on the real answer of a function that returns one struct; nested structs
   * merge field by field. The rest of the answer stays as the chain holds it.
   */
  set?: Record<string, unknown>;
}

/** A scenario's `extensions.chain` part. */
export interface ChainReads {
  /**
   * The chain these reads are on, unless a read names its own; requests to other chains' nodes
   * read the real chain.
   */
  chainId: number;
  reads: ChainRead[];
}

/**
 * The JSON-RPC hosts the App and the Hub read through, by chain: the provider template and the
 * public fallback of packages/shared/src/utils/blockchain/chain-registry.ts. That module reads the
 * Vite environment, so the hosts are listed here; the unit test checks them against it.
 */
export const RPC_HOSTS: Record<string, number> = {
  "eth-mainnet.g.alchemy.com": 1,
  "ethereum-rpc.publicnode.com": 1,
  "arb-mainnet.g.alchemy.com": 42161,
  "arb1.arbitrum.io": 42161,
  "rpc.gnosischain.com": 100,
  "celo-mainnet.g.alchemy.com": 42220,
  "forno.celo.org": 42220,
  "opt-mainnet.g.alchemy.com": 10,
  "mainnet.optimism.io": 10,
  "polygon-mainnet.g.alchemy.com": 137,
  "polygon-rpc.com": 137,
  "eth-sepolia.g.alchemy.com": 11155111,
  "ethereum-sepolia.publicnode.com": 11155111,
};

/** Methods that send, sign or prepare a write. A message or batch with one is never touched. */
const NEVER_TOUCHED =
  /^(eth_send|eth_sign|personal_sign|eth_estimateGas|eth_createAccessList|eth_fillTransaction|wallet_|eth_accounts|eth_requestAccounts)/;
const LATEST_TAGS = new Set(["latest", "pending", "safe", "finalized"]);
const AGGREGATE3 = toFunctionSelector(
  getAbiItem({ abi: multicall3Abi, name: "aggregate3" }) as AbiFunction
);

class ChainReadUnsupported extends Error {}

function unsupported(message: string): never {
  throw new ChainReadUnsupported(`Injected chain state cannot answer this read: ${message}`);
}

interface PreparedRead {
  chainId: number;
  to: string;
  calldata: string;
  label: string;
  /** Whether the answer is built from the real one, so the call still goes to the node. */
  needsReal: boolean;
  answer(real?: Hex): Hex;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function merge(real: unknown, set: Record<string, unknown>, path: string): Record<string, unknown> {
  if (!isPlainObject(real)) unsupported(`${path} is not a struct, so it has no fields to change`);
  const out = { ...real };
  for (const [field, value] of Object.entries(set)) {
    if (!(field in real)) unsupported(`${path} has no field ${field}`);
    out[field] =
      isPlainObject(value) && isPlainObject(real[field])
        ? merge(real[field], value, `${path}.${field}`)
        : value;
  }
  return out;
}

function prepareRead(read: ChainRead, chainId: number): PreparedRead {
  const { abi, functionName, args = [] } = read;
  const label = `${functionName} on ${read.address}`;
  if ((read.result === undefined) === (read.set === undefined))
    throw new Error(`The injected read ${label} must name exactly one of result and set.`);
  const calldata = encodeFunctionData({ abi, functionName, args }).toLowerCase();
  const item = getAbiItem({ abi, name: functionName, args }) as AbiFunction;
  if (read.result !== undefined) {
    const encoded = encodeFunctionResult({
      abi: [item],
      functionName,
      result: read.result,
    } as never);
    return {
      chainId,
      to: read.address.toLowerCase(),
      calldata,
      label,
      needsReal: false,
      answer: () => encoded,
    };
  }
  if (item.outputs.length !== 1 || item.outputs[0].type !== "tuple")
    throw new Error(`The injected read ${label} changes fields, so it must return one struct.`);
  return {
    chainId,
    to: read.address.toLowerCase(),
    calldata,
    label,
    needsReal: true,
    answer(real) {
      if (!real || real === "0x") unsupported(`${label} returned nothing to change`);
      const decoded = decodeFunctionResult({ abi: [item], functionName, data: real } as never);
      return encodeFunctionResult({
        abi: [item],
        functionName,
        result: merge(decoded, read.set!, functionName),
      } as never);
    },
  };
}

const prepared = new WeakMap<object, PreparedRead[]>();

/** Checks a scenario's chain part and encodes its reads once. */
export function prepareChainReads(part: unknown): PreparedRead[] {
  if (!isPlainObject(part) || typeof part.chainId !== "number" || !Array.isArray(part.reads))
    throw new Error("The scenario's chain part must name a chainId and its reads.");
  const cached = prepared.get(part);
  if (cached) return cached;
  const reads = (part as unknown as ChainReads).reads.map((read) =>
    prepareRead(read, read.chainId ?? (part.chainId as number))
  );
  prepared.set(part, reads);
  return reads;
}

type Message = { jsonrpc?: string; id?: unknown; method?: unknown; params?: unknown };
type Reply = { jsonrpc?: string; id?: unknown; result?: unknown; error?: unknown };

/** How one eth_call is served: from here, or by the node with its answer then changed. */
type CallPlan = { local: Hex } | { forward: Message; finish(result: Hex): Hex } | undefined;

/** Fails when a call the handler does not decode carries an injected read inside it. */
function refuseHidden(data: string, reads: PreparedRead[], where: string): void {
  const hidden = reads.find(
    (read) => data.length > read.calldata.length && data.includes(read.calldata.slice(2))
  );
  if (hidden)
    unsupported(`${hidden.label} travels inside ${where}, which this handler does not decode`);
}

function checkBlock(params: unknown[], label: string): void {
  const block = params[1];
  if (block !== undefined && !(typeof block === "string" && LATEST_TAGS.has(block)))
    unsupported(`${label} is read at block ${JSON.stringify(block)}, not the latest`);
  if (params[2] !== undefined) unsupported(`${label} is read with a state override`);
}

function planCall(message: Message, chainId: number, reads: PreparedRead[]): CallPlan {
  const params = Array.isArray(message.params) ? message.params : [];
  const call = isPlainObject(params[0]) ? params[0] : undefined;
  const raw = call?.data ?? call?.input;
  if (!call || typeof raw !== "string") return undefined;
  const data = raw.toLowerCase();
  const onChain = reads.filter((read) => read.chainId === chainId);
  if (!onChain.length) return undefined;
  const to = typeof call.to === "string" ? call.to.toLowerCase() : undefined;
  if (!to) {
    refuseHidden(data, onChain, "a deployless call");
    return undefined;
  }
  const direct = onChain.find((read) => read.to === to && read.calldata === data);
  if (direct) {
    checkBlock(params, direct.label);
    return direct.needsReal
      ? { forward: message, finish: (real) => direct.answer(real) }
      : { local: direct.answer() };
  }
  if (!data.startsWith(AGGREGATE3)) {
    refuseHidden(data, onChain, `a call to ${to}`);
    return undefined;
  }
  let calls: readonly { target: Hex; allowFailure: boolean; callData: Hex }[];
  try {
    calls = decodeFunctionData({ abi: multicall3Abi, data: data as Hex }).args[0] as typeof calls;
  } catch {
    refuseHidden(data, onChain, "an aggregate3 call that does not decode");
    return undefined;
  }
  const matched = calls.map((inner) => {
    const target = inner.target.toLowerCase();
    const callData = inner.callData.toLowerCase();
    const read = onChain.find((r) => r.to === target && r.calldata === callData);
    if (!read) refuseHidden(callData, onChain, `a call to ${target} inside aggregate3`);
    return read;
  });
  if (!matched.some(Boolean)) return undefined;
  for (const read of matched) if (read) checkBlock(params, read.label);
  // The node still answers the calls the scenario does not change, and the real side of each
  // changed field; everything else is answered here.
  const sent = calls.flatMap((inner, index) =>
    matched[index]?.needsReal === false ? [] : [index]
  );
  const assemble = (real: readonly { success: boolean; returnData: Hex }[]): Hex => {
    const results = calls.map((_, index) => {
      const read = matched[index];
      const position = sent.indexOf(index);
      if (read && !read.needsReal) return { success: true, returnData: read.answer() };
      const answer = real[position];
      if (!answer) unsupported("the node's aggregate3 answer has fewer results than calls");
      if (!read) return answer;
      if (!answer.success)
        unsupported(`${read.label} reverted on the real chain, so it has no fields to change`);
      return { success: true, returnData: read.answer(answer.returnData) };
    });
    return encodeFunctionResult({
      abi: multicall3Abi,
      functionName: "aggregate3",
      result: results,
    });
  };
  if (!sent.length) return { local: assemble([]) };
  const forwardData = encodeFunctionData({
    abi: multicall3Abi,
    functionName: "aggregate3",
    args: [sent.map((index) => calls[index])],
  });
  return {
    forward: {
      ...message,
      params: [{ ...call, data: forwardData, input: undefined }, ...params.slice(1)],
    },
    finish: (real) =>
      assemble(
        decodeFunctionResult({
          abi: multicall3Abi,
          functionName: "aggregate3",
          data: real,
        }) as readonly {
          success: boolean;
          returnData: Hex;
        }[]
      ),
  };
}

function untouchable(message: unknown): boolean {
  return (
    isPlainObject(message) &&
    typeof message.method === "string" &&
    NEVER_TOUCHED.test(message.method)
  );
}

function planMessage(message: unknown, chainId: number, reads: PreparedRead[]): CallPlan {
  if (!isPlainObject(message) || message.method !== "eth_call") return undefined;
  return planCall(message as Message, chainId, reads);
}

function finishReply(reply: unknown, plan: Exclude<CallPlan, undefined>): unknown {
  if ("local" in plan) return plan.local;
  // The node's own error (a revert, a rate limit) reaches the page as the node sent it.
  if (!isPlainObject(reply) || reply.error !== undefined || typeof reply.result !== "string")
    return reply;
  return { ...reply, result: plan.finish(reply.result as Hex) };
}

/** What to send the node for one JSON-RPC body, and how to turn its reply into the page's. */
interface RpcPlan {
  /** The body for the node, or undefined when every read is answered here. */
  forward?: unknown;
  finish(reply: unknown): unknown;
}

/**
 * Plans a JSON-RPC body (one message or a batch) against the scenario's reads. Undefined when the
 * body carries no injected read, or carries a write or signature, so it goes on unchanged.
 */
export function planRpc(
  body: unknown,
  chainId: number,
  reads: PreparedRead[]
): RpcPlan | undefined {
  if (!Array.isArray(body)) {
    if (untouchable(body)) return undefined;
    const plan = planMessage(body, chainId, reads);
    if (!plan) return undefined;
    const id = (body as Message).id;
    if ("local" in plan) return { finish: () => ({ jsonrpc: "2.0", id, result: plan.local }) };
    return { forward: plan.forward, finish: (reply) => finishReply(reply, plan) };
  }
  if (body.some(untouchable)) return undefined;
  const plans = body.map((message) => planMessage(message, chainId, reads));
  if (!plans.some(Boolean)) return undefined;
  const forward = body.flatMap((message, index) => {
    const plan = plans[index];
    return !plan ? [message] : "forward" in plan ? [plan.forward] : [];
  });
  const ids = forward.map((message) => JSON.stringify((message as Message).id));
  if (new Set(ids).size !== ids.length) unsupported("a JSON-RPC batch repeats a message id");
  return {
    forward: forward.length ? forward : undefined,
    finish(reply) {
      // A node that rejects the whole batch answers with one error; the page sees that answer.
      if (forward.length && !Array.isArray(reply)) return reply;
      const byId = new Map(
        (Array.isArray(reply) ? (reply as Reply[]) : []).map((r) => [JSON.stringify(r?.id), r])
      );
      return body.map((message, index) => {
        const plan = plans[index];
        const id = (message as Message).id;
        if (plan && "local" in plan) return { jsonrpc: "2.0", id, result: plan.local };
        const answer = byId.get(JSON.stringify(id));
        if (!answer)
          unsupported(`the node's batch answer has no reply for id ${JSON.stringify(id)}`);
        return plan ? finishReply(answer, plan) : answer;
      });
    },
  };
}

function chainOf(url: URL): number | undefined {
  return url.protocol === "https:" ? RPC_HOSTS[url.hostname] : undefined;
}

export const chainHandler: RequestHandler = {
  name: "chain",
  matches: (url) => chainOf(url) !== undefined,
  async answer(route: Route, part: unknown) {
    const request = route.request();
    if (request.method() !== "POST") return false;
    const reads = prepareChainReads(part);
    let body: unknown;
    try {
      body = request.postDataJSON();
    } catch {
      return false;
    }
    const chainId = chainOf(new URL(request.url()));
    const plan = chainId === undefined ? undefined : planRpc(body, chainId, reads);
    if (!plan) return false;
    if (plan.forward === undefined) {
      const origin = request.headers().origin;
      await route.fulfill({
        status: 200,
        headers: origin ? { "access-control-allow-origin": origin } : undefined,
        json: plan.finish(undefined),
      });
      return true;
    }
    let response: Awaited<ReturnType<Route["fetch"]>>;
    try {
      response = await route.fetch({ postData: JSON.stringify(plan.forward) });
    } catch {
      // The page navigated or closed, or the node could not be reached: the read fails as it would.
      await route.abort("failed").catch(() => undefined);
      return true;
    }
    let reply: unknown;
    try {
      reply = await response.json();
    } catch {
      await route.fulfill({ response });
      return true;
    }
    await route.fulfill({ response, json: plan.finish(reply) });
    return true;
  },
};
