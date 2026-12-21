import type { CommitmentCycleNameMap } from "../../commitment-pooling/useCommitmentCycleNames";
import type { SettlementActStatus } from "./settlement-controller.types";
import type { PoolPayouts } from "./usePoolPayouts";
import type { PoolUsdcPayouts } from "./usePoolUsdcPayouts";
import type { CommitmentMetadataMap } from "../../commitment-pooling/useCommitmentMetadata";
import type { CommitmentQueueState } from "../../commitment-pooling/useCommitmentQueueState";
import type { CommitmentReasonResolution } from "../../commitment-pooling/useCommitmentReason";
import type { MarkReadyStatus } from "../../commitment-pooling/useCommitmentWorkDecisions";
import type { PoolCharterResolution } from "../../commitment-pooling/usePoolCharter";
import type { selectCommitmentActPermissions } from "../../../modules/commitment-pooling/commitment-act-permissions";
import type {
  ConfirmQueueEligibility,
  ConfirmRowState,
} from "../../../modules/commitment-pooling/confirm-queue";
import type {
  CommitmentSeat,
  selectConfirmationEligibility,
} from "../../../modules/commitment-pooling/selectors";
import type { selectPoolConsoleModel } from "../../../modules/commitment-pooling/pool-console";
import type { selectPromiseKeptRate } from "../../../modules/commitment-pooling/disclosure";
import type {
  CommitmentCycleRecord,
  CommitmentDetail,
  CommitmentEventRecord,
  CommitmentPoolRecord,
  CommitmentPoolingAvailability,
  CommitmentReadModel,
  HexString,
  PoolClaimRequestRow,
} from "../../../modules/commitment-pooling/types";
import type { TxActPhase } from "../../../modules/transactions/act-phase";
import type {
  ClaimantStanding,
  ClaimDecision,
  ClaimDecisions,
} from "../../../modules/commitment-pooling/waiting-for-approval";
import type {
  RequestRewardAct,
  RequestRewardAvailability,
  RequestVoucherReward,
} from "../../../modules/commitment-pooling/request-voucher-reward";
import type { Address } from "../../../types/domain";
import type { EASGardenAssessment } from "../../../types/eas-responses";
import type {
  VoucherAsk,
  VoucherBooking,
  VoucherConsoleSnapshot,
  VoucherIssuerReserve,
  VoucherVisitReportEntry,
} from "../../../modules/commitment-pooling/voucher-console";
import type { UploadPolicyPrompt } from "../../work/useUploadPolicy";
import type { VoucherStartOutcome } from "../../../modules/commitment-pooling/voucher-start";
import type { CommitmentWorkDecision } from "../../../modules/commitment-pooling/work-decisions";
import type { ConfirmationProgress } from "../../../modules/commitment-pooling/confirm-progress";
import type { VoucherStartProgress } from "./useVoucherStart";
import type { StandingApprovalLookup } from "./useVoucherStandingApprovals";
import type { StandingApprovalTerms } from "../../../modules/commitment-pooling/voucher-standing-approval";

/**
 * How an Accept and Start ended once the acceptance went: the start's own ending, or, when no
 * start could follow, `acceptanceWaiting` for a Safe proposal its signers still have to approve
 * and `acceptanceConfirming` for a wallet answer with no receipt yet, which may still land.
 */
export type VoucherAcceptAndStartOutcome =
  | VoucherStartOutcome
  | "acceptanceWaiting"
  | "acceptanceConfirming";
import type { CommitmentMetadataV1 } from "../../../modules/commitment-pooling/metadata";
import type {
  PoolFundingSnapshot,
  PoolFundingTransferBlock,
} from "../../../modules/commitment-pooling/pool-funding";

export interface PoolFundingControllerView {
  snapshot: PoolFundingSnapshot | null;
  isLoading: boolean;
  isFetching: boolean;
  isRefetching: boolean;
  isError: boolean;
  hasStaleBalance: boolean;
  lastReadAt: number | null;
  ledgerReadAt: number | null;
  refetch: () => Promise<unknown>;
}

export interface PoolConsoleActs {
  pause: (reason: string) => Promise<HexString>;
  resume: () => Promise<HexString>;
  closePool: () => Promise<HexString>;
  compostPool: () => Promise<HexString>;
  reopenPool: (toOpen: boolean) => Promise<HexString>;
  cancelCycle: (cycleId: bigint, reason: string) => Promise<HexString>;
  closeCycle: (cycleId: bigint) => Promise<HexString>;
  compostCycle: (cycleId: bigint) => Promise<HexString>;
  expire: (commitmentId: bigint) => Promise<HexString>;
  acceptClaim: (commitmentId: bigint, claimant: Address) => Promise<HexString>;
  /**
   * Accept a voucher booking through `acceptServiceClaim`, naming the member's exact consent. `now`
   * is the clock the steward's checks were read against; the act reads them again on the chain's
   * time as it starts, never earlier than `now`, and refuses before the wallet while one fails.
   */
  acceptServiceClaim: (ask: VoucherAsk, now: number) => Promise<HexString>;
  /**
   * Accept and Start (DL-193): accept the booking as `acceptServiceClaim` does, then send its
   * start from the steward's own wallet, recording the activation and sending it to the escrow.
   * A failed acceptance throws; a start that doesn't go resolves with how it ended, since the
   * booking stays accepted and the member's fallback covers it.
   */
  acceptAndStartBooking: (ask: VoucherAsk, now: number) => Promise<VoucherAcceptAndStartOutcome>;
  declineClaim: (commitmentId: bigint, claimant: Address, reason: string) => Promise<HexString>;
  /** Send a creation still queued on this device, as the steward's own tap. */
  retryQueued: (jobId: string) => Promise<void>;
  /** Remove a queued creation. The queue refuses one whose send may be on chain. */
  discardQueued: (jobId: string) => Promise<void>;
  /** Send a group's copies still waiting in this steward's queue, as they were built. */
  finishCreating: (
    displayGroupId: string
  ) => Promise<"sent" | "left" | "none" | "blocked" | "expired">;
}

/** Where a single-signature act started from a row stands. */
export type { TxActPhase };
/** A decision on an ask this visit, shared by the Pool tab and the inspector. */
export type { ClaimantStanding, ClaimDecision, ClaimDecisions };

export interface PoolConsoleController {
  chainId: number;
  garden: Address;
  viewer?: Address;
  isOnline: boolean;
  availability: CommitmentPoolingAvailability;
  pool:
    | (CommitmentPoolRecord & {
        promiseKeptRate: ReturnType<typeof selectPromiseKeptRate>;
      })
    | null;
  poolId?: bigint;
  model: ReturnType<typeof selectPoolConsoleModel>;
  /**
   * The chain's clock the model was read on (Unix seconds). A season or campaign reads on it
   * (`cycleStanding`, DL-162), so the Hub calls an Open cycle past its end Ended, as the app does.
   */
  now: bigint;
  cycles: CommitmentCycleRecord[];
  cycleNames: CommitmentCycleNameMap["byCycleId"];
  commitments: CommitmentReadModel[];
  /** Ids of the promises whose next act is this steward's own ("Needs you"), not an option. */
  waitingOnYou: ReadonlySet<string>;
  titles: CommitmentMetadataMap["byCID"];
  claims: PoolClaimRequestRow[];
  charter: PoolCharterResolution;
  pauseReason: CommitmentReasonResolution;
  pendingCreates: CommitmentQueueState["pendingCreates"];
  /** Rows for the pool list, including confirmed sends their index has yet to show. */
  queuedCreationRows: CommitmentQueueState["pendingCreates"];
  /** Each display group's copies still waiting in this steward's queue, by job id. */
  queuedGroupCopies: ReadonlyMap<string, readonly string[]>;
  /** The group Finish Creating is sending, while it is. */
  finishingGroupId: string | null;
  queueUnavailable: boolean;
  funding: PoolFundingControllerView;
  /** Kept promises this garden still owes a G$ payout, and the act that pays them together. */
  payouts: PoolPayouts;
  /** Kept promises that still owe USDC from the garden's Safe, and the one payment that pays them. */
  usdcPayouts: PoolUsdcPayouts;
  acts: PoolConsoleActs;
  /** Where an Approve started from this claimant's row stands, here or in the inspector. */
  claimPhase: (commitmentId: bigint, claimant: Address) => TxActPhase;
  /** What the steward decided on asks this visit, by `claimActKey`. */
  claimDecisions: ClaimDecisions;
  /** An approval is with the wallet or the chain, from this card or the inspector. */
  claimInFlight: boolean;
  /** This ask's two Accept and Start sends; idle for other asks, so sends never cross dialogs. */
  voucherStartFor: (commitmentId: bigint, buyer: Address) => VoucherStartProgress;
  /** Where Resume Pool stands. */
  resumePhase: TxActPhase;
  /** Where the send started from this queued row stands. */
  queuedPhase: (jobId: string) => TxActPhase;
  isActing: boolean;
  isLoading: boolean;
  isError: boolean;
  /** A refresh failed while an earlier read is still on screen. */
  refreshFailed: boolean;
  /** When the pool on screen was read, in milliseconds since the epoch. */
  readAt: number;
  refetch: () => Promise<unknown[]>;
}

/**
 * The issuer's acts on its bookings and reserve: Safe files for the issuer's Safe on the voucher
 * network, a retried transfer anyone may send, and Report Visit from the steward's own account.
 */
export interface VoucherConsoleActs {
  /** `setStandingApproval` for the ask's offer, up to its terms; it is not acceptance. */
  approveOffer: (ask: VoucherAsk, terms: StandingApprovalTerms) => Promise<void>;
  /**
   * `attachEvidence` with the report, crediting the lead provider, then `submitForConfirmation`, as
   * one request where the wallet allows. Any pool steward may report; an unsent report only sends.
   */
  reportVisit: (booking: VoucherBooking, entry?: VoucherVisitReportEntry) => Promise<void>;
  /** `authorizeReturn`: the most that can come back; the holder still decides the split. */
  proposeReturn: (booking: VoucherBooking, refund: bigint) => Promise<void>;
  /**
   * The same transfer again; it can't be sent twice. One tap from its row, so a failure is
   * reported through the shared toast rather than thrown, and the row stays to try again.
   */
  retryTransfer: (booking: VoucherBooking) => Promise<void>;
  /** The reserve's allowance for promised rewards; it creates no vouchers. */
  raiseAllowance: (reserve: VoucherIssuerReserve, allowance: bigint) => Promise<void>;
}

/** What the voucher console reads for a garden's pool, and the issuer's acts on it. */
export interface VoucherConsoleView {
  snapshot: VoucherConsoleSnapshot;
  /** True while the first voucher console read is actively fetching, so views do not flash an error. */
  isLoading?: boolean;
  /** True when a refresh failed after retries while showing the last observed voucher snapshot. */
  refreshFailed?: boolean;
  /**
   * The clock acceptance checks read against, in seconds: the chain's time, never before the
   * read's own, ticking past each ask's acceptance deadline while the console stays open.
   */
  now: number;
  /** The booking a pending ask asked for, when the ask is a voucher booking. */
  askFor: (commitmentId: bigint, buyer: Address) => VoucherAsk | undefined;
  /** The booking under way on an offer, if one is. */
  bookingFor: (commitmentId: bigint) => VoucherBooking | undefined;
  standingApprovalFor: StandingApprovalLookup;
  acts: VoucherConsoleActs;
  uploadPolicy?: UploadPolicyPrompt | null; // Report Visit's upload-policy prompt
}

// The projection owns the list; re-exported so the queue's callers keep one import.
export type { ConfirmQueueEligibility };

export interface ConfirmQueueRow {
  commitment: CommitmentReadModel;
  /** The garden whose authority the act uses: the party garden, or the fallback garden. */
  garden: Address;
  gardenName: string;
  eligibility: ConfirmQueueEligibility;
  title: string | null;
  poolGarden?: Address | null;
  /** The pool's garden by name, when the commitment lives outside the confirming garden. */
  poolGardenName?: string | null;
  canDispute?: boolean;
  /** Where the row stands this visit: waiting, confirmed or queued here, or settled elsewhere. */
  state: ConfirmRowState;
  /** Published promises in the group this copy belongs to; null when it belongs to none. */
  groupSize: number | null;
}

export interface ReviewConfirmQueueActs {
  confirm: (row: ConfirmQueueRow) => Promise<string>;
  /**
   * Confirms several rows as few signatures as the sender allows: only the rows that
   * `canConfirmTogether`, one confirmation per promise. Every row of a promise that went out, or
   * stays queued here, takes that outcome in place; one that didn't go stays waiting. Resolves
   * with each promise's progress, and never rejects for a send that didn't go.
   */
  confirmMany: (rows: readonly ConfirmQueueRow[]) => Promise<ConfirmationProgress[]>;
  notYet: (row: ConfirmQueueRow, reason: string) => Promise<HexString>;
}

export interface ReviewConfirmQueueController {
  rows: ConfirmQueueRow[];
  isOnline: boolean;
  isLoading: boolean;
  isError: boolean;
  isConfirming: boolean;
  /** Several confirmations are on their way from one press. */
  isConfirmingSeveral: boolean;
  /** While they are: which of the signatures they take the wallet is on. */
  severalProgress: { step: number; total: number } | null;
  isDisputing: boolean;
  /** Whether a row can go with others: an ordinary or own row still waiting. */
  canConfirmTogether: (row: ConfirmQueueRow) => boolean;
  /** How many signatures confirming `count` promises together takes, as this sender sends now. */
  signaturesFor: (count: number) => number;
  /**
   * Whether a pass's bundle itself was refused or past its ceilings, so the next pass asks once
   * per promise. A promise turned down before anything was asked doesn't count.
   */
  bundleWentWrong: (progress: readonly ConfirmationProgress[]) => boolean;
  acts: ReviewConfirmQueueActs;
}

export type DisputeResolutionKey = "RESTORE_PREVIOUS" | "FULFILLED" | "CANCELLED" | "EXPIRED";

export interface CommitmentDialogActs {
  cancel: (reason: string) => Promise<HexString>;
  markReady: (reason: string) => Promise<HexString>;
  sendForConfirmation: () => Promise<string>;
  attachAssessment: (assessmentUID: HexString) => Promise<HexString>;
  raiseDispute: (reason: string) => Promise<HexString>;
  resolveDispute: (resolution: DisputeResolutionKey, reason: string) => Promise<HexString>;
  expire: () => Promise<HexString>;
  confirmOrdinary: () => Promise<string>;
  confirmFallback: (reason: string) => Promise<HexString>;
  acceptClaim: (claimant: Address) => Promise<HexString>;
  declineClaim: (claimant: Address, reason: string) => Promise<HexString>;
  syncWorkDecisions: () => Promise<HexString>;
}

export interface CommitmentWorkReconciliation {
  candidates: CommitmentWorkDecision[];
  count: number;
  /** The next catch-up call: at most MAX_WORK_DECISIONS_PER_SYNC decisions. */
  decisionUIDs: HexString[];
  readAvailable: boolean;
  isLoading: boolean;
  isError: boolean;
  pendingReadback: boolean;
  succeeded: boolean;
  readbackStatus: "idle" | "pending" | "succeeded" | "unavailable" | "needsFreshReview";
  unavailableReadback: boolean;
  needsFreshReview: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
}

export interface CommitmentDialogController {
  chainId: number;
  garden: Address;
  viewer?: Address;
  isOnline: boolean;
  availability: CommitmentPoolingAvailability;
  commitment: CommitmentReadModel | null;
  detail: CommitmentDetail | null;
  title: string | null;
  note: string | null;
  /** The promise's metadata document: its group and the reward as set, when it has them. */
  metadata: CommitmentMetadataV1 | null;
  /**
   * Whether the promise's reward and confirmers change from its group's inspector rather than
   * here (`editsTermsFromGroup`, PRD-1548): true while the pool lists it in a group or the group
   * has copies queued on this device, false for a promise on its own (a group's lone surviving
   * copy included), null while its words or the pool's are still being read.
   */
  editsTermsFromGroup: boolean | null;
  cycle: CommitmentCycleRecord | null;
  events: CommitmentEventRecord[];
  disputeReason: CommitmentReasonResolution;
  cancelReason: CommitmentReasonResolution;
  assessments: EASGardenAssessment[];
  assessmentsLoading: boolean;
  activeContributors: Address[];
  seat: CommitmentSeat | null;
  isLocalSteward: boolean;
  isProtocolSteward: boolean;
  onRoster: boolean;
  poolPaused: boolean;
  ordinaryReachable: boolean;
  confirmation: ReturnType<typeof selectConfirmationEligibility>;
  isDue: boolean;
  hasPendingJob: boolean;
  can: ReturnType<typeof selectCommitmentActPermissions>;
  markReadyStatus: MarkReadyStatus;
  reconciliation: CommitmentWorkReconciliation;
  acts: CommitmentDialogActs;
  /** Where an Approve started from this claimant's row stands, here or on the Pool tab. */
  claimPhase: (claimant: Address) => TxActPhase;
  /** What the steward decided on asks this visit, by `claimActKey`, shared with the Pool tab. */
  claimDecisions: ClaimDecisions;
  /** An approval is with the wallet or the chain, from here or the Pool tab. */
  claimInFlight: boolean;
  /** What an asker already holds in the pool and has kept there; null until the pool is read. */
  claimantStanding: (claimant: Address) => ClaimantStanding | null;
  /** Where Send for Confirmation stands. */
  sendPhase: TxActPhase;
  /** Where this reader's Confirm Kept stands, once the review has sent it (PRD-1205). */
  confirmPhase: TxActPhase;
  isActing: boolean;
  isLoading: boolean;
  isError: boolean;
  /** A refresh failed while an earlier read is still on screen. */
  refreshFailed: boolean;
  /** When the record on screen was read, in milliseconds since the epoch. */
  readAt: number;
  unavailable: boolean;
  notFound: boolean;
  refetch: () => Promise<unknown[]>;
}

export type * from "./settlement-controller.types";

export type ProtocolFundingDisplayState =
  | "queued"
  | "dispatched"
  | "acknowledgement-pending"
  | "confirmed"
  | "failed"
  | "cancelled"
  | "unknown";

export interface ProtocolFundingRow {
  id: string;
  disbursementId: bigint;
  /** The garden receiving the transfer; its recipient is that garden's Celo account. */
  garden?: Address | null;
  recipient: Address;
  amount: bigint;
  state: ProtocolFundingDisplayState;
  executionKey: HexString | null;
  canDispatch: boolean;
  canRetry: boolean;
  canRequeue: boolean;
  canCancel: boolean;
  /** Why this row's dispatch or resend is held, when the protocol Safe can't send it yet. */
  sendBlock?: PoolFundingTransferBlock | null;
}

export interface ProtocolFundingOperationsController {
  chainId: number;
  viewer?: Address;
  protocolGarden: Address | null;
  targetGarden: Address | null;
  isOnline: boolean;
  canQueueFunding: boolean;
  canDispatchOrRetry: boolean;
  canRequeueOrCancel: boolean;
  authorityResolved: boolean;
  showOperations: boolean;
  sourceFunding: PoolFundingControllerView;
  targetFunding: PoolFundingControllerView;
  rows: ProtocolFundingRow[];
  lastAct: SettlementActStatus | null;
  isActing: boolean;
  queueFunding: (garden: Address, amount: bigint) => Promise<HexString>;
  dispatch: (disbursementId: bigint) => Promise<HexString>;
  retry: (disbursementId: bigint) => Promise<HexString>;
  requeue: (disbursementId: bigint) => Promise<HexString>;
  cancel: (disbursementId: bigint, reason: string) => Promise<HexString>;
  refetch: () => Promise<unknown>;
}

export type {
  RequestRewardAct,
  RequestRewardAvailability,
  RequestRewardBlock,
  RequestVoucherReward,
} from "../../../modules/commitment-pooling/request-voucher-reward";

/** A request's TSV reward in its inspector, and the viewer's acts on it (PRD-1678). */
export interface RequestVoucherRewardView {
  reward: RequestVoucherReward | null;
  isReading: boolean;
  readFailed: boolean;
  refetch: () => void;
  viewer: Address | null;
  availability: Record<RequestRewardAct, RequestRewardAvailability>;
  /** Sends `act` from the viewer's wallet; resolves once it lands, or a Safe proposal is made. */
  run: (act: RequestRewardAct) => Promise<void>;
  running: RequestRewardAct | null;
}
