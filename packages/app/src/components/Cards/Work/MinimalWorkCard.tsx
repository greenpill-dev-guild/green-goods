import type { ItemRowTone } from "@green-goods/shared/components/Cards/ItemRow/ItemRow";
import { WorkCard as SharedWorkCard } from "@green-goods/shared/components/Cards/WorkCard/WorkCard";
import { useAddressDisplayName } from "@green-goods/shared/hooks/ens/useAddressDisplayName";
import { useQueuedWorkThumbnail } from "@green-goods/shared/hooks/work/useQueuedWorkMedia";
import { SEND_STAGE_WORDS } from "@green-goods/shared/modules/transactions/send-stage";
import type { Work } from "@green-goods/shared/types/domain";
import { toWorkDisplayTitle } from "@green-goods/shared/utils/work/workTitles";
import React from "react";
import { useIntl } from "react-intl";
import { queuedWorkStatusMessage, readQueuedWorkState } from "./queuedWorkCopy";

interface MinimalWorkCardProps {
  work: Work;
  onClick: () => void;
  className?: string;
  actionTitle?: string;
  presentation?: WorkCardPresentation;
  style?: React.CSSProperties;
  confirmed?: boolean;
  /** The detail line: "compact" (default) gives the age alone, "detailed" the gardener, then the age */
  variant?: "compact" | "detailed";
}

/** How a list words a row: its pill, and its two details in place of who and how long ago. */
export interface WorkCardPresentation {
  statusLabel?: string;
  statusTone?: ItemRowTone;
  contextLabel?: string;
  supportingText?: string;
}

/** The work row's words, in the reader's language: its untitled name and its status pills. */
function getWorkCardLabels(formatMessage: ReturnType<typeof useIntl>["formatMessage"]) {
  return {
    untitledWork: formatMessage({
      id: "app.workCard.untitledWork",
      defaultMessage: "Untitled Work",
    }),
    error: formatMessage({ id: "app.workCard.error", defaultMessage: "Error loading work" }),
    status: {
      approved: formatMessage({ id: "app.status.approved", defaultMessage: "Approved" }),
      rejected: formatMessage({ id: "app.status.rejected", defaultMessage: "Rejected" }),
      pending: formatMessage({ id: "app.status.pending", defaultMessage: "Pending" }),
      syncing: formatMessage({ id: "app.status.syncing", defaultMessage: "Syncing" }),
      uploading: formatMessage({ id: "app.status.uploading", defaultMessage: "Uploading" }),
      sync_failed: formatMessage({
        id: "app.status.syncFailed",
        defaultMessage: "Didn't send",
      }),
      offline: formatMessage({ id: "app.status.offline", defaultMessage: "Offline" }),
    },
  };
}

// The work row for list views, with the gardener's name resolved
export const MinimalWorkCard: React.FC<MinimalWorkCardProps> = ({
  work,
  onClick,
  className,
  actionTitle,
  presentation,
  confirmed = false,
  variant = "compact",
}) => {
  const { formatMessage } = useIntl();
  const labels = getWorkCardLabels(formatMessage);
  const { display: gardenerName } = useAddressDisplayName(
    variant === "detailed" ? work.gardenerAddress : null,
    { list: true, variant: "default" }
  );
  const effectiveStatus = work.status;
  // Work still on this device names where it stands instead of reading "Offline".
  const queuedState = readQueuedWorkState(work.metadata);
  const queuedStatus = queuedWorkStatusMessage(queuedState);
  if (queuedStatus) labels.status.offline = formatMessage(queuedStatus);
  // A send under way says its stage, which the queue reports however it started (PRD-1552).
  if (queuedState.sendStage)
    labels.status.uploading = formatMessage(SEND_STAGE_WORDS[queuedState.sendStage].label);
  // Queued work carries no media of its own; its one photo is read as the row nears the screen.
  const queued = useQueuedWorkThumbnail(work);
  const mediaPreview = work.media.length > 0 ? work.media : queued.url ? [queued.url] : undefined;
  const mediaCount = work.media.length || queued.count;
  // The action names the work when it is known. A generated name gives way to the work's own
  // title, and the shared card drops timestamps and says untitled when nothing real is left.
  const title = toWorkDisplayTitle(actionTitle, "") || work.title;
  // The detail line gives who, then how long ago; the work's page carries any feedback (DL-132).

  return (
    <SharedWorkCard
      rowRef={queued.ref}
      className={`${confirmed ? "work-confirmed-shimmer " : ""}${className ?? ""}`.trim()}
      onClick={onClick}
      work={{
        id: work.id,
        title,
        status: effectiveStatus,
        createdAt: work.createdAt,
        mediaPreview,
        gardenerDisplayName: variant === "detailed" ? gardenerName : undefined,
        feedback: work.feedback,
        imageCount: mediaCount,
      }}
      showGardener={variant === "detailed"}
      showMediaCount={mediaCount > 0}
      statusLabel={presentation?.statusLabel}
      statusTone={presentation?.statusTone}
      contextLabel={presentation?.contextLabel}
      supportingText={presentation?.supportingText}
      labels={labels}
    />
  );
};
