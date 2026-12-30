/**
 * The order a gardener's works are paged in, kept apart from the reads so the reading cache can
 * use it at boot without loading them.
 *
 * @module modules/work/gardener-work-order
 */

/** A place in a gardener's history, newest first; works sent in the same second go by id. */
export interface GardenerWorkCursor {
  /** Seconds, as the chain records it. */
  createdAt: number;
  id: string;
}

/** Newest first, then by id: the order EAS returns pages in. */
export function compareGardenerWork(left: GardenerWorkCursor, right: GardenerWorkCursor): number {
  if (left.createdAt !== right.createdAt) return right.createdAt - left.createdAt;
  const leftId = left.id.toLowerCase();
  const rightId = right.id.toLowerCase();
  return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
}

/** Whether a work falls in the part of the history already read. No cursor means all of it. */
export function isWithinReadPages(
  work: GardenerWorkCursor,
  nextCursor: GardenerWorkCursor | null
): boolean {
  return nextCursor === null || compareGardenerWork(work, nextCursor) <= 0;
}
