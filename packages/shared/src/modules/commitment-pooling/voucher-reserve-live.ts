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

import { getPublicClient } from "@wagmi/core";
import {
  type Hex,
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  parseAbi,
  parseAbiItem,
} from "viem";
import { getWagmiConfig } from "../../config/appkit";
import type { Address } from "../../types/domain";
import { logger } from "../app/logger";
import { greenGoodsIndexer, type GraphQLReader } from "../data/graphql-client";
import { serviceUint } from "./service-access-chain-values";
import type { ServiceChainRead } from "./service-access-chain";
import type { ServiceLiveRoute } from "./service-access-live-config";
import { serviceLiveChain } from "./service-access-live-chain";
import { SERVICE_ISSUER_ROUTES } from "./service-issuer-metadata";
import type { ServiceIssuerRoute } from "./service-issuer-types";
import { defaultFetchPolicy, readVoucherReservePolicy } from "./voucher-reserve-policy";
import {
  defaultReadTitle,
  readPromisedRewards,
  waitingRewardFor,
} from "./voucher-reserve-promised";
import {
  selectAllowanceRaise,
  type VoucherAllowanceRefusal,
  type VoucherIssuerReserve,
  type VoucherReturnBasis,
} from "./voucher-console";

const APPROVAL = parseAbiItem(
  "event Approval(address indexed owner, address indexed spender, uint256 value)"
);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Where the reserve read reaches beyond the voucher route's own reads; tests replace each. */
export interface VoucherReserveSources {
  /** Contract reads on Arbitrum (promised rewards' terms) and Gnosis (the reserve). */
  read?: ServiceChainRead;
  /**
   * The amount the reserve Safe itself last approved for the adapter: the `approve` call in its
   * own transaction, never an `Approval` event's value, which a spend can emit too. 0 if it never
   * approved; null when its latest approval can't be decoded.
   */
  safeApproval?: (input: {
    token: Address;
    owner: Address;
    spender: Address;
    fromBlock: bigint;
  }) => Promise<bigint | null>;
  /** The exact bytes at the policy's reference. */
  fetchPolicy?: (reference: string) => Promise<Uint8Array>;
  /** A promise's title from its metadata; null when it has none. */
  readTitle?: (metadataCID: string) => Promise<string | null>;
  issuerRoutes?: readonly ServiceIssuerRoute[];
}

const SAFE_EXEC = parseAbi([
  "function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures)",
]);

/** The `approve(spender, amount)` in a call to the token, or null when it is something else. */
function approvedAmount(data: Hex, spender: Address): bigint | null {
  try {
    const call = decodeFunctionData({ abi: erc20Abi, data });
    return call.functionName === "approve" && same(call.args[0], spender) ? call.args[1] : null;
  } catch {
    return null;
  }
}

/**
 * The reserve Safe's own approve: newest `Approval` first, the transaction that emitted it is
 * decoded, a direct `approve` to the token or a Safe `execTransaction` calling it. An approval
 * that decodes neither way (a batch, or one a spend emitted) is passed over.
 */
async function defaultSafeApproval(input: {
  token: Address;
  owner: Address;
  spender: Address;
  fromBlock: bigint;
}): Promise<bigint | null> {
  const client = getPublicClient(getWagmiConfig(), { chainId: 100 });
  if (!client || client.chain?.id !== 100) throw new Error("Gnosis reader unavailable");
  const logs = await client.getLogs({
    address: input.token,
    event: APPROVAL,
    args: { owner: input.owner, spender: input.spender },
    fromBlock: input.fromBlock,
    toBlock: "latest",
  });
  if (!logs.length) return 0n;
  for (const log of [...logs].reverse()) {
    const tx = await client.getTransaction({ hash: log.transactionHash });
    if (tx.to && same(tx.to, input.token)) {
      const amount = approvedAmount(tx.input, input.spender);
      if (amount !== null) return amount;
    }
    if (tx.to && same(tx.to, input.owner)) {
      try {
        const exec = decodeFunctionData({ abi: SAFE_EXEC, data: tx.input });
        const [to, , data, operation] = exec.args;
        if (same(to, input.token) && operation === 0) {
          const amount = approvedAmount(data, input.spender);
          if (amount !== null) return amount;
        }
      } catch {
        // Not a Safe transaction: the next approval back may be.
      }
    }
  }
  return null;
}

/** The returns basis an offer's unit implies: hours come back by usable time, days by access. */
function returnsOf(offer: { unitLabel: string; serviceUnits: bigint }): VoucherReturnBasis | null {
  const of = Number(offer.serviceUnits);
  if (!Number.isInteger(of) || of <= 0) return null;
  const unit = offer.unitLabel.toLowerCase();
  return unit.includes("hour")
    ? { kind: "usable-hours", of }
    : unit.includes("day")
      ? { kind: "access-days", of }
      : null;
}

/** The terms the issuer's live offers share, "varies" when they differ, null with none read. */
function sharedTerms(
  offers: readonly { revision: bigint; unitLabel: string; serviceUnits: bigint }[]
): VoucherIssuerReserve["terms"] {
  if (!offers.length) return null;
  const [first, ...rest] = offers.map((offer) => ({ offer, returns: returnsOf(offer) }));
  if (!first!.returns) return "varies";
  const shared = rest.every(
    ({ offer, returns }) =>
      returns?.kind === first!.returns!.kind &&
      returns.of === first!.returns!.of &&
      offer.revision === first!.offer.revision
  );
  return shared ? { version: first!.offer.revision, returns: first!.returns } : "varies";
}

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

export async function readLiveVoucherReserve(
  input: {
    route: ServiceLiveRoute;
    garden: Address;
    openBookings: number;
    /** The issuer's live offers the console read, for the terms they share. */
    offers?: readonly { revision: bigint; unitLabel: string; serviceUnits: bigint }[];
  },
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
    (deps.safeApproval ?? defaultSafeApproval)({
      token,
      owner: reserve,
      spender: adapter,
      fromBlock: issuerRoute.asset.token.receipt.blockNumber,
    }).catch((error: unknown) => {
      logger.warn("Voucher reserve's Safe approval is unreadable", { error, token });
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
    readVoucherReservePolicy(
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
    allowance: { garden: null, limit, left, ceiling: policy.read?.allowanceCeiling ?? null },
    openBookings: input.openBookings,
    terms: sharedTerms(input.offers ?? []),
    cap: { issued, ceiling: policy.read?.ceiling ?? null },
    policy: policy.policy,
    waitingReward: promised
      ? await waitingRewardFor(promised, left, deps.readTitle ?? defaultReadTitle)
      : null,
  };
}

/** Why a new allowance can't be prepared; the dialog's checks say the same before it is sent. */
export class VoucherAllowanceRefused extends Error {
  constructor(readonly reason: VoucherAllowanceRefusal | "reserve-changed") {
    super(`Voucher allowance refused: ${reason}`);
    this.name = "VoucherAllowanceRefused";
  }
}

/**
 * The Safe transaction that sets what promised rewards may draw from the reserve: the voucher's
 * `approve(adapter, allowance)`, from the issuer's reserve Safe on Gnosis. Read again first, and
 * prepared only when `selectAllowanceRaise` allows it. It creates no vouchers.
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
  // The same checks the dialog shows, on the reserve as read again now.
  const { refusal } = selectAllowanceRaise(reserve, allowance);
  if (refusal) throw new VoucherAllowanceRefused(refusal);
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
