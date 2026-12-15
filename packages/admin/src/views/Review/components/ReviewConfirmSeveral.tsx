import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import { toastService } from "@green-goods/shared/components/Toast/toast.service";
import type {
  ConfirmQueueRow,
  ReviewConfirmQueueController,
} from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import { logger } from "@green-goods/shared/modules/app/logger";
import { useState } from "react";
import { useIntl } from "react-intl";
import { ConfirmKeptManyDialog } from "./ConfirmKeptManyDialog";

/** What the last press left unconfirmed, and whether the next asks once per promise. */
export interface ConfirmSeveralNotSent {
  count: number;
  oneByOne: boolean;
}

interface ReviewConfirmSeveralProps {
  queue: ReviewConfirmQueueController;
  chainId: number;
  /** The ticked rows still waiting; a promise listed under two gardens has a row for each. */
  tickedRows: readonly ConfirmQueueRow[];
  titleOf: (row: ConfirmQueueRow) => string;
  /** Owned by the queue, which clears it when the steward ticks again. */
  notSent: ConfirmSeveralNotSent | null;
  onNotSent: (notSent: ConfirmSeveralNotSent | null) => void;
}

/**
 * Review's Confirm stage, ticked together: the bar that counts the ticked promises and the
 * signatures they take, the one review that confirms them all, and what a press left unsent.
 * One promise listed under two gardens is one tick and one confirmation.
 */
export function ReviewConfirmSeveral({
  queue,
  chainId,
  tickedRows,
  titleOf,
  notSent,
  onNotSent,
}: ReviewConfirmSeveralProps) {
  const { formatMessage } = useIntl();
  const [reviewingSeveral, setReviewingSeveral] = useState(false);
  const [severalCount, setSeveralCount] = useState(0);
  const tickedPromises = [
    ...new Map(tickedRows.map((row) => [row.commitment.commitmentId, row])).values(),
  ];
  const shownCount = queue.isConfirmingSeveral ? severalCount : tickedPromises.length;
  const confirmTicked = async () => {
    const count = tickedPromises.length;
    onNotSent(null);
    setSeveralCount(count);
    try {
      const progress = await queue.acts.confirmMany(tickedRows);
      const missed = progress.filter((entry) => entry.status === "not-sent");
      onNotSent(
        missed.length > 0
          ? {
              count: missed.length,
              oneByOne: queue.bundleWentWrong(missed),
            }
          : null
      );
    } catch (error) {
      logger.error("[ReviewConfirmSeveral] the confirmations could not start", {
        error: error instanceof Error ? error.message : String(error),
      });
      // The dialog has closed, so the press needs its own answer. Rows that went are no longer
      // waiting; the rest stay ticked.
      toastService.error({
        title: formatMessage({
          id: "hub.review.confirm.several.stopped.title",
          defaultMessage: "Confirmations stopped",
        }),
        message: formatMessage({
          id: "hub.review.confirm.several.stopped.message",
          defaultMessage:
            "They stopped before they all went out. Any promise still waiting stays ticked, so you can try again.",
        }),
      });
    }
  };

  return (
    <>
      {shownCount > 0 ? (
        <section
          aria-label={formatMessage({
            id: "hub.review.confirm.several.label",
            defaultMessage: "Promises to confirm together",
          })}
          className="review-batch-bar mt-3 flex flex-col gap-3 rounded-xl border border-stroke-soft bg-bg-white p-3 shadow-[var(--admin-chrome-shadow)]"
          data-component="ReviewConfirmSeveralBar"
        >
          {notSent && !queue.isConfirmingSeveral ? (
            <Alert variant="warning">
              {[
                formatMessage(
                  {
                    id: "hub.review.confirm.several.notSent",
                    defaultMessage:
                      "{count, plural, one {# promise isn’t confirmed yet. It’s still ticked, so you can try again.} other {# promises aren’t confirmed yet. They’re still ticked, so you can try again.}}",
                  },
                  { count: notSent.count }
                ),
                notSent.oneByOne
                  ? formatMessage({
                      id: "hub.review.confirm.several.oneByOne",
                      defaultMessage:
                        "They couldn’t go in one signature, so the next try asks once for each.",
                    })
                  : null,
              ]
                .filter(Boolean)
                .join(" ")}
            </Alert>
          ) : null}
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="type-title-sm text-text-strong">
                {formatMessage(
                  {
                    id: "hub.review.confirm.several.tally",
                    defaultMessage:
                      "{count, plural, one {# promise to confirm} other {# promises to confirm}}",
                  },
                  { count: shownCount }
                )}
              </p>
              <p className="type-meta text-text-soft" role="status">
                {queue.severalProgress
                  ? formatMessage(
                      { id: "app.work.batch.signatureStep" },
                      { step: queue.severalProgress.step, total: queue.severalProgress.total }
                    )
                  : formatMessage(
                      { id: "app.treasury.signatures" },
                      { count: queue.signaturesFor(shownCount) }
                    )}
              </p>
            </div>
            <Button
              type="button"
              emphasis="primary"
              size="sm"
              onClick={() => setReviewingSeveral(true)}
              disabled={queue.isConfirming || queue.isDisputing}
              loading={queue.isConfirmingSeveral}
              data-action="confirm-several"
            >
              {formatMessage(
                {
                  id: "hub.review.confirm.several.act",
                  defaultMessage: "Confirm {count} Kept…",
                },
                { count: shownCount }
              )}
            </Button>
          </div>
        </section>
      ) : null}
      {reviewingSeveral ? (
        <ConfirmKeptManyDialog
          open
          onClose={() => setReviewingSeveral(false)}
          onConfirm={() => void confirmTicked()}
          chainId={chainId}
          signatures={queue.signaturesFor(tickedPromises.length)}
          promises={tickedPromises.map((row) => ({
            id: row.commitment.commitmentId.toString(),
            title: titleOf(row),
            poolGarden: row.poolGarden ?? row.garden,
            keptBy: row.commitment.leadProvider ?? row.commitment.creator ?? null,
            confirmationCount: row.commitment.confirmationCount ?? 0,
            confirmationThreshold: row.commitment.confirmationThreshold ?? 1,
          }))}
        />
      ) : null}
    </>
  );
}
