/**
 * Curated garden visibility.
 *
 * Not every garden minted on-chain belongs on every Green Goods surface. One
 * was created for a different project. Another is inactive, yet gardeners kept
 * submitting work to it that belonged to other gardens. Others are real
 * gardens whose recorded work is people practicing rather than impact, so
 * counting it as evidence on the public website would overstate what we can
 * show.
 *
 * There is no visibility flag on `Garden` in the contract or the indexer, so
 * the list is curated here. Entries are keyed by garden address, never by
 * name: names are steward-editable, and a name-matching shortcut has already
 * caused one bug in this codebase.
 *
 * Two tiers:
 *   - `GARDENS_HIDDEN_EVERYWHERE` is filtered inside `getGardens()`, so the
 *     garden is absent from the client PWA and admin dashboard as well, and
 *     its public page does not exist. The list hooks drop it from cached
 *     lists too, and work submission refuses it whichever way it was chosen,
 *     so a saved draft that names it resumes at the garden choice.
 *   - `GARDENS_HIDDEN_FROM_EDITORIAL` is filtered only by the public lists, so
 *     the garden keeps working normally for the people using it while staying
 *     off the public archive, impact ledger, funding list, and proof counters.
 *     It is unlisted, not unreachable: its own page still opens by its link,
 *     says it is not in the lists, and asks crawlers not to index it.
 *     Entries marked `membersOnly` also stay out of PWA garden discovery
 *     unless the garden is one of the signed-in account's own
 *     (`isGardenListedFor` in `modules/garden/filters`, over
 *     `modules/garden/membership`).
 *
 * To change a garden's visibility, edit the relevant list. Every entry carries
 * the reason it is there.
 */

import type { Address } from "../types/domain";

/** Public evidence and proof counters use lifetime approved work with no recency cutoff. */
const PUBLIC_GARDEN_MIN_APPROVED_WORK = 1;

// Dignity is approved for public discovery ahead of its first approved submission.
const DIGNITY_GARDEN_ADDRESS = "0x9422a799e04d70e23335730f8c61dc4cf682f84e";

/** Apply after reading approved work, never to pending or rejected submissions. */
export function filterGardensWithApprovedWork<T extends { id: string }>(
  gardens: readonly T[],
  approvedWorks: readonly { gardenAddress: string }[],
  options: { includeEditorialListings?: boolean } = {}
): T[] {
  const counts = new Map<string, number>();
  for (const work of approvedWorks) {
    const address = work.gardenAddress.toLowerCase();
    counts.set(address, (counts.get(address) ?? 0) + 1);
  }
  return gardens.filter((garden) => {
    const address = garden.id.toLowerCase();
    return (
      (counts.get(address) ?? 0) >= PUBLIC_GARDEN_MIN_APPROVED_WORK ||
      (options.includeEditorialListings === true && address === DIGNITY_GARDEN_ADDRESS)
    );
  });
}

interface CuratedGarden {
  address: Address;
  /** Garden name when curated. Documentation only — never used to match. */
  name: string;
  reason: string;
  /** PWA discovery is limited to the garden's members: owners, stewards, evaluators and gardeners. */
  membersOnly?: boolean;
}

/** Absent from every surface: public website, client PWA, and admin. */
export const GARDENS_HIDDEN_EVERYWHERE: readonly CuratedGarden[] = [
  {
    address: "0x3F22568aE0deAA24dA7b8c669AfDcBD72A6A7fd8",
    name: "Live Garden Coop",
    reason: "Created during Coop project work; never a Green Goods garden.",
  },
  {
    address: "0x35722eEdf3F7566A23FA871f0a04267AEe78E0dB",
    name: "Greenpill Nigeria",
    reason: "Inactive but open to join; gardeners kept filing work here that belonged elsewhere.",
  },
] as const;

/** Unlisted on the public website; member-only discovery is specified per garden. */
export const GARDENS_HIDDEN_FROM_EDITORIAL: readonly CuratedGarden[] = [
  {
    address: "0xf401f34378384713222d1d21f63359cc4E8a858a",
    name: "Green Goods Community Garden",
    reason: "Open-joining onramp; its work is people practicing, not impact.",
  },
  {
    address: "0xF7b892886998DAe960D64a9db488336684F137A0",
    name: "Aiyeloja Family Garden",
    reason: "Carries test work; a small family garden, not a representative example.",
    membersOnly: true,
  },
  {
    address: "0x35077CaF6fBef1d5677d318a198C9c47C61bb976",
    name: "Mama Gardens",
    reason: "Carries test work; a small family garden, not a representative example.",
    membersOnly: true,
  },
  {
    address: "0x26c32E54F23af9F9fcC757414c76E56e3fB176E2",
    name: "Vida Verde",
    reason: "No longer a Green Goods partner.",
  },
  {
    address: "0xD1F8e787a325F91F5d4Be2D30ea1E67B19e28b30",
    name: "Growecosystems",
    reason: "Unlisted by editorial decision for PRD-1642.",
  },
  {
    address: "0x1121218D5e017B57c6DF3B5a001a991BDB910338",
    name: "DeCleanup Network Action garden",
    reason: "Unlisted by editorial decision for PRD-1642.",
  },
] as const;

const hiddenEverywhere = new Set(GARDENS_HIDDEN_EVERYWHERE.map((g) => g.address.toLowerCase()));
const hiddenFromEditorial = new Set(
  GARDENS_HIDDEN_FROM_EDITORIAL.map((g) => g.address.toLowerCase())
);
const membersOnly = new Set(
  GARDENS_HIDDEN_FROM_EDITORIAL.filter((garden) => garden.membersOnly).map((garden) =>
    garden.address.toLowerCase()
  )
);

/** True when PWA discovery should show a garden only to its own members. */
export function isGardenMembersOnly(address: Address): boolean {
  return membersOnly.has(address.toLowerCase());
}

/**
 * True when a garden is curated out of every surface.
 *
 * Garden addresses arrive checksummed from the indexer and lower-cased from
 * other joins, so both sides are normalized before comparing.
 */
export function isGardenHiddenEverywhere(address: string): boolean {
  return hiddenEverywhere.has(address.toLowerCase());
}

/**
 * A garden list without the gardens curated out of every surface. Fetches
 * apply it, and so do the list hooks, because a list restored from an older
 * build's cache never passes through the fetch.
 */
export function withoutHiddenGardens<T extends { id: string }>(gardens: T[]): T[] {
  return gardens.filter((garden) => !isGardenHiddenEverywhere(garden.id));
}

/**
 * What `getGardens()` shows in place of a blank name or location. The indexer
 * stores a garden with both blank when it sees the garden's address in a role
 * or Karma event before, or without, the event that created the garden.
 */
export const UNNAMED_GARDEN_NAME = "Unnamed Garden";
export const UNKNOWN_GARDEN_LOCATION = "Unknown Location";

interface PublicGardenFields {
  id: string;
  name?: string | null;
  location?: string | null;
}

/** True when a field holds what the indexer recorded, not a blank or its stand-in. */
function isRecorded(value: string | null | undefined, standIn: string): boolean {
  const text = (value ?? "").trim();
  return text.length > 0 && text !== standIn;
}

/**
 * True when a garden's own public page may open by its link.
 *
 * Also carries the placeholder check that was previously copy-pasted across
 * the three public hooks: a garden with neither name nor location has never
 * been filled in. The check reads through the stand-ins `getGardens()` shows
 * in their place, which the app and admin keep showing. The indexer does
 * track this properly as `Garden.initialized`, but `getGardens()` does not
 * select that field, so the heuristic stands in until it does.
 */
export function isGardenPubliclyReachable(garden: PublicGardenFields): boolean {
  if (hiddenEverywhere.has(garden.id.toLowerCase())) return false;

  return (
    isRecorded(garden.name, UNNAMED_GARDEN_NAME) ||
    isRecorded(garden.location, UNKNOWN_GARDEN_LOCATION)
  );
}

/** True when a garden is kept out of the public lists but keeps its own page. */
export function isGardenUnlisted(garden: Pick<PublicGardenFields, "id">): boolean {
  return hiddenFromEditorial.has(garden.id.toLowerCase());
}

/**
 * True when a garden should appear on the public website's lists: the archive,
 * impact ledger, funding list, and proof counters.
 */
export function isGardenPubliclyVisible(garden: PublicGardenFields): boolean {
  return isGardenPubliclyReachable(garden) && !isGardenUnlisted(garden);
}
