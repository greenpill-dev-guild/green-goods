import type { WorkViewingMode } from "@green-goods/shared/hooks/client-ui/work/useWorkDetailController";
import type { WorkMetadataStatus } from "@green-goods/shared/hooks/work/useWorkMetadata";
import { useOnlineStatus } from "@green-goods/shared/hooks/app/useOnlineStatus";
import { useAddressDisplayName } from "@green-goods/shared/hooks/ens/useAddressDisplayName";
import type {
  Garden,
  Work,
  WorkDisplayStatus,
  WorkMetadata,
  WorkMetadataV1,
} from "@green-goods/shared/types/domain";
import { SEND_STAGE_WORDS } from "@green-goods/shared/modules/transactions/send-stage";
import { readPublishedWorkDocuments } from "@green-goods/shared/modules/work/media-processing";
import { formatTimeSpent } from "@green-goods/shared/utils/form/normalizers";
import {
  RiCheckDoubleFill,
  RiDownloadLine,
  RiExternalLinkLine,
  RiFeedbackFill,
  RiFileFill,
  RiLeafFill,
  RiPencilFill,
  RiPlantFill,
  RiShareLine,
  RiTimeFill,
} from "@remixicon/react";
import React, { useMemo } from "react";
import { useIntl } from "react-intl";
import { queuedWorkExplanation, readQueuedWorkState } from "@/components/Cards/Work/queuedWorkCopy";
import { WorkView, type WorkViewAction } from "@/components/Features/Work";

type WorkViewSectionProps = {
  garden?: Garden;
  work: Work;
  workMetadata: WorkMetadata | null;
  metadataStatus?: WorkMetadataStatus;
  viewingMode: WorkViewingMode;
  actionTitle: string;
  effectiveStatus: WorkDisplayStatus;
  onDownloadData: () => void;
  onDownloadMedia?: () => void;
  onShare: () => void;
  onViewAttestation?: () => void;
  /** Why the gardener's own queued work is still on this phone; its heading stays plain. */
  notice?: React.ReactNode;
  /** The commitment this work fulfils, read-only, with a way to it. */
  fulfills?: React.ReactNode;
  footer?: React.ReactNode;
  reserveFooterSpace?: boolean;
  footerSpacerClassName?: string;
};

/** Safely resolve metadata that may arrive as a JSON string (double-encoded) */
function resolveMetadata(metadata: WorkMetadata | string | null): WorkMetadata | null {
  if (!metadata) return null;
  if (typeof metadata === "string") {
    try {
      return JSON.parse(metadata) as WorkMetadata;
    } catch {
      return null;
    }
  }
  return metadata;
}

/** Type guard for v1 metadata shape */
function isV1Metadata(
  metadata: WorkMetadata | WorkMetadataV1 | Record<string, unknown> | null
): metadata is WorkMetadataV1 {
  if (!metadata || typeof metadata !== "object") return false;
  return "plantCount" in metadata || "plantSelection" in metadata;
}

/**
 * The work's own details map, time spent and tags, which v2 metadata publishes. A queued work
 * carries the details saved with it in the same keys (`jobToWork`), as the legacy published
 * shape does, without a schema version.
 */
function carriesWorkDetails(metadata: WorkMetadata | WorkMetadataV1): boolean {
  if (typeof metadata !== "object") return false;
  if ("schemaVersion" in metadata && metadata.schemaVersion === "work_metadata_v2") return true;
  return !isV1Metadata(metadata) && ("details" in metadata || "timeSpentMinutes" in metadata);
}

/** Build details list from metadata, supporting both v1 and v2 shapes */
function buildMetadataDetails(
  rawMetadata: WorkMetadata | null,
  metadataUnavailable: string,
  intl: ReturnType<typeof useIntl>
) {
  const metadata = resolveMetadata(rawMetadata);
  // v2 metadata, or a queued work's saved details: a generic details map
  if (metadata && carriesWorkDetails(metadata)) {
    const items: Array<{
      label: string;
      value: string;
      icon: React.ComponentType<{ className?: string }>;
    }> = [];

    // Time spent
    if (metadata.timeSpentMinutes) {
      const formatted = formatTimeSpent(metadata.timeSpentMinutes);
      if (formatted) {
        items.push({
          label: intl.formatMessage({
            id: "app.home.workApproval.timeSpent",
            defaultMessage: "Time spent",
          }),
          value: formatted,
          icon: RiTimeFill,
        });
      }
    }

    // Dynamic details
    if (metadata.details) {
      for (const [key, value] of Object.entries(metadata.details)) {
        // A job queued by an older build may still carry its raw location, which never shows.
        if (value === undefined || value === null || key === "_location") continue;
        let display: string;
        if (Array.isArray(value)) {
          display = value.join(", ");
        } else if (typeof value === "number" || typeof value === "string") {
          display = String(value);
        } else {
          display = JSON.stringify(value);
        }
        if (display) {
          items.push({
            label: key.replace(/([A-Z])/g, " $1").replace(/^./, (s) => s.toUpperCase()),
            value: display,
            icon: RiFileFill,
          });
        }
      }
    }

    // Tags
    if (metadata.tags && metadata.tags.length > 0) {
      items.push({
        label: intl.formatMessage({
          id: "app.home.workApproval.tags",
          defaultMessage: "Tags",
        }),
        value: metadata.tags.join(", "),
        icon: RiFileFill,
      });
    }

    return items;
  }

  // v1 metadata fallback (legacy plant-specific fields)
  if (isV1Metadata(metadata)) {
    const v1 = metadata;
    return [
      {
        label: intl.formatMessage({
          id: "app.home.workApproval.plantTypes",
          defaultMessage: "Plant Types",
        }),
        value:
          v1.plantSelection && v1.plantSelection.length > 0 ? v1.plantSelection.join(", ") : "",
        icon: RiPlantFill,
      },
      {
        label: intl.formatMessage({
          id: "app.home.workApproval.plantAmount",
          defaultMessage: "Plant Amount",
        }),
        value: typeof v1.plantCount === "number" ? v1.plantCount.toString() : "",
        icon: RiLeafFill,
      },
    ];
  }

  // No metadata available
  return [
    {
      label: intl.formatMessage({
        id: "app.home.workApproval.details",
        defaultMessage: "Details",
      }),
      value: metadataUnavailable,
      icon: RiFileFill,
    },
  ];
}

export const WorkViewSection: React.FC<WorkViewSectionProps> = ({
  garden,
  work,
  workMetadata,
  metadataStatus = "success",
  viewingMode,
  actionTitle,
  effectiveStatus,
  onDownloadData,
  onDownloadMedia,
  onShare,
  onViewAttestation,
  notice = null,
  fulfills = null,
  footer,
  reserveFooterSpace,
  footerSpacerClassName,
}) => {
  const intl = useIntl();
  const isOnline = useOnlineStatus();
  const queuedState = readQueuedWorkState(work.metadata);
  const { submissionState } = queuedState;

  const { feedback: workFeedback, media, reviewFeedback } = work;
  // Who sent the work, named as the app names people, for the steward who decides on it.
  const sender = useAddressDisplayName(work.gardenerAddress);

  const isOfflineStatus =
    effectiveStatus === "syncing" ||
    effectiveStatus === "uploading" ||
    effectiveStatus === "sync_failed" ||
    effectiveStatus === "offline";

  // Dynamic title based on status and viewing mode
  const getTitle = () => {
    // The notice under the heading says where queued work stands.
    if (notice)
      return intl.formatMessage({
        id: "app.home.work.yourSubmission",
        defaultMessage: "Your work submission",
      });
    if (isOfflineStatus) {
      if (submissionState === "awaiting-confirmation")
        return intl.formatMessage(
          SEND_STAGE_WORDS[queuedState.awaiting ?? "still-confirming"].label
        );
      if (submissionState === "checking-submission")
        return intl.formatMessage({
          id: "app.work.checkingSubmission",
          defaultMessage: "Checking whether this work was sent",
        });
      if (effectiveStatus === "sync_failed") {
        return intl.formatMessage({
          id: "app.home.work.syncFailed",
          defaultMessage: "Your work didn't send",
        });
      }
      return intl.formatMessage({
        id: "app.home.work.pendingUploadTitle",
        defaultMessage: "Saved on your device",
      });
    }

    // A steward reads the work by its own name; the bar below says what was decided.
    if (viewingMode === "steward") return actionTitle;

    if (viewingMode === "gardener") {
      if (effectiveStatus === "approved") {
        return intl.formatMessage({
          id: "app.home.work.yourSubmissionApproved",
          defaultMessage: "Your submission has been approved",
        });
      }
      return intl.formatMessage({
        id: "app.home.work.yourSubmission",
        defaultMessage: "Your work submission",
      });
    }

    return intl.formatMessage({
      id: "app.home.work.viewWork",
      defaultMessage: "View Work",
    });
  };

  // Dynamic info text based on status and viewing mode
  const getInfo = () => {
    if (notice) return actionTitle;
    if (isOfflineStatus)
      return intl.formatMessage(
        queuedWorkExplanation(queuedState, {
          isOnline,
          sendFailed: effectiveStatus === "sync_failed",
        })
      );

    // Who sent it and when, which the steward weighs before deciding.
    if (viewingMode === "steward") {
      return intl.formatMessage(
        { id: "app.home.workApproval.sentBy", defaultMessage: "{name} sent this on {date}." },
        {
          name: sender.display,
          date: intl.formatDate(work.createdAt * 1000, { dateStyle: "medium" }),
        }
      );
    }

    if (viewingMode === "gardener") {
      if (effectiveStatus === "approved") {
        return intl.formatMessage({
          id: "app.home.work.approvedBySteward",
          defaultMessage: "Approved by steward",
        });
      }
      if (effectiveStatus === "rejected") {
        return intl.formatMessage({
          id: "app.home.work.notApproved",
          defaultMessage: "Not yet approved",
        });
      }
      return intl.formatMessage({
        id: "app.home.work.submittedForReview",
        defaultMessage: "Submitted for review",
      });
    }

    return intl.formatMessage({
      id: "app.home.work.exploreSubmission",
      defaultMessage: "Explore This Work Submission",
    });
  };

  // Utility actions (download, share, view attestation)
  const primaryActions: WorkViewAction[] = [
    {
      id: "download-data",
      label: intl.formatMessage({
        id: "app.home.work.downloadData",
        defaultMessage: "Download Data",
      }),
      onClick: onDownloadData,
      icon: <RiDownloadLine className="h-5 w-5" aria-hidden="true" />,
    },
    ...(media && media.length > 0 && onDownloadMedia
      ? [
          {
            id: "download-media",
            label: intl.formatMessage({
              id: "app.home.work.downloadMedia",
              defaultMessage: "Download Media",
            }),
            onClick: onDownloadMedia,
            icon: <RiDownloadLine className="h-5 w-5" aria-hidden="true" />,
          },
        ]
      : []),
    {
      id: "share",
      label: intl.formatMessage({ id: "app.home.work.share", defaultMessage: "Share Work" }),
      onClick: onShare,
      icon: <RiShareLine className="h-5 w-5" aria-hidden="true" />,
    },
    ...(onViewAttestation
      ? [
          {
            id: "view-attestation",
            label: intl.formatMessage({
              id: "app.home.work.viewAttestation",
              defaultMessage: "View Certificate",
            }),
            onClick: onViewAttestation,
            icon: <RiExternalLinkLine className="h-5 w-5" aria-hidden="true" />,
          },
        ]
      : []),
  ];

  const metadataUnavailable = intl.formatMessage({
    id: "app.status.notAvailable",
    defaultMessage: "Not available",
  });

  // Build details from metadata (supports v1 and v2 shapes)
  const metadataDetails = useMemo(
    () => buildMetadataDetails(workMetadata, metadataUnavailable, intl),
    [workMetadata, metadataUnavailable, intl]
  );

  // The review's feedback leads, so a gardener reads why before the rest;
  // then the work's own description.
  const allDetails = useMemo(() => {
    const items = [...metadataDetails];
    const decided = effectiveStatus === "approved" || effectiveStatus === "rejected";
    if (reviewFeedback && decided) {
      items.unshift({
        label: intl.formatMessage({
          id: "app.home.work.reviewFeedback",
          defaultMessage: "Review feedback",
        }),
        value: reviewFeedback,
        icon: RiFeedbackFill,
      });
    }
    if (workFeedback) {
      items.push({
        label: intl.formatMessage({
          id: "app.home.workApproval.description",
          defaultMessage: "Description",
        }),
        value: workFeedback,
        icon: RiPencilFill,
      });
    }
    return items;
  }, [metadataDetails, reviewFeedback, effectiveStatus, workFeedback, intl]);

  const isDetailsLoading = metadataStatus === "loading" || metadataStatus === "idle";

  // Extract audio note CIDs from v2 metadata
  const audioNoteCids = useMemo(() => {
    const resolved = resolveMetadata(workMetadata);
    if (
      resolved &&
      "schemaVersion" in resolved &&
      resolved.schemaVersion === "work_metadata_v2" &&
      resolved.audioNoteCids &&
      resolved.audioNoteCids.length > 0
    ) {
      return resolved.audioNoteCids;
    }
    return undefined;
  }, [workMetadata]);
  // Documents publish beside the media list, so only the metadata names them.
  const documents = useMemo(
    () => readPublishedWorkDocuments(resolveMetadata(workMetadata)?.documents),
    [workMetadata]
  );

  return (
    <WorkView
      title={getTitle()}
      info={getInfo()}
      garden={garden}
      actionTitle={actionTitle}
      actionInTitle={viewingMode === "steward" && !notice && !isOfflineStatus}
      media={media}
      audioNoteCids={audioNoteCids}
      documents={documents}
      mediaTypes={resolveMetadata(workMetadata)?.attachments?.map((attachment) => attachment.type)}
      details={allDetails}
      afterHeading={notice}
      afterDetails={fulfills}
      isDetailsLoading={isDetailsLoading}
      headerIcon={RiCheckDoubleFill}
      primaryActions={primaryActions}
      footer={footer}
      reserveFooterSpace={reserveFooterSpace}
      footerSpacerClassName={footerSpacerClassName}
    />
  );
};
