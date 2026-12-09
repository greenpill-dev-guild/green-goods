import { parseUsdcRewardAmount } from "@green-goods/shared/commitment-pooling";
import { getChainName } from "@green-goods/shared/config/chains";
import type { Address } from "@green-goods/shared/types/domain";
import { formatTokenAmount } from "@green-goods/shared/utils/blockchain/vaults";
import { SETTLEMENT_ENABLED } from "@green-goods/shared/config/app";
/**
 * A seeding answer's reward as the steward reads it: dollars first, the G$
 * amount beside (PRD-1022 D13). The G$ amount is converted from the dollars
 * at Create and fixed from then, so before Create it is an estimate at today's
 * rate. One module, so the Proof step, the Review and Create agree on what a
 * typed amount means.
 */

import type { CommitmentComposerValues } from "@green-goods/shared/hooks/commitment-pooling/useCommitmentComposerForm";
import { formatGoodDollars, formatUsd } from "../poolPresentation";
import {
  type GoodDollarPriceState,
  goodDollarWeiToUsdCents,
  parseUsdCents,
  usdCentsText,
  usdCentsToGoodDollarWei,
} from "@green-goods/shared/modules/wallet/good-dollar-price";

type FormatMessage = (
  descriptor: { id: string; defaultMessage: string },
  values?: Record<string, string | number>
) => string;

const SECONDS_PER_DAY = 86_400;

/** The dollars an answer's reward was typed in, when it was typed in dollars. */
export function rewardCentsOf(
  values: Pick<CommitmentComposerValues, "considerationRail" | "considerationUsd">
): bigint | null {
  if (values.considerationRail !== "CELO_SETTLEMENT" || values.considerationUsd === undefined) {
    return null;
  }
  return parseUsdCents(values.considerationUsd);
}

/**
 * The G$ base units one copy is created with, fixed at Create from the dollars
 * at the price read for it. An amount carried over in G$ (seeding more like an
 * earlier promise) is kept as it was. Empty when there is no reward.
 */
export function rewardAmountAtCreate(
  values: Pick<
    CommitmentComposerValues,
    "considerationRail" | "considerationUsd" | "considerationAmount"
  >,
  price: bigint | null
): string {
  if (values.considerationRail === "NONE") return "";
  const cents = rewardCentsOf(values);
  if (cents === null) return values.considerationAmount;
  if (price === null) throw new Error("A dollar reward needs today's G$ price to be created");
  return usdCentsToGoodDollarWei(cents, price).toString();
}

/**
 * Clear rewards that this seeding form cannot offer. The original promise is unchanged.
 */
export function withoutUnavailableReward(
  values: Partial<CommitmentComposerValues> | null,
  usdcSafe?: Address
): Partial<CommitmentComposerValues> {
  if (!values) return {};
  if (
    values.considerationRail === "CELO_SETTLEMENT" &&
    values.rewardUsdcAmount !== undefined &&
    !usdcSafe
  ) {
    return { ...values, rewardUsdcAmount: undefined };
  }
  if (
    values.considerationRail === "ARBITRUM_EXTERNAL" &&
    values.rewardUsdcAmount !== undefined &&
    usdcSafe &&
    values.considerationSource?.toLowerCase() === usdcSafe.toLowerCase()
  )
    return values;
  if (
    values.considerationRail !== "ARBITRUM_EXTERNAL" &&
    (SETTLEMENT_ENABLED || values.considerationRail !== "CELO_SETTLEMENT")
  )
    return values;
  return {
    ...values,
    considerationRail: "NONE",
    considerationAmount: "",
    considerationUsd: undefined,
    considerationSource: "",
    considerationToken: "",
    rewardMatchedUsdc: undefined,
    rewardUsdcAmount: undefined,
  };
}

/** Whether any of these answers needs today's G$ price to be created. */
export function needsGoodDollarPrice(rows: readonly CommitmentComposerValues[]): boolean {
  return rows.some((row) => rewardCentsOf(row) !== null);
}

/** Dollars for a G$ amount carried over from an earlier promise, at today's rate. */
export function carriedOverUsd(considerationAmount: string, price: bigint): string {
  const wei = /^\d+$/.test(considerationAmount) ? BigInt(considerationAmount) : 0n;
  return usdCentsText(goodDollarWeiToUsdCents(wei, price));
}

/** When a promise answered now is due, for the review; Create fixes the exact second. */
export function dueDateAfter(now: number, dueInDays: number): Date {
  return new Date(now + dueInDays * SECONDS_PER_DAY * 1000);
}

/** A deadline in full, with its time zone, since every copy shares it to the second. */
export function formatDueDate(date: Date, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date);
}

/** Why a dollar amount can't be converted right now, or null when it can. */
export function priceUnavailableReason(
  price: GoodDollarPriceState,
  formatMessage: FormatMessage
): string | null {
  if (price.status === "ready") return null;
  if (price.status === "loading") {
    return formatMessage({
      id: "hub.garden.pool.seed.price.loading",
      defaultMessage: "Reading today's G$ price…",
    });
  }
  switch (price.reason) {
    case "paused":
      return formatMessage({
        id: "hub.garden.pool.seed.price.paused",
        defaultMessage:
          "GoodDollar's reserve is paused, so dollars can't be turned into G$ right now.",
      });
    case "stale":
      return formatMessage({
        id: "hub.garden.pool.seed.price.stale",
        defaultMessage:
          "Today's G$ price is out of date, so dollars can't be turned into G$. Try again in a minute.",
      });
    default:
      return formatMessage({
        id: "hub.garden.pool.seed.price.missing",
        defaultMessage:
          "Today's G$ price can't be read, so dollars can't be turned into G$. Try again in a minute.",
      });
  }
}

/** The Review's Reward rows: each copy in dollars, its G$ beside, and the most it could total. */
export function rewardFacts(input: {
  values: CommitmentComposerValues;
  count: number;
  price: GoodDollarPriceState;
  locale: string;
  formatMessage: FormatMessage;
  /** A USDC match reads as promised only where Create would declare it. */
  usdcMatchAvailable: boolean;
  usdcSafe?: Address;
  chainId?: number;
}): Array<[string, string]> {
  const { values, count, price, locale, formatMessage } = input;
  const exactUsdc =
    values.rewardUsdcAmount === undefined ? null : parseUsdcRewardAmount(values.rewardUsdcAmount);
  const tokenAmount = (units: bigint) =>
    formatMessage(
      { id: "app.commitment.reward.tokenAmount", defaultMessage: "{amount} {symbol}" },
      { amount: formatTokenAmount(units, 6, 6, locale), symbol: "USDC" }
    );
  if (values.considerationRail === "ARBITRUM_EXTERNAL" && values.rewardUsdcAmount !== undefined) {
    const amount = exactUsdc;
    if (amount === null || !input.usdcSafe || !input.chainId) return [];
    const facts: Array<[string, string]> = [
      [
        formatMessage({ id: "hub.garden.pool.seed.review.rewardEach", defaultMessage: "Each" }),
        tokenAmount(amount),
      ],
      [
        formatMessage({ id: "app.receive.network", defaultMessage: "Network" }),
        getChainName(input.chainId),
      ],
      [
        formatMessage({
          id: "hub.garden.pool.safeShares.payingSafe",
          defaultMessage: "Paying Safe",
        }),
        input.usdcSafe,
      ],
    ];
    if (count > 1)
      facts.push([
        formatMessage(
          {
            id: "hub.garden.pool.seed.review.rewardAllKept",
            defaultMessage: "If all {count} are kept",
          },
          { count }
        ),
        tokenAmount(amount * BigInt(count)),
      ]);
    return facts;
  }
  if (values.considerationRail === "NONE") {
    return [
      [
        formatMessage({ id: "hub.garden.pool.seed.review.rewardEach", defaultMessage: "Each" }),
        formatMessage({ id: "hub.garden.pool.seed.rail.none", defaultMessage: "None" }),
      ],
    ];
  }
  const exactUsdcFacts: Array<[string, string]> =
    exactUsdc !== null && input.usdcSafe && input.chainId
      ? [
          [
            formatMessage({
              id: "hub.garden.pool.seed.review.rewardInUsdc",
              defaultMessage: "In USDC",
            }),
            tokenAmount(exactUsdc),
          ],
          [
            formatMessage({ id: "app.receive.network", defaultMessage: "Network" }),
            getChainName(input.chainId),
          ],
          [
            formatMessage({
              id: "hub.garden.pool.safeShares.payingSafe",
              defaultMessage: "Paying Safe",
            }),
            input.usdcSafe,
          ],
        ]
      : [];
  const cents = rewardCentsOf(values);
  if (cents === null) {
    const wei = /^\d+$/.test(values.considerationAmount) ? BigInt(values.considerationAmount) : 0n;
    return [
      [
        formatMessage({ id: "hub.garden.pool.seed.review.rewardEach", defaultMessage: "Each" }),
        formatMessage(
          {
            id: "hub.garden.pool.seed.review.rewardGoodDollars",
            defaultMessage: "{amount} G$, paid once it's kept",
          },
          { amount: formatGoodDollars(wei, locale) }
        ),
      ],
      ...exactUsdcFacts,
    ];
  }
  const matched = input.usdcMatchAvailable && values.rewardMatchedUsdc === true;
  const rows: Array<[string, string]> = [
    [
      formatMessage({ id: "hub.garden.pool.seed.review.rewardEach", defaultMessage: "Each" }),
      matched
        ? formatMessage(
            {
              id: "hub.garden.pool.seed.review.rewardDollarsMatched",
              defaultMessage: "{amount} in G$ and {amount} in USDC, paid once it's kept",
            },
            { amount: formatUsd(cents, locale) }
          )
        : formatMessage(
            {
              id: "hub.garden.pool.seed.review.rewardDollars",
              defaultMessage: "{amount}, paid in G$ once it's kept",
            },
            { amount: formatUsd(cents, locale) }
          ),
    ],
    [
      formatMessage({
        id: "hub.garden.pool.seed.review.rewardInGoodDollars",
        defaultMessage: "In G$",
      }),
      price.status === "ready"
        ? formatMessage(
            {
              id: "hub.garden.pool.seed.review.rewardAbout",
              defaultMessage: "About {amount} G$ each, fixed when you create",
            },
            { amount: formatGoodDollars(usdCentsToGoodDollarWei(cents, price.price), locale) }
          )
        : formatMessage({
            id: "hub.garden.pool.seed.review.rewardAtCreate",
            defaultMessage: "Converted at today's rate when you create",
          }),
    ],
  ];
  if (matched) {
    rows.push([
      formatMessage({ id: "hub.garden.pool.seed.review.rewardInUsdc", defaultMessage: "In USDC" }),
      formatMessage(
        {
          id: "hub.garden.pool.seed.review.rewardUsdcFromSafe",
          defaultMessage: "{amount} USDC each, paid from the garden's Safe once it's kept",
        },
        { amount: usdCentsText(cents) }
      ),
    ]);
  }
  rows.push(...exactUsdcFacts);
  if (count > 1) {
    rows.push([
      formatMessage(
        {
          id: "hub.garden.pool.seed.review.rewardAllKept",
          defaultMessage: "If all {count} are kept",
        },
        { count }
      ),
      formatMessage(
        { id: "hub.garden.pool.seed.review.rewardUpTo", defaultMessage: "Up to {amount}" },
        {
          amount:
            exactUsdc === null
              ? formatUsd(cents * BigInt(count) * (matched ? 2n : 1n), locale)
              : formatMessage(
                  {
                    id: "hub.garden.pool.seed.review.rewardMixedTotal",
                    defaultMessage: "{goodDollars} in G$ + {usdc}",
                  },
                  {
                    goodDollars: formatUsd(cents * BigInt(count), locale),
                    usdc: tokenAmount(exactUsdc * BigInt(count)),
                  }
                ),
        }
      ),
    ]);
  }
  return rows;
}
