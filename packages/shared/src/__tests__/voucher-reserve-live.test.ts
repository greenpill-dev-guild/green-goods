/**
 * The live reward reserve (PRD-1671): each of its sources read on its own, so one missing leaves
 * its own field empty and never the card, and Raise Allowance's transaction prepared only within
 * the issuer's published ceiling.
 */

import { describe, expect, it, vi } from "vitest";
import { decodeFunctionData, erc20Abi, keccak256, type Hex } from "viem";
import type { GraphQLReader } from "../modules/data/graphql-client";
import type { ServiceChainRead } from "../modules/commitment-pooling/service-access-chain";
import { SERVICE_LIVE_ROUTES } from "../modules/commitment-pooling/service-access-live-config";
import type { VoucherIssuerReserve } from "../modules/commitment-pooling/voucher-console";
import { parseVoucherReservePolicy } from "../modules/commitment-pooling/voucher-reserve-policy";
import {
  prepareVoucherAllowanceTransaction,
  readLiveVoucherReserve,
  VoucherAllowanceRefused,
} from "../modules/commitment-pooling/voucher-reserve-live";
import type { Address } from "../types/domain";

const VOUCHER = 1_000_000n;
const ROUTE = SERVICE_LIVE_ROUTES[0]!;
const TSV = ROUTE.assets.find((asset) => asset.symbol === "TSV")!;
const GARDEN = TSV.garden!;
const RESERVE = TSV.issuer;
const ADAPTER = "0x80a906C175ea875af8a2afcA8F91F60b201dc824" as Address;
const SOURCE_MODULE = "0x9eeA83dc46433F646707076294627E49692CC6Ed" as Address;
const AUTHORITY = "0x2aa64E6d80390F5C017F0313cB908051BE2FD35e" as Address;
const MEMBER = "0x58cdcd3be7d834d34fdf5feffe2a692544ddd3ce" as Address;
const REFERENCE = "https://policies.example/tsv-reserve.json";

const policyBytes = (overrides: Record<string, unknown> = {}) =>
  new TextEncoder().encode(
    JSON.stringify({
      version: 1,
      kind: "green-goods:voucher-reserve-policy",
      chainId: 100,
      token: TSV.token,
      issuer: RESERVE,
      ceiling: (12n * VOUCHER).toString(),
      terms: { revision: "2", returns: { kind: "usable-hours", of: 4 } },
      ...overrides,
    })
  );
const route = (pin?: { reference: string; digest: Hex }) => ({
  ...ROUTE,
  assets: ROUTE.assets.map((asset) =>
    asset.symbol === "TSV" ? { ...asset, reservePolicy: pin } : asset
  ),
});
const PUBLISHED = route({ reference: REFERENCE, digest: keccak256(policyBytes()) });

/** Gnosis holds 8 in reserve with 2 left of the allowance; Arbitrum agrees a 3-voucher reward. */
function chain(overrides: { gnosisFails?: boolean; units?: bigint } = {}): ServiceChainRead {
  return vi.fn(async (input) => {
    if (input.chainId === 100) {
      if (overrides.gnosisFails) throw new Error("Gnosis RPC down");
      if (input.functionName === "balanceOf") return 8n * VOUCHER;
      if (input.functionName === "allowance") return 2n * VOUCHER;
      if (input.functionName === "totalSupply") return 20n * VOUCHER;
    }
    if (input.chainId === 42161 && input.functionName === "getTerms")
      return {
        revision: 1n,
        agreed: {
          issuer: RESERVE,
          issuerAuthority: AUTHORITY,
          token: TSV.token,
          totalUnits: overrides.units ?? 3n * VOUCHER,
          allocationPolicy: `0x${"0".repeat(64)}`,
          serviceTermsRef: `0x${"4".repeat(64)}`,
          season: 0n,
        },
        termsHash: `0x${"1".repeat(64)}`,
        issuerApproved: true,
        frozen: false,
      };
    throw new Error(`unexpected read ${input.functionName}`);
  }) as ServiceChainRead;
}

/** One approved reward on promise 83, prepared for sending and not yet delivered. */
function indexer(overrides: { fails?: boolean; delivered?: boolean | null } = {}): GraphQLReader {
  return {
    query: vi.fn(async (query: string) => {
      if (overrides.fails) return { data: undefined, error: new Error("indexer down") };
      if (query.includes("ReservePromisedTerms"))
        return {
          data: {
            EarnedVoucherTerms: [
              {
                id: "terms-83",
                chainId: 42161,
                moduleAddress: SOURCE_MODULE.toLowerCase(),
                commitmentId: "83",
              },
            ],
          },
        };
      return {
        data: {
          Commitment: [
            {
              id: "42161-83",
              chainId: 42161,
              commitmentId: "83",
              state: "FULFILLED",
              leadProvider: MEMBER,
              counterparty: null,
              metadataCID: "bafy-hub-help",
            },
          ],
          EarnedVoucherDistribution: [
            {
              id: "d-83",
              chainId: 42161,
              moduleAddress: SOURCE_MODULE.toLowerCase(),
              commitmentId: "83",
              delivered: overrides.delivered ?? null,
              preparedAt: 1_765_000_000,
            },
          ],
        },
      };
    }),
  } as unknown as GraphQLReader;
}

const sources = (over: Partial<Parameters<typeof readLiveVoucherReserve>[1]> = {}) => ({
  read: chain(),
  reader: indexer(),
  lastApproval: vi.fn(async () => 4n * VOUCHER),
  fetchPolicy: vi.fn(async () => policyBytes()),
  readTitle: vi.fn(async () => "Set up the hub's solar logger"),
  ...over,
});

describe("the live reward reserve", () => {
  it("reads every field from Gnosis, the indexer and the published policy", async () => {
    const reserve = await readLiveVoucherReserve(
      { route: PUBLISHED, garden: GARDEN, openBookings: 3 },
      sources()
    );
    expect(reserve).toMatchObject({
      issuer: { kind: "collective", safe: RESERVE, chainId: 100, name: "Tech and Sun" },
      inReserve: 8n * VOUCHER,
      promised: 3n * VOUCHER,
      allowance: { garden: null, limit: 4n * VOUCHER, left: 2n * VOUCHER },
      openBookings: 3,
      terms: { version: 2n, returns: { kind: "usable-hours", of: 4 } },
      cap: { issued: 20n * VOUCHER, ceiling: 12n * VOUCHER },
      policy: { state: "published", reference: REFERENCE },
      // 3 promised against 2 left: the reward being sent waits on the allowance.
      waitingReward: {
        recipient: MEMBER,
        units: 3n * VOUCHER,
        title: "Set up the hub's solar logger",
      },
    });
  });

  it("leaves a garden that issues no voucher without a reserve", async () => {
    const other = "0x1111111111111111111111111111111111111111" as Address;
    expect(
      await readLiveVoucherReserve({ route: PUBLISHED, garden: other, openBookings: 0 }, sources())
    ).toBeNull();
  });

  it("shows no reserve it can't read on Gnosis", async () => {
    expect(
      await readLiveVoucherReserve(
        { route: PUBLISHED, garden: GARDEN, openBookings: 0 },
        sources({ read: chain({ gnosisFails: true }) })
      )
    ).toBeNull();
  });

  it("keeps the reserve when the last approval can't be read", async () => {
    const reserve = await readLiveVoucherReserve(
      { route: PUBLISHED, garden: GARDEN, openBookings: 0 },
      sources({ lastApproval: vi.fn(async () => Promise.reject(new Error("logs capped"))) })
    );
    expect(reserve?.allowance).toEqual({ garden: null, limit: null, left: 2n * VOUCHER });
    expect(reserve?.promised).toBe(3n * VOUCHER);
  });

  it("keeps the reserve when promised rewards can't be read", async () => {
    const reserve = await readLiveVoucherReserve(
      { route: PUBLISHED, garden: GARDEN, openBookings: 0 },
      sources({ reader: indexer({ fails: true }) })
    );
    expect(reserve).toMatchObject({ inReserve: 8n * VOUCHER, promised: null, waitingReward: null });
  });

  it("counts a delivered reward as sent, not promised", async () => {
    const reserve = await readLiveVoucherReserve(
      { route: PUBLISHED, garden: GARDEN, openBookings: 0 },
      sources({ reader: indexer({ delivered: true }) })
    );
    expect(reserve).toMatchObject({ promised: 0n, waitingReward: null });
  });

  it("waits on the policy until one is pinned", async () => {
    const fetchPolicy = vi.fn(async () => policyBytes());
    const reserve = await readLiveVoucherReserve(
      { route: route(), garden: GARDEN, openBookings: 0 },
      sources({ fetchPolicy })
    );
    expect(reserve).toMatchObject({
      inReserve: 8n * VOUCHER,
      terms: null,
      cap: { issued: 20n * VOUCHER, ceiling: null },
      policy: { state: "missing" },
    });
    expect(fetchPolicy).not.toHaveBeenCalled();
  });

  it("refuses a policy whose bytes don't match the pinned digest", async () => {
    const reserve = await readLiveVoucherReserve(
      { route: PUBLISHED, garden: GARDEN, openBookings: 0 },
      sources({ fetchPolicy: vi.fn(async () => policyBytes({ ceiling: "999000000" })) })
    );
    expect(reserve).toMatchObject({
      cap: { ceiling: null },
      terms: null,
      policy: { state: "unreadable", reference: REFERENCE },
    });
  });

  it("refuses a policy for another reserve, or one that is malformed", () => {
    const asset = { token: TSV.token, issuer: RESERVE };
    const parse = (overrides: Record<string, unknown>) =>
      parseVoucherReservePolicy(
        JSON.parse(new TextDecoder().decode(policyBytes(overrides))),
        asset
      );
    expect(parse({})).toMatchObject({ ceiling: 12n * VOUCHER });
    expect(parse({ issuer: AUTHORITY })).toBeNull();
    expect(parse({ ceiling: "12.5" })).toBeNull();
    expect(parse({ ceiling: "0" })).toBeNull();
    expect(parse({ terms: { revision: "2", returns: { kind: "weeks", of: 4 } } })).toBeNull();
  });
});

describe("Raise Allowance's transaction", () => {
  const reserve = (over: Partial<VoucherIssuerReserve> = {}): VoucherIssuerReserve => ({
    issuer: {
      kind: "collective",
      name: "Tech and Sun",
      safe: RESERVE,
      decimals: 6,
      chainId: 100,
      execution: "safe-file",
    },
    inReserve: 8n * VOUCHER,
    promised: 3n * VOUCHER,
    allowance: { garden: null, limit: 4n * VOUCHER, left: 2n * VOUCHER },
    openBookings: 0,
    terms: { version: 2n, returns: { kind: "usable-hours", of: 4 } },
    cap: { issued: 20n * VOUCHER, ceiling: 12n * VOUCHER },
    policy: { state: "published", reference: REFERENCE, digest: keccak256(policyBytes()) },
    waitingReward: { recipient: MEMBER, units: 3n * VOUCHER, title: "" },
    ...over,
  });
  const refused = (fn: () => unknown) => {
    try {
      fn();
    } catch (error) {
      return error instanceof VoucherAllowanceRefused ? error.reason : error;
    }
    return null;
  };

  it("approves the reward adapter for an allowance within the ceiling", () => {
    const tx = prepareVoucherAllowanceTransaction(
      reserve(),
      reserve(),
      7n * VOUCHER,
      ADAPTER,
      TSV.token
    );
    expect(tx.to).toBe(TSV.token);
    expect(decodeFunctionData({ abi: erc20Abi, data: tx.data })).toEqual({
      functionName: "approve",
      args: [ADAPTER, 7n * VOUCHER],
    });
  });

  it("says why it can't, and prepares nothing", () => {
    const prepare = (fresh: VoucherIssuerReserve, allowance: bigint) =>
      refused(() =>
        prepareVoucherAllowanceTransaction(fresh, reserve(), allowance, ADAPTER, TSV.token)
      );
    expect(prepare(reserve(), 13n * VOUCHER)).toBe("above-ceiling");
    expect(
      prepare(
        reserve({ policy: { state: "missing" }, cap: { issued: 20n, ceiling: null } }),
        VOUCHER
      )
    ).toBe("policy-missing");
    expect(prepare(reserve({ waitingReward: null }), 2n * VOUCHER)).toBe("not-a-raise");
    expect(prepare(reserve(), 2n * VOUCHER + 1n)).toBe("short-of-waiting");
    expect(
      prepare(reserve({ issuer: { ...reserve().issuer, safe: AUTHORITY } }), 7n * VOUCHER)
    ).toBe("reserve-changed");
  });
});
