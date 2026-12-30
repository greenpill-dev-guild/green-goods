import { compareAddresses } from "../../utils/blockchain/address";
import type { Hex, PublicClient } from "viem";
import { createPublicClientForChain } from "../../config/pimlico";
import type { Address } from "../../types/domain";
import { logger } from "../app/logger";
import type { getGardenRoleChanges } from "../data/garden-member-history";
import { greenGoodsIndexer, type GraphQLReader } from "../data/graphql-client";
import { LEDGER_MAX_AGE_SECONDS, ledgerAgeSeconds } from "./data-pool-funding-freshness";
import { queryProcessedBlocks } from "./data-pool-funding-indexed-queries";
import { SERVICE_LIVE_ROUTES, type ServiceLiveRoute } from "./service-access-live-config";
import {
  hydrateLiveVoucherSnapshot,
  serviceLiveChain,
  verifyServiceLiveRoute,
  type ServiceLiveChain,
} from "./service-access-live-chain";
import { createServiceAccessReadRepository } from "./service-access-read-repository";
import type { ServiceAccessKey, ServiceAccessSnapshot } from "./service-access-types";
import type { ServiceVoucherSetup } from "./service-access-voucher-types";
import type { ServiceIssuerRoute } from "./service-issuer-types";
import type { VoucherIssuer } from "./voucher-console";
import type { VoucherReserveSources } from "./voucher-reserve-live";

export interface Dependencies {
  routes?: readonly ServiceLiveRoute[];
  chain?: ServiceLiveChain;
  reader?: GraphQLReader;
  readSnapshot?: (key: ServiceAccessKey) => Promise<ServiceAccessSnapshot>;
  /** Reads when the indexer's last processed block was made, for discovery freshness. */
  createClient?: (chainId: number) => PublicClient;
  /** Seconds since the epoch; the device clock by default. */
  now?: number;
  /** The reviewed issuer catalogs, which say which vouchers redeem for hub visits. */
  issuerRoutes?: readonly ServiceIssuerRoute[];
  /** An evidence document by CID, for hub-day visit reports; the document store by default. */
  readJson?: (cid: string, options?: { timeoutMs?: number }) => Promise<unknown>;
  /** A garden's role changes, newest first, for who may report a visit; the index by default. */
  roleChanges?: (scope: {
    garden: Address;
    chainId: number;
  }) => ReturnType<typeof getGardenRoleChanges>;
  /** The reserve's sources beyond the route's own reads (PRD-1671). */
  reserve?: VoucherReserveSources;
}
export const issuerFor = (
  route: ServiceLiveRoute,
  setup: ServiceVoucherSetup
): Extract<VoucherIssuer, { kind: "collective" }> => {
  const asset = route.assets.find(
    (asset) =>
      compareAddresses(asset.token, setup.authorization.token) &&
      compareAddresses(asset.issuer, setup.authorization.issuer)
  );
  if (!asset) throw new Error("Booking issuer is outside the reviewed route");
  return {
    kind: "collective",
    name: asset.issuerName ?? asset.symbol,
    safe: asset.issuer,
    decimals: asset.decimals,
    chainId: 100,
    execution: "safe-file",
  };
};

export async function context(input: { chainId: number; garden: Address }, deps: Dependencies) {
  const route = (deps.routes ?? SERVICE_LIVE_ROUTES).find((r) => r.sourceChainId === input.chainId);
  if (!route) return null;
  const chain = deps.chain ?? serviceLiveChain;
  const reader = deps.reader ?? greenGoodsIndexer;
  await verifyServiceLiveRoute(route, chain);
  const read =
    deps.readSnapshot ??
    createServiceAccessReadRepository(reader, { read: chain.read }).getServiceAccess;
  const booking = async (commitmentId: bigint, buyer: Address, setupId?: Hex) => {
    const snapshot = await read({
      sourceChainId: route.sourceChainId,
      coreModule: route.core.address,
      commitmentId,
      buyer,
    });
    if (
      snapshot.evidence !== "onchain" ||
      snapshot.mode !== "voucher" ||
      snapshot.key.commitmentId !== commitmentId ||
      !compareAddresses(snapshot.key.buyer, buyer) ||
      !compareAddresses(snapshot.key.coreModule, route.core.address) ||
      snapshot.key.sourceChainId !== route.sourceChainId ||
      !snapshot.offer ||
      !compareAddresses(snapshot.offer.providerGarden, input.garden) ||
      snapshot.capabilities.reasons.includes("authoritative-read-failed")
    )
      throw new Error("Canonical voucher offer unavailable");
    await hydrateLiveVoucherSnapshot(snapshot, route, chain);
    const setup = snapshot.voucherSetups.find(
      (row) => row.setupId === (setupId ?? snapshot.currentVoucherSetupId)
    );
    if (
      !setup ||
      !compareAddresses(setup.authorization.providerGarden, input.garden) ||
      setup.authorization.commitmentId !== commitmentId ||
      !compareAddresses(setup.authorization.buyer, buyer)
    )
      throw new Error("Canonical voucher setup unavailable");
    return { snapshot, setup };
  };
  return { route, chain, reader, booking };
}

/** Run async reads over items in bounded parallel batches while preserving input order. */
export async function readInBatches<T, R>(
  items: readonly T[],
  batchSize: number,
  read: (item: T) => Promise<R>
): Promise<R[]> {
  const step = Math.max(1, Math.floor(batchSize));
  const results: R[] = [];
  for (let i = 0; i < items.length; i += step) {
    results.push(...(await Promise.all(items.slice(i, i + step).map(read))));
  }
  return results;
}

/**
 * Whether the index has every booking prepared on the source chain up to two minutes ago, read
 * from the time of the last block it processed there.
 */
export async function discoveryCurrent(
  chainId: number,
  reader: GraphQLReader,
  deps: Dependencies
): Promise<boolean> {
  const processed = await queryProcessedBlocks(reader, [chainId]);
  if (!processed) {
    logger.warn("Voucher discovery cannot read the indexer's progress", { chainId });
    return false;
  }
  const createClient =
    deps.createClient ?? (createPublicClientForChain as (chainId: number) => PublicClient);
  const timestamps = await Promise.all(
    processed.map(({ chainId: chain, block }) =>
      createClient(chain)
        .getBlock({ blockNumber: block })
        .then(
          (read) => Number(read.timestamp),
          (error: unknown) => {
            logger.warn("Voucher discovery cannot read the indexer's last block", {
              error,
              chainId: chain,
              block: block.toString(),
            });
            return null;
          }
        )
    )
  );
  const age = ledgerAgeSeconds(timestamps, deps.now ?? Math.floor(Date.now() / 1_000));
  return age !== null && age <= LEDGER_MAX_AGE_SECONDS;
}
