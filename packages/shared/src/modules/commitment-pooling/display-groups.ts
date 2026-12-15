/**
 * Promises shown as groups
 *
 * Copies a steward created together carry one display-group id in their
 * metadata (PRD-1022 D1). Lists fold them into one entry, and every copy stays
 * its own commitment underneath: its own take-up, proof, confirmation and
 * history. The fold is presentation only; nothing here is an authority.
 *
 * The rules:
 * - Only the id folds copies together, and only when their material terms
 *   match too. The same words with a different deadline, reward rail, claim
 *   mode, cycle or creator never become one entry.
 * - The reward amount is left out of the terms, because Edit Reward changes it
 *   on the copies nobody has taken; the group stays one row (D14). So is the
 *   confirmer rule among copies made together, for Edit Confirmers. Copies made
 *   apart still need the same confirmers to fold.
 * - Counts come from published records only. What a steward meant to create
 *   is never shown as something to take up.
 * - A record whose metadata is missing, unreadable or of a later version is an
 *   ordinary row. Nothing is hidden inside a group the app can't read.
 * - Every state lands in a bucket, so no copy disappears from the counts.
 *
 * @module modules/commitment-pooling/display-groups
 */

import { type CommitmentMetadataV1, isResolvableMetadataCID } from "./metadata";
import type { CommitmentSeat } from "./selectors";
import type { CommitmentReadModel } from "./types-core";
import {
  CommitmentClaimMode,
  CommitmentClaimType,
  CommitmentConsiderationRail,
  CommitmentContributorPolicy,
  CommitmentDirection,
  CommitmentKind,
  CommitmentOnchainState,
} from "./types-vocabulary";

/** What a record needs for grouping: its words, its state, and the terms that make copies alike. */
export type GroupableCommitment = Pick<
  CommitmentReadModel,
  | "requirements"
  | "creationSeen"
  | "chainId"
  | "onchainState"
  | "cycleId"
  | "targetUnits"
  | "declaredUnitValue"
  | "declaredValueBasis"
  | "confirmers"
  | "poolId"
  | "commitmentSeriesId"
  | "creator"
  | "unitLabel"
  | "needUID"
  | "counterCommitmentId"
  | "considerationRail"
  | "considerationSource"
  | "considerationToken"
  | "direction"
  | "commitmentType"
  | "claimMode"
  | "claimType"
  | "dueDate"
  | "requiresAssessment"
  | "contributorPolicy"
  | "confirmationThreshold"
  | "protocolFallbackEnabled"
  | "metadataCID"
>;

/** The count words: available, in progress, kept, ended; `other` keeps an unseen record counted. */
export interface DisplayGroupCounts {
  published: number;
  /** Published and not taken up. Pending asks don't reduce it. */
  available: number;
  /** Taken up and not yet kept: accepted, waiting to be confirmed, or disputed. */
  inProgress: number;
  kept: number;
  /** Cancelled, withdrawn or expired. Never available again. */
  ended: number;
  /** Not seen by the indexer yet. */
  other: number;
}

export interface DisplayGroupEntry<T> {
  kind: "group";
  /** Stable across renders: the group's id and its terms. */
  key: string;
  displayGroupId: string;
  /** The published copies, in the order they were given. */
  children: T[];
  counts: DisplayGroupCounts;
}

export interface DisplaySingleEntry<T> {
  kind: "single";
  record: T;
}

export type DisplayEntry<T> = DisplayGroupEntry<T> | DisplaySingleEntry<T>;

/** The count a copy falls in. */
export type DisplayBucket = Exclude<keyof DisplayGroupCounts, "published">;

const BUCKET: Record<GroupableCommitment["onchainState"], DisplayBucket> = {
  OFFERED: "available",
  REQUESTED: "available",
  ACCEPTED: "inProgress",
  READY_FOR_CONFIRMATION: "inProgress",
  DISPUTED: "inProgress",
  FULFILLED: "kept",
  CANCELLED: "ended",
  EXPIRED: "ended",
  UNKNOWN: "other",
};

/** Which count a copy falls in, by its state on chain: available, in progress, kept, ended or other. */
export function displayBucketOf(state: GroupableCommitment["onchainState"]): DisplayBucket {
  return BUCKET[state] ?? "other";
}

function countDisplayGroup(children: readonly GroupableCommitment[]): DisplayGroupCounts {
  const counts: DisplayGroupCounts = {
    published: 0,
    available: 0,
    inProgress: 0,
    kept: 0,
    ended: 0,
    other: 0,
  };
  for (const child of children) {
    counts.published += 1;
    counts[displayBucketOf(child.onchainState)] += 1;
  }
  return counts;
}

/** Whether this build can read a record's words, which copies are compared by. */
function hasReadableWords(metadata: CommitmentMetadataV1): boolean {
  return (
    metadata.version === 1 &&
    typeof metadata.title === "string" &&
    (metadata.note === undefined || typeof metadata.note === "string") &&
    (metadata.links === undefined ||
      (Array.isArray(metadata.links) &&
        metadata.links.every(
          (link) =>
            link &&
            typeof link.url === "string" &&
            (link.label === undefined || typeof link.label === "string")
        )))
  );
}

/** The display group a record's metadata names, or null when it names none this build can read. */
function displayGroupIdOf(
  record: Pick<GroupableCommitment, "metadataCID">,
  metadataByCID: ReadonlyMap<string, CommitmentMetadataV1>
): string | null {
  if (!isResolvableMetadataCID(record.metadataCID)) return null;
  const metadata = metadataByCID.get(record.metadataCID.trim());
  if (
    !metadata ||
    !hasReadableWords(metadata) ||
    metadata.displayGroup?.version !== 1 ||
    typeof metadata.displayGroup.id !== "string"
  )
    return null;
  return metadata.displayGroup.id || null;
}

const text = (value: unknown) =>
  value === null || value === undefined ? "" : typeof value === "string" ? value : String(value);

const address = (value: unknown) => typeof value === "string" && /^0x[\da-f]{40}$/i.test(value);
const nullableAddress = (value: unknown) => value === null || address(value);
const unsigned = (value: unknown) => typeof value === "bigint" && value >= 0n && value < 2n ** 256n;
const nullableUnsigned = (value: unknown) => value === null || unsigned(value);
const knownEnum = (value: unknown, values: Record<string, string>) =>
  typeof value === "string" && value !== "UNKNOWN" && Object.values(values).includes(value);

/** Missing terms cannot establish compatibility; explicit nullable none values can. */
export function hasKnownDisplayTerms(
  record: Partial<Record<keyof GroupableCommitment, unknown>>
): boolean {
  return (
    record.creationSeen === true &&
    knownEnum(record.onchainState, CommitmentOnchainState) &&
    Number.isSafeInteger(record.chainId) &&
    Number(record.chainId) > 0 &&
    unsigned(record.poolId) &&
    nullableUnsigned(record.cycleId) &&
    nullableUnsigned(record.commitmentSeriesId) &&
    address(record.creator) &&
    knownEnum(record.direction, CommitmentDirection) &&
    knownEnum(record.commitmentType, CommitmentKind) &&
    knownEnum(record.claimMode, CommitmentClaimMode) &&
    knownEnum(record.claimType, CommitmentClaimType) &&
    knownEnum(record.contributorPolicy, CommitmentContributorPolicy) &&
    typeof record.unitLabel === "string" &&
    unsigned(record.targetUnits) &&
    nullableUnsigned(record.dueDate) &&
    typeof record.requiresAssessment === "boolean" &&
    Array.isArray(record.confirmers) &&
    record.confirmers.every(address) &&
    Number.isSafeInteger(record.confirmationThreshold) &&
    Number(record.confirmationThreshold) >= 0 &&
    typeof record.protocolFallbackEnabled === "boolean" &&
    knownEnum(record.considerationRail, CommitmentConsiderationRail) &&
    nullableAddress(record.considerationSource) &&
    nullableAddress(record.considerationToken) &&
    (record.needUID === null ||
      (typeof record.needUID === "string" && /^0x[\da-f]{64}$/i.test(record.needUID))) &&
    nullableUnsigned(record.counterCommitmentId) &&
    nullableUnsigned(record.declaredUnitValue) &&
    (record.declaredValueBasis === null || typeof record.declaredValueBasis === "string") &&
    Array.isArray(record.requirements) &&
    record.requirements.every((requirement: unknown) => {
      if (!requirement || typeof requirement !== "object") return false;
      const { actionUID, requiredCount } = requirement as Record<string, unknown>;
      return (
        unsigned(actionUID) &&
        Number.isInteger(requiredCount) &&
        Number(requiredCount) > 0 &&
        Number(requiredCount) < 2 ** 32
      );
    })
  );
}

/**
 * The terms that make two copies the same promise to someone taking one up.
 * The reward amount is not among them (Edit Reward), and neither is anything
 * that changes as a copy is taken up or kept. The confirmer rule is, unless the
 * copies were made together: Edit Confirmers changes it on the copies nobody
 * has taken, and their group stays one row. The due date is too, except among
 * the copies a reader holds, which it tells apart (DL-221).
 */
function materialTermsKey(
  record: GroupableCommitment,
  metadata: Pick<CommitmentMetadataV1, "title" | "note" | "links">,
  options: { confirmerRule: boolean; dueDate: boolean }
): string {
  const confirmers = options.confirmerRule
    ? [...(record.confirmers ?? [])].map((a) => a.toLowerCase()).sort()
    : [];
  return JSON.stringify(
    [
      metadata.title,
      metadata.note ?? "",
      JSON.stringify(metadata.links ?? []),
      JSON.stringify(
        (record.requirements ?? []).map(({ actionUID, requiredCount }) => [
          actionUID.toString(),
          requiredCount,
        ])
      ),
      record.chainId,
      record.poolId,
      record.cycleId,
      record.creator?.toLowerCase(),
      record.commitmentSeriesId,
      record.direction,
      record.commitmentType,
      record.claimMode,
      record.claimType,
      record.contributorPolicy,
      record.unitLabel,
      record.targetUnits,
      options.dueDate ? record.dueDate : null,
      record.requiresAssessment,
      confirmers.join(","),
      options.confirmerRule ? record.confirmationThreshold : null,
      record.protocolFallbackEnabled,
      record.considerationRail,
      record.considerationSource?.toLowerCase(),
      record.considerationToken?.toLowerCase(),
      record.needUID,
      record.counterCommitmentId,
      record.declaredUnitValue,
      record.declaredValueBasis,
    ].map(text)
  );
}

/**
 * What an open record shares with its identical copies, or null when it has its own row.
 *
 * Copies made apart have no group id between them, so a list goes by this instead (DL-150):
 * the same state and the same words and material terms, confirmers included, though copies
 * made together leave those out so an edited group stays one row.
 * Once one is taken up it is nobody's copy. Words not read yet are still one document under
 * one CID, so those copies fold under it; words this build can't read stay an ordinary row.
 */
export function identicalOpenCopyKey(
  record: GroupableCommitment,
  metadataByCID: ReadonlyMap<string, CommitmentMetadataV1>
): string | null {
  if (displayBucketOf(record.onchainState) !== "available") return null;
  if (!hasKnownDisplayTerms(record) || !isResolvableMetadataCID(record.metadataCID)) return null;
  const cid = record.metadataCID.trim();
  const metadata = metadataByCID.get(cid);
  if (metadata && !hasReadableWords(metadata)) return null;
  return `${record.onchainState}|${materialTermsKey(record, metadata ?? { title: cid }, {
    confirmerRule: true,
    dueDate: true,
  })}`;
}

/**
 * What a promise the reader holds shares with their other copies of the same request, or null
 * when it lists on its own (DL-221, amending DL-150 for held copies). Whether the reader holds it
 * is the caller's to say (`holdsCopy`): this says whether it is still in progress and which
 * request it copies.
 *
 * Copies the reader took up are judged as copies made apart are, by their words and material
 * terms, so copies made together and the same request seeded again fold alike. Three terms are
 * left out: the due date, which is what tells the reader's copies apart, and the reward amount
 * and confirmer rule, which an edit may change between one take-up and the next. Words not read
 * yet fold under their one CID; words this build can't read keep their own row.
 */
export function heldCopyKey(
  record: GroupableCommitment,
  metadataByCID: ReadonlyMap<string, CommitmentMetadataV1>
): string | null {
  if (displayBucketOf(record.onchainState) !== "inProgress") return null;
  if (!hasKnownDisplayTerms(record) || !isResolvableMetadataCID(record.metadataCID)) return null;
  const cid = record.metadataCID.trim();
  const metadata = metadataByCID.get(cid);
  if (metadata && !hasReadableWords(metadata)) return null;
  return `held|${materialTermsKey(record, metadata ?? { title: cid }, {
    confirmerRule: false,
    dueDate: false,
  })}`;
}

/**
 * Whether the reader holds a promise as one of their copies of a request: they took the request
 * up and lead it (DL-221). A copy the reader is only on the team of is led by someone else, whose
 * name tells it apart, and their own list reads a named confirmer the same way, so neither folds;
 * nor do the copies of an offer the reader made, told apart by who took each one up.
 */
export function holdsCopy(input: {
  seat: CommitmentSeat | null | undefined;
  direction: GroupableCommitment["direction"] | null | undefined;
}): boolean {
  return input.seat === "provider" && input.direction === "REQUEST";
}

/** What orders the copies a reader holds: when each is due, and when they took it up. */
export interface HeldCopyOrder {
  commitmentId: bigint;
  dueDate?: bigint | null;
  acceptanceAt?: number | null;
}

/**
 * A reader's copies of one request in the order they would get to them: the soonest due first
 * and those with no due date last, then the one taken up first, then the oldest record.
 */
export function orderHeldCopies<T extends HeldCopyOrder>(copies: readonly T[]): T[] {
  const due = (copy: T) => (copy.dueDate ? copy.dueDate : null);
  return [...copies].sort((left, right) => {
    const [a, b] = [due(left), due(right)];
    if (a !== b) {
      if (a === null) return 1;
      if (b === null) return -1;
      return a < b ? -1 : 1;
    }
    const [takenA, takenB] = [left.acceptanceAt ?? Infinity, right.acceptanceAt ?? Infinity];
    if (takenA !== takenB) return takenA < takenB ? -1 : 1;
    return left.commitmentId < right.commitmentId
      ? -1
      : left.commitmentId > right.commitmentId
        ? 1
        : 0;
  });
}

/**
 * Gather a list's copies where the first of them stood: every key two or more items share
 * becomes one entry, in the list's order, and an item with no key, or alone with its key, stays
 * an entry of its own. Presentation only, like every fold here.
 */
export function gatherCopies<T>(
  items: readonly T[],
  keyOf: (item: T) => string | null
): Array<{ key: string | null; items: T[] }> {
  const byKey = new Map<string, T[]>();
  const keys = items.map((item) => {
    const key = keyOf(item);
    if (key) byKey.set(key, [...(byKey.get(key) ?? []), item]);
    return key;
  });
  return items.flatMap((item, index): Array<{ key: string | null; items: T[] }> => {
    const key = keys[index] ?? null;
    const gathered = key ? byKey.get(key) : undefined;
    if (!key || !gathered || gathered.length < 2) return [{ key: null, items: [item] }];
    return gathered[0] === item ? [{ key, items: gathered }] : [];
  });
}

/**
 * Fold copies of one set into one entry, in the order the list was given: a
 * group takes the place of its first copy. `minimum` is how many published
 * copies a group needs to show as one; below it they stay ordinary rows.
 */
export function groupCommitmentsForDisplay<T extends GroupableCommitment>(input: {
  commitments: readonly T[];
  metadataByCID: ReadonlyMap<string, CommitmentMetadataV1>;
  minimum?: number;
}): DisplayEntry<T>[] {
  const minimum = Math.max(1, input.minimum ?? 2);
  const groups = new Map<string, DisplayGroupEntry<T>>();
  const order: Array<{ single: T } | { group: string }> = [];
  for (const record of input.commitments) {
    const displayGroupId = displayGroupIdOf(record, input.metadataByCID);
    if (!displayGroupId || !hasKnownDisplayTerms(record)) {
      order.push({ single: record });
      continue;
    }
    const key = `${displayGroupId}|${materialTermsKey(record, input.metadataByCID.get(record.metadataCID!.trim())!, { confirmerRule: false, dueDate: true })}`;
    const existing = groups.get(key);
    if (existing) {
      existing.children.push(record);
      continue;
    }
    groups.set(key, {
      kind: "group",
      key,
      displayGroupId,
      children: [record],
      counts: countDisplayGroup([]),
    });
    order.push({ group: key });
  }
  return order.flatMap((slot): DisplayEntry<T>[] => {
    if ("single" in slot) return [{ kind: "single", record: slot.single }];
    const group = groups.get(slot.group) as DisplayGroupEntry<T>;
    if (group.children.length < minimum) {
      return group.children.map((record) => ({ kind: "single", record }));
    }
    return [{ ...group, counts: countDisplayGroup(group.children) }];
  });
}

/**
 * Whether a promise's reward and confirmers change from its group's inspector rather than its
 * own (PRD-1548). Words that name a group are not enough: a group shows only with two published
 * copies, so a copy whose siblings were abandoned lists as an ordinary promise and is edited
 * there. While the group still has copies queued to send it keeps both edits, as its group row
 * does. It answers from the pool's list, as the list shows it: a copy read on its own lacks the
 * terms the list folds by. Null while the list or its words are still being read, or until the
 * list has the copy.
 */
export function editsTermsFromGroup<T extends GroupableCommitment & { id: string }>(
  record: T,
  input: {
    /** The group the promise's own words name, if any. */
    groupId: string | null | undefined;
    /** The pool's promises, or null while they are being read. */
    commitments: readonly T[] | null;
    metadataByCID: ReadonlyMap<string, CommitmentMetadataV1>;
    /** No word in the pool is still being read; one that failed lists on its own, as here. */
    wordsSettled: boolean;
    queuedCopies: number;
  }
): boolean | null {
  if (!input.groupId) return false;
  if (input.queuedCopies > 0) return true;
  if (!input.commitments?.some((row) => row.id === record.id)) return null;
  const shownInGroup = groupCommitmentsForDisplay({
    commitments: input.commitments,
    metadataByCID: input.metadataByCID,
  }).some((entry) => entry.kind === "group" && entry.children.some((row) => row.id === record.id));
  if (shownInGroup) return true;
  return input.wordsSettled ? false : null;
}

/**
 * Edit Reward, for a group or a single commitment (D14): open until one copy is
 * kept, and it changes only the copies nobody has taken, because the contract
 * locks a reward at take-up. A copy still waiting to be created keeps the
 * reward it was frozen with, so the edit waits until none is left.
 */
export function selectRewardEdit<T extends Pick<GroupableCommitment, "onchainState">>(
  children: readonly T[],
  options: { unsent?: number } = {}
): { open: true; targets: T[] } | { open: false; reason: "kept" | "unsent" | "none-available" } {
  if (children.some((child) => child.onchainState === "FULFILLED")) {
    return { open: false, reason: "kept" };
  }
  if ((options.unsent ?? 0) > 0) return { open: false, reason: "unsent" };
  const targets = children.filter((child) => displayBucketOf(child.onchainState) === "available");
  return targets.length > 0 ? { open: true, targets } : { open: false, reason: "none-available" };
}

/**
 * Edit Confirmers, for a group or a single commitment: it changes only the
 * copies nobody has taken, because the contract fixes the confirmer rule at
 * take-up, and stays open while any copy is still available, kept ones or not.
 * A copy still waiting to be created carries the rule it was frozen with, so
 * the edit waits until none is left.
 */
export function selectConfirmerEdit<T extends Pick<GroupableCommitment, "onchainState">>(
  children: readonly T[],
  options: { unsent?: number } = {}
): { open: true; targets: T[] } | { open: false; reason: "unsent" | "none-available" } {
  if ((options.unsent ?? 0) > 0) return { open: false, reason: "unsent" };
  const targets = children.filter((child) => displayBucketOf(child.onchainState) === "available");
  return targets.length > 0 ? { open: true, targets } : { open: false, reason: "none-available" };
}
