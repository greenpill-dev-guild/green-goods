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
import { PoolTarget, type PoolWriteTarget } from "./PoolTarget";

/**
 * Kept promises this garden still owes a G$ payout, to tick some or all of, review and pay
 * together (PRD-1647). One signature carries up to `perCall` promises; the review says how many
 * signatures a selection takes and who pays which fee. Each promise's own page keeps its state,
 * its links and any recovery once it is sent.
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
  const { formatMessage, locale } = useIntl();
  const { payouts } = pool;
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set());
  const [reviewing, setReviewing] = useState(false);
  if (!payouts.available && !payouts.run) return null;

  const ids = payouts.candidates.map((entry) => entry.commitmentId.toString());
  const chosen = payouts.candidates.filter((entry) => picked.has(entry.commitmentId.toString()));
  const total = chosen.reduce((sum, entry) => sum + entry.amount, 0n);
  const signatures = Math.ceil(chosen.length / payouts.perCall);
  const allPicked = ids.length > 0 && ids.every((id) => picked.has(id));
  const toggle = (id: string) =>
    setPicked((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const sentCount =
    payouts.run?.calls
      .filter((call) => call.status === "sent")
      .reduce((sum, call) => sum + call.commitmentIds.length, 0) ?? 0;
  const failed = payouts.run?.calls.find((call) => call.status === "failed");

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
            disabled={payouts.isPaying}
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
                    disabled={payouts.isPaying}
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
              disabled={chosen.length === 0 || payouts.isPaying}
              loading={payouts.isPaying}
              onClick={() => setReviewing(true)}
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
          {failed
            ? formatMessage(
                {
                  id: "hub.garden.pool.payouts.failed",
                  defaultMessage:
                    "{sent, plural, =0 {Nothing was sent.} one {# promise was sent.} other {# promises were sent.}} The next signature didn't go through, so the rest still wait here. Paying them again is safe: nothing already sent is sent twice.",
                },
                { sent: sentCount }
              )
            : payouts.run.done
              ? formatMessage(
                  {
                    id: "hub.garden.pool.payouts.sent",
                    defaultMessage:
                      "{sent, plural, one {# payout is} other {# payouts are}} on the way to Celo. Each promise's page shows its delivery.",
                  },
                  { sent: sentCount }
                )
              : formatMessage(
                  {
                    id: "hub.garden.pool.payouts.sending",
                    defaultMessage:
                      "Sending: signature {current} of {total}. Keep this page open until they are all sent.",
                  },
                  {
                    current: Math.min(
                      payouts.run.calls.filter((call) => call.status !== "waiting").length,
                      payouts.run.calls.length
                    ),
                    total: payouts.run.calls.length,
                  }
                )}{" "}
          {payouts.run.calls
            .filter((call) => call.hash)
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
        isOpen={reviewing}
        onClose={() => setReviewing(false)}
        tone={tone}
        variant="warning"
        target={<PoolTarget target={target} />}
        title={formatMessage({
          id: "hub.garden.pool.payouts.review.title",
          defaultMessage: "Review Payouts",
        })}
        description={formatMessage(
          {
            id: "hub.garden.pool.payouts.review.body",
            defaultMessage:
              "Pay {total} for {count, plural, one {# promise} other {# promises}} from this garden's Celo Safe. {signatures, plural, one {One signature} other {# signatures}}; Celo usually confirms each payout within about 40 minutes.",
          },
          { total: formatGdollar(total, locale), count: chosen.length, signatures }
        )}
        confirmLabel={formatMessage({
          id: "hub.garden.pool.payouts.review.confirm",
          defaultMessage: "Send Payouts",
        })}
        cancelLabel={formatMessage({ id: "app.common.cancel", defaultMessage: "Cancel" })}
        isLoading={payouts.isPaying}
        onConfirm={async () => {
          setReviewing(false);
          await payouts.pay(chosen.map((entry) => entry.commitmentId));
          setPicked(new Set());
        }}
        onError={() => setReviewing(false)}
      >
        <FactList frame="inset" data-testid="pool-payouts-review">
          {chosen.map((entry) => (
            <FactRow
              key={entry.commitmentId.toString()}
              label={titleOf(entry.commitmentId, entry.metadataCID)}
              value={formatGdollar(entry.amount, locale)}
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
      </AdminConfirmDialog>
    </AdminCard>
  );
}
