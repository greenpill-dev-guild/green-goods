import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import { RiRefreshLine } from "@remixicon/react";
import { useIntl } from "react-intl";

/**
 * A refresh that failed while an earlier read is still on screen. The record stays, says when it
 * was read, and tries again on its own; nothing about it changed because a read failed (PRD-1648).
 */
export function PoolRefreshAlert({
  subject,
  readAt,
  onRetry,
}: {
  subject: "promise" | "pool";
  /** Milliseconds since the epoch; 0 when unknown. */
  readAt: number;
  onRetry: () => void;
}) {
  const { formatMessage, formatTime } = useIntl();
  const time = readAt > 0 ? formatTime(readAt, { hour: "numeric", minute: "2-digit" }) : null;
  return (
    <div data-testid="pool-refresh-alert">
      <Alert
        variant="info"
        action={
          <Button
            type="button"
            emphasis="tertiary"
            size="compact"
            leadingIcon={<RiRefreshLine className="h-4 w-4" aria-hidden="true" />}
            onClick={() => onRetry()}
          >
            {formatMessage({ id: "hub.garden.pool.refresh.retry", defaultMessage: "Read Again" })}
          </Button>
        }
      >
        {subject === "promise"
          ? formatMessage(
              {
                id: "hub.garden.pool.refresh.promise",
                defaultMessage:
                  "Couldn't refresh this promise. {time, select, unknown {Showing the last read.} other {Showing what was read at {time}.}} It tries again on its own.",
              },
              { time: time ?? "unknown" }
            )
          : formatMessage(
              {
                id: "hub.garden.pool.refresh.pool",
                defaultMessage:
                  "Couldn't refresh this pool. {time, select, unknown {Showing the last read.} other {Showing what was read at {time}.}} It tries again on its own.",
              },
              { time: time ?? "unknown" }
            )}
      </Alert>
    </div>
  );
}
