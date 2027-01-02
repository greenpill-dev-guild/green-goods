import { Alert } from "@green-goods/shared/components/Alert";
import type { ItemPreparation } from "@green-goods/shared/hooks/work/useWorkUploads";
import { SEND_STAGE_WORDS } from "@green-goods/shared/modules/transactions/send-stage";
import type { Work } from "@green-goods/shared/types/domain";
import {
  RiAlertLine,
  RiErrorWarningLine,
  RiLoader4Line,
  RiRefreshLine,
  RiTimeLine,
} from "@remixicon/react";
import type { ReactNode } from "react";
import { type MessageDescriptor, useIntl } from "react-intl";

import {
  blockedReasonMessage,
  PREPARATION_WAIT_TITLES,
  queuedWorkDetailMessage,
  readQueuedWorkState,
} from "@/components/Cards/Work/queuedWorkCopy";
import { workUploadGroup } from "@/components/Cards/Work/workUploadGroup";

const ICON = "h-5 w-5 flex-shrink-0";

const ACTION_ENDED_REASONS = new Set(["NotActiveAction", "ActionExpired"]);

interface NoticeCopy {
  variant: "info" | "warning";
  icon: ReactNode;
  title: MessageDescriptor;
  body: MessageDescriptor;
}

/** What a work waiting on preparation says when preparation is not working on it. */
const PREPARATION_WAITS: Record<Exclude<ItemPreparation, "working">, NoticeCopy> = {
  retrying: {
    variant: "warning",
    icon: <RiErrorWarningLine className={ICON} aria-hidden="true" />,
    title: PREPARATION_WAIT_TITLES.retrying,
    body: { id: "app.work.notice.retrying.body" },
  },
  connection: {
    variant: "info",
    icon: <RiTimeLine className={ICON} aria-hidden="true" />,
    title: PREPARATION_WAIT_TITLES.connection,
    body: { id: "app.work.notice.connection.body" },
  },
  "data-saver": {
    variant: "info",
    icon: <RiTimeLine className={ICON} aria-hidden="true" />,
    title: PREPARATION_WAIT_TITLES["data-saver"],
    body: { id: "app.work.notice.dataSaver.body" },
  },
  "app-update": {
    variant: "info",
    icon: <RiTimeLine className={ICON} aria-hidden="true" />,
    title: PREPARATION_WAIT_TITLES["app-update"],
    body: { id: "app.work.notice.update.body" },
  },
};

/**
 * Why the gardener's own queued work is still on this phone, in the page under
 * its title (D24, D30): the icon and title on one line, then one or two lines
 * on what happens next. The bar below holds only the acts. A work being
 * prepared spins only while preparation is on it; otherwise the notice says
 * what preparation waits for (PRD-1488).
 */
export function WorkStatusNotice({
  work,
  isOnline,
  preparation,
}: {
  work: Work;
  isOnline: boolean;
  /** What preparation is doing for this work, read while it has no answer yet. */
  preparation: ItemPreparation;
}) {
  const { formatMessage } = useIntl();
  const state = readQueuedWorkState(work.metadata);
  const copy = ((): NoticeCopy => {
    switch (workUploadGroup(state.submissionState)) {
      case "attention":
        return {
          variant: "warning",
          icon: <RiAlertLine className={ICON} aria-hidden="true" />,
          title:
            state.submissionState === "blocked"
              ? blockedReasonMessage(state.blockedReason)
              : (queuedWorkDetailMessage(state) ?? blockedReasonMessage(undefined)),
          body:
            state.blockedReason === "upload-policy-required"
              ? { id: "app.work.uploadConsent.retry" }
              : state.blockedReason && ACTION_ENDED_REASONS.has(state.blockedReason)
                ? { id: "app.work.notice.blocked.actionEnded.body" }
                : { id: "app.work.notice.blocked.body" },
        };
      case "failed":
        return {
          variant: "warning",
          icon: <RiErrorWarningLine className={ICON} aria-hidden="true" />,
          title: { id: "app.work.notice.failed.title" },
          body: { id: "app.work.notice.failed.body" },
        };
      case "preparing": {
        // Offline, preparation waits on the connection whatever else it last reported.
        const wait = isOnline ? preparation : "connection";
        if (wait !== "working") return PREPARATION_WAITS[wait];
        return {
          variant: "info",
          icon: <RiLoader4Line className={`${ICON} animate-spin`} aria-hidden="true" />,
          title:
            state.submissionState === "photo-pending"
              ? { id: "app.uploads.state.photoPending" }
              : { id: "app.work.notice.preparing.title" },
          body: { id: "app.work.notice.preparing.body" },
        };
      }
      case "sent":
        if (state.submissionState === "sending" && isOnline)
          return {
            variant: "info",
            icon: <RiLoader4Line className={`${ICON} animate-spin`} aria-hidden="true" />,
            title: { id: "app.work.notice.sending.title" },
            body: { id: "app.work.notice.sending.body" },
          };
        // Its broadcast is on record: it went out and is still confirming (PRD-1552), or a Safe
        // only proposed it and it waits for the Safe's signers (PRD-1564). Only a send whose
        // answer was lost may or may not have gone out.
        if (state.submissionState === "awaiting-confirmation") {
          const words = SEND_STAGE_WORDS[state.awaiting ?? "still-confirming"];
          return {
            variant: "info",
            icon: <RiRefreshLine className={ICON} aria-hidden="true" />,
            title: words.label,
            body: words.detail,
          };
        }
        return {
          variant: "info",
          icon: <RiRefreshLine className={ICON} aria-hidden="true" />,
          title: { id: "app.work.notice.checking.title" },
          body: { id: "app.work.notice.checking.body" },
        };
      default:
        return {
          variant: "info",
          icon: <RiTimeLine className={ICON} aria-hidden="true" />,
          title: { id: "app.work.notice.waiting.title" },
          body: isOnline
            ? { id: "app.work.notice.waiting.body" }
            : { id: "app.home.work.offlineNotice" },
        };
    }
  })();

  return (
    <Alert
      variant={copy.variant}
      layout="stacked"
      icon={copy.icon}
      title={formatMessage(copy.title)}
    >
      <p data-component="WorkStatusNotice" data-state={state.submissionState ?? "waiting"}>
        {formatMessage(copy.body)}
      </p>
    </Alert>
  );
}
