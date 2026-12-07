/**
 * The steward's voucher console (PRD-1297 surface 6, the `SIssuer` screen of
 * PRD-1299): the voucher bookings asked in a garden's pool, the bookings under
 * way on its offers, and the issuer's own reserve, as the Promises console
 * reads them.
 *
 * A booking moves in one order: the member agrees to the exact terms, their
 * escrow setup reaches the issuer, the issuer approves that exact booking (a
 * collective from its Safe, a member issuer from their own account), the
 * member deposits, the deposit's result reaches Green Goods, and the pool's
 * steward accepts through `acceptServiceClaim`. Approving and accepting are
 * separate acts by separate parties, so they never share a word.
 * The acceptance checks are the ones the chain enforces
 * (`VoucherRedemptionModule.validateVoucherServiceAcceptance`), so the Hub
 * never offers an Accept the contract would refuse.
 *
 * Amounts are the voucher token's units, a voucher being 10^decimals of them;
 * times are seconds.
 *
 * @module modules/commitment-pooling/voucher-console
 */

import { parseUnits, type Hex } from "viem";
import type { Address } from "../../types/domain";
import type { IssuerSafeThreshold } from "./service-access-wallet-types";

interface VoucherIssuerBase {
  /** How members know the issuer: "Tech and Sun", "Green Goods", "Teo Alves". */
  name: string;
  /** The voucher network the issuer's token and approving account live on. */
  chainId: number;
  /** A voucher is 10^decimals of the token's units. */
  decimals: number;
}

/** A collective issues through its Safe on the voucher network, which approves each booking and proposes returns. */
interface CollectiveVoucherIssuer extends VoucherIssuerBase {
  kind: "collective";
  /** Collective writes are reviewed exports, not submitted transactions. */
  execution?: "safe-file";
  safe: Address;
}

/**
 * A member issues from their own account (PRD-1299 slice 2): they approve each booking there,
 * then the pool's steward accepts it. No steward can approve for a member.
 */
interface MemberVoucherIssuer extends VoucherIssuerBase {
  kind: "individual";
  execution?: never;
  account: Address;
}

/** The kinds are the voucher wallet's (`VoucherIssuer` in `service-access-wallet-types`). */
export type VoucherIssuer = CollectiveVoucherIssuer | MemberVoucherIssuer;

export interface VoucherTermsVersion {
  revision: bigint;
  termsHash: Hex;
}

export interface VoucherAskSetup {
  setupId?: Hex;
  authorizationHash?: Hex;
  /** Canonical approval when its historical timestamp is not available. */
  issuerApproved?: boolean;
  /** What the member deposits for the booking. */
  voucherUnits: bigint;
  /** When the issuer's Safe approved this exact booking; null until it does. */
  approvedAt: number | null;
  /** What the escrow holds for the booking now. */
  depositedUnits: bigint;
  /** The deposit's result has reached Green Goods, where acceptance reads it. */
  depositConfirmed: boolean;
  /** The last second the pool's steward can accept, in source time: 7 days from agreeing by default. */
  acceptBy: number;
  /**
   * About what sending the booking's start to the escrow costs the steward who accepts it, in the
   * source chain's native units; null while unquoted. The send itself pays its own fresh quote.
   */
  startFee?: bigint | null;
}

/** One voucher booking asked on a service offer in the pool: a pending service claim. */
export interface VoucherAsk {
  /** Approval and source acceptance wait while any route endpoint is paused. */
  paused?: boolean;
  commitmentId: bigint;
  /** The member who asked: the pending claim's claimant. */
  buyer: Address;
  /** The member's exact consent, which the acceptance names. */
  claimHash: Hex;
  /** The terms the member agreed to, and the offer's terms now. */
  agreed: VoucherTermsVersion;
  current: VoucherTermsVersion;
  agreedAt: number | null;
  issuer: VoucherIssuer;
  /** The booking's escrow setup, once it reaches the issuer; null before. */
  setup: VoucherAskSetup | null;
}

/**
 * A visit as the steward reports it: evidence for the final split, never a transfer. Hub days
 * are undated passes, so the day of the visit is the one the report records.
 */
export interface VoucherVisitReport {
  /** The day of the visit, as the steward entered it: `YYYY-MM-DD`. */
  visitedOn: string;
  checkedIn: boolean;
  usableHours: number;
  ofHours: number;
  photos: number;
  note?: string;
}

/** What the steward enters to report a visit; the day's hours come from the booking. */
export interface VoucherVisitReportEntry {
  visitedOn: string;
  checkedIn: boolean;
  usableHours: number;
  photos: readonly File[];
  note?: string;
}

export type VoucherBookingService =
  | {
      kind: "units";
      units: bigint;
      label: string;
      returnLimit: bigint | null;
      returnCeiling?: bigint;
    }
  /**
   * A hub day: an undated pass of `hours`, whose report is due once the booking has started and
   * null until the steward reports it. `sent` is true once the promise is ReadyForConfirmation:
   * only then is the visit fully reported, since a report whose send didn't go leaves the member
   * unable to confirm. The return range is the escrow's, as on a units booking: a visit reported
   * cut short waits on the issuer's Propose Return, which raises the ceiling within the limit.
   */
  | {
      kind: "visit";
      hours: number;
      report: VoucherVisitReport | null;
      sent: boolean;
      returnLimit: bigint | null;
      returnCeiling: bigint;
      /**
       * Whether the issuer authorized a return at all, even at zero (`RedemptionReturnAuthorized`):
       * the escrow keeps only the ceiling. Absent where unread, when a ceiling above zero says it.
       */
      returnAuthorized?: boolean;
    }
  | { kind: "access"; daysUsed: number; daysOf: number };

export type VoucherBookingStage =
  | { kind: "in-progress" }
  /**
   * The service stopped early: the issuer proposes what comes back, within its terms. The
   * escrow keeps the most the issuer has let come back so far as a ceiling that only rises.
   */
  | { kind: "ended-early"; returnLimit: bigint; returnCeiling: bigint; returnAuthorized?: boolean }
  /** A transfer after the final split didn't go through: anyone can retry the same one. */
  | { kind: "return-failed"; units: bigint }
  | { kind: "transfer-failed"; units: bigint }
  | { kind: "transfer-pending"; units: bigint };

/** A booking under way on one of the pool's offers. */
export interface VoucherBooking {
  commitmentId: bigint;
  holder: Address;
  setupId: Hex;
  issuer: VoucherIssuer;
  /** What the booking's escrow holds. */
  voucherUnits: bigint;
  service: VoucherBookingService;
  stage: VoucherBookingStage;
  /**
   * The promise's due date, in seconds: its own, or its cycle's end. Past it anyone may expire
   * the promise (`TerminalLib.expireCommitment`). Null when it has none; absent when unread.
   */
  dueAt?: number | null;
  /** The promise is Accepted or ReadyForConfirmation: the states `expireCommitment` ends. */
  expirable?: boolean;
  /**
   * The promise is Accepted, the one state evidence and its send may land in. A disputed one
   * (`raiseDispute`) refuses both, so neither is offered. Absent where unread.
   */
  accepted?: boolean;
}

export type VoucherReturnBasis =
  | { kind: "usable-hours"; of: number }
  | { kind: "access-days"; of: number };

/**
 * The issuer's published reserve policy: its ceiling and the terms it rests on, pinned by
 * reference and digest in the voucher route (PRD-1600 ruling 5). Missing until it is published,
 * and unreadable when its document can't be fetched or doesn't match its digest.
 */
export type VoucherReservePolicy =
  | { state: "published"; reference: string; digest: Hex }
  | { state: "missing" }
  | { state: "unreadable"; reference: string };

/** The garden's own issuer reserve, kept apart from bookings: what its promised rewards draw on. */
export interface VoucherIssuerReserve {
  issuer: CollectiveVoucherIssuer;
  inReserve: bigint;
  /**
   * Rewards promised from the reserve and not yet sent; they set no vouchers aside. Null when the
   * promised rewards can't be read.
   */
  promised: bigint | null;
  /**
   * What promised rewards may still draw from the reserve. The garden is named when one garden's
   * rewards draw on it; null when every pool's promised rewards share it. The limit is the amount
   * the reserve Safe itself last approved for the reward adapter, null when that approval can't be
   * read. The ceiling is the published policy's reward allowance ceiling, a separate number from
   * issuance, null until a policy states one.
   */
  allowance: { garden: string | null; limit: bigint | null; left: bigint; ceiling: bigint | null };
  openBookings: number;
  /**
   * The returns basis the issuer's live offers share, `"varies"` when they differ, null when no
   * live offer is read.
   */
  terms: { version: bigint; returns: VoucherReturnBasis } | "varies" | null;
  /**
   * The issuer's published ceiling: monitored policy, not enforced on chain. Null until a policy
   * is published and read; Raise Allowance waits on it.
   */
  cap: { issued: bigint; ceiling: bigint | null };
  /** Where the published reserve policy stands; the stories' fixtures leave it out. */
  policy?: VoucherReservePolicy;
  /** A promised reward the allowance can't cover now: it waits, it isn't lost. */
  waitingReward: { recipient: Address; units: bigint; title: string } | null;
}

/**
 * An issuer Safe's signature rule, read from the Safe and never written into
 * copy (PRD-1297 task 13). The shared voucher read owns this shape; the console
 * reads it through `useIssuerSafeThreshold`.
 */
export type { IssuerSafeThreshold } from "./service-access-wallet-types";

/**
 * `route-changed`: a reviewed voucher contract no longer matches its pin and needs a team review;
 * retrying cannot help. `chain-unreadable`: the route or a booking could not be read from chain.
 * `index-unavailable`: the indexer could not list the garden's bookings.
 */
export type VoucherConsoleUnavailableReason =
  | "route-changed"
  | "chain-unreadable"
  | "index-unavailable";

export interface VoucherConsoleSnapshot {
  /** Labels live observations and keeps rehearsal seeds isolated from live refreshes. */
  evidence?: "onchain" | "local-rehearsal";
  /** Discovery is bounded; absence in a cross-chain index is not proof of no obligations. */
  incomplete?: boolean;
  /** Unavailable until the voucher pilot deployment is adopted and its reads are wired. */
  status: "observed" | "unavailable";
  /**
   * Why a live read is unavailable, so a steward can tell a contract change that needs review
   * from a read that may succeed on retry. Absent on observed and rehearsal snapshots.
   */
  reason?: VoucherConsoleUnavailableReason;
  /** The source time the read was taken at; checks never trust a device clock alone. */
  observedAt: number;
  asks: readonly VoucherAsk[];
  bookings: readonly VoucherBooking[];
  /** The garden's own voucher issuer, whose Safe approves its bookings; null if it issues none. */
  issuer: CollectiveVoucherIssuer | null;
  /** The garden's own issuer reserve, when the garden issues vouchers. */
  reserve: VoucherIssuerReserve | null;
}

export const UNAVAILABLE_VOUCHER_CONSOLE: VoucherConsoleSnapshot = {
  status: "unavailable",
  observedAt: 0,
  asks: [],
  bookings: [],
  issuer: null,
  reserve: null,
};

const HASH = /^0x[0-9a-f]{64}$/i;
const ZERO_HASH = /^0x0{64}$/i;

function sameTerms({ agreed, current }: VoucherAsk): boolean {
  return (
    agreed.revision === current.revision &&
    agreed.termsHash.toLowerCase() === current.termsHash.toLowerCase()
  );
}

/** The ask carries a consent the acceptance can name; without one the contract refuses it. */
function namedConsent({ claimHash }: VoucherAsk): boolean {
  return HASH.test(claimHash) && !ZERO_HASH.test(claimHash);
}

const sameAddress = (a: Address, b: Address) => a.toLowerCase() === b.toLowerCase();

/** The whole booking is in escrow, and the deposit's result has reached Green Goods. */
function depositHolds(setup: VoucherAskSetup): boolean {
  return (
    setup.depositConfirmed && setup.voucherUnits > 0n && setup.depositedUnits === setup.voucherUnits
  );
}

export interface VoucherAcceptanceChecks {
  /** The member agreed to the offer's terms as they stand, and their consent can be named. */
  consent: boolean;
  /** The issuer's Safe approved this exact booking. */
  approval: boolean;
  /** The whole deposit is in escrow, and its result has reached Green Goods. */
  deposit: boolean;
  /** The acceptance deadline hasn't passed. */
  deadline: boolean;
  /** Every check holds: the only state in which the steward may accept. */
  ready: boolean;
}

/**
 * What `acceptServiceClaim` requires, read against `now`. The contract refuses
 * only after the deadline, so the deadline's own second still counts.
 */
export function selectVoucherAcceptanceChecks(
  ask: VoucherAsk,
  now: number
): VoucherAcceptanceChecks {
  const { setup } = ask;
  const consent = sameTerms(ask) && namedConsent(ask);
  const approval = setup !== null && (setup.issuerApproved ?? setup.approvedAt !== null);
  const deposit = setup !== null && depositHolds(setup);
  const deadline = setup !== null && now <= setup.acceptBy;
  return {
    consent,
    approval,
    deposit,
    deadline,
    ready: !ask.paused && consent && approval && deposit && deadline,
  };
}

/** Where a booking asked in the pool stands, from the steward's seat. */
export type VoucherAskStage =
  | "paused"
  /** The offer changed since the member agreed: they cancel and book again. */
  | "terms-changed"
  /** The ask carries no consent the acceptance can name, so it can't be accepted: they book again. */
  | "consent-missing"
  /** The member agreed; their escrow setup hasn't reached the issuer yet. */
  | "setting-up"
  /**
   * The deadline passed before acceptance. The deposit comes back once the booking is canceled,
   * which anyone may now do; the escrow never refunds on a timeout of its own.
   */
  | "past-deadline"
  /** The issuer's Safe approves this exact booking next. */
  | "needs-approval"
  /** Approved: the member deposits next, and its result reaches Green Goods. */
  | "waiting-for-deposit"
  /** The pool's steward can accept. */
  | "ready";

export function selectVoucherAskStage(ask: VoucherAsk, now: number): VoucherAskStage {
  if (ask.paused) return "paused";
  if (!sameTerms(ask)) return "terms-changed";
  if (!namedConsent(ask)) return "consent-missing";
  if (ask.setup === null) return "setting-up";
  if (now > ask.setup.acceptBy) return "past-deadline";
  if (!(ask.setup.issuerApproved ?? ask.setup.approvedAt !== null)) return "needs-approval";
  return depositHolds(ask.setup) ? "ready" : "waiting-for-deposit";
}

/**
 * Whether the viewer can approve a booking (`approveSetupAuthorization`, the
 * issuer's Safe): the booking is the garden's own issuer's, whose Safe the
 * console reads, and the viewer is one of that Safe's owners. Anyone else sees
 * the booking wait for its issuer; a Safe whose owners can't be read approves
 * nothing here. A member issuer's booking waits for the member, who approves
 * it from their own account, never from this console.
 */
export function selectCanApproveBooking(input: {
  ask: Pick<VoucherAsk, "issuer">;
  /** The garden's own issuer (`VoucherConsoleSnapshot.issuer`). */
  issuer: CollectiveVoucherIssuer | null;
  /** That issuer's Safe, as read. */
  safe: IssuerSafeThreshold | undefined;
  viewer: Address | undefined;
}): boolean {
  const { ask, issuer, safe, viewer } = input;
  if (!issuer || !viewer || safe?.status !== "observed" || !safe.signers) return false;
  return (
    ask.issuer.kind === "collective" &&
    ask.issuer.chainId === issuer.chainId &&
    sameAddress(ask.issuer.safe, issuer.safe) &&
    sameAddress(safe.safe, issuer.safe) &&
    safe.signers.some((signer) => sameAddress(signer, viewer))
  );
}

/**
 * A return the issuer proposes for a booking that ended early: what goes back
 * to the holder and what is released to the issuer's reserve. The contract
 * stores only a ceiling, which never comes down (`authorizeReturn`), so a
 * proposal has to raise the one it keeps; the limit is the issuer's published
 * terms, so a return above it is refused here.
 */
export function selectReturnProposal(
  booking: { voucherUnits: bigint; returnLimit: bigint; returnCeiling: bigint },
  refund: bigint
): {
  refund: bigint;
  release: bigint;
  aboveTerms: boolean;
  /** No more than the escrow already lets come back: the proposal would change nothing. */
  belowCeiling: boolean;
  valid: boolean;
} {
  const aboveTerms = refund > booking.returnLimit;
  const belowCeiling = refund <= booking.returnCeiling;
  const fits = refund <= booking.voucherUnits;
  return {
    refund,
    release: fits ? booking.voucherUnits - refund : 0n,
    aboveTerms,
    belowCeiling,
    valid: refund > 0n && fits && !aboveTerms && !belowCeiling,
  };
}

/** Why Raise Allowance can't prepare an allowance; null when it can. */
export type VoucherAllowanceRefusal =
  | "not-a-raise"
  | "unlimited"
  | "above-reserve"
  | "policy-missing"
  | "above-ceiling"
  | "short-of-waiting";

const MAX_ALLOWANCE = (1n << 256n) - 1n;

/**
 * Whether Raise Allowance can prepare `allowance`, and why not, checked the same way by the
 * dialog and the Safe file. A raise gives the rewards more to draw than is left now; it isn't the
 * unlimited value, which the reward adapter refuses; it is no more than In Reserve, since the
 * adapter draws reserve tokens; it stays within the published policy's reward allowance ceiling,
 * and is refused until a policy states one (ruling 5); and it covers the reward waiting on it, or
 * its retry fails again.
 */
export function selectAllowanceRaise(
  reserve: {
    inReserve: bigint;
    allowance: { left: bigint; ceiling: bigint | null };
    waitingReward: { units: bigint } | null;
  },
  allowance: bigint
): { valid: boolean; refusal: VoucherAllowanceRefusal | null; coversWaiting: boolean } {
  const coversWaiting = reserve.waitingReward === null || allowance >= reserve.waitingReward.units;
  const ceiling = reserve.allowance.ceiling;
  const refusal: VoucherAllowanceRefusal | null =
    allowance <= 0n || allowance <= reserve.allowance.left
      ? "not-a-raise"
      : allowance >= MAX_ALLOWANCE
        ? "unlimited"
        : allowance > reserve.inReserve
          ? "above-reserve"
          : ceiling === null
            ? "policy-missing"
            : allowance > ceiling
              ? "above-ceiling"
              : !coversWaiting
                ? "short-of-waiting"
                : null;
  return { valid: refusal === null, refusal, coversWaiting };
}

const ALLOWANCE_REFUSALS = new Set<string>([
  "not-a-raise",
  "unlimited",
  "above-reserve",
  "policy-missing",
  "above-ceiling",
  "short-of-waiting",
  "reserve-changed",
]);

/**
 * Why the Safe file refused a raise on the reserve as read again (`VoucherAllowanceRefused`), or
 * null for any other failure. Read by name, so the Hub needn't load the Gnosis reader to ask.
 */
export function allowanceRefusalOf(
  error: unknown
): VoucherAllowanceRefusal | "reserve-changed" | null {
  if (!(error instanceof Error) || error.name !== "VoucherAllowanceRefused") return null;
  const reason = (error as Error & { reason?: unknown }).reason;
  return typeof reason === "string" && ALLOWANCE_REFUSALS.has(reason)
    ? (reason as VoucherAllowanceRefusal | "reserve-changed")
    : null;
}

/**
 * A steward's entry of a voucher amount, in token units: a plain decimal with
 * no more places than the token has. Anything else is no amount at all.
 */
export function parseVoucherAmount(text: string, decimals: number): bigint | null {
  const entry = text.trim();
  const [, fraction = ""] = entry.split(".");
  if (!/^\d+(\.\d+)?$/.test(entry) || fraction.length > decimals) return null;
  return parseUnits(entry, decimals);
}
