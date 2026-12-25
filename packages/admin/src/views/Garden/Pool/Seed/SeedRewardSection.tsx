import type { CommitmentComposerValues } from "@green-goods/shared/hooks/commitment-pooling/useCommitmentComposerForm";
import {
  type GoodDollarPriceState,
  usdCentsToGoodDollarWei,
} from "@green-goods/shared/modules/wallet/good-dollar-price";
import type { Address } from "@green-goods/shared/types/domain";
import { useEffect } from "react";
import type { UseFormReturn } from "react-hook-form";
import { useIntl } from "react-intl";
import { AdminCardTitle } from "@/components/AdminCard";
import { AdminChoiceGroup } from "@/components/AdminChoiceGroup";
import { AdminFieldGroup } from "@/components/AdminFieldGroup";
import { AdminTextField } from "@/components/AdminTextField";
import { formatGoodDollars, formatUsd } from "../poolPresentation";
import { carriedOverUsd, priceUnavailableReason, rewardCentsOf } from "./seedReward";
import type { SeedFieldError } from "./seedStepModel";

export interface SeedRewardSectionProps {
  form: UseFormReturn<CommitmentComposerValues>;
  values: CommitmentComposerValues;
  busy: boolean;
  errorOf: SeedFieldError;
  /** G$ is paid through the garden's settlement account, so Yes waits until it is active. */
  settlementActive: boolean;
  /** Whether the G$ reward can be matched in USDC on this chain (PRD-1556). */
  usdcMatchAvailable: boolean;
  /** Configured Safe for individual USDC-only Requests in this garden. */
  usdcSafe?: Address;
  goodDollarEnabled?: boolean;
  price: GoodDollarPriceState;
  /** How many promises the answer creates, for the most the reward could total. */
  count: number;
}

/** G$ uses the settlement account. An individual USDC-only Request uses its garden's Arbitrum Safe. */
export function SeedRewardSection({
  form,
  values,
  busy,
  errorOf,
  settlementActive,
  usdcMatchAvailable,
  usdcSafe,
  goodDollarEnabled = true,
  price,
  count,
}: SeedRewardSectionProps) {
  const { formatMessage, locale } = useIntl();
  const wanted = values.considerationRail !== "NONE";
  const hasExactUsdc = values.rewardUsdcAmount !== undefined;
  const usdcOnly = hasExactUsdc && values.considerationRail === "ARBITRUM_EXTERNAL";
  const mixed = hasExactUsdc && values.considerationRail === "CELO_SETTLEMENT";
  const offerUsdc =
    Boolean(usdcSafe) && values.direction === "REQUEST" && values.claimType !== "GARDEN";
  const cents = rewardCentsOf(values);
  const unavailable = priceUnavailableReason(price, formatMessage);
  const question = formatMessage({
    id: "hub.garden.pool.seed.rewardQuestion",
    defaultMessage: "Does this come with a reward?",
  });

  // A reward carried over in G$ (seeding more like an earlier promise) is shown
  // in dollars at today's rate, and converted back when these are created.
  const carried =
    values.considerationRail === "CELO_SETTLEMENT" &&
    values.considerationUsd === undefined &&
    price.status === "ready"
      ? carriedOverUsd(values.considerationAmount, price.price)
      : null;
  useEffect(() => {
    if (carried === null) return;
    form.setValue("considerationUsd", carried, { shouldDirty: false });
  }, [carried, form]);

  const choose = (answer: string) => {
    form.setValue(
      "rewardUsdcAmount",
      answer === "usdc" || answer === "mixed" ? (values.rewardUsdcAmount ?? "") : undefined,
      { shouldDirty: true }
    );
    if (answer === "yes" || answer === "mixed") {
      form.setValue("considerationRail", "CELO_SETTLEMENT", { shouldDirty: true });
      form.setValue("considerationUsd", values.considerationUsd ?? "", { shouldDirty: true });
    } else {
      form.setValue("considerationRail", answer === "usdc" ? "ARBITRUM_EXTERNAL" : "NONE", {
        shouldDirty: true,
      });
      form.setValue("considerationUsd", undefined, { shouldDirty: true });
      form.setValue("considerationAmount", "", { shouldDirty: true });
      form.setValue("rewardMatchedUsdc", undefined, { shouldDirty: true });
    }
    if (answer === "mixed") form.setValue("rewardMatchedUsdc", undefined, { shouldDirty: true });
    void form.trigger(["considerationUsd", "considerationAmount", "rewardUsdcAmount"]);
  };

  const helper =
    unavailable ??
    (cents !== null && cents > 0n && price.status === "ready"
      ? formatMessage(
          {
            id: "hub.garden.pool.seed.rewardEstimate",
            defaultMessage:
              "About {amount} G$ at today's rate. The G$ amount is fixed when you create.",
          },
          { amount: formatGoodDollars(usdCentsToGoodDollarWei(cents, price.price), locale) }
        )
      : formatMessage({
          id: "hub.garden.pool.seed.rewardRate",
          defaultMessage: "Paid in G$ at today's rate. The G$ amount is fixed when you create.",
        }));

  const matched = wanted && usdcMatchAvailable && values.rewardMatchedUsdc === true;
  const paidInLabel = formatMessage({
    id: "hub.garden.pool.seed.rewardPaidIn",
    defaultMessage: "Paid in",
  });

  const usdcField = (
    <AdminTextField
      label={formatMessage({
        id: "hub.garden.pool.seed.rewardAmountUsdc",
        defaultMessage: "Amount for each (USDC)",
      })}
      value={values.rewardUsdcAmount ?? ""}
      onChange={(event) =>
        form.setValue("rewardUsdcAmount", event.target.value, {
          shouldDirty: true,
          shouldValidate: true,
        })
      }
      error={
        offerUsdc
          ? errorOf("rewardUsdcAmount")
          : formatMessage({ id: "hub.garden.pool.seed.error.usdcRequestOnly" })
      }
      helperText={
        usdcOnly
          ? formatMessage({
              id: "hub.garden.pool.seed.usdcAfterKept",
              defaultMessage:
                "The garden pays after the Request is kept. Creating it does not reserve USDC.",
            })
          : formatMessage({
              id: "hub.garden.pool.seed.usdcFromSafe",
              defaultMessage: "From this garden's Safe on Arbitrum One",
            })
      }
      placeholder="20.000001"
      inputProps={{ inputMode: "decimal" }}
      disabled={busy || !offerUsdc}
      className="max-w-sm"
    />
  );
  return (
    <section className="space-y-3" data-testid="seed-reward">
      <AdminCardTitle as="h4">{question}</AdminCardTitle>
      <AdminChoiceGroup
        ariaLabel={question}
        value={mixed ? "mixed" : usdcOnly ? "usdc" : wanted ? "yes" : "no"}
        columns={offerUsdc && goodDollarEnabled ? 4 : 2}
        onChange={choose}
        options={[
          {
            value: "no",
            disabled: busy,
            label: formatMessage({ id: "hub.garden.pool.seed.rewardNo", defaultMessage: "No" }),
            description: formatMessage({
              id: "hub.garden.pool.seed.rewardNoHint",
              defaultMessage: "Nothing is paid",
            }),
          },
          ...(goodDollarEnabled
            ? [
                {
                  value: "yes",
                  disabled: busy || !settlementActive,
                  label: offerUsdc
                    ? "G$"
                    : formatMessage({
                        id: "hub.garden.pool.seed.rewardYes",
                        defaultMessage: "Yes",
                      }),
                  description: settlementActive
                    ? formatMessage({
                        id: "hub.garden.pool.seed.rewardYesHint",
                        defaultMessage: "Paid in G$ after each one is kept",
                      })
                    : formatMessage({
                        id: "hub.garden.pool.seed.rail.celoUnavailable",
                        defaultMessage: "Needs this garden's settlement account to be active first",
                      }),
                },
              ]
            : []),
          ...(offerUsdc || usdcOnly
            ? [
                {
                  value: "usdc",
                  disabled: busy || !offerUsdc,
                  label: "USDC",
                  description: formatMessage({ id: "hub.garden.pool.seed.usdcFromSafe" }),
                },
              ]
            : []),
          ...((offerUsdc && goodDollarEnabled) || mixed
            ? [
                {
                  value: "mixed",
                  disabled: busy || !offerUsdc || !settlementActive || !goodDollarEnabled,
                  label: "G$ + USDC",
                },
              ]
            : []),
        ]}
      />
      {usdcOnly ? (
        usdcField
      ) : wanted ? (
        <div className="space-y-1">
          <AdminTextField
            label={formatMessage({
              id: "hub.garden.pool.seed.rewardAmountUsd",
              defaultMessage: "Amount for each (USD)",
            })}
            value={values.considerationUsd ?? ""}
            onChange={(event) =>
              form.setValue("considerationUsd", event.target.value, {
                shouldDirty: true,
                shouldValidate: true,
              })
            }
            placeholder="$5.00"
            error={unavailable ? undefined : errorOf("considerationUsd")}
            helperText={helper}
            inputProps={{ inputMode: "decimal" }}
            disabled={busy || price.status !== "ready"}
            className="max-w-sm"
          />
          {mixed ? usdcField : null}
          {!mixed && usdcMatchAvailable && values.considerationUsd !== undefined ? (
            <AdminFieldGroup label={paidInLabel} className="mt-4">
              <AdminChoiceGroup
                ariaLabel={paidInLabel}
                value={matched ? "matched" : "goodDollars"}
                columns={2}
                onChange={(answer) =>
                  form.setValue("rewardMatchedUsdc", answer === "matched" ? true : undefined, {
                    shouldDirty: true,
                  })
                }
                options={[
                  {
                    value: "goodDollars",
                    disabled: busy,
                    label: formatMessage({
                      id: "hub.garden.pool.seed.rewardPaidInGoodDollars",
                      defaultMessage: "G$",
                    }),
                    description: formatMessage({
                      id: "hub.garden.pool.seed.rewardPaidInGoodDollarsHint",
                      defaultMessage: "Through this garden's settlement account",
                    }),
                  },
                  {
                    value: "matched",
                    disabled: busy,
                    label: formatMessage({
                      id: "hub.garden.pool.seed.rewardPaidInMatched",
                      defaultMessage: "G$, matched in USDC",
                    }),
                    description: formatMessage({
                      id: "hub.garden.pool.seed.rewardPaidInMatchedHint",
                      defaultMessage: "The same amount again in USDC, from this garden's Safe",
                    }),
                  },
                ]}
              />
            </AdminFieldGroup>
          ) : null}
          <p className="type-meta text-text-soft">
            {matched && cents !== null && cents > 0n
              ? formatMessage(
                  {
                    id: "hub.garden.pool.seed.rewardMatchedSummary",
                    defaultMessage:
                      "Each one pays {amount} in G$ and {amount} in USDC once it's kept, shared by whoever keeps it. The USDC is paid from this garden's Safe then. Nothing is reserved or paid here.",
                  },
                  { amount: formatUsd(cents, locale) }
                )
              : !mixed && cents !== null && cents > 0n && count > 1
                ? formatMessage(
                    {
                      id: "hub.garden.pool.seed.rewardTotal",
                      defaultMessage:
                        "Up to {total} if all {count} are kept, paid in G$ through this garden's settlement account. Nothing is reserved or paid here.",
                    },
                    { total: formatUsd(cents * BigInt(count), locale), count }
                  )
                : formatMessage({
                    id: "hub.garden.pool.seed.rewardTotalOne",
                    defaultMessage:
                      "Paid in G$ through this garden's settlement account once it's kept. Nothing is reserved or paid here.",
                  })}
          </p>
        </div>
      ) : null}
    </section>
  );
}
