/**
 * The seeding tray — several commitments composed in one sitting, sent one by one.
 *
 * The rule with teeth is identity: a row gets its id when it joins the tray and
 * keeps it through every edit and every send. The queue dedupes a creation by
 * that id and the chain by the key derived from it, so however many times a row
 * is sent it can only ever become one commitment. An id minted at send time is
 * how a retry becomes a second commitment.
 */

import { describe, expect, it } from "vitest";

import { COMMITMENT_COMPOSER_DEFAULTS } from "../hooks/commitment-pooling/useCommitmentComposerForm";
import {
  addAnotherRow,
  keepCurrentRow,
  otherTrayRows,
  removeTrayRow,
  type SeedTray,
  type SeedTrayRow,
  selectSeedTrayRoom,
  startSeedTray,
  takeUpRow,
} from "../modules/commitment-pooling/seed-tray";
import type { Address } from "../types/domain";

const STEWARD = "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd" as Address;
const SOMEONE_ELSE = "0x2222222222222222222222222222222222222222" as Address;

const answers = (title: string, direction: "OFFER" | "REQUEST" = "OFFER") => ({
  ...COMMITMENT_COMPOSER_DEFAULTS,
  title,
  direction,
  unitLabel: "rides",
  targetUnits: 4,
});

const ids = (rows: readonly SeedTrayRow[]) => rows.map((row) => row.clientCommitmentId);

/** Three kept rows a, b, c with c in hand. */
function trayOfThree() {
  let tray = startSeedTray("a");
  tray = addAnotherRow(tray, answers("First"), "b");
  tray = addAnotherRow(tray, answers("Second"), "c");
  return keepCurrentRow(tray, answers("Third"));
}

describe("the seeding tray", () => {
  it("keeps one id for a row through every change to its answers", () => {
    let tray = startSeedTray("a");
    expect(tray.rows).toEqual([]);

    tray = keepCurrentRow(tray, answers("Market rides"));
    tray = keepCurrentRow(tray, answers("Market rides, mornings"));

    expect(tray.rows).toEqual([
      { clientCommitmentId: "a", values: answers("Market rides, mornings") },
    ]);
  });

  it("adds another like the one in hand: the first is kept, the next has an id of its own", () => {
    const tray = addAnotherRow(startSeedTray("a"), answers("Market rides"), "b");

    expect(ids(tray.rows)).toEqual(["a"]);
    expect(tray.currentId).toBe("b");
    // The copy is only a row once its own answers are kept.
    expect(ids(keepCurrentRow(tray, answers("Clinic rides")).rows)).toEqual(["a", "b"]);
  });

  it("takes an earlier row back in hand without losing the one being written", () => {
    const writing = addAnotherRow(startSeedTray("a"), answers("First"), "b");
    const tray = takeUpRow(writing, answers("Second"), "a");

    expect(tray.currentId).toBe("a");
    expect(ids(tray.rows)).toEqual(["a", "b"]);
    expect(ids(otherTrayRows(tray))).toEqual(["b"]);
    // A row that is not in the tray cannot be taken up.
    expect(takeUpRow(writing, answers("Second"), "zz").currentId).toBe("b");
  });

  it("removes a row, hands back the newest when the one in hand goes, and never removes the last", () => {
    const tray = trayOfThree();

    expect(ids(removeTrayRow(tray, "a").rows)).toEqual(["b", "c"]);

    const withoutCurrent = removeTrayRow(tray, "c");
    expect(ids(withoutCurrent.rows)).toEqual(["a", "b"]);
    expect(withoutCurrent.currentId).toBe("b");

    const last = keepCurrentRow(startSeedTray("a"), answers("Only"));
    expect(removeTrayRow(last, "a")).toBe(last);
  });

  it("clears a row's not-sent mark when its answers change, and keeps it when they do not", () => {
    const left: SeedTray = {
      rows: [{ clientCommitmentId: "b", values: answers("Second"), notSent: true }],
      currentId: "b",
    };

    expect(keepCurrentRow(left, answers("Second")).rows[0]?.notSent).toBe(true);
    expect(keepCurrentRow(left, answers("Second try")).rows[0]?.notSent).toBeUndefined();
  });

  it("counts the room a steward has left, which only an offer uses up", () => {
    const exposures = [
      { provider: SOMEONE_ELSE, openCommitmentCount: 9n },
      { provider: STEWARD.toUpperCase().replace("0X", "0x") as Address, openCommitmentCount: 1n },
    ];
    const room = selectSeedTrayRoom({ cap: 4n, exposures, viewer: STEWARD, queuedOffers: 1 });
    expect(room).toBe(2);
    // Never below nothing, and nobody's count means none are open.
    expect(selectSeedTrayRoom({ cap: 1n, exposures, viewer: STEWARD, queuedOffers: 3 })).toBe(0);
    expect(selectSeedTrayRoom({ cap: 4n, exposures: [], viewer: STEWARD, queuedOffers: 0 })).toBe(
      4
    );
    // Until the chain's numbers are read, the room is not known and nothing is refused.
    expect(
      selectSeedTrayRoom({ cap: 4n, exposures: null, viewer: STEWARD, queuedOffers: 0 })
    ).toBeNull();
    expect(
      selectSeedTrayRoom({ cap: undefined, exposures, viewer: STEWARD, queuedOffers: 0 })
    ).toBeNull();
  });
});
