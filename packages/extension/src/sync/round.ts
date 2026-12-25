// When a sync round may end. The receiver confirms only once every file it asked for arrived and
// passed its checks; the sender ends only once the receiver names every file it sent as stored.

export interface Shortfall {
  /** Asked for and never received. */
  missing: string[];
  /** Received and refused: wrong size, or bytes that do not hash to the file's name. */
  rejected: string[];
}

export function receiverShortfall(wanted: readonly string[], received: readonly string[], rejected: readonly string[]): Shortfall {
  const got = new Set(received);
  const refused = new Set(rejected);
  return {
    missing: wanted.filter((id) => !got.has(id) && !refused.has(id)),
    rejected: wanted.filter((id) => refused.has(id)),
  };
}

/** Files this side sent that the receiver did not confirm as stored. */
export function unconfirmed(sent: readonly string[], stored: readonly string[]): string[] {
  const confirmed = new Set(stored);
  return sent.filter((id) => !confirmed.has(id));
}

export function describeShortfall({ missing, rejected }: Shortfall): string | null {
  if (missing.length === 0 && rejected.length === 0) return null;
  return `${missing.length} file(s) never arrived and ${rejected.length} failed their check`;
}
