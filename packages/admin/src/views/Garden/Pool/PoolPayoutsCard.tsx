import { Button } from "@green-goods/shared/components/Button";
import { FactList, FactRow } from "@green-goods/shared/components/Cards/FactRow";
import type { PoolConsoleController } from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import { getBlockExplorer } from "@green-goods/shared/utils/blockchain/chain-registry";
import { useState } from "react";
import { useIntl } from "react-intl";
import { AdminCard, AdminCardTitle } from "@/components/AdminCard";
import { AdminCheckbox } from "@/components/AdminCheckbox";
import { AdminConfirmDialog } from "@/components/AdminDialog";
import { formatGdollar } from "./poolFundingPresentation";
import { type PayoutPlan, runStatusText, skipMessage } from "./poolPayoutsPresentation";
import { PoolTarget, type PoolWriteTarget } from "./PoolTarget";

/**
 * Kept promises this garden still owes a G$ payout, to tick some or all of, review and pay
 * together (PRD-1647). The review reads each promise's payout from the module first, so its total
 * is what the module will send; one signature carries up to `perCall` payouts, and a promise with
 * more goes step by step from its own page. Each promise's own page keeps its state, its links and
 * any recovery once it is sent.
 */
export function PoolPayoutsCard({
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
  const { payouts } = pool;
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const [review, setReview] = useState<PayoutPlan | null>(null);
  const [preparing, setPreparing] = useState(false);
  if (!payouts.available && !payouts.run) return null;

  const ids = payouts.candidates.map((entry) => entry.commitmentId.toString());
  const chosen = payouts.candidates.filter((entry) => picked.has(entry.commitmentId.toString()));
  const allPicked = ids.length > 0 && ids.every((id) => picked.has(id));
  const toggle = (id: string) =>
    setPicked((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const openReview = async () => {
    setPreparing(true);
    try {
      setReview(await payouts.prepare(chosen.map((entry) => entry.commitmentId)));
    } finally {
      setPreparing(false);
    }
  };

  const reviewEntries = review?.calls.flat() ?? [];
  const reviewTotal = reviewEntries.reduce(
    (sum, entry) => sum + entry.lines.reduce((lineSum, line) => lineSum + line.amount, 0n),
    0n
  );
  const signatures = review?.calls.length ?? 0;
  const calls = payouts.run?.calls ?? [];
  const failed = calls.some((call) => call.status === "failed");
  const stillConfirming = calls.some((call) => call.status === "still-confirming");
  const controlsDisabled = payouts.isPaying || preparing || stillConfirming;

  return (
    <AdminCard
      variant="elevated"
      data-component="PoolPayoutsCard"
      data-testid="pool-payouts"
      id="pool-payouts"
      className="space-y-3"
    >
      <div>
        <AdminCardTitle>
          {formatMessage({
            id: "hub.garden.pool.payouts.title",
            defaultMessage: "Payouts to Send",
          })}
        </AdminCardTitle>
        <p className="mt-1 type-body text-text-soft">
          {formatMessage(
            {
              id: "hub.garden.pool.payouts.description",
              defaultMessage:
                "{count, plural, one {# kept promise waits} other {# kept promises wait}} for its G$ payout from this garden's Celo Safe.",
            },
            { count: payouts.candidates.length }
          )}
        </p>
      </div>

      {payouts.candidates.length > 0 ? (
        <>
          <AdminCheckbox
            label={formatMessage({
              id: "hub.garden.pool.payouts.selectAll",
              defaultMessage: "Select all",
            })}
            checked={allPicked}
            indeterminate={picked.size > 0 && !allPicked}
            disabled={controlsDisabled}
            onChange={() => setPicked(allPicked ? new Set() : new Set(ids))}
          />
          <ul className="space-y-1" data-testid="pool-payouts-list">
            {payouts.candidates.map((entry) => {
              const id = entry.commitmentId.toString();
              return (
                <li key={id} className="flex items-center justify-between gap-3">
                  <AdminCheckbox
                    label={titleOf(entry.commitmentId, entry.metadataCID)}
                    checked={picked.has(id)}
                    disabled={controlsDisabled}
                    onChange={() => toggle(id)}
                  />
                  <span className="type-body text-text-strong">
                    {formatGdollar(entry.amount, locale)}
                  </span>
                </li>
              );
            })}
          </ul>
          <div className="flex justify-end">
            <Button
              type="button"
              emphasis="primary"
              size="compact"
              disabled={chosen.length === 0 || controlsDisabled}
              loading={payouts.isPaying || preparing}
              onClick={() => void openReview()}
            >
              {formatMessage(
                {
                  id: "hub.garden.pool.payouts.pay",
                  defaultMessage: "Pay {count, plural, one {# Promise} other {# Promises}}…",
                },
                { count: chosen.length }
              )}
            </Button>
          </div>
        </>
      ) : null}

      {payouts.run ? (
        <p
          className={failed ? "type-meta text-error-dark" : "type-meta text-text-soft"}
          role="status"
          data-testid="pool-payouts-status"
        >
          {runStatusText(payouts.run, intl)}{" "}
          {calls
            .filter(
              (call) => (call.status === "sent" || call.status === "still-confirming") && call.hash
            )
            .map((call, index) => (
              <a
                key={call.hash}
                href={`${getBlockExplorer(pool.chainId)}/tx/${call.hash}`}
                target="_blank"
                rel="noreferrer"
                className="mr-2 underline underline-offset-2"
              >
                {formatMessage(
                  {
                    id: "hub.garden.pool.payouts.tx",
                    defaultMessage: "Transaction {index}",
                  },
                  { index: index + 1 }
                )}
              </a>
            ))}
        </p>
      ) : null}

      <AdminConfirmDialog
        isOpen={review !== null}
        onClose={() => setReview(null)}
        tone={tone}
        variant="warning"
        target={<PoolTarget target={target} />}
        title={formatMessage({
          id: "hub.garden.pool.payouts.review.title",
          defaultMessage: "Review Payouts",
        })}
        description={
          signatures > 0
            ? formatMessage(
                {
                  id: "hub.garden.pool.payouts.review.body",
                  defaultMessage:
                    "Pay {total} for {count, plural, one {# promise} other {# promises}} from this garden's Celo Safe. {signatures, plural, one {One signature} other {# signatures}}; Celo usually confirms each payout within about 40 minutes.",
                },
                {
                  total: formatGdollar(reviewTotal, locale),
                  count: reviewEntries.length,
                  signatures,
                }
              )
            : formatMessage({
                id: "hub.garden.pool.payouts.review.none",
                defaultMessage:
                  "None of these can be paid together right now. Each one says why below.",
              })
        }
        confirmLabel={formatMessage({
          id: "hub.garden.pool.payouts.review.confirm",
          defaultMessage: "Send Payouts",
        })}
        cancelLabel={formatMessage({ id: "app.common.cancel", defaultMessage: "Cancel" })}
        isLoading={payouts.isPaying}
        confirmDisabled={signatures === 0 || stillConfirming}
        onConfirm={async () => {
          if (!review) return;
          const plan = review;
          setReview(null);
          await payouts.pay(plan);
          setPicked(new Set());
        }}
        onError={() => setReview(null)}
      >
        {signatures > 0 ? (
          <FactList frame="inset" data-testid="pool-payouts-review">
            {reviewEntries.map((entry) => (
              <FactRow
                key={entry.candidate.commitmentId.toString()}
                label={titleOf(entry.candidate.commitmentId, entry.candidate.metadataCID)}
                value={formatGdollar(
                  entry.lines.reduce((sum, line) => sum + line.amount, 0n),
                  locale
                )}
              />
            ))}
            <FactRow
              label={formatMessage({
                id: "hub.garden.pool.settlement.review.networkFee",
                defaultMessage: "Your network fee on Arbitrum",
              })}
              value={
                payouts.sponsored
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
            <FactRow
              label={formatMessage({
                id: "hub.garden.pool.settlement.review.crossChainFee",
                defaultMessage: "Cross-chain fee to Celo",
              })}
              value={formatMessage({
                id: "hub.garden.pool.settlement.review.crossChainFeePaid",
                defaultMessage: "Paid by Green Goods",
              })}
            />
          </FactList>
        ) : null}
        {review && review.skipped.length > 0 ? (
          <ul
            className="mt-3 space-y-1 type-meta text-text-soft"
            data-testid="pool-payouts-skipped"
          >
            {review.skipped.map((skip) => (
              <li key={skip.candidate.commitmentId.toString()}>
                <span className="text-text-strong">
                  {titleOf(skip.candidate.commitmentId, skip.candidate.metadataCID)}
                </span>
                {": "}
                {skipMessage(skip, intl)}
              </li>
            ))}
          </ul>
        ) : null}
      </AdminConfirmDialog>
    </AdminCard>
  );
}
