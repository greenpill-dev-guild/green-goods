import type { SheetActionsProps } from "@green-goods/shared/components/Dialog/SheetActions";
import {
  CANCEL_BUNDLE_SIZE,
  type CancelProgress,
} from "@green-goods/shared/modules/commitment-pooling/pool-console";
import type { IntlShape } from "react-intl";

export interface CancelPromisesStatus {
  phase: "ready" | "asking" | "confirming" | "cancelled" | "unconfirmed" | "partial" | "failed";
  busy: boolean;
  tone: "neutral" | "info" | "success" | "warning";
  title: string;
  description: string;
  progress: number | null | undefined;
  retry: bigint[];
  overCeilings: boolean;
}

export function summarizeCancelPromises(
  copies: readonly CancelProgress[] | null,
  isSending: boolean,
  total: number,
  formatMessage: IntlShape["formatMessage"]
): CancelPromisesStatus {
  if (!copies || copies.length === 0) {
    return {
      phase: "ready",
      busy: isSending,
      tone: "neutral",
      title: formatMessage(
        {
          id: "hub.garden.pool.cancelMany.readyTitle",
          defaultMessage:
            "{count, plural, =0 {Choose promises to cancel} one {Cancel # promise} other {Cancel # promises}}",
        },
        { count: total }
      ),
      description: formatMessage({
        id: "hub.garden.pool.cancelMany.readyBody",
        defaultMessage:
          "Canceled promises stop immediately and keep the reason you write below on record.",
      }),
      progress: undefined,
      retry: [],
      overCeilings: false,
    };
  }
  const done = copies.filter((entry) => entry.status === "changed").length;
  const wallet = copies.some((entry) => entry.status === "wallet");
  const confirming = copies.some((entry) => entry.status === "confirming");
  const unconfirmed = copies.filter(
    (entry) => entry.status === "not-changed" && entry.miss === "failed"
  );
  const retry = copies
    .filter(
      (entry) =>
        entry.status === "waiting" || (entry.status === "not-changed" && entry.miss !== "failed")
    )
    .map((entry) => entry.commitmentId);
  const overCeilings = copies.some((entry) => entry.miss === "over-ceilings");
  if (isSending) {
    return {
      phase: wallet ? "asking" : "confirming",
      busy: true,
      tone: "info",
      title: wallet
        ? formatMessage({
            id: "hub.garden.pool.cancelMany.askingTitle",
            defaultMessage: "Confirm cancellation in your wallet",
          })
        : formatMessage({
            id: "hub.garden.pool.cancelMany.confirmingTitle",
            defaultMessage: "Canceling promises…",
          }),
      description: confirming
        ? formatMessage(
            {
              id: "hub.garden.pool.cancelMany.progress",
              defaultMessage: "{done} of {total} canceled so far.",
            },
            { done, total: copies.length }
          )
        : formatMessage({
            id: "hub.garden.pool.seed.note.waiting",
            defaultMessage: "The dialog stays open until your wallet answers.",
          }),
      progress: copies.length > 0 ? Math.round((done / copies.length) * 100) : 0,
      retry,
      overCeilings,
    };
  }
  if (done === copies.length) {
    return {
      phase: "cancelled",
      busy: false,
      tone: "success",
      title: formatMessage(
        {
          id: "hub.garden.pool.cancelMany.doneTitle",
          defaultMessage: "{count, plural, one {# promise canceled} other {# promises canceled}}",
        },
        { count: done }
      ),
      description: formatMessage({
        id: "hub.garden.pool.cancelMany.readyBody",
        defaultMessage:
          "Canceled promises stop immediately and keep the reason you write below on record.",
      }),
      progress: 100,
      retry: [],
      overCeilings: false,
    };
  }
  const unconfirmedTitle = formatMessage({
    id: "hub.garden.pool.cancelMany.unconfirmedTitle",
    defaultMessage: "Cancellations may still be confirming",
  });
  if (unconfirmed.length > 0 && retry.length === 0) {
    return {
      phase: "unconfirmed",
      busy: false,
      tone: "warning",
      title: unconfirmedTitle,
      description: formatMessage({
        id: "hub.garden.pool.cancelMany.unconfirmedBody",
        defaultMessage:
          "One or more cancellations were submitted or proposed and have not confirmed yet. Check the pool or your Safe before trying again.",
      }),
      progress: copies.length > 0 ? Math.round((done / copies.length) * 100) : null,
      retry: [],
      overCeilings: false,
    };
  }
  return {
    phase: done > 0 || unconfirmed.length > 0 ? "partial" : "failed",
    busy: false,
    tone: "warning",
    title:
      done > 0
        ? formatMessage(
            {
              id: "hub.garden.pool.cancelMany.partialTitle",
              defaultMessage: "{done} of {total} canceled",
            },
            { done, total: copies.length }
          )
        : unconfirmed.length > 0
          ? unconfirmedTitle
          : formatMessage({
              id: "hub.garden.pool.cancelMany.noneTitle",
              defaultMessage: "No promises were canceled",
            }),
    description: overCeilings
      ? formatMessage({
          id: "hub.garden.pool.cancelMany.overCeilings",
          defaultMessage:
            "That bundle was larger than one passkey request allows. Try Again sends them one by one.",
        })
      : formatMessage({
          id: "hub.garden.pool.cancelMany.retryHint",
          defaultMessage:
            "Try Again sends only the promises still open, using the same recorded reason.",
        }),
    progress: copies.length > 0 ? Math.round((done / copies.length) * 100) : null,
    retry,
    overCeilings,
  };
}

function cancelSignatureNote(
  count: number,
  sendOneByOne: boolean,
  formatMessage: IntlShape["formatMessage"]
): string | null {
  if (count === 0) return null;
  if (sendOneByOne) {
    return formatMessage(
      {
        id: "hub.garden.pool.seed.note.oneByOne",
        defaultMessage:
          "{count, plural, one {Your wallet will ask you once.} =2 {Your wallet will ask you twice, one after the other.} other {Your wallet will ask you # times, one after another.}}",
      },
      { count }
    );
  }
  if (count <= CANCEL_BUNDLE_SIZE) {
    return formatMessage(
      {
        id: "hub.garden.pool.seed.note.bundle",
        defaultMessage:
          "{count, plural, one {Your wallet will ask you once.} other {Your wallet will ask you once, for all #.}}",
      },
      { count }
    );
  }
  return formatMessage(
    {
      id: "hub.garden.pool.reward.note.bundles",
      defaultMessage: "Your wallet will ask you {requests} times, once for every 50.",
    },
    { requests: Math.ceil(count / CANCEL_BUNDLE_SIZE) }
  );
}

export function resolveCancelNote(input: {
  status: CancelPromisesStatus;
  error: string | null;
  reasonTooLong: boolean;
  maxReason: number;
  count: number;
  sendOneByOne: boolean;
  formatMessage: IntlShape["formatMessage"];
}): string | null {
  const { status, error, reasonTooLong, maxReason, count, sendOneByOne, formatMessage } = input;
  if (status.phase === "asking") {
    return formatMessage({
      id: "hub.garden.pool.seed.note.waiting",
      defaultMessage: "The dialog stays open until your wallet answers.",
    });
  }
  if (status.busy) return null;
  if (error) return error;
  if (reasonTooLong) {
    return formatMessage(
      {
        id: "hub.garden.pool.reason.tooLong",
        defaultMessage: "Keep the reason under {max} characters.",
      },
      { max: maxReason }
    );
  }
  return cancelSignatureNote(count, sendOneByOne, formatMessage);
}

export function buildCancelPromisesFooter(input: {
  status: CancelPromisesStatus;
  note: string | null;
  retrying: boolean;
  count: number;
  canSubmit: boolean;
  onCancelRun: () => void;
  onDone: () => void;
  onClose: () => void;
  formatMessage: IntlShape["formatMessage"];
}): SheetActionsProps {
  const { status, note, retrying, count, canSubmit, onCancelRun, onDone, onClose, formatMessage } =
    input;
  if (status.phase === "cancelled" || status.phase === "unconfirmed") {
    return {
      primary: {
        label: formatMessage({ id: "app.common.done", defaultMessage: "Done" }),
        onClick: status.phase === "cancelled" ? onDone : onClose,
      },
    };
  }
  return {
    note,
    primary: {
      label: retrying
        ? formatMessage(
            { id: "hub.garden.pool.seed.tryAgainCount", defaultMessage: "Try Again ({count})" },
            { count }
          )
        : formatMessage(
            {
              id: "hub.garden.pool.cancelMany.confirm",
              defaultMessage:
                "{count, plural, =0 {Cancel Promises} one {Cancel # Promise} other {Cancel # Promises}}",
            },
            { count }
          ),
      tone: "danger",
      onClick: onCancelRun,
      loading: status.busy,
      disabled: !canSubmit,
    },
    secondary: {
      label: formatMessage({ id: "app.common.cancel", defaultMessage: "Cancel" }),
      onClick: onClose,
      disabled: status.busy,
    },
  };
}

type Badge = { variant: "neutral" | "info" | "success" | "warning" | "error"; label: string };

export function resolveCancelRowBadge(
  copyState: CancelProgress | undefined,
  fallback: Badge,
  formatMessage: IntlShape["formatMessage"]
): Badge {
  if (copyState?.status === "changed")
    return {
      variant: "success",
      label: formatMessage({
        id: "hub.garden.pool.cancelMany.rowCancelled",
        defaultMessage: "Canceled",
      }),
    };
  if (copyState?.status === "not-changed" && copyState.miss === "failed")
    return {
      variant: "info",
      label: formatMessage({
        id: "hub.garden.pool.cancelMany.rowUnconfirmed",
        defaultMessage: "Confirming",
      }),
    };
  if (copyState?.status === "not-changed")
    return {
      variant: "warning",
      label: formatMessage({
        id: "hub.garden.pool.cancelMany.rowNotCancelled",
        defaultMessage: "Still open",
      }),
    };
  return fallback;
}

export function resolveCancelRunError(
  outcome: "cancelled" | "left" | "blocked" | "pin-failed",
  formatMessage: IntlShape["formatMessage"]
): string | null {
  if (outcome === "pin-failed") {
    return formatMessage({
      id: "hub.garden.pool.cancelMany.pinFailed",
      defaultMessage: "Your reason could not be saved. Nothing was sent to your wallet. Try again.",
    });
  }
  if (outcome === "blocked") {
    return formatMessage({
      id: "hub.garden.pool.reward.blocked",
      defaultMessage: "Nothing could be sent from here. Check your wallet, then try again.",
    });
  }
  return null;
}

export function mergeCancelOptions<T extends { commitment: { commitmentId: bigint } }>(
  options: readonly T[],
  known: ReadonlyMap<string, T>,
  copies: readonly CancelProgress[] | null
): T[] {
  const byId = new Map(options.map((entry) => [entry.commitment.commitmentId.toString(), entry]));
  for (const copy of copies ?? []) {
    const id = copy.commitmentId.toString();
    const prior = !byId.has(id) ? known.get(id) : undefined;
    if (prior) byId.set(id, prior);
  }
  return [...byId.values()];
}
