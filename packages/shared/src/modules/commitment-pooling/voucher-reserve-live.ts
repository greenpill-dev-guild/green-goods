/**
 * The live read of an issuing garden's reward reserve (PRD-1671): what its promised rewards draw
 * on, read from Gnosis, the indexer and the issuer's published reserve policy, and the Safe file
 * that raises what promised rewards may draw, within that policy's ceiling.
 *
 * The reserve is the issuer's own account on Gnosis. Promised rewards draw on it through the
 * reward adapter's finite allowance (`GnosisVoucherAdapter.executeDistribution`), so a reward the
 * allowance can't cover waits until the issuer raises it. Raising it creates no vouchers.
 *
 * @module modules/commitment-pooling/voucher-reserve-live
 */

import EntitlementABI from "@green-goods/contracts/abis/VoucherEntitlementModule.json";
import { getPublicClient } from "@wagmi/core";
import { type Abi, type Hex, encodeFunctionData, erc20Abi, keccak256, parseAbiItem } from "viem";
import { getWagmiConfig } from "../../config/appkit";
import type { Address } from "../../types/domain";
import { logger } from "../app/logger";
import { greenGoodsIndexer, type GraphQLReader } from "../data/graphql-client";
import { serviceAddress, serviceTuple, serviceUint } from "./service-access-chain-values";
import type { ServiceChainRead } from "./service-access-chain";
import type { ServiceLiveRoute } from "./service-access-live-config";
import { serviceLiveChain } from "./service-access-live-chain";
import { commitmentDocumentStore } from "./document-store";
import { parseCommitmentMetadata } from "./metadata";
import { SERVICE_ISSUER_ROUTES } from "./service-issuer-metadata";
import type { ServiceIssuerRoute } from "./service-issuer-types";
import {
  selectAllowanceRaise,
  type VoucherIssuerReserve,
  type VoucherReservePolicy,
  type VoucherReturnBasis,
} from "./voucher-console";

const MAX_UINT = (1n << 256n) - 1n;
const PROMISED_LIMIT = 100;
const POLICY_KIND = "green-goods:voucher-reserve-policy";
const APPROVAL = parseAbiItem(
  "event Approval(address indexed owner, address indexed spender, uint256 value)"
);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Where the reserve read reaches beyond the voucher route's own reads; tests replace each. */
export interface VoucherReserveSources {
  /** Contract reads on Arbitrum (promised rewards' terms) and Gnosis (the reserve). */
  read?: ServiceChainRead;
  /** The last amount the reserve approved for the adapter, from its `Approval` events; 0 if never. */
  lastApproval?: (input: {
    token: Address;
    owner: Address;
    spender: Address;
    fromBlock: bigint;
  }) => Promise<bigint>;
  /** The exact bytes at the policy's reference. */
  fetchPolicy?: (reference: string) => Promise<Uint8Array>;
  /** A promise's title from its metadata; null when it has none. */
  readTitle?: (metadataCID: string) => Promise<string | null>;
  issuerRoutes?: readonly ServiceIssuerRoute[];
}

async function defaultLastApproval(input: {
  token: Address;
  owner: Address;
  spender: Address;
  fromBlock: bigint;
}): Promise<bigint> {
  const client = getPublicClient(getWagmiConfig(), { chainId: 100 });
  if (!client || client.chain?.id !== 100) throw new Error("Gnosis reader unavailable");
  const logs = await client.getLogs({
    address: input.token,
    event: APPROVAL,
    args: { owner: input.owner, spender: input.spender },
    fromBlock: input.fromBlock,
    toBlock: "latest",
  });
  const last = logs.at(-1);
  return last?.args.value ?? 0n;
}

async function defaultFetchPolicy(reference: string): Promise<Uint8Array> {
  const response = await fetch(reference, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`Reserve policy fetch failed: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

async function defaultReadTitle(metadataCID: string): Promise<string | null> {
  return (
    parseCommitmentMetadata(await commitmentDocumentStore.readJson(metadataCID))?.title ?? null
  );
}

/** The issuer route that reviews this voucher's reserve, and the reserve's own asset in it. */
function issuerFor(
  routes: readonly ServiceIssuerRoute[],
  asset: { token: Address; issuer: Address }
) {
  for (const route of routes) {
    const issuer = route.assets.find(
      (candidate) =>
        same(candidate.token.address, asset.token) && same(candidate.ownerReserve, asset.issuer)
    );
    if (issuer) return { route, asset: issuer };
  }
  return null;
}

interface PolicyTerms {
  ceiling: bigint;
  terms: { version: bigint; returns: VoucherReturnBasis };
}

const decimal = (value: unknown) =>
  typeof value === "string" && /^(0|[1-9]\d*)$/.test(value) ? BigInt(value) : null;

/**
 * The policy document, version 1: `{ version: 1, kind: "green-goods:voucher-reserve-policy",
 * chainId: 100, token, issuer, ceiling, terms: { revision, returns: { kind, of } } }`, with the
 * ceiling and revision as decimal strings in the token's units. Anything else is no policy.
 */
export function parseVoucherReservePolicy(
  raw: unknown,
  asset: { token: Address; issuer: Address }
): PolicyTerms | null {
  if (!raw || typeof raw !== "object") return null;
  const doc = raw as Record<string, unknown>;
  const terms = doc.terms as Record<string, unknown> | undefined;
  const returns = terms?.returns as Record<string, unknown> | undefined;
  const ceiling = decimal(doc.ceiling);
  const revision = decimal(terms?.revision);
  const of = returns?.of;
  if (
    doc.version !== 1 ||
    doc.kind !== POLICY_KIND ||
    doc.chainId !== 100 ||
    typeof doc.token !== "string" ||
    !same(doc.token, asset.token) ||
    typeof doc.issuer !== "string" ||
    !same(doc.issuer, asset.issuer) ||
    ceiling === null ||
    ceiling === 0n ||
    ceiling >= MAX_UINT ||
    revision === null ||
    revision === 0n ||
    (returns?.kind !== "usable-hours" && returns?.kind !== "access-days") ||
    typeof of !== "number" ||
    !Number.isInteger(of) ||
    of <= 0
  )
    return null;
  return { ceiling, terms: { version: revision, returns: { kind: returns.kind, of } } };
}

/** Fetches the pinned policy, checks its bytes against the pinned digest, then its contents. */
async function readPolicy(
  pin: ServiceLiveRoute["assets"][number]["reservePolicy"],
  asset: { token: Address; issuer: Address },
  fetchPolicy: (reference: string) => Promise<Uint8Array>
): Promise<{ policy: VoucherReservePolicy; read: PolicyTerms | null }> {
  if (!pin) return { policy: { state: "missing" }, read: null };
  const unreadable = {
    policy: { state: "unreadable", reference: pin.reference },
    read: null,
  } as const;
  try {
    if (!pin.reference.startsWith("https://")) throw new Error("Reserve policy is not HTTPS");
    const bytes = await fetchPolicy(pin.reference);
    if (!same(keccak256(bytes), pin.digest)) throw new Error("Reserve policy digest mismatch");
    const read = parseVoucherReservePolicy(JSON.parse(new TextDecoder().decode(bytes)), asset);
    if (!read) throw new Error("Reserve policy document is malformed");
    return {
      policy: { state: "published", reference: pin.reference, digest: pin.digest },
      read,
    };
  } catch (error) {
    logger.warn("Voucher reserve policy is unreadable", { error, reference: pin.reference });
    return unreadable;
  }
}

interface PromisedReward {
  commitmentId: bigint;
  units: bigint;
  /** When its distribution was prepared: the reward is being sent. Null before. */
  preparedAt: number | null;
  recipient: Address | null;
  metadataCID: string | null;
}

/**
 * Open promises paying this voucher as a reward and not yet sent: approved earned terms in the
 * reviewed source module whose agreed issuer and token are this reserve's, on a promise that
 * hasn't ended, with no delivered distribution. Amounts come from the source module, never the
 * index. Null past the bounded read.
 */
async function readPromisedRewards(input: {
  reader: GraphQLReader;
  read: ServiceChainRead;
  sourceModule: Address;
  issuerAuthority: Address;
  reserve: Address;
  token: Address;
}): Promise<PromisedReward[] | null> {
  const { reader, read, sourceModule, issuerAuthority, reserve, token } = input;
  const module = sourceModule.toLowerCase();
  const terms = await reader.query<{ EarnedVoucherTerms: unknown[] }>(
    `query ReservePromisedTerms($chain: Int!, $module: String!, $authority: String!) {
      EarnedVoucherTerms(where: {chainId: {_eq: $chain}, moduleAddress: {_eq: $module}, issuerAuthority: {_eq: $authority}, approvedSeen: {_eq: true}}, order_by: {id: asc}, limit: ${PROMISED_LIMIT + 1}) {
        id chainId moduleAddress commitmentId
      }
    }`,
    { chain: 42161, module, authority: issuerAuthority.toLowerCase() },
    "reservePromisedTerms"
  );
  if (terms.error) throw terms.error;
  if (!Array.isArray(terms.data.EarnedVoucherTerms))
    throw new Error("Promised rewards unavailable");
  if (terms.data.EarnedVoucherTerms.length > PROMISED_LIMIT) return null;
  const ids = [
    ...new Set(
      terms.data.EarnedVoucherTerms.map((value) => {
        const row = serviceTuple(value, ["id", "chainId", "moduleAddress", "commitmentId"]);
        if (row.chainId !== 42161 || serviceAddress(row.moduleAddress) !== module)
          throw new Error("Promised reward scope mismatch");
        const id = decimal(row.commitmentId);
        if (id === null) throw new Error("Malformed promised reward");
        return id.toString();
      })
    ),
  ];
  if (!ids.length) return [];
  const rows = await reader.query<{ Commitment: unknown[]; EarnedVoucherDistribution: unknown[] }>(
    `query ReservePromises($chain: Int!, $module: String!, $ids: [numeric!]!, $keys: [String!]!) {
      Commitment(where: {id: {_in: $keys}}) { id chainId commitmentId state leadProvider counterparty metadataCID }
      EarnedVoucherDistribution(where: {chainId: {_eq: $chain}, moduleAddress: {_eq: $module}, commitmentId: {_in: $ids}, preparedSeen: {_eq: true}}) {
        id chainId moduleAddress commitmentId delivered preparedAt
      }
    }`,
    { chain: 42161, module, ids, keys: ids.map((id) => `42161-${id}`) },
    "reservePromises"
  );
  if (rows.error) throw rows.error;
  if (!Array.isArray(rows.data.Commitment) || !Array.isArray(rows.data.EarnedVoucherDistribution))
    throw new Error("Promised rewards unavailable");
  const promises = new Map(
    rows.data.Commitment.map((value) => {
      const row = serviceTuple(value, [
        "id",
        "chainId",
        "commitmentId",
        "state",
        "leadProvider",
        "counterparty",
        "metadataCID",
      ]);
      if (row.chainId !== 42161) throw new Error("Promised reward scope mismatch");
      return [String(row.commitmentId), row] as const;
    })
  );
  const distributions = new Map<string, ReturnType<typeof serviceTuple>>();
  for (const value of rows.data.EarnedVoucherDistribution) {
    const row = serviceTuple(value, [
      "id",
      "chainId",
      "moduleAddress",
      "commitmentId",
      "delivered",
      "preparedAt",
    ]);
    if (row.chainId !== 42161 || serviceAddress(row.moduleAddress) !== module)
      throw new Error("Promised reward scope mismatch");
    distributions.set(String(row.commitmentId), row);
  }
  const rewards = await Promise.all(
    ids.map(async (id): Promise<PromisedReward | null> => {
      const promise = promises.get(id);
      const distribution = distributions.get(id);
      if (promise?.state === "CANCELLED" || promise?.state === "EXPIRED") return null;
      if (distribution?.delivered === true) return null;
      const raw = await read({
        chainId: 42161,
        address: sourceModule,
        abi: EntitlementABI as Abi,
        functionName: "getTerms",
        args: [BigInt(id)],
      });
      const t = serviceTuple(raw, ["revision", "agreed", "termsHash", "issuerApproved", "frozen"]);
      const agreed = serviceTuple(t.agreed, ["issuer", "issuerAuthority", "token", "totalUnits"]);
      // Terms naming another reserve or token draw nothing from this one.
      if (
        !same(serviceAddress(agreed.issuer), reserve) ||
        !same(serviceAddress(agreed.token), token) ||
        !same(serviceAddress(agreed.issuerAuthority), issuerAuthority)
      )
        return null;
      const lead = promise?.leadProvider ?? promise?.counterparty;
      return {
        commitmentId: BigInt(id),
        units: serviceUint(agreed.totalUnits),
        preparedAt: typeof distribution?.preparedAt === "number" ? distribution.preparedAt : null,
        recipient: typeof lead === "string" ? serviceAddress(lead) : null,
        metadataCID: typeof promise?.metadataCID === "string" ? promise.metadataCID : null,
      };
    })
  );
  return rewards.filter((reward): reward is PromisedReward => reward !== null);
}

/** The oldest reward being sent that the allowance left can't cover: it waits, it isn't lost. */
async function waitingRewardFor(
  rewards: readonly PromisedReward[],
  left: bigint,
  readTitle: (metadataCID: string) => Promise<string | null>
): Promise<VoucherIssuerReserve["waitingReward"]> {
  const waiting = rewards
    .filter((reward) => reward.preparedAt !== null && reward.recipient && reward.units > left)
    .sort((a, b) => a.preparedAt! - b.preparedAt! || Number(a.commitmentId - b.commitmentId))[0];
  if (!waiting?.recipient) return null;
  const title = waiting.metadataCID
    ? await readTitle(waiting.metadataCID).catch((error: unknown) => {
        logger.warn("Waiting reward's title is unreadable", { error });
        return null;
      })
    : null;
  return { recipient: waiting.recipient, units: waiting.units, title: title ?? "" };
}

/**
 * The garden's own issuer reserve, or null when the garden issues no voucher in the reviewed
 * routes or its reserve can't be read on Gnosis. Promised rewards, the last approval and the
 * policy each read on their own: one missing leaves its own field empty, never the card.
 */
export async function readLiveVoucherReserve(
  input: { route: ServiceLiveRoute; garden: Address; openBookings: number },
  deps: VoucherReserveSources & { reader?: GraphQLReader } = {}
): Promise<VoucherIssuerReserve | null> {
  const asset = input.route.assets.find((a) => a.garden && same(a.garden, input.garden));
  if (!asset) return null;
  const issuerRoute = issuerFor(deps.issuerRoutes ?? SERVICE_ISSUER_ROUTES, asset);
  if (!issuerRoute) {
    logger.warn("Voucher reserve is outside the reviewed issuer routes", { token: asset.token });
    return null;
  }
  const read = deps.read ?? serviceLiveChain.read;
  const reader = deps.reader ?? greenGoodsIndexer;
  const reserve = issuerRoute.asset.ownerReserve;
  const token = issuerRoute.asset.token.address;
  const adapter = issuerRoute.route.adapter.address;
  const gnosis = (functionName: "balanceOf" | "allowance" | "totalSupply", args: unknown[]) =>
    read({ chainId: 100, address: token, abi: erc20Abi, functionName, args });
  let balances: [bigint, bigint, bigint];
  try {
    const [balance, left, supply] = await Promise.all([
      gnosis("balanceOf", [reserve]),
      gnosis("allowance", [reserve, adapter]),
      gnosis("totalSupply", []),
    ]);
    balances = [serviceUint(balance), serviceUint(left), serviceUint(supply)];
  } catch (error) {
    logger.warn("Voucher reserve is unreadable on Gnosis", { error, token });
    return null;
  }
  const [inReserve, left, issued] = balances;
  const [limit, promised, policy] = await Promise.all([
    (deps.lastApproval ?? defaultLastApproval)({
      token,
      owner: reserve,
      spender: adapter,
      fromBlock: issuerRoute.asset.token.receipt.blockNumber,
    }).catch((error: unknown) => {
      logger.warn("Voucher reserve's last approval is unreadable", { error, token });
      return null;
    }),
    readPromisedRewards({
      reader,
      read,
      sourceModule: issuerRoute.route.adapterSource.address,
      issuerAuthority: issuerRoute.asset.sourceAuthority,
      reserve,
      token,
    }).catch((error: unknown) => {
      logger.warn("Voucher reserve's promised rewards are unreadable", { error, token });
      return null;
    }),
    readPolicy(
      asset.reservePolicy,
      { token, issuer: reserve },
      deps.fetchPolicy ?? defaultFetchPolicy
    ),
  ]);
  return {
    issuer: {
      kind: "collective",
      name: asset.issuerName ?? asset.symbol,
      safe: asset.issuer,
      decimals: asset.decimals,
      chainId: 100,
      execution: "safe-file",
    },
    inReserve,
    promised: promised?.reduce((sum, reward) => sum + reward.units, 0n) ?? null,
    // The adapter's allowance serves every pool's promised rewards from this reserve.
    allowance: { garden: null, limit, left },
    openBookings: input.openBookings,
    terms: policy.read?.terms ?? null,
    cap: { issued, ceiling: policy.read?.ceiling ?? null },
    policy: policy.policy,
    waitingReward: promised
      ? await waitingRewardFor(promised, left, deps.readTitle ?? defaultReadTitle)
      : null,
  };
}

/** Why a new allowance can't be prepared; the dialog's checks say the same before it is sent. */
export class VoucherAllowanceRefused extends Error {
  constructor(
    readonly reason:
      | "policy-missing"
      | "above-ceiling"
      | "not-a-raise"
      | "short-of-waiting"
      | "reserve-changed"
  ) {
    super(`Voucher allowance refused: ${reason}`);
    this.name = "VoucherAllowanceRefused";
  }
}

/**
 * The Safe transaction that sets what promised rewards may draw from the reserve: the voucher's
 * `approve(adapter, allowance)`, from the issuer's reserve Safe on Gnosis. Read again first, and
 * prepared only for an allowance within the published ceiling. It creates no vouchers.
 */
export function prepareVoucherAllowanceTransaction(
  reserve: VoucherIssuerReserve,
  expected: VoucherIssuerReserve,
  allowance: bigint,
  adapter: Address,
  token: Address
): { to: Address; value: "0"; data: Hex } {
  if (
    !same(reserve.issuer.safe, expected.issuer.safe) ||
    reserve.issuer.chainId !== expected.issuer.chainId
  )
    throw new VoucherAllowanceRefused("reserve-changed");
  if (reserve.policy?.state !== "published" || reserve.cap.ceiling === null)
    throw new VoucherAllowanceRefused("policy-missing");
  const check = selectAllowanceRaise(reserve, allowance);
  if (!check.withinCeiling) throw new VoucherAllowanceRefused("above-ceiling");
  if (!check.coversWaiting) throw new VoucherAllowanceRefused("short-of-waiting");
  if (!check.valid) throw new VoucherAllowanceRefused("not-a-raise");
  return {
    to: token,
    value: "0",
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: "approve",
      args: [adapter, allowance],
    }),
  };
}

/** The reviewed adapter and token behind a reserve, for the Safe file's transaction. */
export function voucherReserveTargets(
  route: ServiceLiveRoute,
  garden: Address,
  issuerRoutes: readonly ServiceIssuerRoute[] = SERVICE_ISSUER_ROUTES
): { adapter: Address; token: Address } | null {
  const asset = route.assets.find((a) => a.garden && same(a.garden, garden));
  const issuer = asset ? issuerFor(issuerRoutes, asset) : null;
  return issuer
    ? { adapter: issuer.route.adapter.address, token: issuer.asset.token.address }
    : null;
}
