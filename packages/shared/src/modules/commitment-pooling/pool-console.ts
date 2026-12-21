/**
 * Pool console model
 *
 * The steward's read of one pool (uiux-spec §6.2, W7): what the pool is
 * doing, the one season and the campaigns beside it, what needs the steward,
 * and which rows the Open · Confirmed · Past chips hold. One answer derived
 * from the read models, so the view's cards render from it instead of each
 * re-asking the record.
 *
 * The status names say what is true for members, never the on-chain word
 * (`hifi/screens/admin.ts` W7 pool chip): the view maps them to copy.
 *
 * @module modules/commitment-pooling/pool-console
 */

import { selectPoolClosureEligibility } from "./selectors";
import { selectDueLiveCommitments } from "./steward-selectors";
import type { CommitmentCycleRecord, CommitmentPoolRecord, CommitmentReadModel } from "./types";

// The voucher console is part of the steward's read of a pool (PRD-1297
// surface 6): its model sits beside this one and is published through it.
export {
  parseVoucherAmount,
  allowanceRefusalOf,
  selectAllowanceRaise,
  selectCanApproveBooking,
  selectReturnProposal,
  selectVoucherAcceptanceChecks,
  selectVoucherAskStage,
  UNAVAILABLE_VOUCHER_CONSOLE,
} from "./voucher-console";
// So is the issuer's standing approval of an offer's bookings (PRD-1598).
export {
  type StandingApprovalTerms,
  standingApprovalCovers,
  validStandingApprovalTerms,
  type VoucherStandingApproval,
} from "./voucher-standing-approval";
// Accept and Start says how long the member's fallback start waits (DL-193).
export { VOUCHER_START_FALLBACK_SECONDS } from "./voucher-start";
// So is the confirmer rule a steward can rewrite on copies nobody has taken (Edit Confirmers).
export {
  type ConfirmerEditCopy,
  type ConfirmerRule,
  confirmerRuleError,
  sameConfirmerRule,
} from "./confirmer-edit";
// Bulk promise cancellation shares the pool console leaf with Edit Confirmers.
export { CANCEL_BUNDLE_SIZE, isCancelableCommitment } from "./copy-edit-send";
export type { CancelProgress } from "./copy-edit-send";
export type {
  IssuerSafeThreshold,
  VoucherAcceptanceChecks,
  VoucherAsk,
  VoucherAskStage,
  VoucherBooking,
  VoucherConsoleSnapshot,
  VoucherAllowanceRefusal,
  VoucherIssuerReserve,
  VoucherVisitReportEntry,
} from "./voucher-console";
// A visit report's day check, for Report Visit's form (PRD-1668).
export { isVisitDay } from "./voucher-visit-report";
// A promise's voucher outcomes, for its inspector (PRD-1323).
export type { CommitmentRewardOutcome, CommitmentVoucherOutcomes } from "./voucher-outcomes";

export type PoolConsoleStatus =
  | "unregistered"
  | "not-ready"
  | "ready"
  | "open"
  | "paused"
  | "closed"
  | "composted"
  | "unknown";

export interface PoolConsoleModel {
  status: PoolConsoleStatus;
  /** The app-side preflight: charter written, non-zero cap. The chain checks the same two. */
  readiness: { charter: boolean; cap: boolean };
  /** First-run setup is offered until the pool has been marked ready. */
  canSetUp: boolean;
  /** The one non-terminal season, Seeded or Open. */
  season: CommitmentCycleRecord | null;
  /** Non-terminal campaigns, any number, beside the season. */
  campaigns: CommitmentCycleRecord[];
  /** Reconciled, Composted or Cancelled cycles, newest first. */
  finishedCycles: CommitmentCycleRecord[];
  /** A Ready or Open pool with no season running may seed one. */
  canSeedSeason: boolean;
  /** Campaigns need an Open pool. */
  canStartCampaign: boolean;
  closure: ReturnType<typeof selectPoolClosureEligibility>;
  /** Live and past their due: each carries Expire now. */
  dueLive: CommitmentReadModel[];
  /**
   * What the recovery count counts, in list order: a live commitment that is
   * disputed or past its due, each once.
   */
  needsRecovery: CommitmentReadModel[];
  counts: { claimsWaiting: number; needsRecovery: number; pastDue: number };
  groups: {
    open: CommitmentReadModel[];
    confirmed: CommitmentReadModel[];
    past: CommitmentReadModel[];
  };
  isPaused: boolean;
}

const TERMINAL_CYCLE_STATES = new Set<string>(["RECONCILED", "COMPOSTED", "CANCELLED"]);
const LIVE_COMMITMENT_STATES = new Set<string>([
  "OFFERED",
  "REQUESTED",
  "ACCEPTED",
  "READY_FOR_CONFIRMATION",
  "DISPUTED",
]);

function statusOf(pool: CommitmentPoolRecord | null): PoolConsoleStatus {
  if (!pool) return "unregistered";
  switch (pool.state) {
    case "NOT_READY":
      return "not-ready";
    case "READY":
      return "ready";
    case "OPEN":
      return "open";
    case "PAUSED":
      return "paused";
    case "CLOSED":
      return "closed";
    case "COMPOSTED":
      return "composted";
    default:
      return "unknown";
  }
}

export function selectPoolConsoleModel(input: {
  pool: CommitmentPoolRecord | null;
  cycles: readonly CommitmentCycleRecord[];
  commitments: readonly CommitmentReadModel[];
  pendingClaimCount: number;
  /** Unix seconds. */
  now: bigint;
}): PoolConsoleModel {
  const { pool, cycles, commitments } = input;
  const status = statusOf(pool);
  const readiness = {
    charter: Boolean(pool?.charterCID && pool.charterCID.trim().length > 0),
    cap: (pool?.providerOpenCommitmentCap ?? 0n) > 0n,
  };
  const live = cycles.filter((row) => !TERMINAL_CYCLE_STATES.has(row.state ?? ""));
  const seasons = live.filter((row) => row.cycleType === "SEASON");
  const season =
    seasons.find((row) => row.cycleId === pool?.openSeasonCycleId) ??
    seasons.find((row) => row.state === "OPEN") ??
    seasons[0] ??
    null;
  const campaigns = live
    .filter((row) => row.cycleType === "CAMPAIGN")
    .sort((left, right) => Number(left.cycleId - right.cycleId));
  const finishedCycles = cycles
    .filter((row) => TERMINAL_CYCLE_STATES.has(row.state ?? ""))
    .sort((left, right) => Number(right.cycleId - left.cycleId));
  const cycleEndTimes = new Map(cycles.map((row) => [row.cycleId.toString(), row.endTime]));
  const dueLive = selectDueLiveCommitments({ commitments, cycleEndTimes, now: input.now });
  const open = commitments.filter((row) => LIVE_COMMITMENT_STATES.has(row.onchainState));
  const confirmed = commitments.filter(
    (row) => row.onchainState === "FULFILLED" || row.derivedState === "RECONCILED"
  );
  const past = commitments.filter(
    (row) => row.onchainState === "CANCELLED" || row.onchainState === "EXPIRED"
  );
  const dueIds = new Set(dueLive.map((row) => row.id));
  const needsRecovery = open.filter((row) => row.onchainState === "DISPUTED" || dueIds.has(row.id));
  return {
    status,
    readiness,
    canSetUp: status === "not-ready",
    season,
    campaigns,
    finishedCycles,
    canSeedSeason: (status === "ready" || status === "open") && season === null,
    canStartCampaign: status === "open",
    closure: selectPoolClosureEligibility({
      liveCommitmentCount: pool?.liveCommitmentCount ?? 0n,
      nonTerminalCycleCount: pool?.nonTerminalCycleCount ?? 0n,
    }),
    dueLive,
    needsRecovery,
    counts: {
      claimsWaiting: input.pendingClaimCount,
      needsRecovery: needsRecovery.length,
      pastDue: dueLive.length,
    },
    groups: { open, confirmed, past },
    isPaused: status === "paused",
  };
}

/**
 * How a cycle ends, as its steward may act on it now. An Open cycle ends
 * (`closeCycle`, to Reconciled) once nothing in it is live; until then the
 * steward is told how many commitments still hold it open. A Reconciled cycle
 * can be archived (`compostCycle`, to Composted), which is final: the
 * certificate composer takes only a Reconciled cycle, so an archived one can no
 * longer be certified. A Seeded cycle only opens or is cancelled, and a
 * finished one has nothing left to do.
 */
export type CycleEndAct =
  | { kind: "end" }
  | { kind: "end-blocked"; liveCommitments: bigint }
  | { kind: "archive" }
  | null;

export function selectCycleEndAct(
  cycle: Pick<CommitmentCycleRecord, "state" | "liveCommitmentCount">
): CycleEndAct {
  if (cycle.state === "OPEN") {
    return cycle.liveCommitmentCount === 0n
      ? { kind: "end" }
      : { kind: "end-blocked", liveCommitments: cycle.liveCommitmentCount };
  }
  if (cycle.state === "RECONCILED") return { kind: "archive" };
  return null;
}
