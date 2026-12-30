/**
 * The steward side of the pool console: who may act, what is past due and
 * still live, whether an ordinary confirmer can still be reached, and which
 * ready commitments wait on the steward's own confirmation. Kept apart from
 * `selectors.ts`, which is at its source-structure cap.
 */
import type { Address } from "../../types/domain";
import { ZERO_ADDRESS } from "../../utils/blockchain/address-constants";
import { type CycleEndTimes, effectiveDueDate, isPastDue } from "./due-dates";
import { isSameAccount, selectCommitmentSeat } from "./selectors";
import type { CommitmentReadModel, FallbackConfirmationCandidate } from "./types";

/**
 * The garden roles that make someone a pool steward: the steward or owner
 * Hat of the pool's garden (`ICommitmentPoolingModule.sol` "pool steward
 * (garden steward/owner via hatsModule)" — `steward` is that contract's
 * wire name for the steward Hat). Module ownership is a separate fallback
 * the contract grants; it is not a role this predicate sees.
 */
export function isPoolSteward(roles: readonly string[]): boolean {
  return roles.includes("steward") || roles.includes("owner");
}

/** The four states `expireCommitment` accepts (TerminalLib.sol:62-69). */
const EXPIRABLE_STATES = new Set<string>([
  "OFFERED",
  "REQUESTED",
  "ACCEPTED",
  "READY_FOR_CONFIRMATION",
]);

/**
 * Live commitments the chain would let anyone expire: one of the four
 * expirable states, and past due (`isPastDue`): strictly past its own due date
 * or, when it carries none, its cycle's end (TerminalLib.sol:71-72). A
 * cycle-less, undated commitment is never due.
 *
 * Past due alone never renders Expired: the row stays live until the indexer
 * shows the Expired state, which is why this returns the live rows rather
 * than relabelling them.
 */
export function selectDueLiveCommitments<
  T extends Pick<CommitmentReadModel, "onchainState" | "cycleId" | "dueDate">,
>(input: {
  commitments: readonly T[];
  /** Decimal cycle id → `endTime`, from the cycles already loaded. */
  cycleEndTimes: CycleEndTimes;
  /** Unix seconds. */
  now: bigint;
}): T[] {
  return input.commitments.filter(
    (commitment) => EXPIRABLE_STATES.has(commitment.onchainState) && isPastDue(commitment, input)
  );
}

/**
 * The earliest due second that has not passed yet, or null when none remains.
 * Include a deadline equal to `now`: expiry becomes valid in the next second,
 * and the clock needs that boundary to schedule its next wakeup.
 */
export function selectNextDueBoundary<
  T extends Pick<CommitmentReadModel, "onchainState" | "cycleId" | "dueDate">,
>(input: { commitments: readonly T[]; cycleEndTimes: CycleEndTimes; now: bigint }): bigint | null {
  let next: bigint | null = null;
  for (const commitment of input.commitments) {
    if (!EXPIRABLE_STATES.has(commitment.onchainState)) continue;
    const due = effectiveDueDate(commitment, input.cycleEndTimes);
    if (due === null || due < input.now) continue;
    if (next === null || due < next) next = due;
  }
  return next;
}

/**
 * The confirmer group as take-up leaves it. `normalizeConfirmers` (AcceptanceLib.sol)
 * drops the lead and the zero address without emitting a new ConfirmerRuleSet event,
 * so the indexed group can still list them.
 */
export function withEffectiveConfirmers(commitment: CommitmentReadModel): CommitmentReadModel {
  const { confirmers, leadProvider } = commitment;
  const effective = confirmers.filter(
    (confirmer) => confirmer !== ZERO_ADDRESS && !isSameAccount(leadProvider, confirmer)
  );
  return effective.length === confirmers.length
    ? commitment
    : { ...commitment, confirmers: effective };
}

/**
 * Whether the ordinary confirmation path can still reach threshold, the way
 * the contract decides before it allows a fallback
 * (CreditLib.sol:206-230, `ordinaryConfirmationReachable`):
 *
 * - a named group counts its members who are not on the active roster;
 * - a Request with no group is confirmed by its creator, unless they joined;
 * - an Offer taken up by a garden is always reachable (the garden's stewards);
 * - an Offer taken up by a person is reachable unless that person joined.
 *
 * No reachability field is indexed (schema.graphql:970-971 carries only the
 * group and the protocol flag), so the Confirm stage derives it here from the
 * record plus the roster.
 */
export function selectOrdinaryConfirmationReachable(input: {
  confirmers: readonly Address[];
  confirmationThreshold: number;
  direction: CommitmentReadModel["direction"];
  counterpartyKind: CommitmentReadModel["counterpartyKind"];
  creator: Address | null | undefined;
  counterparty: Address | null | undefined;
  activeContributors: readonly Address[];
}): boolean {
  const onRoster = (account: Address | null | undefined) =>
    account !== null &&
    account !== undefined &&
    input.activeContributors.some((contributor) => isSameAccount(contributor, account));
  if (input.confirmers.length > 0) {
    const eligible = input.confirmers.filter((confirmer) => !onRoster(confirmer)).length;
    return eligible >= input.confirmationThreshold;
  }
  if (input.direction === "REQUEST") return Boolean(input.creator) && !onRoster(input.creator);
  if (input.counterpartyKind === "GARDEN") return true;
  return Boolean(input.counterparty) && !onRoster(input.counterparty);
}

/**
 * The one account whose confirmation ordinarily keeps a commitment, by the same
 * rule: a Request's creator, or the person who took up an Offer, while they stay
 * off the team. Null when a named group confirms, when a garden took up the
 * Offer (its stewards confirm), or when that account joined and a fallback would
 * decide: no single account speaks for any of those.
 */
export function selectOrdinaryConfirmer(input: {
  confirmers: readonly Address[];
  direction: CommitmentReadModel["direction"];
  counterpartyKind: CommitmentReadModel["counterpartyKind"];
  creator: Address | null | undefined;
  counterparty: Address | null | undefined;
  activeContributors: readonly Address[];
}): Address | null {
  if (input.confirmers.length > 0) return null;
  const account =
    input.direction === "REQUEST"
      ? input.creator
      : input.counterpartyKind === "GARDEN"
        ? null
        : input.counterparty;
  if (!account) return null;
  const joined = input.activeContributors.some((contributor) =>
    isSameAccount(contributor, account)
  );
  return joined ? null : account;
}

/**
 * Whether the chain takes this account's ordinary confirmation on the account
 * itself rather than on a garden role (CreditLib.sol `isOrdinaryConfirmer`),
 * after take-up's effective confirmers: the account is named, or with nobody
 * named it is the Request's creator or the person who took up the Offer. An
 * Offer a garden took up is confirmed through that garden's steward or owner
 * Hat, so no account qualifies there. A queued confirmation that passes needs
 * no membership wait (`membershipNotRequired`). Whether the account is on the
 * team (`SelfConfirmation`) is a separate check, left to the caller.
 */
export function isConfirmerByAccount(
  commitment: CommitmentReadModel | null | undefined,
  account: Address | null | undefined
): boolean {
  if (!commitment || !account) return false;
  const { confirmers, direction, counterpartyKind, creator, counterparty } =
    withEffectiveConfirmers(commitment);
  if (confirmers.length > 0) {
    return confirmers.some((confirmer) => isSameAccount(confirmer, account));
  }
  if (direction === "REQUEST") return isSameAccount(creator, account);
  return counterpartyKind !== "GARDEN" && isSameAccount(counterparty, account);
}

/**
 * Whether the reader is personally a party. Without the roster this answers
 * for the named parties only, which is what the personal inbox lists.
 */
export function isPersonalParty(commitment: CommitmentReadModel, viewer: Address): boolean {
  const seat = selectCommitmentSeat({ commitment, contributors: [], viewer });
  return seat !== null && seat !== "bystander";
}

/**
 * The ready commitments among a pool's candidates that wait on the reader's own
 * account, newest first (`isConfirmerByAccount`): the reader is named, or with
 * nobody named is the Request's creator or the person who took up the Offer.
 * Left out: the team (`SelfConfirmation`), an Offer a garden took up (its Hat
 * confirms, not one account), what the reader already confirmed
 * (`AlreadyConfirmed`), and what the queue already lists.
 */
export function selectOwnConfirmations(input: {
  candidates: readonly FallbackConfirmationCandidate[];
  viewer: Address;
  /** Commitment ids, in decimal, this reader has already confirmed. */
  confirmed: ReadonlySet<string>;
  /** Commitment entity ids the queue already lists elsewhere. */
  listed: ReadonlySet<string>;
}): CommitmentReadModel[] {
  const { viewer, confirmed, listed } = input;
  return input.candidates
    .flatMap(({ commitment: indexed, activeContributors }) => {
      const commitment = withEffectiveConfirmers(indexed);
      if (commitment.onchainState !== "READY_FOR_CONFIRMATION") return [];
      if (listed.has(commitment.id) || confirmed.has(commitment.commitmentId.toString())) {
        return [];
      }
      if (activeContributors.some((contributor) => isSameAccount(contributor, viewer))) return [];
      return isConfirmerByAccount(commitment, viewer) ? [commitment] : [];
    })
    .sort((left, right) => Number(right.commitmentId - left.commitmentId));
}

// The act-permission half lives beside this one for file-length reasons; it
// stays part of this module's surface so callers keep importing from one place.
export * from "./commitment-act-permissions";
