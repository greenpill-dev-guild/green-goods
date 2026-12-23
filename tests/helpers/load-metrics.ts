import type { Page } from "@playwright/test";

export interface LoadMetrics {
  /** Whether this browser reports Largest Contentful Paint at all. */
  lcpSupported: boolean;
  /** Largest Contentful Paint in milliseconds from navigation start; null when none was recorded. */
  lcp: number | null;
  /** Every layout shift summed, leaving out those after input: not the session-window CLS. */
  cls: number;
}

interface LayoutShiftFields {
  hadRecentInput: boolean;
  value: number;
}

/** Reads the paint and layout-shift entries the page has recorded since navigation started. */
export async function readLoadMetrics(page: Page, { settleMs }: { settleMs: number }) {
  return page.evaluate(async (settle): Promise<LoadMetrics> => {
    const supported = PerformanceObserver.supportedEntryTypes;
    const result: LoadMetrics = {
      lcpSupported: supported.includes("largest-contentful-paint"),
      lcp: null,
      cls: 0,
    };
    // `buffered` replays the entries recorded since navigation started, so a paint that landed
    // before this read is kept; the `entryTypes` form cannot replay them and reports nothing.
    const observe = (type: string, onEntries: (entries: PerformanceEntryList) => void) => {
      const observer = new PerformanceObserver((list) => onEntries(list.getEntries()));
      observer.observe({ type, buffered: true });
      return observer;
    };
    const keepLatestPaint = (entries: PerformanceEntryList) => {
      const latest = entries.at(-1);
      if (latest) result.lcp = latest.startTime;
    };
    const addShifts = (entries: PerformanceEntryList) => {
      for (const entry of entries as Array<PerformanceEntry & LayoutShiftFields>) {
        if (!entry.hadRecentInput) result.cls += entry.value;
      }
    };
    const lcpObserver = result.lcpSupported
      ? observe("largest-contentful-paint", keepLatestPaint)
      : null;
    const shiftObserver = supported.includes("layout-shift")
      ? observe("layout-shift", addShifts)
      : null;
    await new Promise((resolve) => setTimeout(resolve, settle));
    // Entries still queued for a callback come back from takeRecords before the observers stop.
    if (lcpObserver) keepLatestPaint(lcpObserver.takeRecords());
    if (shiftObserver) addShifts(shiftObserver.takeRecords());
    lcpObserver?.disconnect();
    shiftObserver?.disconnect();
    return result;
  }, settleMs);
}
