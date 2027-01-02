import { Alert, type AlertVariant } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import type { ReactNode } from "react";
import { useIntl } from "react-intl";

interface RetryAlertProps {
  /** `info` where an earlier read is still shown, `error` where nothing could be. */
  variant: Extract<AlertVariant, "info" | "error">;
  title?: string;
  children: ReactNode;
  /** A read is running, so a retry is already under way. */
  isRetrying: boolean;
  onRetry?: () => void;
}

/** Says a read failed and offers it again. */
export function RetryAlert({ variant, title, children, isRetrying, onRetry }: RetryAlertProps) {
  const { formatMessage } = useIntl();
  return (
    <Alert
      variant={variant}
      title={title}
      action={
        onRetry ? (
          <Button
            type="button"
            emphasis="secondary"
            size="compact"
            loading={isRetrying}
            onClick={onRetry}
          >
            {formatMessage({ id: "app.common.tryAgain", defaultMessage: "Try Again" })}
          </Button>
        ) : undefined
      }
    >
      {children}
    </Alert>
  );
}
