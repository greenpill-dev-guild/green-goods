import { describe, expect, it } from "vitest";
import {
  aggregateCampaignCookieJarStewards,
  buildCampaignCookieJarCampaigns,
  buildCampaignCookieJarMetadata,
  deriveCampaignCookieJarClaimState,
  diffCampaignCookieJarAllowlist,
  getCampaignCookieJarPayoutAssets,
  getDefaultCampaignCookieJarPayoutAsset,
  parseCampaignAddressList,
  parseCampaignCookieJarFallbacks,
  parseCampaignCookieJarMetadata,
} from "../../utils/cookie-jar-campaign";
import type { Address } from "../../types/domain";
import type { IndexedCampaignCookieJar } from "../../types/cookie-jar";

const GARDEN_A = "0x1111111111111111111111111111111111111111" as Address;
const GARDEN_B = "0x2222222222222222222222222222222222222222" as Address;
const GARDEN_C = "0x3333333333333333333333333333333333333333" as Address;
const OPERATOR_A = "0x4444444444444444444444444444444444444444" as Address;
const OPERATOR_B = "0x5555555555555555555555555555555555555555" as Address;
const EXTRA = "0x6666666666666666666666666666666666666666" as Address;
const JAR = "0x7777777777777777777777777777777777777777" as Address;
const CREATOR = "0x8888888888888888888888888888888888888888" as Address;

it("retains the weekly roster policy on sync and counts each account once across gardens", () => {
  const metadata = buildCampaignCookieJarMetadata({
    title: "Pilot",
    slug: "pilot",
    sourceGardens: [GARDEN_A, GARDEN_B],
    extraAllowlist: [OPERATOR_B],
    chainId: 42161,
    operatorPolicy: "weekly-stewards",
  });
  const saved = parseCampaignCookieJarMetadata(JSON.stringify(metadata));
  expect(
    aggregateCampaignCookieJarStewards({
      operatorPolicy: saved?.operatorPolicy,
      selectedGardenIds: metadata.sourceGardens,
      gardens: [
        { id: GARDEN_A, name: "A", stewards: [OPERATOR_A, OPERATOR_B] },
        { id: GARDEN_B, name: "B", stewards: [OPERATOR_A] },
      ],
      extraAddressesInput: OPERATOR_A,
    }).allowlist
  ).toEqual([OPERATOR_A, OPERATOR_B]);
});

// 24 USDC (six decimals) every 604,800 seconds, last paid at 1,000,000.
it.each([
  { at: "first claim", last: 0n, now: 1_000_000, canClaimNow: true, nextClaimAt: null },
  { at: "same second", now: 1_000_000, canClaimNow: false, nextClaimAt: 1_604_800 },
  { at: "one second early", now: 1_604_799, canClaimNow: false, nextClaimAt: 1_604_800 },
  { at: "exactly seven days", now: 1_604_800, canClaimNow: true, nextClaimAt: null },
  { at: "a missed week", now: 2_209_600, canClaimNow: true, nextClaimAt: null },
  { at: "off the roster", last: 0n, isEligible: false, canClaimNow: false, nextClaimAt: null },
  { at: "one unit short", last: 0n, balance: 23_999_999n, canClaimNow: false, nextClaimAt: null },
])("opens a weekly 24 USDC claim on the seven-day boundary: $at", (slot) => {
  expect(
    deriveCampaignCookieJarClaimState({
      hasConnectedUser: true,
      isEligible: slot.isEligible ?? true,
      isPaused: false,
      withdrawalType: "fixed",
      fixedAmount: 24_000_000n,
      maxWithdrawal: 24_000_000n,
      balance: slot.balance ?? 24_000_000n,
      oneTimeWithdrawal: false,
      totalWithdrawn: slot.last === 0n ? 0n : 24_000_000n,
      withdrawalInterval: 604_800n,
      lastWithdrawalTime: slot.last ?? 1_000_000n,
      now: slot.now ?? 1_000_000,
    })
  ).toEqual({ canClaimNow: slot.canClaimNow, nextClaimAt: slot.nextClaimAt });
});

function indexedJar(overrides: Partial<IndexedCampaignCookieJar> = {}): IndexedCampaignCookieJar {
  return {
    id: `11155111-${JAR.toLowerCase()}`,
    chainId: 11155111,
    factoryAddress: "0x9999999999999999999999999999999999999999" as Address,
    jarAddress: JAR,
    creator: CREATOR,
    rawMetadata: JSON.stringify(
      buildCampaignCookieJarMetadata({
        title: "Earth Week Cookie Jar",
        slug: "earth-week",
        sourceGardens: [GARDEN_A],
        extraAllowlist: [EXTRA],
        chainId: 11155111,
        createdAt: 1770000000,
      })
    ),
    sourceGardens: [],
    extraAllowlist: [],
    isValidCampaign: true,
    createdAt: 1770000000,
    metadataUpdatedAt: 1770000001,
    txHash: "0xtx",
    ...overrides,
  };
}

describe("cookie jar campaign utilities", () => {
  it("prefers GoodDollar for campaign payouts when the current chain supports it", () => {
    const options = getCampaignCookieJarPayoutAssets(42220);
    const defaultAsset = getDefaultCampaignCookieJarPayoutAsset(42220);

    expect(options.map((asset) => asset.id)).toEqual(["gooddollar", "usdc", "dai", "weth"]);
    expect(defaultAsset).toMatchObject({
      id: "gooddollar",
      symbol: "G$",
      decimals: 18,
      address: "0x62B8B11039FcfE5aB0C56E502b1C372A3d2a9c7A",
      supported: true,
    });
  });

  it("falls back to USDC when GoodDollar is unavailable on the current chain", () => {
    const options = getCampaignCookieJarPayoutAssets(42161);
    const defaultAsset = getDefaultCampaignCookieJarPayoutAsset(42161);

    expect(options[0]).toMatchObject({
      id: "gooddollar",
      supported: false,
      disabledReason: "Unavailable on this network",
    });
    expect(defaultAsset).toMatchObject({
      id: "usdc",
      symbol: "USDC",
      decimals: 6,
      address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
      supported: true,
    });
  });

  it("parses comma, whitespace, and CSV-style address lists with invalid tokens", () => {
    const result = parseCampaignAddressList(`${OPERATOR_A}, ${OPERATOR_A}\n${EXTRA}; nope`);

    expect(result.addresses).toEqual([OPERATOR_A, EXTRA]);
    expect(result.invalidAddresses).toEqual(["nope"]);
  });

  it("aggregates one steward per selected garden and dedupes manual extras", () => {
    const result = aggregateCampaignCookieJarStewards({
      gardens: [
        {
          id: GARDEN_A,
          name: "North Garden",
          stewards: [OPERATOR_A, OPERATOR_B],
        },
        {
          id: GARDEN_B,
          name: "South Garden",
          stewards: [OPERATOR_A],
        },
        {
          id: GARDEN_C,
          name: "No Stewards",
          stewards: [],
        },
      ],
      selectedGardenIds: [GARDEN_A, GARDEN_B, GARDEN_C],
      extraAddressesInput: `${OPERATOR_B}, ${EXTRA}`,
    });

    expect(result.allowlist).toEqual([OPERATOR_A, OPERATOR_B, EXTRA]);
    expect(result.sources).toHaveLength(3);
    expect(result.missingStewardGardens.map((source) => source.gardenAddress)).toEqual([GARDEN_C]);
    expect(result.extraAllowlist).toEqual([OPERATOR_B, EXTRA]);
  });

  it("round-trips compact metadata and drops invalid metadata", () => {
    const metadata = buildCampaignCookieJarMetadata({
      title: "Earth Week",
      slug: "earth-week",
      description: "A seasonal campaign for garden steward rewards.",
      image: "ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzd",
      externalUrl: "https://greengoods.app/cookies?campaign=earth-week",
      sourceGardens: [GARDEN_A, GARDEN_A, GARDEN_B],
      extraAllowlist: [EXTRA],
      chainId: 11155111,
      createdAt: 1770000000,
    });

    expect(metadata.sourceGardens).toEqual([GARDEN_A, GARDEN_B]);
    expect(metadata.description).toBe("A seasonal campaign for garden steward rewards.");
    expect(metadata.image).toBe(
      "ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzd"
    );
    expect(metadata.externalUrl).toBe("https://greengoods.app/cookies?campaign=earth-week");
    expect(parseCampaignCookieJarMetadata(JSON.stringify(metadata))).toEqual(metadata);
    expect(
      parseCampaignCookieJarMetadata(JSON.stringify({ ...metadata, kind: "other" }))
    ).toBeNull();
  });

  it("writes a description up to the limit and refuses one past it rather than cutting it", () => {
    const build = (description: string) =>
      buildCampaignCookieJarMetadata({
        title: "Earth Week",
        slug: "earth-week",
        description,
        sourceGardens: [GARDEN_A],
        extraAllowlist: [],
        chainId: 11155111,
      });
    const words = (length: number) => "x".repeat(length);

    expect(build(`  ${words(480)}  `).description).toBe(words(480));
    expect(() => build(words(481))).toThrow("past 480 characters");
  });

  it("drops unsafe optional metadata URLs", () => {
    const metadata = buildCampaignCookieJarMetadata({
      title: "Earth Week",
      slug: "earth-week",
      description: "Launch<script>alert('x')</script>",
      image: "javascript:alert(1)",
      externalUrl: "ftp://example.com/campaign",
      sourceGardens: [GARDEN_A],
      extraAllowlist: [],
      chainId: 11155111,
      createdAt: 1770000000,
    });

    expect(metadata.description).toBe("Launch<script>alert('x')</script>");
    expect(metadata.image).toBeUndefined();
    expect(metadata.externalUrl).toBeUndefined();
  });

  it("lists only jars from trusted creators with valid campaign metadata", () => {
    const trusted = buildCampaignCookieJarCampaigns({
      indexedJars: [
        indexedJar(),
        indexedJar({
          id: "11155111-0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          jarAddress: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" as Address,
          creator: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" as Address,
        }),
        indexedJar({
          id: "11155111-0xcccccccccccccccccccccccccccccccccccccccc",
          jarAddress: "0xcccccccccccccccccccccccccccccccccccccccc" as Address,
          rawMetadata: JSON.stringify({ kind: "other", version: 1 }),
        }),
      ],
      trustedCreators: [CREATOR],
    });

    expect(trusted).toHaveLength(1);
    expect(trusted[0]).toMatchObject({
      address: JAR,
      slug: "earth-week",
      title: "Earth Week Cookie Jar",
      source: "indexed",
    });
  });

  it("uses fresh factory metadata over stale indexed metadata", () => {
    const freshMetadata = buildCampaignCookieJarMetadata({
      title: "GoodDollar Cookie Jar",
      slug: "good-dollar",
      sourceGardens: [GARDEN_B],
      extraAllowlist: [],
      chainId: 11155111,
      createdAt: 1770000100,
    });

    const campaigns = buildCampaignCookieJarCampaigns({
      indexedJars: [indexedJar({ rawMetadata: "" })],
      trustedCreators: [CREATOR],
      metadataByJarAddress: {
        [JAR.toLowerCase()]: JSON.stringify(freshMetadata),
      },
    });

    expect(campaigns[0]?.slug).toBe("good-dollar");
    expect(campaigns[0]?.title).toBe("GoodDollar Cookie Jar");
  });

  it("parses dev fallback jars without classifying them as indexed campaigns", () => {
    const fallbacks = parseCampaignCookieJarFallbacks(JSON.stringify({ "earth-week": JAR }));

    expect(fallbacks).toEqual([
      expect.objectContaining({
        address: JAR,
        slug: "earth-week",
        source: "fallback",
      }),
    ]);
  });

  it("diffs current and desired allowlists case-insensitively", () => {
    const diff = diffCampaignCookieJarAllowlist({
      current: [OPERATOR_A.toUpperCase() as Address, OPERATOR_B],
      desired: [OPERATOR_A, EXTRA],
    });

    expect(diff.grant).toEqual([EXTRA]);
    expect(diff.revoke).toEqual([OPERATOR_B]);
  });

  it("requires fixed jars to cover the fixed amount before claiming", () => {
    const state = deriveCampaignCookieJarClaimState({
      hasConnectedUser: true,
      isEligible: true,
      isPaused: false,
      withdrawalType: "fixed",
      fixedAmount: 10n,
      maxWithdrawal: 10n,
      balance: 5n,
      oneTimeWithdrawal: false,
      totalWithdrawn: 0n,
      withdrawalInterval: 0n,
      lastWithdrawalTime: 0n,
    });

    expect(state).toEqual({ canClaimNow: false, nextClaimAt: null });
  });

  it("allows variable jars to claim less than max when the jar has some balance", () => {
    const state = deriveCampaignCookieJarClaimState({
      hasConnectedUser: true,
      isEligible: true,
      isPaused: false,
      withdrawalType: "variable",
      fixedAmount: 0n,
      maxWithdrawal: 100n,
      balance: 5n,
      oneTimeWithdrawal: false,
      totalWithdrawn: 0n,
      withdrawalInterval: 0n,
      lastWithdrawalTime: 0n,
    });

    expect(state).toEqual({ canClaimNow: true, nextClaimAt: null });
  });

  it("blocks paused, already-claimed, and cooling-down jars", () => {
    const base = {
      hasConnectedUser: true,
      isEligible: true,
      withdrawalType: "fixed" as const,
      fixedAmount: 10n,
      maxWithdrawal: 10n,
      balance: 10n,
      withdrawalInterval: 100n,
      lastWithdrawalTime: 1_000n,
      now: 1_050,
    };

    expect(
      deriveCampaignCookieJarClaimState({
        ...base,
        isPaused: true,
        oneTimeWithdrawal: false,
        totalWithdrawn: 0n,
      }).canClaimNow
    ).toBe(false);
    expect(
      deriveCampaignCookieJarClaimState({
        ...base,
        isPaused: false,
        oneTimeWithdrawal: true,
        totalWithdrawn: 10n,
      }).canClaimNow
    ).toBe(false);
    expect(
      deriveCampaignCookieJarClaimState({
        ...base,
        isPaused: false,
        oneTimeWithdrawal: false,
        totalWithdrawn: 0n,
      })
    ).toEqual({ canClaimNow: false, nextClaimAt: 1_100 });
  });
});
