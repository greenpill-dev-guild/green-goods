import { Alert } from "@green-goods/shared/components/Alert";
import { Button } from "@green-goods/shared/components/Button";
import { EmptyStateShell } from "@green-goods/shared/components/Canvas/EmptyStateShell";
import { ItemRowSkeleton } from "@green-goods/shared/components/Cards/ItemRow/ItemRow";
import type { MediaCardLayout } from "@green-goods/shared/components/Cards/MediaCard";
import { WorkCard } from "@green-goods/shared/components/Cards/WorkCard/WorkCard";
import { TxHoldFeedback } from "@green-goods/shared/components/feedback/TxInlineFeedback";
import { EmptyState } from "@green-goods/shared/components/ListPrimitives";
import type { ReviewWorkScope } from "@green-goods/shared/hooks/admin-ui/review/review.utils";
import type {
  ReviewActionSummary,
  ReviewOlderRecords,
} from "@green-goods/shared/hooks/admin-ui/review/review.workbenchModel";
import { useAddressDisplayName } from "@green-goods/shared/hooks/ens/useAddressDisplayName";
import { useMediaQuery } from "@green-goods/shared/hooks/ui/useMediaQuery";
import type { ReviewBatch } from "@green-goods/shared/hooks/work/useWorkApproval";
import { resolveIPFSUrl } from "@green-goods/shared/modules/data/ipfs/resolve";
import type { Work } from "@green-goods/shared/types/domain";
import { RiCheckboxCircleLine, RiErrorWarningLine, RiSearchLine } from "@remixicon/react";
import { type IntlShape, useIntl } from "react-intl";
import { ReviewBatchBar } from "./ReviewBatchBar";
import { ReviewShowOlder, ReviewShowOlderButton } from "./ReviewShowOlder";
import { ReviewWorkbenchSkeletonRows } from "./ReviewWorkbenchSkeletonRows";
import { ReviewWorkCard, reviewWorkStatus } from "./ReviewWorkCard";
import { reviewWorkTitle } from "./reviewWorkTitle";

/**
 * A phone lists the queue as work rows (F7): it only chooses which work to open, and
 * about six 88px rows fit where two photo-grid cards would. From 600px it is the grid.
 */
const PHONE_QUERY = "(max-width: 599px)";
/** The phone's list: one column, 12px between rows. */
const PHONE_LIST_CLASS = "flex flex-col gap-(--gg-list-gap)";

// What each scope says when it holds nothing. Pending empties as work gets
// reviewed; Approved fills from it.
const EMPTY_SCOPE_COPY: Record<
  ReviewWorkScope,
  {
    title: { id: string; defaultMessage: string };
    description: { id: string; defaultMessage: string };
  }
> = {
  pending: {
    title: { id: "hub.work.allCaughtUp", defaultMessage: "All caught up" },
    description: {
      id: "hub.work.allCaughtUpDescription",
      defaultMessage: "Work submitted to this garden waits here for review.",
    },
  },
  approved: {
    title: { id: "hub.work.noApproved", defaultMessage: "No approved work yet" },
    description: {
      id: "hub.work.noApprovedDescription",
      defaultMessage: "Work you approve moves here from Pending.",
    },
  },
  // Every status of one day, opened from the Activity calendar.
  all: {
    title: { id: "hub.work.dayEmpty", defaultMessage: "Nothing submitted this day" },
    description: {
      id: "hub.work.dayEmptyDescription",
      defaultMessage: "Work a gardener sends on this day appears here.",
    },
  },
};

// While older work is not loaded, a scope that finds nothing in the newest page
// cannot say the garden has none, so it names where it looked instead.
const EMPTY_RECENT_SCOPE_TITLE: Record<ReviewWorkScope, { id: string; defaultMessage: string }> = {
  pending: { id: "hub.work.noRecentPending", defaultMessage: "Nothing pending in recent work" },
  approved: {
    id: "hub.work.noRecentApproved",
    defaultMessage: "Nothing approved in recent work",
  },
  all: { id: "hub.work.dayEmpty", defaultMessage: "Nothing submitted this day" },
};

interface ReviewWorkQueueProps {
  items: Work[];
  /** Which of the Work tab's scopes `items` holds: it decides the empty state. */
  scope: ReviewWorkScope;
  /** Works whose status could not be read: each says status unread, never Pending. */
  unknownIds?: ReadonlySet<string>;
  /** On one day's list: shows every status, where works whose status is unread are listed. */
  onShowWholeDay?: () => void;
  worksLoading: boolean;
  hasDataError: boolean;
  normalizedSearch: string;
  debouncedSearch: string;
  actionsMap: Map<number, ReviewActionSummary>;
  selectedGardenName?: string;
  selectedWorkId: string | undefined;
  onOpenWorkDetail: (workId: string) => void;
  onClearSearch: () => void;
  /** The steward's unsent decisions for this garden: chips on the list, a bar beneath it. */
  reviewBatch?: ReviewBatch;
  /** The garden's next page of older work, while it has more than the list holds. */
  older?: ReviewOlderRecords;
  /** Clears the chosen waiting-time band, when one narrows the list. */
  onClearWaitingBand?: () => void;
}

/** What a decision waiting on this work says in place of its status. Always a word and a color. */
interface ReviewChip {
  label: string;
  tone: "success" | "warning" | "error";
}

function reviewChipFor(
  reviewBatch: ReviewBatch | undefined,
  workId: string,
  formatMessage: IntlShape["formatMessage"]
): ReviewChip | undefined {
  if (reviewBatch?.isHeld(workId)) {
    return { label: formatMessage({ id: "app.work.batch.chip.checking" }), tone: "warning" };
  }
  const staged = reviewBatch?.reviewFor(workId);
  if (!staged) return undefined;
  if (staged.confirmed) {
    return {
      label: formatMessage({
        id: staged.draft.approved ? "app.admin.work.filter.approved" : "app.work.status.rejected",
      }),
      tone: staged.draft.approved ? "success" : "error",
    };
  }
  if (staged.refusal) {
    return { label: formatMessage({ id: "app.work.batch.chip.blocked" }), tone: "error" };
  }
  return staged.draft.approved
    ? { label: formatMessage({ id: "app.work.batch.chip.approve" }), tone: "success" }
    : { label: formatMessage({ id: "app.work.batch.chip.reject" }), tone: "error" };
}

interface ReviewWorkQueueItemProps {
  work: Work;
  actionSummary?: ReviewActionSummary;
  selectedGardenName?: string;
  layout: MediaCardLayout;
  selected: boolean;
  eagerImages?: boolean;
  /** The phone's work row in place of the photo-grid card. */
  asRow: boolean;
  reviewChip?: ReviewChip;
  /** The work's decisions could not be read. */
  statusUnread?: boolean;
  onOpenWorkDetail: (workId: string) => void;
}

function ReviewWorkQueueItem({
  work,
  actionSummary,
  selectedGardenName,
  layout,
  selected,
  eagerImages,
  asRow,
  reviewChip,
  statusUnread = false,
  onOpenWorkDetail,
}: ReviewWorkQueueItemProps) {
  const { formatMessage } = useIntl();
  const { display: gardenerDisplayName } = useAddressDisplayName(work.gardenerAddress, {
    list: true,
  });
  const ownStatus = reviewWorkStatus(work.status, formatMessage, statusUnread);

  if (asRow) {
    const media = work.media ?? [];
    return (
      <WorkCard
        work={{
          id: work.id,
          title: reviewWorkTitle(work.title, actionSummary?.title, formatMessage),
          status: work.status,
          createdAt: work.createdAt,
          mediaPreview: media.map((url) => resolveIPFSUrl(url)),
          gardenerDisplayName,
          imageCount: media.length,
        }}
        showGardener
        // As on the card: the work's own status, unless a decision waiting on it says more.
        statusLabel={reviewChip?.label ?? ownStatus.label}
        statusTone={reviewChip?.tone ?? ownStatus.tone}
        selected={selected}
        onClick={() => onOpenWorkDetail(work.id)}
      />
    );
  }

  return (
    <ReviewWorkCard
      work={work}
      actionDomain={actionSummary?.domain}
      actionTitle={actionSummary?.title}
      gardenName={
        selectedGardenName ?? formatMessage({ id: "hub.nav.review", defaultMessage: "Review" })
      }
      gardenerDisplayName={gardenerDisplayName}
      // The card reads its own state: a waiting card is a neutral Pending with
      // its age, since age is metadata and never an alarm (DL-044); an
      // approved card says Approved, and an unread one says so. A decision
      // waiting on it says so instead.
      statusLabel={reviewChip?.label ?? (statusUnread ? ownStatus.label : undefined)}
      statusTone={reviewChip?.tone ?? (statusUnread ? ownStatus.tone : undefined)}
      layout={layout}
      selected={selected}
      eagerImages={eagerImages}
      onClick={() => onOpenWorkDetail(work.id)}
    />
  );
}

export function ReviewWorkQueue(props: ReviewWorkQueueProps) {
  const { reviewBatch } = props;
  const { formatMessage } = useIntl();
  return (
    <>
      {reviewBatch?.holdFeedback ? <TxHoldFeedback {...reviewBatch.holdFeedback} /> : null}
      {props.hasDataError && props.items.length > 0 ? (
        <Alert variant="error" title={formatMessage({ id: "hub.review.error.title" })}>
          {formatMessage({ id: "hub.review.error.description" })}
        </Alert>
      ) : null}
      <ReviewWorkQueueList {...props} />
      {reviewBatch ? (
        <ReviewBatchBar batch={reviewBatch} gardenName={props.selectedGardenName} />
      ) : null}
    </>
  );
}

function ReviewWorkQueueList({
  items,
  scope,
  worksLoading,
  hasDataError,
  normalizedSearch,
  debouncedSearch,
  actionsMap,
  selectedGardenName,
  selectedWorkId,
  onOpenWorkDetail,
  onClearSearch,
  reviewBatch,
  older,
  onClearWaitingBand,
  unknownIds,
  onShowWholeDay,
}: ReviewWorkQueueProps) {
  const { formatMessage } = useIntl();
  const isPhone = useMediaQuery(PHONE_QUERY);
  const olderLabel = formatMessage({
    id: "hub.review.work.showOlder",
    defaultMessage: "Show Older Work",
  });
  const olderNotLoaded = formatMessage({
    id: "hub.review.work.olderNotLoaded",
    defaultMessage: "Older work isn't loaded yet.",
  });
  // From the Hub's desktop breakpoint each card lies wide, its mosaic on
  // the left, and the grid holds two to a row at 1280px (F12).
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const cardLayout: MediaCardLayout = isDesktop ? "wide" : "stacked";

  if (hasDataError && items.length === 0) {
    return (
      <EmptyStateShell>
        <EmptyState
          tone="error"
          icon={<RiErrorWarningLine />}
          title={formatMessage({
            id: "hub.review.error.title",
            defaultMessage: "Review data could not be loaded",
          })}
          description={formatMessage({
            id: "hub.review.error.description",
            defaultMessage: "Refresh the workspace and try again.",
          })}
          // Without loaded work, the retry belongs in the empty error state.
          action={
            older?.onShowOlder ? (
              <ReviewShowOlderButton older={older} label={olderLabel} />
            ) : undefined
          }
        />
      </EmptyStateShell>
    );
  }

  if (worksLoading) {
    // Loading keeps the loaded layout: rows on a phone, cards from 600px (DL-056).
    return isPhone ? (
      // eslint-disable-next-line jsx-a11y/no-redundant-roles -- list-style:none drops implicit list semantics in Safari; the explicit role restores them
      <ul className={PHONE_LIST_CLASS} role="list" aria-busy="true">
        {Array.from({ length: 5 }, (_, index) => (
          <li key={index}>
            <ItemRowSkeleton edge="neutral" />
          </li>
        ))}
      </ul>
    ) : (
      <ReviewWorkbenchSkeletonRows count={5} variant="media-card" layout={cardLayout} />
    );
  }

  if (normalizedSearch && items.length === 0) {
    return (
      <EmptyStateShell>
        <EmptyState
          icon={<RiSearchLine className="h-6 w-6" />}
          title={formatMessage(
            {
              id: "hub.review.noResults",
              defaultMessage: 'No submissions matching "{query}"',
            },
            { query: debouncedSearch }
          )}
          description={older ? olderNotLoaded : undefined}
          action={
            <div className="flex flex-wrap justify-center gap-2">
              {older ? <ReviewShowOlderButton older={older} label={olderLabel} /> : null}
              <Button type="button" emphasis="tertiary" size="compact" onClick={onClearSearch}>
                {formatMessage({
                  id: "hub.review.clearSearch",
                  defaultMessage: "Clear Search",
                })}
              </Button>
            </div>
          }
        />
      </EmptyStateShell>
    );
  }

  // A chosen waiting-time band with nothing in it says so, rather than "All caught up" while
  // other bands still wait.
  if (items.length === 0 && onClearWaitingBand && !older) {
    return (
      <EmptyStateShell>
        <EmptyState
          icon={<RiCheckboxCircleLine className="h-6 w-6" />}
          title={formatMessage({
            id: "hub.review.work.waiting.empty.title",
            defaultMessage: "Nothing has waited this long",
          })}
          description={formatMessage({
            id: "hub.review.work.waiting.empty.description",
            defaultMessage: "Choose another waiting time, or clear it to see all pending work.",
          })}
          action={
            <Button type="button" size="sm" emphasis="secondary" onClick={onClearWaitingBand}>
              {formatMessage({
                id: "hub.review.work.waiting.clear",
                defaultMessage: "Clear Waiting Time",
              })}
            </Button>
          }
        />
      </EmptyStateShell>
    );
  }

  // Pending and Approved leave out works whose decisions could not be read.
  const unreadNotice =
    scope !== "all" && onShowWholeDay && (unknownIds?.size ?? 0) > 0
      ? {
          title: formatMessage({
            id: "hub.work.statusUnread.title",
            defaultMessage: "Some statuses could not be read",
          }),
          description: formatMessage({
            id: "hub.work.statusUnread.description",
            defaultMessage:
              "This day holds work whose decisions could not be read, so it is not listed here. The day's whole list shows it.",
          }),
          action: (
            <Button type="button" size="sm" emphasis="secondary" onClick={onShowWholeDay}>
              {formatMessage({ id: "hub.work.showWholeDay", defaultMessage: "Show Whole Day" })}
            </Button>
          ),
        }
      : null;

  if (items.length === 0 && unreadNotice) {
    return (
      <EmptyStateShell>
        <EmptyState icon={<RiErrorWarningLine className="h-6 w-6" />} {...unreadNotice} />
      </EmptyStateShell>
    );
  }

  if (items.length === 0) {
    return (
      <EmptyStateShell>
        <EmptyState
          icon={<RiCheckboxCircleLine className="h-6 w-6" />}
          title={formatMessage(
            older ? EMPTY_RECENT_SCOPE_TITLE[scope] : EMPTY_SCOPE_COPY[scope].title
          )}
          description={older ? olderNotLoaded : formatMessage(EMPTY_SCOPE_COPY[scope].description)}
          action={
            older?.onShowOlder ? (
              <ReviewShowOlderButton older={older} label={olderLabel} />
            ) : undefined
          }
        />
      </EmptyStateShell>
    );
  }

  return (
    <>
      {unreadNotice ? (
        <Alert
          variant="warning"
          title={unreadNotice.title}
          action={unreadNotice.action}
          className="mb-3"
        >
          {unreadNotice.description}
        </Alert>
      ) : null}
      <ul
        className={isPhone ? PHONE_LIST_CLASS : "review-workbench-grid"}
        data-card-layout={cardLayout}
        // eslint-disable-next-line jsx-a11y/no-redundant-roles -- review-workbench-grid sets list-style:none + display:grid, which drop implicit list semantics; the explicit role restores them
        role="list"
      >
        {items.map((work, index) => {
          const actionSummary = actionsMap.get(work.actionUID);
          return (
            <li key={work.id} className="min-w-0">
              <ReviewWorkQueueItem
                work={work}
                actionSummary={actionSummary}
                selectedGardenName={selectedGardenName}
                layout={cardLayout}
                selected={selectedWorkId === work.id}
                eagerImages={index < 6}
                asRow={isPhone}
                reviewChip={reviewChipFor(reviewBatch, work.id, formatMessage)}
                statusUnread={unknownIds?.has(work.id) ?? false}
                onOpenWorkDetail={onOpenWorkDetail}
              />
            </li>
          );
        })}
      </ul>
      {older ? (
        <ReviewShowOlder older={older} label={olderLabel} notLoaded={olderNotLoaded} />
      ) : null}
    </>
  );
}
