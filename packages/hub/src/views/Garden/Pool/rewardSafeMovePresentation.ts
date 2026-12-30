/**
 * The move dialog's footer: the main action for the step the steward is on, the progress of a
 * move underway, and how many signatures it takes (DL-189).
 */
import type { RewardSafeSweepStep } from "@green-goods/shared/commitment-pooling";
import type { SheetActionsProps } from "@green-goods/shared/components/Dialog/SheetActions";
import type { IntlShape } from "react-intl";

interface BuildMoveActionsInput {
  formatMessage: IntlShape["formatMessage"];
  step: RewardSafeSweepStep | null;
  /** The move went through: the dialog ends on Done. */
  moved: boolean;
  /** The steward can approve or run the move now, or the first read is still answering. */
  acting: boolean;
  /** The steward approved and the move waits for another seated steward. */
  waitingOnOthers: boolean;
  amountText: string | null;
  /** The steward's call runs the move rather than approving it. */
  completes: boolean;
  /** Signatures the steward's move takes; null until it reads. */
  signatures: number | null;
  isMoving: boolean;
  isReading: boolean;
  canMove: boolean;
  isOnline: boolean;
  onMove: () => void;
  onClose: () => void;
  onRecheck: () => void;
}

/** Builds the move dialog's SheetActions for each state. */
export function buildMoveDialogActions(input: BuildMoveActionsInput): SheetActionsProps {
  const { formatMessage, step } = input;
  const done = formatMessage({ id: "hub.garden.pool.topUp.done", defaultMessage: "Done" });
  if (input.moved) return { primary: { label: done, onClick: input.onClose } };
  if (input.acting) {
    const progress =
      step === "updating-signers"
        ? formatMessage({
            id: "hub.garden.pool.rewardSafeMove.stepSigners",
            defaultMessage: "Updating the earlier Safe's signers...",
          })
        : step === "approving"
          ? formatMessage({
              id: "hub.garden.pool.rewardSafeMove.stepApproving",
              defaultMessage: "Approving the move...",
            })
          : step === "moving"
            ? formatMessage({
                id: "hub.garden.pool.rewardSafeMove.stepMoving",
                defaultMessage: "Moving the USDC...",
              })
            : step === "confirming"
              ? formatMessage({
                  id: "hub.garden.pool.topUp.pendingTxTitle",
                  defaultMessage: "Confirming...",
                })
              : null;
    return {
      primary: {
        label: input.amountText
          ? formatMessage(
              input.completes
                ? { id: "hub.garden.pool.rewardSafeMove.move", defaultMessage: "Move {amount}" }
                : {
                    id: "hub.garden.pool.rewardSafeMove.approve",
                    defaultMessage: "Approve the Move",
                  },
              { amount: input.amountText }
            )
          : formatMessage({ id: "hub.garden.pool.topUp.checking", defaultMessage: "Checking..." }),
        loading: input.isMoving || input.isReading,
        disabled: !input.canMove,
        onClick: input.onMove,
      },
      secondary: {
        label: formatMessage({ id: "app.common.cancel", defaultMessage: "Cancel" }),
        onClick: input.onClose,
        disabled: input.isMoving,
      },
      note:
        progress ??
        (input.signatures !== null
          ? formatMessage(
              {
                id: "hub.garden.pool.rewardSafeMove.signatures",
                defaultMessage:
                  "{count, plural, one {One signature from your account.} other {# signatures from your account.}}",
              },
              { count: input.signatures }
            )
          : null),
    };
  }
  if (input.waitingOnOthers) {
    return {
      primary: { label: done, onClick: input.onClose },
      secondary: {
        label: formatMessage({
          id: "hub.garden.pool.safeShares.checkAgain",
          defaultMessage: "Check Again",
        }),
        onClick: input.onRecheck,
        disabled: !input.isOnline,
      },
      note: formatMessage({
        id: "hub.garden.pool.rewardSafeMove.viewerApproved",
        defaultMessage:
          "You've approved this move. Another steward of the earlier Safe presses Move to send it.",
      }),
    };
  }
  return { primary: { label: done, onClick: input.onClose } };
}
