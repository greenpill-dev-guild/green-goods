import { Button } from "@green-goods/shared/components/Button";
import { useIntl } from "react-intl";

/** What holds the next step while the G$ token fee is read, unread, or more than the balance. */
export function GoodDollarFeeStatus({
  loading,
  error,
  insufficient,
  isOnline,
  onRetry,
}: {
  loading: boolean;
  error: boolean;
  insufficient: boolean;
  isOnline: boolean;
  onRetry: () => void;
}) {
  const { formatMessage } = useIntl();
  const messageId = loading
    ? "app.celoWallet.fee.loading"
    : error
      ? "app.celoWallet.fee.error"
      : insufficient
        ? "app.celoWallet.fee.insufficient"
        : null;
  return (
    <div role="status" aria-live="polite" className="space-y-2 empty:hidden">
      {messageId ? (
        <p className={loading ? "text-sm text-text-sub-600" : "text-sm text-error-dark"}>
          {formatMessage({ id: messageId })}
        </p>
      ) : null}
      {error && !loading ? (
        <Button type="button" emphasis="secondary" onClick={onRetry} disabled={!isOnline}>
          {formatMessage({ id: "app.celoWallet.fee.retry" })}
        </Button>
      ) : null}
    </div>
  );
}
