/**
 * The seeding tray: several commitments a steward composes in one sitting, sent
 * one after another.
 *
 * A row gets its id when it joins the tray and keeps it through every edit and
 * every send. The queue dedupes a creation by that id and the chain by the key
 * derived from it, so however many times a row is sent it can only ever become
 * one commitment. An id minted at send time is how a retry becomes a second one.
 *
 * One row is always in hand: the one the wizard's form holds. It joins `rows`
 * once its answers pass the composer's rules, which is why every move below
 * takes those answers and keeps them first.
 *
 * @module modules/commitment-pooling/seed-tray
 */

import type { CommitmentComposerValues } from "../../hooks/commitment-pooling/useCommitmentComposerForm";
import type { Address } from "../../types/domain";
import { isSameAccount } from "./selectors";
import type { CommitmentProviderExposureRecord } from "./types-core";

export interface SeedTrayRow {
  /** Minted when the row joins the tray, never at send time. */
  clientCommitmentId: string;
  /** Answers that passed the composer's rules. */
  values: CommitmentComposerValues;
  /** The last send created nothing for this row. Cleared when its answers change. */
  notSent?: true;
}

export interface SeedTray {
  /** The kept rows, oldest first. */
  rows: readonly SeedTrayRow[];
  /** The row in hand. It is not in `rows` until its answers are kept. */
  currentId: string;
}

export function startSeedTray(clientCommitmentId: string): SeedTray {
  return { rows: [], currentId: clientCommitmentId };
}

/** Composer answers hold only strings, numbers, booleans and lists of them. */
function sameAnswers(left: CommitmentComposerValues, right: CommitmentComposerValues): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** Keep the answers of the row in hand: a new row joins the end, a known one keeps its place. */
export function keepCurrentRow(tray: SeedTray, values: CommitmentComposerValues): SeedTray {
  const known = tray.rows.some((row) => row.clientCommitmentId === tray.currentId);
  if (!known) {
    return { ...tray, rows: [...tray.rows, { clientCommitmentId: tray.currentId, values }] };
  }
  return {
    ...tray,
    rows: tray.rows.map((row) => {
      if (row.clientCommitmentId !== tray.currentId) return row;
      return sameAnswers(row.values, values)
        ? row
        : { clientCommitmentId: row.clientCommitmentId, values };
    }),
  };
}

/**
 * Keep the row in hand and start another with an id of its own. The wizard's
 * form carries the same answers over, so the new row starts as a copy.
 */
export function addAnotherRow(
  tray: SeedTray,
  values: CommitmentComposerValues,
  clientCommitmentId: string
): SeedTray {
  return { ...keepCurrentRow(tray, values), currentId: clientCommitmentId };
}

/** Keep the row in hand and take an earlier one back, to change its answers. */
export function takeUpRow(
  tray: SeedTray,
  values: CommitmentComposerValues,
  clientCommitmentId: string
): SeedTray {
  if (!tray.rows.some((row) => row.clientCommitmentId === clientCommitmentId)) return tray;
  return { ...keepCurrentRow(tray, values), currentId: clientCommitmentId };
}

/**
 * Drop a row. When the one in hand goes, the newest of the rest takes its place.
 * The last row is never dropped: an empty tray is a closed wizard.
 */
export function removeTrayRow(tray: SeedTray, clientCommitmentId: string): SeedTray {
  const rest = tray.rows.filter((row) => row.clientCommitmentId !== clientCommitmentId);
  if (clientCommitmentId !== tray.currentId) return { ...tray, rows: rest };
  const next = rest.at(-1);
  return next ? { rows: rest, currentId: next.clientCommitmentId } : tray;
}

/** The kept rows beside the one in hand. */
export function otherTrayRows(tray: SeedTray): readonly SeedTrayRow[] {
  return tray.rows.filter((row) => row.clientCommitmentId !== tray.currentId);
}

/** The kept answers of the row in hand, if it has any yet. */
export function currentTrayRow(tray: SeedTray): SeedTrayRow | undefined {
  return tray.rows.find((row) => row.clientCommitmentId === tray.currentId);
}

/**
 * How many more open commitments the steward may hold in this pool, or null
 * while the numbers are not read yet. Unknown never refuses anything: the
 * registry enforces the cap whatever this says.
 *
 * `CommitmentRegistry.commitUnits` counts an open commitment against whoever is
 * to provide it, per pool. Offers still queued on this device have not been
 * counted by the chain yet, and will be.
 */
export function selectSeedTrayRoom(input: {
  /** The pool's `providerOpenCommitmentCap`. */
  cap: bigint | undefined;
  exposures:
    | readonly Pick<CommitmentProviderExposureRecord, "provider" | "openCommitmentCount">[]
    | null;
  viewer: Address | null | undefined;
  queuedOffers: number;
}): number | null {
  const { cap, exposures, viewer, queuedOffers } = input;
  if (cap === undefined || cap <= 0n || !exposures || !viewer) return null;
  const open = exposures.find((row) => isSameAccount(row.provider, viewer))?.openCommitmentCount;
  const room = cap - (open ?? 0n) - BigInt(queuedOffers);
  return room > 0n ? Number(room) : 0;
}
