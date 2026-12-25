import type { CommitmentRowPending } from "@green-goods/shared/components/Cards/CommitmentRow/CommitmentRow";
import type { PendingCommitmentCreation } from "@green-goods/shared/hooks/commitment-pooling/useCommitmentQueueState";
import type {
  ConfirmQueueEligibility,
  TxActPhase,
} from "@green-goods/shared/hooks/admin-ui/pool/controller.types";
import { cycleStanding } from "@green-goods/shared/commitment-pooling";
import type { CycleMetadataNameResolution } from "@green-goods/shared/modules/commitment-pooling/cycle-metadata";
import type { PoolConsoleStatus } from "@green-goods/shared/modules/commitment-pooling/pool-console";
import type {
  CommitmentCycleRecord,
  CommitmentReadModel,
} from "@green-goods/shared/modules/commitment-pooling/types-core";
import { SEND_STAGE_WORDS } from "@green-goods/shared/modules/transactions/send-stage";

type FormatMessage = (
  descriptor: { id: string; defaultMessage: string },
  values?: Record<string, string | number>
) => string;

export type ChipVariant = "success" | "warning" | "error" | "info" | "neutral";

/**
 * Steward-facing pool status: what is true for members, never the on-chain
 * word (hifi/screens/admin.ts W7 pool chip). "Taking commitments" is the only
 * state that needs no explanation, so every other one names its own fact.
 */
export function poolStatusChip(
  status: PoolConsoleStatus,
  hasSeason: boolean,
  formatMessage: FormatMessage
): { label: string; variant: ChipVariant } {
  switch (status) {
    case "not-ready":
      return {
        label: formatMessage({
          id: "hub.garden.pool.status.notReady",
          defaultMessage: "Not taking promises yet",
        }),
        variant: "neutral",
      };
    case "ready":
      return {
        label: formatMessage({
          id: "hub.garden.pool.status.ready",
          defaultMessage: "Set up, no season yet",
        }),
        variant: "warning",
      };
    case "open":
      return hasSeason
        ? {
            label: formatMessage({
              id: "hub.garden.pool.status.open",
              defaultMessage: "Taking promises",
            }),
            variant: "success",
          }
        : {
            label: formatMessage({
              id: "hub.garden.pool.status.openNoCycle",
              defaultMessage: "Open, no season running",
            }),
            variant: "warning",
          };
    case "paused":
      return {
        label: formatMessage({ id: "hub.garden.pool.status.paused", defaultMessage: "Paused" }),
        variant: "warning",
      };
    case "closed":
      return {
        label: formatMessage({ id: "hub.garden.pool.status.closed", defaultMessage: "Closed" }),
        variant: "neutral",
      };
    case "composted":
      return {
        label: formatMessage({
          id: "hub.garden.pool.status.composted",
          defaultMessage: "Archived",
        }),
        variant: "neutral",
      };
    default:
      return {
        label: formatMessage({
          id: "hub.garden.pool.status.unknown",
          defaultMessage: "Not readable yet",
        }),
        variant: "neutral",
      };
  }
}

/** A cycle's name, or the honest fallback while the CID resolves or fails. */
export function cycleName(
  cycle: CommitmentCycleRecord,
  names: ReadonlyMap<string, CycleMetadataNameResolution>,
  formatMessage: FormatMessage
): string {
  const resolution = names.get(cycle.cycleId.toString());
  if (resolution?.status === "resolved") return resolution.name;
  const kind =
    cycle.cycleType === "CAMPAIGN"
      ? formatMessage({ id: "hub.garden.pool.cycle.campaign", defaultMessage: "Campaign" })
      : formatMessage({ id: "hub.garden.pool.cycle.season", defaultMessage: "Season" });
  return formatMessage(
    { id: "hub.garden.pool.cycle.unnamed", defaultMessage: "{kind} {id}" },
    { kind, id: cycle.cycleId.toString() }
  );
}

/** The cycle's standing in member words, with the chip tone that carries it. */
export function cycleStateChip(
  cycle: CommitmentCycleRecord,
  poolPaused: boolean,
  /** The chain's clock the pool's model was read on: an Open cycle past its end has ended. */
  now: bigint,
  formatMessage: FormatMessage
): { label: string; variant: ChipVariant } {
  if (cycleStanding(cycle, now) === "ended") {
    return {
      label: formatMessage({ id: "hub.garden.pool.cycle.state.ended", defaultMessage: "Ended" }),
      variant: "warning",
    };
  }
  switch (cycle.state) {
    case "SEEDED":
      return {
        label: formatMessage({
          id: "hub.garden.pool.cycle.state.seeded",
          defaultMessage: "Prepared, not open yet",
        }),
        variant: "warning",
      };
    case "OPEN":
      return poolPaused
        ? {
            label: formatMessage({
              id: "hub.garden.pool.cycle.state.openPaused",
              defaultMessage: "Open · participation paused",
            }),
            variant: "warning",
          }
        : {
            label: formatMessage({
              id: "hub.garden.pool.cycle.state.open",
              defaultMessage: "Open",
            }),
            variant: "success",
          };
    case "RECONCILED":
      return {
        label: formatMessage({
          id: "hub.garden.pool.cycle.state.reconciled",
          defaultMessage: "Reconciled",
        }),
        variant: "info",
      };
    case "COMPOSTED":
      return {
        label: formatMessage({
          id: "hub.garden.pool.cycle.state.composted",
          defaultMessage: "Finished",
        }),
        variant: "neutral",
      };
    case "CANCELLED":
      return {
        label: formatMessage({
          id: "hub.garden.pool.cycle.state.cancelled",
          defaultMessage: "Canceled",
        }),
        variant: "neutral",
      };
    default:
      return {
        label: formatMessage({
          id: "hub.garden.pool.cycle.state.unknown",
          defaultMessage: "Not readable yet",
        }),
        variant: "neutral",
      };
  }
}

/** A commitment's lifecycle, in the words members see on their own screen. */
export function commitmentStateChip(
  commitment: Pick<CommitmentReadModel, "onchainState" | "derivedState">,
  formatMessage: FormatMessage
): { label: string; variant: ChipVariant } {
  switch (commitment.onchainState) {
    case "OFFERED":
      return {
        label: formatMessage({
          id: "hub.garden.pool.row.state.offered",
          defaultMessage: "Offered",
        }),
        variant: "info",
      };
    case "REQUESTED":
      return {
        label: formatMessage({
          id: "hub.garden.pool.row.state.requested",
          defaultMessage: "Requested",
        }),
        variant: "info",
      };
    case "ACCEPTED":
      return commitment.derivedState === "EVIDENCE_SUBMITTED" ||
        commitment.derivedState === "PARTIALLY_APPROVED"
        ? {
            label: formatMessage({
              id: "hub.garden.pool.row.state.proofIn",
              defaultMessage: "Proof in",
            }),
            variant: "warning",
          }
        : {
            label: formatMessage({
              id: "hub.garden.pool.row.state.accepted",
              defaultMessage: "Accepted",
            }),
            variant: "info",
          };
    case "READY_FOR_CONFIRMATION":
      return {
        label: formatMessage({
          id: "hub.garden.pool.row.state.ready",
          defaultMessage: "Waiting to be confirmed",
        }),
        variant: "warning",
      };
    case "FULFILLED":
      return {
        label: formatMessage({ id: "hub.garden.pool.row.state.kept", defaultMessage: "Kept" }),
        variant: "success",
      };
    case "CANCELLED":
      return {
        label: formatMessage({
          id: "hub.garden.pool.row.state.cancelled",
          defaultMessage: "Canceled",
        }),
        variant: "neutral",
      };
    case "EXPIRED":
      return {
        label: formatMessage({
          id: "hub.garden.pool.row.state.expired",
          defaultMessage: "Expired",
        }),
        variant: "neutral",
      };
    case "DISPUTED":
      return {
        label: formatMessage({
          id: "hub.garden.pool.row.state.disputed",
          defaultMessage: "In dispute",
        }),
        variant: "error",
      };
    default:
      return {
        label: formatMessage({
          id: "hub.garden.pool.row.state.unknown",
          defaultMessage: "Not readable yet",
        }),
        variant: "neutral",
      };
  }
}

/** Offer or Ask, the row's first chip. */
export function directionLabel(
  direction: CommitmentReadModel["direction"],
  formatMessage: FormatMessage
): string {
  return direction === "REQUEST"
    ? formatMessage({ id: "hub.garden.pool.row.request", defaultMessage: "Request" })
    : formatMessage({ id: "hub.garden.pool.row.offer", defaultMessage: "Offer" });
}

/**
 * The 3px edge on a commitment row's inline start that tells its direction,
 * the same edge the app's commitment row draws: offers in the primary tone,
 * requests in the information tone. The state chips are unchanged.
 */
export function directionEdgeClass(direction: CommitmentReadModel["direction"]): string {
  return direction === "REQUEST"
    ? "border-s-[3px] border-s-information-base"
    : "border-s-[3px] border-s-primary-base";
}

export function shortAddress(address: string | null | undefined): string {
  if (!address) return "";
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/**
 * The garden whose pool a Confirm queue row's commitment lives in, when that
 * is not the acting garden's own: its name, or its short address while the
 * gardens list has not answered. Null when the row is the acting garden's own
 * pool, which the header (or the section's heading) already declares.
 */
export function otherPoolGardenLabel(row: {
  garden: string;
  poolGarden?: string | null;
  poolGardenName?: string | null;
}): string | null {
  if (!row.poolGarden || row.poolGarden.toLowerCase() === row.garden.toLowerCase()) return null;
  return row.poolGardenName || shortAddress(row.poolGarden);
}

/**
 * Unix seconds → the locale's short date, with the year only when it isn't
 * this one (PRD-1025 D3), or the fallback when absent.
 */
export function formatUnixDate(
  value: bigint | number | null | undefined,
  locale: string,
  fallback = ""
): string {
  if (value === null || value === undefined) return fallback;
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return fallback;
  const date = new Date(seconds * 1000);
  const thisYear = date.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    ...(thisYear ? {} : { year: "numeric" as const }),
  }).format(date);
}

const WEI_PER_G = 10n ** 18n;

/** Cents as dollars, the way the steward's locale writes money. */
export function formatUsd(cents: bigint, locale: string): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency: "USD" }).format(
    Number(cents) / 100
  );
}

/**
 * Dollars for a summary figure read at today's rate: whole dollars from $100,
 * where cents would claim a precision the rate doesn't have, cents below.
 */
export function formatUsdSummary(cents: bigint, locale: string): string {
  const digits = cents >= 10_000n ? 0 : 2;
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(Number(cents) / 100);
}

/** A G$ amount in whole G$, grouped the way the steward's locale groups numbers. */
export function formatGoodDollars(wei: bigint, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(
    Number(wei / WEI_PER_G)
  );
}

/** A G$ amount shortened the way the locale shortens numbers (12.4M), for a figure beside dollars. */
export function formatGoodDollarsCompact(wei: bigint, locale: string): string {
  return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(
    Number(wei / WEI_PER_G)
  );
}

/**
 * The Confirm queue's eligibility chip: ordinary, the reader's own, this
 * garden's fallback, or the Green Goods team's. Kept beside the other pool
 * chips so the queue and the commitment dialog read the same words.
 */
export function confirmEligibilityChip(
  eligibility: ConfirmQueueEligibility,
  formatMessage: FormatMessage
): { variant: "success" | "warning"; label: string } {
  if (eligibility === "ORDINARY") {
    return {
      variant: "success",
      label: formatMessage({
        id: "hub.review.confirm.eligibility.ordinary",
        defaultMessage: "Ready to confirm",
      }),
    };
  }
  if (eligibility === "OWN") {
    return {
      variant: "success",
      label: formatMessage({
        id: "hub.review.confirm.eligibility.own",
        defaultMessage: "Yours to confirm",
      }),
    };
  }
  if (eligibility === "POOL_FALLBACK") {
    return {
      variant: "warning",
      label: formatMessage({
        id: "hub.review.confirm.eligibility.garden",
        defaultMessage: "Needs a steward step-in",
      }),
    };
  }
  return {
    variant: "warning",
    label: formatMessage({
      id: "hub.review.confirm.eligibility.protocol",
      defaultMessage: "Needs the Green Goods team",
    }),
  };
}

/**
 * What a creation still on this device says in its row's one pill (DL-110): an act in
 * flight first, then the shared queue states where one fits ("Confirming" while a send on
 * record may still land, "Not sent" while it waits here, "Didn't send" once a send failed),
 * and the pool's own words for a retained reward and a wait for membership.
 */
export function queuedCreationPill(
  row: Pick<
    PendingCommitmentCreation,
    | "settlementDeferred"
    | "hasRecordedSend"
    | "failed"
    | "waitingForMembership"
    | "waitingForSettlementAccount"
  >,
  phase: TxActPhase["status"],
  formatMessage: FormatMessage
): { pending?: CommitmentRowPending; status?: { label: string; tone: ChipVariant } } {
  if (phase === "signing") {
    return { status: { label: formatMessage(SEND_STAGE_WORDS.wallet.label), tone: "info" } };
  }
  if (phase === "confirming") return { pending: "confirming" };
  if (phase === "confirmed") {
    return {
      status: {
        label: formatMessage({
          id: "hub.garden.pool.queued.sentShort",
          defaultMessage: "Sent",
        }),
        tone: "success",
      },
    };
  }
  if (phase === "failed") return { pending: "sendFailed" };
  if (row.settlementDeferred) {
    return {
      status: {
        label: formatMessage({
          id: "app.pool.queued.settlementDeferred",
          defaultMessage: "G$ reward deferred",
        }),
        tone: "info",
      },
    };
  }
  if (row.hasRecordedSend) return { pending: "confirming" };
  if (row.failed) return { pending: "sendFailed" };
  if (row.waitingForMembership) {
    return {
      status: {
        label: formatMessage({
          id: "hub.garden.pool.queued.waiting",
          defaultMessage: "Needs membership",
        }),
        tone: "info",
      },
    };
  }
  if (row.waitingForSettlementAccount) {
    return {
      status: {
        label: formatMessage({
          id: "hub.garden.pool.queued.needsSettlement",
          defaultMessage: "Needs settlement account",
        }),
        tone: "info",
      },
    };
  }
  return { pending: "notSent" };
}
