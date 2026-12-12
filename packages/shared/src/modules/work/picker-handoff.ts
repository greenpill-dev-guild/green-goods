import type { WorkMediaSource } from "./media-processing";

/**
 * The phone's camera, photo picker and file picker open in front of the app. On Android the app
 * can be closed while one is open; it starts again on the same page, and what was picked is lost
 * (PRD-1012). A handoff is written before a picker opens and cleared once this page sees it come
 * back. A fresh page that finds one still written knows the phone closed the app.
 */

/** The flow whose picker was open. */
export type PickerHandoffSurface = "work" | "proof";

export interface PickerHandoff {
  surface: PickerHandoffSurface;
  source: WorkMediaSource;
  startedAt: number;
}

export interface LostPickerHandoff {
  source: WorkMediaSource;
  /** How long before this page started the picker was opened. */
  ageMs: number;
}

const STORAGE_KEY = "gg:media-picker-handoff";
/** Older than this, it is not this return: the person came back some other way. */
export const PICKER_HANDOFF_MAX_AGE_MS = 10 * 60 * 1000;

const SOURCES: readonly WorkMediaSource[] = ["camera", "gallery", "documents"];
const SURFACES: readonly PickerHandoffSurface[] = ["work", "proof"];

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** When this page started; a handoff from before it was opened by a page that is gone. */
function pageStartTime(): number {
  return typeof performance !== "undefined" && performance.timeOrigin
    ? performance.timeOrigin
    : Date.now();
}

function read(storage: Storage): PickerHandoff | null {
  try {
    const value = JSON.parse(storage.getItem(STORAGE_KEY) ?? "null") as Partial<PickerHandoff>;
    if (
      value &&
      SURFACES.includes(value.surface as PickerHandoffSurface) &&
      SOURCES.includes(value.source as WorkMediaSource) &&
      typeof value.startedAt === "number"
    ) {
      return value as PickerHandoff;
    }
  } catch {
    // An unreadable record is treated as none.
  }
  return null;
}

function remove(storage: Storage): void {
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    // Storage that refuses writes keeps nothing to clear.
  }
}

export const pickerHandoff = {
  /** Just before a picker opens over the app. */
  begin(
    surface: PickerHandoffSurface,
    source: WorkMediaSource,
    storage: Storage | null = defaultStorage(),
    now: number = Date.now()
  ): void {
    if (!storage) return;
    try {
      storage.setItem(
        STORAGE_KEY,
        JSON.stringify({ surface, source, startedAt: now } satisfies PickerHandoff)
      );
    } catch {
      // Without storage the app cannot tell a closed app from a cancelled picker.
    }
  },

  /**
   * This page saw its picker come back, or is in front again: the app was not closed. A handoff
   * an earlier page opened is left for `takeLost`, which this page may not have reached yet.
   */
  end(storage: Storage | null = defaultStorage(), pageStartedAt: number = pageStartTime()): void {
    if (!storage) return;
    const handoff = read(storage);
    if (handoff && handoff.startedAt < pageStartedAt) return;
    remove(storage);
  },

  /**
   * The surface's handoff that a page before this one opened and never saw end, once. A handoff
   * this page opened is still in front, not lost; another surface's stays for that surface; a
   * stale one is dropped.
   */
  takeLost(
    surface: PickerHandoffSurface,
    storage: Storage | null = defaultStorage(),
    now: number = Date.now(),
    pageStartedAt: number = pageStartTime()
  ): LostPickerHandoff | null {
    if (!storage) return null;
    const handoff = read(storage);
    if (!handoff) {
      remove(storage);
      return null;
    }
    const ageMs = now - handoff.startedAt;
    if (ageMs < 0 || ageMs > PICKER_HANDOFF_MAX_AGE_MS) {
      remove(storage);
      return null;
    }
    if (handoff.surface !== surface || handoff.startedAt >= pageStartedAt) return null;
    remove(storage);
    return { source: handoff.source, ageMs };
  },
};
