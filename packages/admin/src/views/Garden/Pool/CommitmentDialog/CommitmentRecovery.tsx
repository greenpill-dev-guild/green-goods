import { Button } from "@green-goods/shared/components/Button";
import type { CommitmentDialogController } from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import {
  RiCheckboxCircleLine,
  RiErrorWarningLine,
  RiRefreshLine,
  RiTimeLine,
} from "@remixicon/react";
import { useIntl } from "react-intl";
import { markReadyBlockedReason, type OpenDialog } from "./commitmentDialogPresentation";

/**
 * The acts a steward has while the record is Accepted and the ordinary path
 * has stalled: mark it ready, attach the assessment it waits on, or call it
 * off — each one reasoned, none of them silent.
 */
export function CommitmentRecovery({
  evidenceOnly,
  can,
  actDisabled,
  blockedReason,
  markReadyStatus,
  onReadAgain,
  showAcceptedActs = true,
  reconciliation,
  onOpenDialog,
}: {
  /**
   * No work requirements and no impact gate: proof alone carries the record.
   * Chooses the override's wording; a work-backed record gets the same act.
   */
  evidenceOnly: boolean;
  can: CommitmentDialogController["can"];
  actDisabled: boolean;
  blockedReason?: string;
  markReadyStatus: CommitmentDialogController["markReadyStatus"];
  onReadAgain?: () => Promise<unknown>;
  /** Keep reconciliation read-back visible after the record advances. */
  showAcceptedActs?: boolean;
  reconciliation: CommitmentDialogController["reconciliation"];
  onOpenDialog: (open: OpenDialog) => void;
}) {
  const { formatMessage } = useIntl();
  const readinessNote = markReadyBlockedReason(markReadyStatus, formatMessage);

  return (
    <section
      className="space-y-2"
      data-testid="commitment-accepted-acts"
      aria-label={formatMessage({
        id: "hub.garden.pool.commitment.accepted.label",
        defaultMessage: "Recovery",
      })}
    >
      {reconciliation.readAvailable && reconciliation.count > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--m3-shape-md)] bg-bg-soft px-3 py-2">
          <p className="flex min-w-0 items-start gap-2 type-body">
            <RiRefreshLine className="mt-0.5 h-4 w-4 shrink-0 text-primary-dark" aria-hidden />
            <span>
              <span className="font-medium text-text-strong">
                {formatMessage({
                  id: "hub.garden.pool.commitment.reconciliation.title",
                  defaultMessage: "Count Approved Linked Work",
                })}
              </span>{" "}
              <span className="text-text-soft">
                {formatMessage(
                  {
                    id: "hub.garden.pool.commitment.reconciliation.body",
                    defaultMessage:
                      "{count, plural, one {# approved link is} other {# approved links are}} waiting to count.",
                  },
                  { count: reconciliation.count }
                )}
              </span>
            </span>
          </p>
          <Button
            type="button"
            emphasis="secondary"
            size="compact"
            onClick={() => onOpenDialog("reconcile-work")}
            disabled={
              actDisabled || !can.syncWorkDecisions || reconciliation.readbackStatus === "pending"
            }
          >
            {formatMessage({
              id: "hub.garden.pool.commitment.reconciliation.confirm",
              defaultMessage: "Count Linked Work",
            })}
          </Button>
          {blockedReason ? (
            <p className="basis-full type-meta text-warning-dark">{blockedReason}</p>
          ) : null}
        </div>
      ) : null}

      {reconciliation.readbackStatus === "pending" ? (
        <p
          className="flex items-center gap-2 rounded-[var(--m3-shape-md)] bg-bg-soft px-3 py-2 type-body text-text-soft"
          role="status"
          aria-live="polite"
        >
          <RiTimeLine className="h-4 w-4 shrink-0" aria-hidden />
          {formatMessage({
            id: "hub.garden.pool.commitment.reconciliation.pending",
            defaultMessage: "Waiting for indexed confirmation…",
          })}
        </p>
      ) : null}

      {reconciliation.readbackStatus === "succeeded" ? (
        <p
          className="flex items-center gap-2 rounded-[var(--m3-shape-md)] bg-bg-soft px-3 py-2 type-body text-success-dark"
          role="status"
          aria-live="polite"
        >
          <RiCheckboxCircleLine className="h-4 w-4 shrink-0" aria-hidden />
          {formatMessage({
            id: "hub.garden.pool.commitment.reconciliation.success",
            defaultMessage: "Approved linked work counted.",
          })}
        </p>
      ) : null}

      {reconciliation.readbackStatus === "needsFreshReview" ? (
        <div
          className="flex items-start gap-2 rounded-[var(--m3-shape-md)] bg-bg-soft px-3 py-2 type-body text-warning-dark"
          role="alert"
        >
          <RiErrorWarningLine className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            {formatMessage({
              id: "hub.garden.pool.commitment.reconciliation.needsFreshReview",
              defaultMessage:
                "A newer work decision needs review before this linked work can count.",
            })}
          </span>
        </div>
      ) : null}

      {reconciliation.readbackStatus === "unavailable" ||
      (!reconciliation.readAvailable && !reconciliation.isLoading) ? (
        <div
          className="flex items-start gap-2 rounded-[var(--m3-shape-md)] bg-bg-soft px-3 py-2 type-body text-warning-dark"
          role="alert"
        >
          <RiErrorWarningLine className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            {formatMessage({
              id: "hub.garden.pool.commitment.reconciliation.unavailable",
              defaultMessage: "Work decision readback is unavailable.",
            })}
          </span>
        </div>
      ) : null}

      {showAcceptedActs ? (
        <>
          {/*
        The override is the only recovery a stalled record has, and a
        work-backed one stalls the more often of the two: the chain lets a
        steward waive the outstanding requirements (ConfirmLib.markReadyForConfirmation
        never reads them) while credit, cycle, freshness and confirmer gates all
        still hold. `evidenceOnly` picks which story to tell, never whether to
        offer the act.
      */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--m3-shape-md)] bg-bg-soft px-3 py-2">
            <p className="min-w-0 type-body">
              <span className="font-medium text-text-strong">
                {evidenceOnly
                  ? formatMessage({
                      id: "hub.garden.pool.commitment.accepted.cannotConfirm",
                      defaultMessage: "Recipient can’t confirm?",
                    })
                  : formatMessage({
                      id: "hub.garden.pool.commitment.accepted.workStalled",
                      defaultMessage: "Work still outstanding?",
                    })}
              </span>{" "}
              <span className="text-text-soft" aria-live="polite">
                {readinessNote ??
                  (evidenceOnly
                    ? formatMessage({
                        id: "hub.garden.pool.commitment.accepted.cannotConfirmHint",
                        defaultMessage: "A steward can mark it ready with a recorded reason.",
                      })
                    : formatMessage({
                        id: "hub.garden.pool.commitment.accepted.workStalledHint",
                        defaultMessage:
                          "A steward can mark it ready with a recorded reason. The credit already verified still counts.",
                      }))}
              </span>
            </p>
            <Button
              type="button"
              emphasis="secondary"
              size="compact"
              onClick={() => onOpenDialog("mark-ready")}
              disabled={actDisabled || !can.markReady}
            >
              {formatMessage({
                id: "hub.garden.pool.commitment.act.markReady",
                defaultMessage: "Mark Ready…",
              })}
            </Button>
            {markReadyStatus === "unavailable" && onReadAgain ? (
              <Button
                type="button"
                emphasis="tertiary"
                size="compact"
                onClick={() => void onReadAgain()}
              >
                {formatMessage({
                  id: "hub.garden.pool.refresh.retry",
                  defaultMessage: "Read Again",
                })}
              </Button>
            ) : null}
          </div>
          {can.attachAssessment ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--m3-shape-md)] bg-bg-soft px-3 py-2">
              <p className="min-w-0 type-body">
                <span className="font-medium text-text-strong">
                  {formatMessage({
                    id: "hub.garden.pool.commitment.accepted.assessment",
                    defaultMessage: "Assessment required",
                  })}
                </span>{" "}
                <span className="text-text-soft">
                  {formatMessage({
                    id: "hub.garden.pool.commitment.accepted.assessmentHint",
                    defaultMessage:
                      "Only assessments recorded for the provider garden can be attached.",
                  })}
                </span>
              </p>
              <Button
                type="button"
                emphasis="secondary"
                size="compact"
                onClick={() => onOpenDialog("attach-assessment")}
                disabled={actDisabled}
              >
                {formatMessage({
                  id: "hub.garden.pool.commitment.act.attachAssessment",
                  defaultMessage: "Attach Assessment…",
                })}
              </Button>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--m3-shape-md)] bg-bg-soft px-3 py-2">
            <p className="min-w-0 type-body">
              <span className="font-medium text-text-strong">
                {formatMessage({
                  id: "hub.garden.pool.commitment.accepted.calledOff",
                  defaultMessage: "Called off?",
                })}
              </span>{" "}
              <span className="text-text-soft">
                {formatMessage({
                  id: "hub.garden.pool.commitment.accepted.calledOffHint",
                  defaultMessage: "Canceling releases the committed units and records why.",
                })}
              </span>
            </p>
            {/* Outlined where it sits; the red is for the confirm inside its dialog. */}
            <Button
              type="button"
              emphasis="secondary"
              size="compact"
              onClick={() => onOpenDialog("cancel")}
              disabled={actDisabled || !can.cancel}
            >
              {formatMessage({
                id: "hub.garden.pool.commitment.act.cancel",
                defaultMessage: "Cancel Promise…",
              })}
            </Button>
          </div>
        </>
      ) : null}
    </section>
  );
}
