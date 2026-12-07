import type { CommitmentDialogController } from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import { type ReactNode, useState } from "react";
import { Alert } from "@green-goods/shared/components/Alert";
import { useIntl } from "react-intl";
import { AddressDisplay } from "@green-goods/shared/components/AddressDisplay";
import type { Address } from "@green-goods/shared/types/domain";
import { AdminReasonDialog } from "@/components/AdminReasonDialog";
import { GardenPoolTarget } from "../PoolTarget";
import {
  type CommitmentDialogTone,
  type FallbackPath,
  markReadyBlockedReason,
  type OpenDialog,
} from "./commitmentDialogPresentation";

interface ReasonDialogProps {
  /** Which dialog the panel has on screen; each one reads its own key. */
  open: OpenDialog;
  onClose: () => void;
  tone: CommitmentDialogTone;
  acts: CommitmentDialogController["acts"];
  /** Why confirming is out of reach, or undefined when it is within reach. */
  blockedReason: string | undefined;
  /** The commitment and its pool, named under each dialog's title. */
  target?: ReactNode;
}

/**
 * `untaken`: nobody has taken the promise up yet, so the cancel's words speak to that.
 * `escrowed`: a voucher booking holds the member's vouchers in escrow (PRD-1462).
 */
type CancelReasonDialogProps = ReasonDialogProps & {
  untaken?: boolean;
  escrowed?: boolean;
  markReadyStatus?: CommitmentDialogController["markReadyStatus"];
  canMarkReady?: boolean;
};

/**
 * The three reasoned acts on a live record — call it off, mark it ready over
 * the recipient's send, or freeze it for review. Each one records why, and the
 * member sees that reason rather than the bare state.
 */
export function CommitmentReasonDialogs({
  open,
  onClose,
  tone,
  acts,
  blockedReason,
  markReadyStatus = "notApplicable",
  canMarkReady = true,
  target,
  untaken = false,
  escrowed = false,
}: CancelReasonDialogProps) {
  const { formatMessage } = useIntl();
  const [markReadyFailed, setMarkReadyFailed] = useState(false);

  return (
    <>
      <AdminReasonDialog
        isOpen={open === "cancel"}
        onClose={onClose}
        tone={tone}
        target={target}
        variant="danger"
        title={formatMessage({
          id: "hub.garden.pool.commitment.cancel.title",
          defaultMessage: "Cancel This Promise",
        })}
        description={
          untaken
            ? formatMessage({
                id: "hub.garden.pool.commitment.cancel.descriptionUntaken",
                defaultMessage:
                  "Nobody has taken this up yet. Canceling takes it out of the pool. The record and your reason stay in its history, where whoever made it, or asked to take it up, can read why.",
              })
            : escrowed
              ? formatMessage({
                  id: "hub.garden.pool.commitment.cancel.descriptionEscrowed",
                  defaultMessage:
                    "Accepted becomes Canceled with a recorded reason, and the member sees the reason, never “canceled” alone. Committed units release, but the member’s vouchers stay in escrow until the issuer proposes a return from Review Promises.",
                })
              : formatMessage({
                  id: "hub.garden.pool.commitment.cancel.description",
                  defaultMessage:
                    "Accepted becomes Canceled with a recorded reason. Committed units release; the member sees the reason, never “canceled” alone.",
                })
        }
        confirmLabel={formatMessage({
          id: "hub.garden.pool.commitment.cancel.confirm",
          defaultMessage: "Cancel Promise",
        })}
        cancelLabel={formatMessage({
          id: "hub.garden.pool.commitment.cancel.keep",
          defaultMessage: "Keep It Live",
        })}
        suggestions={[
          formatMessage({
            id: "hub.garden.pool.commitment.cancel.suggestion.agreement",
            defaultMessage: "Withdrawn by agreement",
          }),
          formatMessage({
            id: "hub.garden.pool.commitment.cancel.suggestion.notNeeded",
            defaultMessage: "No longer needed",
          }),
          formatMessage({
            id: "hub.garden.pool.commitment.cancel.suggestion.duplicate",
            defaultMessage: "Duplicate promise",
          }),
        ]}
        blockedReason={blockedReason}
        onConfirm={async (reason) => {
          await acts.cancel(reason);
          onClose();
        }}
      />
      <AdminReasonDialog
        isOpen={open === "mark-ready"}
        onClose={() => {
          setMarkReadyFailed(false);
          onClose();
        }}
        tone={tone}
        target={target}
        title={formatMessage({
          id: "hub.garden.pool.commitment.markReady.title",
          defaultMessage: "Mark Ready with Override",
        })}
        description={formatMessage({
          id: "hub.garden.pool.commitment.markReady.description",
          defaultMessage:
            "A steward override, separate from sending for confirmation. Moves the promise to Ready without the recipient’s send; the reason is stored and shows in the member timeline.",
        })}
        confirmLabel={formatMessage({
          id: "hub.garden.pool.commitment.markReady.confirm",
          defaultMessage: "Mark Ready",
        })}
        suggestions={[
          formatMessage({
            id: "hub.garden.pool.commitment.markReady.suggestion.field",
            defaultMessage: "Checked in the field",
          }),
          formatMessage({
            id: "hub.garden.pool.commitment.markReady.suggestion.device",
            defaultMessage: "Recipient has no device",
          }),
          formatMessage({
            id: "hub.garden.pool.commitment.markReady.suggestion.gathering",
            defaultMessage: "Agreed at the gathering",
          }),
        ]}
        blockedReason={
          markReadyBlockedReason(markReadyStatus, formatMessage) ??
          blockedReason ??
          (canMarkReady
            ? undefined
            : formatMessage({
                id: "hub.garden.pool.commitment.markReady.noLongerEligible",
                defaultMessage: "This promise can no longer be marked ready.",
              }))
        }
        onConfirm={async (reason) => {
          setMarkReadyFailed(false);
          await acts.markReady(reason);
          onClose();
        }}
        onError={() => setMarkReadyFailed(true)}
      >
        {markReadyFailed && markReadyStatus !== "incomplete" ? (
          <Alert variant="error">
            {formatMessage({
              id: "hub.garden.pool.commitment.markReady.error",
              defaultMessage: "Couldn’t mark this promise ready. Check the promise and try again.",
            })}
          </Alert>
        ) : null}
      </AdminReasonDialog>
      <AdminReasonDialog
        isOpen={open === "raise-dispute"}
        onClose={onClose}
        tone={tone}
        target={target}
        title={formatMessage({
          id: "hub.garden.pool.commitment.dispute.title",
          defaultMessage: "Raise a Dispute",
        })}
        description={formatMessage({
          id: "hub.garden.pool.commitment.dispute.description",
          defaultMessage:
            "Freezes the promise for review. Members see “under review by stewards”, never dispute language.",
        })}
        confirmLabel={formatMessage({
          id: "hub.garden.pool.commitment.dispute.confirm",
          defaultMessage: "Raise Dispute",
        })}
        suggestions={[
          formatMessage({
            id: "hub.garden.pool.commitment.dispute.suggestion.contested",
            defaultMessage: "Delivery contested",
          }),
          formatMessage({
            id: "hub.garden.pool.commitment.dispute.suggestion.details",
            defaultMessage: "Details look wrong",
          }),
          formatMessage({
            id: "hub.garden.pool.commitment.dispute.suggestion.secondLook",
            defaultMessage: "Needs a second look",
          }),
        ]}
        blockedReason={blockedReason}
        onConfirm={async (reason) => {
          await acts.raiseDispute(reason);
          onClose();
        }}
      />
    </>
  );
}

/**
 * Confirming when nobody on the ordinary path can: on this garden's steward
 * authority, or the Green Goods team's when the commitment allows it. Every
 * contributor is excluded, and the reason lands in the member's timeline.
 */
export function CommitmentFallbackDialog({
  open,
  onClose,
  tone,
  acts,
  blockedReason,
  fallbackPath,
  target,
}: ReasonDialogProps & { fallbackPath: FallbackPath }) {
  const { formatMessage } = useIntl();

  return (
    <AdminReasonDialog
      isOpen={open === "fallback-confirm"}
      onClose={onClose}
      tone={tone}
      target={target}
      title={
        fallbackPath === "PROTOCOL_FALLBACK"
          ? formatMessage({
              id: "hub.garden.pool.commitment.fallback.protocolTitle",
              defaultMessage: "Confirm for the Green Goods Team",
            })
          : formatMessage({
              id: "hub.garden.pool.commitment.fallback.gardenTitle",
              defaultMessage: "Confirm as Garden Fallback",
            })
      }
      description={
        fallbackPath === "PROTOCOL_FALLBACK"
          ? formatMessage({
              id: "hub.garden.pool.commitment.fallback.protocolDescription",
              defaultMessage:
                "Uses the Green Goods protocol garden’s authority, checked at signing. Every contributor is blocked, and module ownership alone grants nothing. The member timeline will say “confirmed by Green Goods team, fallback” with this reason.",
            })
          : formatMessage({
              id: "hub.garden.pool.commitment.fallback.gardenDescription",
              defaultMessage:
                "Uses this garden’s steward authority. Every frozen team address is blocked. The member timeline will say “confirmed by garden steward, fallback” with this reason.",
            })
      }
      confirmLabel={
        fallbackPath === "PROTOCOL_FALLBACK"
          ? formatMessage({
              id: "hub.garden.pool.commitment.act.confirmProtocolConfirm",
              defaultMessage: "Confirm for Green Goods Team",
            })
          : formatMessage({
              id: "hub.garden.pool.commitment.act.confirmGardenConfirm",
              defaultMessage: "Confirm as Garden Fallback",
            })
      }
      suggestions={
        fallbackPath === "PROTOCOL_FALLBACK"
          ? [
              formatMessage({
                id: "hub.garden.pool.commitment.fallback.suggestion.noLocal",
                defaultMessage: "No eligible local confirmer",
              }),
              formatMessage({
                id: "hub.garden.pool.commitment.fallback.suggestion.unreachable",
                defaultMessage: "Named group unreachable",
              }),
              formatMessage({
                id: "hub.garden.pool.commitment.fallback.suggestion.leftGarden",
                defaultMessage: "Recipient left the garden",
              }),
            ]
          : [
              formatMessage({
                id: "hub.garden.pool.commitment.fallback.suggestion.siteVisit",
                defaultMessage: "Confirmed on a site visit",
              }),
              formatMessage({
                id: "hub.garden.pool.commitment.markReady.suggestion.device",
                defaultMessage: "Recipient has no device",
              }),
              formatMessage({
                id: "hub.garden.pool.commitment.markReady.suggestion.gathering",
                defaultMessage: "Agreed at the gathering",
              }),
            ]
      }
      blockedReason={blockedReason}
      onConfirm={async (reason) => {
        await acts.confirmFallback(reason);
        onClose();
      }}
    />
  );
}

/** Declining one request to take the commitment up, with the reason the asker sees. */
export function CommitmentDeclineClaimDialog({
  open,
  onClose,
  tone,
  acts,
  blockedReason,
  chainId,
  garden,
  record,
}: Omit<ReasonDialogProps, "target"> & {
  chainId: number;
  /** The pool's garden, for the line naming what is declined and for whom. */
  garden: Address;
  /** The commitment's title. */
  record: string;
}) {
  const { formatMessage } = useIntl();

  return (
    <AdminReasonDialog
      isOpen={typeof open === "object" && open?.kind === "decline-claim"}
      onClose={onClose}
      tone={tone}
      target={
        typeof open === "object" && open?.kind === "decline-claim" ? (
          <GardenPoolTarget
            chainId={chainId}
            garden={garden}
            record={record}
            party={{
              label: formatMessage({
                id: "hub.garden.pool.target.requestFrom",
                defaultMessage: "Asked to take it up",
              }),
              value: <AddressDisplay address={open.claimant} interactive={false} />,
            }}
          />
        ) : null
      }
      title={formatMessage({
        id: "hub.garden.pool.declineClaim.title",
        defaultMessage: "Decline This Take-Up",
      })}
      description={formatMessage({
        id: "hub.garden.pool.declineClaim.description",
        defaultMessage:
          "Only this person is declined; anyone else who asked stays waiting, and the promise stays open to take up. They see your reason and may ask again.",
      })}
      confirmLabel={formatMessage({
        id: "hub.garden.pool.declineClaim.confirm",
        defaultMessage: "Decline",
      })}
      cancelLabel={formatMessage({
        id: "hub.garden.pool.declineClaim.keep",
        defaultMessage: "Keep Pending",
      })}
      blockedReason={blockedReason}
      onConfirm={async (reason) => {
        if (typeof open !== "object" || open?.kind !== "decline-claim") return;
        await acts.declineClaim(open.claimant, reason);
        onClose();
      }}
    />
  );
}
