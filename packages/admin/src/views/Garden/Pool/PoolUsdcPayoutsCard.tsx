import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import type { PoolConsoleController } from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import { getBlockExplorer } from "@green-goods/shared/utils/blockchain/chain-registry";
import { formatTokenAmount } from "@green-goods/shared/utils/blockchain/vaults";
import { useState } from "react";
import type { Hex } from "viem";
import { useIntl } from "react-intl";
import { AdminCard, AdminCardTitle } from "@/components/AdminCard";
import { AdminConfirmDialog } from "@/components/AdminDialog";
import { PersonName } from "@/components/PersonName";
import { toastRewardPayOutcome, toastRewardSyncOutcome } from "./CommitmentDialog/usdcShareToasts";
import { PoolTarget, type PoolWriteTarget } from "./PoolTarget";
import { PoolUsdcPaymentSteps } from "./PoolUsdcPaymentSteps";
import { RewardSafeTopUpModal } from "./RewardSafeTopUpDialog";

/**
 * Kept promises that still owe USDC from this garden's Safe, paid together in one Safe
 * transaction. The chain decides which promises a payment covers, oldest first up to the shares
 * one transaction carries, so every owner of the Safe approves the same payment; the card lists
 * each promise with who gets what, the total and what the Safe holds, and says how many signatures
 * the next step takes before it is pressed. A promise's own page keeps its receipts.
 */
export function PoolUsdcPayoutsCard({
  console: pool,
  titleOf,
  tone,
  target,
}: {
  console: PoolConsoleController;
  titleOf: (commitmentId: bigint, metadataCID: string | null) => string;
  tone: "garden" | "review" | "community";
  target: PoolWriteTarget;
}) {
  const intl = useIntl();
  const { formatMessage, locale } = intl;
  const usdc = pool.usdcPayouts;
  // The step under review, bound to the exact Safe transaction the steward was shown, with the
  // promises and total that transaction covers: a list that moves on meanwhile doesn't change it.
  const [review, setReview] = useState<{
    intent: "approve" | "pay";
    hash: Hex;
    parts: NonNullable<typeof usdc.plan>["parts"];
    total: bigint;
  } | null>(null);
  const [topUpOpen, setTopUpOpen] = useState(false);
  if (!usdc.available) return null;

  const amountText = (amount: bigint) =>
    formatMessage(
      { id: "app.commitment.reward.tokenAmount", defaultMessage: "{amount} {symbol}" },
      {
        amount: formatTokenAmount(amount, usdc.decimals, usdc.decimals, locale),
        symbol: usdc.symbol,
      }
    );
  const plan = usdc.plan;
  const parts = plan?.parts ?? [];
  const waiting = plan?.waiting ?? [];
  // Promises still waiting for their split, or with nobody to pay, aren't the steward's to act on.
  const skipped = (plan?.skipped ?? []).filter(
    (skip) => skip.reason !== "waits-for-plan" && skip.reason !== "no-recipients"
  );
  const partTotal = (part: (typeof parts)[number]) =>
    part.shown.reduce((sum, share) => sum + share.amount, 0n);
  const sent = usdc.sent;
  // A promise's title is the steward's own words: clamped, with the whole title on hover.
  const titled = (commitmentId: bigint, metadataCID: string | null) => {
    const title = titleOf(commitmentId, metadataCID);
    return (
      <span className="line-clamp-2" title={title}>
        {title}
      </span>
    );
  };

  return (
    <AdminCard
      variant="elevated"
      data-component="PoolUsdcPayoutsCard"
      data-testid="pool-usdc-payouts"
      id="pool-usdc-payouts"
      className="space-y-3"
    >
      <div>
        <AdminCardTitle>
          {formatMessage(
            { id: "hub.garden.pool.usdcPayouts.title", defaultMessage: "{symbol} Payouts to Send" },
            { symbol: usdc.symbol }
          )}
        </AdminCardTitle>
        <p className="mt-1 type-body text-text-soft">
          {usdc.isReading
            ? formatMessage({
                id: "hub.garden.pool.usdcPayouts.reading",
                defaultMessage: "Reading what each kept promise still owes…",
              })
            : formatMessage(
                {
                  id: "hub.garden.pool.usdcPayouts.description",
                  defaultMessage:
                    "{count, plural, =0 {No kept promise owes} one {# kept promise owes} other {# kept promises owe}} {symbol} from this garden's Safe.",
                },
                { count: parts.length + waiting.length, symbol: usdc.symbol }
              )}
        </p>
      </div>

      {parts.length > 0 ? (
        <FactList frame="inset" data-testid="pool-usdc-payouts-list">
          {parts.map((part) => (
            <FactRow
              key={part.commitmentId.toString()}
              label={titled(part.commitmentId, part.candidate.metadataCID)}
              value={amountText(partTotal(part))}
              description={
                <span className="flex flex-col">
                  {part.shown.map((share) => (
                    <span key={share.recipient}>
                      {formatMessage(
                        {
                          id: "hub.garden.pool.usdcPayouts.share",
                          defaultMessage: "{name} gets {amount}",
                        },
                        {
                          name: (
                            <PersonName address={share.recipient}>
                              {(name) => <span title={`${name} · ${share.recipient}`}>{name}</span>}
                            </PersonName>
                          ),
                          amount: amountText(share.amount),
                        }
                      )}
                    </span>
                  ))}
                </span>
              }
            />
          ))}
          <FactRow
            label={formatMessage({
              id: "hub.garden.pool.usdcPayouts.total",
              defaultMessage: "Total",
            })}
            value={amountText(plan?.total ?? 0n)}
          />
          <FactRow
            label={formatMessage({
              id: "hub.garden.pool.usdcPayouts.balance",
              defaultMessage: "In the garden's Safe",
            })}
            value={
              usdc.balance === null
                ? formatMessage({
                    id: "hub.garden.pool.usdcPayouts.checking",
                    defaultMessage: "Checking",
                  })
                : amountText(usdc.balance)
            }
            valueTitle={usdc.safe ?? undefined}
          />
        </FactList>
      ) : null}

      {waiting.length > 0 ? (
        <p className="type-meta text-text-soft">
          {formatMessage(
            {
              id: "hub.garden.pool.usdcPayouts.waiting",
              defaultMessage:
                "{count, plural, one {# more promise waits} other {# more promises wait}} for the next payment. One payment carries up to {cap} shares.",
            },
            { count: waiting.length, cap: usdc.sharesPerPayment }
          )}
        </p>
      ) : null}

      {skipped.length > 0 ? (
        <ul className="space-y-1 type-meta text-text-soft" data-testid="pool-usdc-payouts-skipped">
          {skipped.map((skip) => (
            <li key={skip.candidate.commitmentId.toString()}>
              <span className="text-text-strong">
                {titled(skip.candidate.commitmentId, skip.candidate.metadataCID)}
              </span>
              {skip.reason === "unread"
                ? formatMessage({
                    id: "hub.garden.pool.payouts.skip.unread",
                    defaultMessage:
                      "Couldn't be read just now. Try again, or pay it from its own page.",
                  })
                : skip.reason === "paid-elsewhere"
                  ? formatMessage({
                      id: "hub.garden.pool.usdcPayouts.skip.paidElsewhere",
                      defaultMessage:
                        "Marked paid, but not every share has a receipt yet. Check it from its own page.",
                    })
                  : formatMessage({
                      id: "hub.garden.pool.usdcPayouts.skip.tooMany",
                      defaultMessage:
                        "Owes more shares than one payment carries. Pay it from its own page.",
                    })}
            </li>
          ))}
        </ul>
      ) : null}

      {parts.length > 0 || skipped.some((skip) => skip.reason === "unread") ? (
        <PoolUsdcPaymentSteps
          usdc={usdc}
          isOnline={pool.isOnline}
          amountText={amountText}
          onReview={(intent) =>
            usdc.payment?.status === "ready"
              ? setReview({
                  intent,
                  hash: usdc.payment.transaction.hash,
                  parts,
                  total: plan?.total ?? 0n,
                })
              : undefined
          }
          onSync={() =>
            void usdc.syncSigners().then((out) => toastRewardSyncOutcome(out, formatMessage))
          }
          onTopUp={usdc.safe ? () => setTopUpOpen(true) : undefined}
        />
      ) : null}

      {sent ? (
        <p
          className="type-meta text-text-soft"
          role="status"
          data-testid="pool-usdc-payouts-status"
        >
          {formatMessage(
            sent.status === "paid"
              ? {
                  id: "hub.garden.pool.usdcPayouts.paid",
                  defaultMessage:
                    "Paid {total} for {count, plural, one {# promise} other {# promises}} from the garden's Safe.",
                }
              : {
                  id: "hub.garden.pool.usdcPayouts.unconfirmed",
                  defaultMessage:
                    "Sent {total} for {count, plural, one {# promise} other {# promises}}, not confirmed yet. Each shows as paid once it lands.",
                },
            { total: amountText(sent.total), count: sent.promises }
          )}{" "}
          {sent.transactionHash ? (
            <a
              href={`${getBlockExplorer(pool.chainId)}/tx/${sent.transactionHash}`}
              target="_blank"
              rel="noreferrer"
              className="underline underline-offset-2"
            >
              {formatMessage({
                id: "app.commitment.reward.part.viewTransaction",
                defaultMessage: "View Transaction",
              })}
            </a>
          ) : null}
        </p>
      ) : null}

      <AdminConfirmDialog
        isOpen={review !== null}
        onClose={() => setReview(null)}
        tone={tone}
        variant="warning"
        target={<PoolTarget target={target} />}
        title={formatMessage(
          {
            id: "hub.garden.pool.usdcPayouts.review.title",
            defaultMessage: "Review {symbol} Payment",
          },
          { symbol: usdc.symbol }
        )}
        description={formatMessage(
          review?.intent === "approve"
            ? {
                id: "hub.garden.pool.usdcPayouts.review.approveBody",
                defaultMessage:
                  "Approve paying {total} for {count, plural, one {# promise} other {# promises}} from this garden's Safe. One signature from your account; once enough of the Safe's owners approve, any one of them presses Pay.",
              }
            : {
                id: "hub.garden.pool.usdcPayouts.review.payBody",
                defaultMessage:
                  "Pay {total} for {count, plural, one {# promise} other {# promises}} from this garden's Safe. One signature from your account; every share lands together or none does.",
              },
          { total: amountText(review?.total ?? 0n), count: review?.parts.length ?? 0 }
        )}
        confirmLabel={formatMessage(
          review?.intent === "approve"
            ? {
                id: "hub.garden.pool.safeShares.approve",
                defaultMessage: "Approve Payment of {amount}",
              }
            : { id: "hub.garden.pool.safeShares.pay", defaultMessage: "Pay {amount}" },
          { amount: amountText(review?.total ?? 0n) }
        )}
        cancelLabel={formatMessage({ id: "app.common.cancel", defaultMessage: "Cancel" })}
        isLoading={usdc.isPaying}
        confirmDisabled={!review?.parts.length || !pool.isOnline}
        onConfirm={async () => {
          const reviewed = review;
          setReview(null);
          if (reviewed) {
            toastRewardPayOutcome(await usdc.pay(reviewed.intent, reviewed.hash), formatMessage);
          }
        }}
        onError={() => setReview(null)}
      >
        <FactList frame="inset" data-testid="pool-usdc-payouts-review">
          {(review?.parts ?? []).map((part) => (
            <FactRow
              key={part.commitmentId.toString()}
              label={titled(part.commitmentId, part.candidate.metadataCID)}
              value={amountText(partTotal(part))}
            />
          ))}
          <FactRow
            label={formatMessage({
              id: "hub.garden.pool.settlement.review.networkFee",
              defaultMessage: "Your network fee on Arbitrum",
            })}
            value={
              usdc.sponsored
                ? formatMessage({
                    id: "hub.garden.pool.settlement.review.feeSponsored",
                    defaultMessage: "Sponsored by Green Goods",
                  })
                : formatMessage({
                    id: "hub.garden.pool.settlement.review.feeInWallet",
                    defaultMessage: "Shown in your wallet",
                  })
            }
          />
        </FactList>
      </AdminConfirmDialog>
      {topUpOpen ? (
        <RewardSafeTopUpModal
          open={topUpOpen}
          onOpenChange={setTopUpOpen}
          chainId={pool.chainId}
          garden={pool.garden}
          target={target}
        />
      ) : null}
    </AdminCard>
  );
}
