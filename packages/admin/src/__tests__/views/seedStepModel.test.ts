import { cycleFixture } from "@green-goods/shared/__tests__/test-utils/commitment-pooling-fixtures";
import type { SeedCopyProgress } from "@green-goods/shared/hooks/admin-ui/pool/useSeedTray";
import {
  COMMITMENT_COMPOSER_DEFAULTS,
  COMMITMENT_COMPOSER_ERROR_IDS,
  commitmentComposerSchema,
} from "@green-goods/shared/hooks/commitment-pooling/useCommitmentComposerForm";
import { createIntl } from "react-intl";
import en from "@green-goods/shared/i18n/en.json";
import es from "@green-goods/shared/i18n/es.json";
import pt from "@green-goods/shared/i18n/pt.json";
import { describe, expect, it } from "vitest";
import { matchedUsdcLegs } from "@green-goods/shared/commitment-pooling";
import {
  carriedOverUsd,
  needsGoodDollarPrice,
  rewardAmountAtCreate,
  rewardFacts,
  withoutUnavailableReward,
} from "@/views/Garden/Pool/Seed/seedReward";
import { seedStatusView } from "@/views/Garden/Pool/Seed/seedStatus";
import {
  actionUIDOf,
  buildSeedCycleOptions,
  buildSeedStepConfigs,
  CONFIRMER_ADDRESS_PATTERN,
  seedBlockedReason,
  STEP_FIELDS,
  STEPS,
  seedErrorText,
  stepFieldsFor,
  withConfirmer,
} from "@/views/Garden/Pool/Seed/seedStepModel";

const ADDRESS = "0x1111111111111111111111111111111111111111";
const OTHER = "0x2222222222222222222222222222222222222222";
const ZERO = "0x0000000000000000000000000000000000000000";
const formatMessage = ({ defaultMessage }: { defaultMessage: string }) => defaultMessage;

describe("seedStepModel", () => {
  it.each([
    ["en", en],
    ["es", es],
    ["pt", pt],
  ] as const)("translates every displayed requirement row error in %s", (locale, messages) => {
    const format = createIntl({ locale, messages }).formatMessage;
    const cases = [
      [[{ actionUID: "", requiredCount: 1 }], "actionChoose"],
      [
        [
          { actionUID: "1", requiredCount: 1 },
          { actionUID: "1", requiredCount: 1 },
        ],
        "actionDuplicate",
      ],
      [[{ actionUID: "1", requiredCount: 1.5 }], "actionCountWhole"],
      [[{ actionUID: "1", requiredCount: 0 }], "actionCount"],
      [[{ actionUID: "1", requiredCount: Number.NaN }], "actionCount"],
      [[{ actionUID: "1", requiredCount: 4_294_967_296 }], "actionCountLarge"],
    ] as const;
    for (const [requirements, key] of cases) {
      const parsed = commitmentComposerSchema.safeParse({
        ...COMMITMENT_COMPOSER_DEFAULTS,
        kind: "GARDEN_WORK",
        requirements,
      });
      const issue = parsed.error?.issues.find(
        (entry) => entry.path[0] === "requirements" && entry.path.length === 3
      );
      expect(issue).toBeDefined();
      expect(seedErrorText(issue!.message, format)).toBe(
        messages[`hub.garden.pool.seed.error.${key}`]
      );
    }
  });
  it("declares the four steps and the fields each step owns", () => {
    expect(STEPS).toEqual(["what", "howMuch", "proof", "review"]);
    expect(STEP_FIELDS.what).toContain("title");
    expect(STEP_FIELDS.howMuch).toContain("requirements");
    expect(STEP_FIELDS.proof).toContain("confirmers");
    expect(STEP_FIELDS.review).toEqual([]);
    expect(buildSeedStepConfigs(formatMessage).map((step) => step.id)).toEqual(STEPS);
  });

  it("asks every kind, garden work included, for the unit it counts", () => {
    expect(stepFieldsFor("howMuch", "GARDEN_WORK")).toContain("unitLabel");
    expect(stepFieldsFor("howMuch", "GARDEN_WORK")).toContain("targetUnits");
    expect(stepFieldsFor("howMuch", "SERVICE")).toContain("unitLabel");
    expect(stepFieldsFor("howMuch", "SEASON_CAMPAIGN")).toContain("unitLabel");
    expect(stepFieldsFor("proof", "GARDEN_WORK")).toEqual(STEP_FIELDS.proof);
  });

  it("names the first reason seeding is off", () => {
    const open = { poolOpen: true, capacityOver: false, priceUnavailable: false };
    expect(seedBlockedReason(open)).toBeNull();
    expect(seedBlockedReason({ ...open, poolOpen: false, capacityOver: true })?.id).toBe(
      "hub.garden.pool.seed.blocked.poolClosed"
    );
    expect(seedBlockedReason({ ...open, capacityOver: true })?.id).toBe(
      "hub.garden.pool.seed.blocked.capacity"
    );
    expect(seedBlockedReason({ ...open, priceUnavailable: true })?.id).toBe(
      "hub.garden.pool.seed.blocked.price"
    );
  });

  it("accepts a real confirmer once and rejects malformed, zero, and duplicate addresses", () => {
    expect(CONFIRMER_ADDRESS_PATTERN.test(ADDRESS)).toBe(true);
    expect(withConfirmer([], ` ${ADDRESS} `)).toEqual([ADDRESS]);
    expect(withConfirmer([ADDRESS], ADDRESS.toUpperCase())).toBeNull();
    expect(withConfirmer([], ZERO)).toBeNull();
    expect(withConfirmer([], "0x1")).toBeNull();
    expect(withConfirmer([ADDRESS], OTHER)).toEqual([ADDRESS, OTHER]);
  });

  it.each([
    ["42161-1", 42161, "1"],
    ["42161-0", 42161, "0"],
    ["42161-0x1", 42161, null],
    ["10-1", 42161, null],
    ["42161-", 42161, null],
  ] as const)("reads decimal action id %s for chain %s", (id, chainId, expected) => {
    expect(actionUIDOf(id, chainId)).toBe(expected);
  });

  it("orders the season, campaigns, and cycle-less option", () => {
    const season = cycleFixture({ cycleId: 10n, cycleType: "SEASON" });
    const campaign = cycleFixture({ cycleId: 11n, cycleType: "CAMPAIGN" });
    const options = buildSeedCycleOptions({
      season,
      campaigns: [campaign],
      cycleNames: new Map([
        ["10", { status: "resolved", name: "Rain season" }],
        ["11", { status: "resolved", name: "Tool drive" }],
      ]),
      formatMessage,
    });

    expect(options).toEqual([
      { value: "10", label: "Season · Rain season" },
      { value: "11", label: "Campaign · Tool drive" },
      { value: "0", label: "No cycle (runs on its own)" },
    ]);
    expect(
      buildSeedCycleOptions({
        season: null,
        campaigns: [],
        cycleNames: new Map(),
        formatMessage,
      })
    ).toEqual([{ value: "0", label: "No cycle (runs on its own)" }]);
  });

  it("says what the composer said in the steward's words, naming limits from their constants", () => {
    const { formatMessage: format } = createIntl({ locale: "en", messages: {}, onError: () => {} });
    expect(seedErrorText(COMMITMENT_COMPOSER_ERROR_IDS.considerationAmount, format)).toBe(
      "Enter an amount above zero."
    );
    expect(seedErrorText(COMMITMENT_COMPOSER_ERROR_IDS.titleTooLong, format)).toBe(
      "Shorten the title to 60 characters or fewer."
    );
    expect(seedErrorText(COMMITMENT_COMPOSER_ERROR_IDS.countTooMany, format)).toBe(
      "Create 50 promises or fewer at once."
    );
    // The composer's remaining messages are English prose, shown as they are.
    expect(seedErrorText("How many?", format)).toBe("How many?");
  });
});

/** The reserve's price on 2026-09-30, in cUSD per G$ with 18 decimals: $5.00 is about 38,866 G$. */
const PRICE = 128_647_930_734_508n;

describe("a reward in dollars", () => {
  const dollars = {
    considerationRail: "CELO_SETTLEMENT",
    considerationUsd: "5.00",
    considerationAmount: "",
  } as const;

  it("is turned into G$ at Create, at the price read for it, and never without one", () => {
    expect(rewardAmountAtCreate(dollars, PRICE)).toBe("38865763105965141239068");
    expect(() => rewardAmountAtCreate(dollars, null)).toThrow();
    expect(needsGoodDollarPrice([{ ...COMMITMENT_COMPOSER_DEFAULTS, ...dollars }])).toBe(true);
  });

  it("keeps an amount carried over in G$, and gives none to a promise without a reward", () => {
    const carried = {
      considerationRail: "CELO_SETTLEMENT",
      considerationUsd: undefined,
      considerationAmount: "38865000000000000000000",
    } as const;
    expect(rewardAmountAtCreate(carried, null)).toBe("38865000000000000000000");
    expect(needsGoodDollarPrice([{ ...COMMITMENT_COMPOSER_DEFAULTS, ...carried }])).toBe(false);
    // Shown back in dollars at today's rate, rounded down to the cent.
    expect(carriedOverUsd(carried.considerationAmount, PRICE)).toBe("4.99");
    expect(rewardAmountAtCreate({ ...dollars, considerationRail: "NONE" }, PRICE)).toBe("");
  });
});

describe("a G$ reward matched in USDC (PRD-1556)", () => {
  const matched = {
    ...COMMITMENT_COMPOSER_DEFAULTS,
    considerationRail: "CELO_SETTLEMENT",
    considerationUsd: "5.00",
    considerationAmount: "",
    rewardMatchedUsdc: true,
  } as const;

  it("declares the same dollars in USDC on the promise's chain, and nothing unmatched", () => {
    expect(matchedUsdcLegs(matched, 42161)).toEqual([
      {
        version: 1,
        chainId: 42161,
        token: "0xaf88d065e77c8cc2239327c5edb3a432268e5831",
        amount: "5000000",
        usdCents: "500",
      },
    ]);
    expect(matchedUsdcLegs({ ...matched, rewardMatchedUsdc: undefined }, 42161)).toBeUndefined();
    expect(matchedUsdcLegs({ ...matched, considerationRail: "NONE" }, 42161)).toBeUndefined();
    // Clearing the reward clears the match, so a later Yes starts from G$ only.
    expect(
      withoutUnavailableReward({ ...matched, considerationRail: "ARBITRUM_EXTERNAL" })
        .rewardMatchedUsdc
    ).toBeUndefined();
  });

  it("never reads a match as promised where Create wouldn't declare it", () => {
    const rows = rewardFacts({
      values: matched,
      count: 10,
      price: { status: "ready", price: PRICE, readAt: 0 },
      locale: "en",
      formatMessage,
      usdcMatchAvailable: false,
    });
    expect(rows.some(([label]) => label === "In USDC")).toBe(false);
    expect(rows[0]?.[1]).toBe("{amount}, paid in G$ once it's kept");
  });

  it("reviews exact USDC, its Safe and each copy without a G$ conversion", () => {
    const values = {
      ...COMMITMENT_COMPOSER_DEFAULTS,
      direction: "REQUEST",
      considerationRail: "ARBITRUM_EXTERNAL",
      rewardUsdcAmount: "20.000001",
    } as const;
    expect(needsGoodDollarPrice([values])).toBe(false);
    expect(
      rewardFacts({
        values,
        count: 2,
        price: { status: "unavailable", reason: "stale" },
        locale: "en",
        formatMessage: createIntl({ locale: "en", messages: en }).formatMessage,
        usdcMatchAvailable: true,
        usdcSafe: ADDRESS,
        chainId: 42161,
      })
    ).toEqual([
      ["Each", "20.000001 USDC"],
      ["Network", "Arbitrum One"],
      ["Paying Safe", ADDRESS],
      ["If all 2 are kept", "40.000002 USDC"],
    ]);
  });

  it("names both parts in the review, and counts both in the most it could total", () => {
    const intl = createIntl({ locale: "en", messages: en });
    const rows = rewardFacts({
      values: matched,
      count: 10,
      price: { status: "ready", price: PRICE, readAt: 0 },
      locale: "en",
      formatMessage: intl.formatMessage as unknown as typeof formatMessage,
      usdcMatchAvailable: true,
    });
    expect(rows).toEqual(
      expect.arrayContaining([
        ["Each", "$5.00 in G$ and $5.00 in USDC, paid once it's kept"],
        ["In USDC", "5.00 USDC each, paid from the garden's Safe once it's kept"],
        ["If all 10 are kept", "Up to $100.00"],
      ])
    );
  });

  it("reviews the exact USDC and paying Safe on a native G$ copy without a price", () => {
    const values = {
      ...COMMITMENT_COMPOSER_DEFAULTS,
      direction: "REQUEST",
      considerationRail: "CELO_SETTLEMENT",
      considerationAmount: (1_000n * 10n ** 18n).toString(),
      rewardUsdcAmount: "20",
    } as const;
    expect(needsGoodDollarPrice([values])).toBe(false);
    expect(
      rewardFacts({
        values,
        count: 1,
        price: { status: "unavailable", reason: "missing" },
        locale: "en",
        formatMessage: createIntl({ locale: "en", messages: en }).formatMessage,
        usdcMatchAvailable: true,
        usdcSafe: ADDRESS,
        chainId: 42161,
      })
    ).toEqual([
      ["Each", "1,000 G$, paid once it's kept"],
      ["In USDC", "20 USDC"],
      ["Network", "Arbitrum One"],
      ["Paying Safe", ADDRESS],
    ]);
  });
});

describe("the review's status row", () => {
  type Status = SeedCopyProgress["status"];
  type Miss = SeedCopyProgress["miss"];
  const copies = (...runs: Array<[number, Status, Miss?]>): SeedCopyProgress[] =>
    runs.flatMap(([count, status, miss], run) =>
      Array.from({ length: count }, (_, index) => ({
        clientCommitmentId: `copy-${run}-${index}`,
        status,
        ...(miss ? { miss } : {}),
        txHash: null,
        jobId: miss === "declined" || miss === "refused" ? null : "job",
      }))
    );
  const view = (sent: SeedCopyProgress[], options: { sending?: boolean; pass?: number } = {}) =>
    seedStatusView({
      mode: "bundle",
      isSending: options.sending ?? false,
      copies: sent,
      pass: options.pass === undefined ? sent : sent.slice(sent.length - options.pass),
      total: sent.length,
      grouped: true,
      formatMessage: createIntl({ locale: "en", messages: {}, onError: () => {} }).formatMessage,
    });

  it.each([
    ["declined", copies([10, "not-sent", "declined"]), "declined", 10],
    ["refused", copies([9, "not-sent", "declined"], [1, "not-sent", "refused"]), "refused", 10],
    ["lost", copies([10, "not-sent", "failed"]), "unconfirmed", 10],
    ["partial", copies([7, "created"], [2, "not-sent", "declined"], [1, "later"]), "partial", 2],
    ["finished later", copies([9, "created"], [1, "later"]), "finishLater", 0],
    ["created", copies([10, "created"]), "created", 0],
  ] as const)("reads a %s pass, with what Try Again would send", (_, sent, phase, retry) => {
    expect(view([...sent])).toMatchObject({ phase, retry });
  });

  it("says a bundle past its ceilings sent nothing, and that Try Again asks for each", () => {
    expect(view(copies([10, "not-sent", "over-ceilings"]))).toMatchObject({
      phase: "refused",
      retry: 10,
      description: expect.stringContaining("Try Again asks for each one on its own"),
    });
  });

  it("asks the wallet about the copies this Create sends, a bundle of ten at a time", () => {
    expect(view(copies([15, "wallet"]), { sending: true }).title).toBe(
      "Approve in your wallet: 10 promises in one request (1 of 2)"
    );
    // A Try Again of three asks about three, not the ten in the set.
    expect(view(copies([7, "created"], [3, "wallet"]), { sending: true, pass: 3 }).title).toBe(
      "Approve in your wallet: 3 promises in one request"
    );
  });
});
