import arbitrumLatest from "@green-goods/contracts/deployments/42161-latest.json";
import arbitrumPilot from "@green-goods/contracts/deployments/42161-pilot-downstream.json";
import gnosisPilot from "@green-goods/contracts/deployments/100-pilot-downstream.json";
import gnosisEndpointImplementations from "@green-goods/contracts/deployments/100-voucher-endpoint-implementations.json";
import { describe, expect, it } from "vitest";
import {
  GREEN_GOODS_ACCESS_MANAGER,
  GREEN_GOODS_SAFE,
} from "../modules/commitment-pooling/service-access-chain-values";
import { SERVICE_LIVE_ROUTES } from "../modules/commitment-pooling/service-access-live-config";
import { GREEN_GOODS_ISSUER_DEPLOYMENT } from "../modules/commitment-pooling/service-issuer-live-pins";

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
type PilotRecord = typeof gnosisPilot | typeof arbitrumPilot;

/** A recorded contract and the deployer's CREATE receipt for it: the record lists both in send order. */
function recorded(record: PilotRecord, address: string) {
  const index = record.contracts.findIndex((c) => same(c.address, address));
  expect(index).toBeGreaterThanOrEqual(0);
  return { contract: record.contracts[index]!, receipt: record.receipts[index]! };
}

describe("the pilot's live service route", () => {
  const route = SERVICE_LIVE_ROUTES[0]!;

  it("is the one route, named for the deployment it pins", () => {
    expect(SERVICE_LIVE_ROUTES).toHaveLength(1);
    expect(route.id).toBe(gnosisPilot.releaseId);
    expect(route.id).toBe(arbitrumPilot.releaseId);
    expect(same(route.core.address, arbitrumLatest.commitmentPoolingModule)).toBe(true);
    expect(same(route.core.owner, arbitrumPilot.endpointOwner)).toBe(true);
  });

  // An upgrade recorded without a re-pin, or a re-pin without its record, would fail every
  // voucher read closed in the Hub while this suite stayed green (PRD-1676).
  it("pins the core implementation the Arbitrum record names", () => {
    expect(
      same(route.core.implementation.address, arbitrumLatest.commitmentPoolingModuleImpl)
    ).toBe(true);
  });

  it("names the access manager on each Safe-owned deployment pin, and never on a voucher token", () => {
    const issuer = GREEN_GOODS_ISSUER_DEPLOYMENT;
    const managed = [
      route.core,
      route.source,
      route.destination,
      ...Object.values(route.walletState ?? {}),
      issuer.adapterSource,
      issuer.adapter,
      issuer.pool.deployment,
      issuer.pool.registry,
      issuer.pool.limiter,
      issuer.pool.quoter,
      issuer.pool.feePolicy,
      issuer.pool.protocolFee,
    ];
    expect(managed).toHaveLength(15);
    for (const pin of managed) {
      expect(same(pin.owner, GREEN_GOODS_SAFE)).toBe(true);
      expect(pin.accessManager).toBe(GREEN_GOODS_ACCESS_MANAGER);
    }
    // The escrow accepts a voucher setup only while the token's owner is the issuer it names.
    expect("accessManager" in issuer.token).toBe(false);
    expect(same(issuer.token.owner, GREEN_GOODS_SAFE)).toBe(true);
    for (const asset of route.assets) expect("accessManager" in asset).toBe(false);
  });

  it("lets two distinct gardens book, one of them the core's recorded root garden", () => {
    const gardens = route.buyerGardens.map((garden) => garden.address.toLowerCase());
    expect(new Set(gardens).size).toBe(2);
    expect(gardens).toContain(arbitrumLatest.rootGarden.address.toLowerCase());
  });

  it.each([
    ["source", arbitrumPilot],
    ["destination", gnosisPilot],
  ] as const)("pins the recorded %s proxy, implementation, receipt and authorities", (name, record) => {
    const pin = route[name];
    const proxy = recorded(record, pin.address);
    const implementations =
      name === "destination" ? gnosisEndpointImplementations.contracts : record.contracts;
    const implementation = implementations.find((entry) =>
      same(entry.address, pin.implementation.address)
    );
    expect(pin.runtimeCodeHash).toBe(proxy.contract.runtimeHash);
    expect(implementation).toMatchObject({
      contract: proxy.contract.contract,
      runtimeHash: pin.implementation.runtimeCodeHash,
    });
    expect(proxy.receipt.status).toBe(1);
    expect(pin.receipt).toEqual({
      transactionHash: proxy.receipt.transactionHash,
      blockNumber: BigInt(proxy.receipt.blockNumber),
      blockHash: proxy.receipt.blockHash,
    });
    expect(same(pin.owner, record.endpointOwner)).toBe(true);
    expect(same(pin.guardian, record.pauseGuardian)).toBe(true);
  });

  it("uses the recorded Gnosis adapter implementation for wallet and issuer reads", () => {
    const implementation = gnosisEndpointImplementations.contracts.find(
      (entry) => entry.contract === "GnosisVoucherAdapter"
    );
    const pin = GREEN_GOODS_ISSUER_DEPLOYMENT.adapter.implementation;
    expect(pin).toEqual({
      address: implementation?.address,
      runtimeCodeHash: implementation?.runtimeHash,
    });
    expect(route.walletState?.adapter.implementation).toEqual(pin);
  });

  it("pins the two recorded voucher tokens with the Safe that issues each", () => {
    const issuers: Record<string, string> = {
      greenGoodsToken: gnosisPilot.endpointOwner,
      techAndSunToken: gnosisPilot.techAndSunBootstrap.safe,
    };
    expect(route.assets).toHaveLength(2);
    for (const asset of route.assets) {
      const { contract } = recorded(gnosisPilot, asset.token);
      expect(asset.runtimeCodeHash).toBe(contract.runtimeHash);
      expect(same(asset.issuer, issuers[contract.contract]!)).toBe(true);
    }
  });
});
