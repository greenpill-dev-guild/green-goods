import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import type { PoolConsoleController } from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import { useIntl } from "react-intl";

const same = (a: string | null | undefined, b: string | null | undefined) =>
  Boolean(a && b) && a?.toLowerCase() === b?.toLowerCase();

/**
 * Where the Safe's one payment of the listed promises stands for the steward reading it, and their
 * next step: bring the Safe's signers up to date, approve, or pay. It says before the press how
 * many signatures a step takes. The press opens the review; nothing is signed from here.
 */
export function PoolUsdcPaymentSteps({
  usdc,
  isOnline,
  amountText,
  onReview,
  onSync,
  onTopUp,
}: {
  usdc: PoolConsoleController["usdcPayouts"];
  isOnline: boolean;
  amountText: (amount: bigint) => string;
  /** Opens the review of the step the steward's signature would take. */
  onReview: (intent: "approve" | "pay") => void;
  onSync: () => void;
  onTopUp?: () => void;
}) {
  const { formatMessage } = useIntl();
  const { payment, plan, account } = usdc;
  const promises = plan?.parts.length ?? 0;
  const total = plan?.total ?? 0n;
  const ready = payment?.status === "ready" ? payment : null;
  const viewerIsOwner = Boolean(ready?.owners.some((owner) => same(owner, account)));
  const viewerIsSteward = ready?.viewerWearsHat === true;
  const staleCount = ready?.staleSigners.length ?? 0;
  const needsSync = Boolean(ready) && viewerIsSteward && (staleCount > 0 || !viewerIsOwner);
  const viewerApproved = Boolean(ready?.approvedBy.some((owner) => same(owner, account)));
  const othersApproved = ready
    ? ready.approvedBy.filter((owner) => !same(owner, account)).length
    : 0;
  const viewerCompletes = Boolean(ready) && othersApproved + 1 >= (ready?.threshold ?? 1);
  const refused = payment?.status === "refused" ? payment.refusal : null;
  const approvalsUnreadable = usdc.paymentReadFailed || refused === "unreadable";
  const recheck = (
    <Button
      type="button"
      emphasis="secondary"
      size="compact"
      disabled={!isOnline}
      onClick={usdc.recheck}
    >
      {formatMessage({
        id: "hub.garden.pool.safeShares.checkAgain",
        defaultMessage: "Check Again",
      })}
    </Button>
  );

  return (
    <div className="space-y-2" data-payment={ready ? "ready" : (payment?.status ?? "reading")}>
      {approvalsUnreadable ? (
        <Alert variant="error" action={recheck}>
          {formatMessage({
            id: "hub.garden.pool.safeShares.paymentReadError",
            defaultMessage:
              "Couldn't read the Safe's approvals for this payment. Nothing can be approved until it reads.",
          })}
        </Alert>
      ) : null}
      {refused === "already-paid" ? (
        <Alert variant="info" action={recheck}>
          {formatMessage({
            id: "hub.garden.pool.usdcPayouts.paidSinceRead",
            defaultMessage: "A share was paid since this list was read. The list is updating.",
          })}
        </Alert>
      ) : null}
      {refused === "insufficient-balance" ? (
        <Alert
          variant="warning"
          action={
            <div className="flex flex-wrap items-center gap-2">
              {onTopUp ? (
                <Button type="button" emphasis="primary" size="compact" onClick={onTopUp}>
                  {formatMessage({ id: "hub.garden.pool.topUp.action", defaultMessage: "Top Up" })}
                </Button>
              ) : null}
              {recheck}
            </div>
          }
        >
          {formatMessage(
            {
              id: "hub.garden.pool.safeShares.balanceShort",
              defaultMessage:
                "The garden's Safe holds less than {amount}. Add {symbol} to the Safe before paying.",
            },
            { amount: amountText(total), symbol: usdc.symbol }
          )}
        </Alert>
      ) : null}
      {ready && ready.threshold > 1 ? (
        <p className="type-body text-text-sub" title={ready.transaction.safe}>
          {formatMessage(
            {
              id: "hub.garden.pool.safeShares.approvals",
              defaultMessage: "{approvals} of {threshold} Safe owners have approved this payment.",
            },
            { approvals: ready.approvedBy.length, threshold: ready.threshold }
          )}
        </p>
      ) : null}
      {ready && !viewerIsSteward ? (
        <Alert variant="info">
          {formatMessage({
            id: "hub.garden.pool.safeShares.notSteward",
            defaultMessage: "Only a steward of this garden can pay from its Safe.",
          })}
        </Alert>
      ) : null}
      {needsSync ? (
        <div className="space-y-2">
          <Button
            type="button"
            emphasis="primary"
            size="sm"
            loading={usdc.isPaying}
            disabled={!isOnline || approvalsUnreadable}
            onClick={onSync}
          >
            {formatMessage({
              id: "hub.garden.pool.safeShares.sync",
              defaultMessage: "Update the Safe's Signers",
            })}
          </Button>
          <p className="type-meta text-text-soft">
            {staleCount === 0
              ? formatMessage({
                  id: "hub.garden.pool.safeShares.syncNoteSeat",
                  defaultMessage:
                    "One signature from your account adds you as a signer of the garden's Safe.",
                })
              : formatMessage(
                  {
                    id: "hub.garden.pool.usdcPayouts.syncNote",
                    defaultMessage:
                      "{count, plural, one {One signature from your account updates the Safe's signers.} other {# signatures from your account update the Safe's signers.}}",
                  },
                  { count: staleCount + (viewerIsOwner ? 0 : 1) }
                )}
          </p>
          {recheck}
        </div>
      ) : null}
      {ready && viewerIsSteward && !needsSync && viewerApproved && !viewerCompletes ? (
        <div className="space-y-2">
          <p className="type-meta text-text-soft">
            {formatMessage({
              id: "hub.garden.pool.safeShares.viewerApproved",
              defaultMessage:
                "You've approved. Once enough of the Safe's owners approve, any one of them presses Pay.",
            })}
          </p>
          {recheck}
        </div>
      ) : null}
      {payment === null && usdc.paymentReading ? (
        <Button type="button" emphasis="primary" size="sm" loading disabled>
          {formatMessage({
            id: "hub.garden.pool.topUp.checking",
            defaultMessage: "Checking...",
          })}
        </Button>
      ) : null}
      {ready && viewerIsSteward && !needsSync && (!viewerApproved || viewerCompletes) ? (
        <div className="space-y-1">
          <Button
            type="button"
            emphasis="primary"
            size="sm"
            loading={usdc.isPaying || usdc.paymentReading}
            disabled={!isOnline || !ready || approvalsUnreadable}
            onClick={() => onReview(viewerCompletes ? "pay" : "approve")}
          >
            {viewerCompletes
              ? formatMessage(
                  {
                    id: "hub.garden.pool.payouts.pay",
                    defaultMessage: "Pay {count, plural, one {# Promise} other {# Promises}}…",
                  },
                  { count: promises }
                )
              : formatMessage({
                  id: "hub.garden.pool.usdcPayouts.approve",
                  defaultMessage: "Approve Payment…",
                })}
          </Button>
          <p className="type-meta text-text-soft" data-testid="pool-usdc-payouts-signatures">
            {viewerCompletes
              ? formatMessage(
                  {
                    id: "hub.garden.pool.usdcPayouts.payNote",
                    defaultMessage:
                      "{count, plural, one {One signature from your account pays this promise from the garden's Safe.} other {One signature from your account pays all # promises at once from the garden's Safe.}}",
                  },
                  { count: promises }
                )
              : formatMessage({
                  id: "hub.garden.pool.safeShares.approveNote",
                  defaultMessage:
                    "One signature from your account. Once enough of the Safe's owners approve, any one of them presses Pay to send it.",
                })}
          </p>
        </div>
      ) : null}
      {/* Held after sending, or only skipped promises listed: reading again is the one step. */}
      {payment === null && !usdc.paymentReading && !usdc.paymentReadFailed ? recheck : null}
    </div>
  );
}
