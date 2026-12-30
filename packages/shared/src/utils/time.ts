// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="../types/temporal.d.ts" />

/**
 * Time Utilities (Temporal API)
 *
 * Modern time handling using the Temporal API.
 * Provides timezone-safe operations for dates, times, and durations.
 *
 * The Temporal API shipped in all major browsers by mid-2025, eliminating
 * the need for polyfills in production. This module provides:
 * - Timezone-safe date handling
 * - Accurate duration calculations
 * - Relative time formatting
 * - Backward-compatible Date conversion
 *
 * @module utils/time
 * @see https://tc39.es/proposal-temporal/docs/
 */
import type { IntlShape } from "react-intl";

export {
  fromCalendarDateKey,
  pickerValueToUtcDay,
  toCalendarDateKey,
  utcDayToPickerValue,
} from "./calendar-date";
export type TimeFilter = "day" | "week" | "month" | "year";

// Duration constants for time filtering
const DURATION_MS: Record<TimeFilter, number> = {
  day: 24 * 60 * 60 * 1000,
  week: 7 * 24 * 60 * 60 * 1000,
  month: 30 * 24 * 60 * 60 * 1000,
  year: 365 * 24 * 60 * 60 * 1000,
};

/**
 * Check if Temporal API is available
 */
export function isTemporalSupported(): boolean {
  return typeof Temporal !== "undefined" && typeof Temporal.Now?.instant === "function";
}

/**
 * Get timestamp cutoff for a given time filter
 *
 * @param filter - Time filter period
 * @returns Timestamp (ms) representing the cutoff point
 */
export function getTimeCutoff(filter: TimeFilter): number {
  if (isTemporalSupported()) {
    const now = Temporal.Now.instant();
    const durationMs = DURATION_MS[filter];
    const cutoff = now.subtract({ milliseconds: durationMs });
    return cutoff.epochMilliseconds;
  }

  // Fallback for environments without Temporal
  return Date.now() - DURATION_MS[filter];
}

/**
 * Normalize timestamp to milliseconds
 *
 * Handles both seconds (blockchain timestamps) and milliseconds timestamps.
 * Timestamps before ~2001 in milliseconds are assumed to be seconds.
 *
 * @param timestamp - Unix timestamp (seconds or milliseconds)
 * @returns Timestamp in milliseconds
 */
export function normalizeTimestamp(timestamp: number): number {
  // Timestamps below 1e12 are in seconds (before year ~2001 in ms)
  return timestamp < 1e12 ? timestamp * 1000 : timestamp;
}

/**
 * Filter items by time range
 *
 * @param items - Items with createdAt timestamp
 * @param filter - Time filter period
 * @returns Filtered items within the time range
 */
export function filterByTimeRange<T extends { createdAt: number }>(
  items: T[],
  filter: TimeFilter
): T[] {
  const cutoff = getTimeCutoff(filter);
  return items.filter((item) => normalizeTimestamp(item.createdAt) >= cutoff);
}

/**
 * Sort items by creation time (newest first)
 */
export function sortByCreatedAt<T extends { createdAt: number }>(items: T[]): T[] {
  return [...items].sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Creates a valid Temporal.Instant or returns null if the value is invalid.
 *
 * Handles seconds and milliseconds timestamps automatically.
 */
export function toSafeInstant(value: unknown): Temporal.Instant | null {
  if (!isTemporalSupported()) {
    // Return null if Temporal not available - callers should use toSafeDate
    return null;
  }

  if (value === null || value === undefined) return null;

  try {
    if (typeof value === "object" && value !== null && "epochMilliseconds" in value) {
      return value as Temporal.Instant;
    }

    const timestamp = typeof value === "string" ? Number(value) : value;
    if (typeof timestamp !== "number" || Number.isNaN(timestamp)) return null;

    const ms = normalizeTimestamp(timestamp);
    return Temporal.Instant.fromEpochMilliseconds(ms);
  } catch {
    return null;
  }
}

/**
 * Creates a valid Date object or returns null if the value is invalid.
 *
 * Handles seconds and milliseconds timestamps automatically.
 * This is the backward-compatible version for code still using Date.
 */
export function toSafeDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null;

  // Try Temporal first if available
  const instant = toSafeInstant(value);
  if (instant) {
    return new Date(instant.epochMilliseconds);
  }

  // Fallback to direct Date handling
  const timestamp = typeof value === "string" ? Number(value) : value;
  if (typeof timestamp !== "number" || Number.isNaN(timestamp)) return null;

  const ms = normalizeTimestamp(timestamp);
  const date = new Date(ms);

  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Formats a date value safely, returning a fallback string if invalid.
 */
export function formatDate(
  value: unknown,
  { locale, ...options }: Intl.DateTimeFormatOptions & { locale?: string } = {},
  fallback = "Invalid date"
): string {
  // Try Temporal-based formatting if available
  if (isTemporalSupported()) {
    const instant = toSafeInstant(value);
    if (instant) {
      try {
        const zonedDateTime = instant.toZonedDateTimeISO(Temporal.Now.timeZoneId());
        return zonedDateTime.toLocaleString(locale, options);
      } catch {
        // Fall through to Date-based formatting
      }
    }
  }

  // Fallback to Date-based formatting
  const date = toSafeDate(value);
  if (!date) return fallback;

  try {
    return date.toLocaleDateString(locale, options);
  } catch {
    return fallback;
  }
}

/**
 * Formats a datetime value safely with date and time, returning a fallback if invalid.
 */
export function formatDateTime(
  value: unknown,
  { locale, ...options }: Intl.DateTimeFormatOptions & { locale?: string } = {},
  fallback = "Invalid date"
): string {
  // Try Temporal-based formatting if available
  if (isTemporalSupported()) {
    const instant = toSafeInstant(value);
    if (instant) {
      try {
        const zonedDateTime = instant.toZonedDateTimeISO(Temporal.Now.timeZoneId());
        return zonedDateTime.toLocaleString(locale, {
          dateStyle: "medium",
          timeStyle: "short",
          ...options,
        });
      } catch {
        // Fall through to Date-based formatting
      }
    }
  }

  // Fallback to Date-based formatting
  const date = toSafeDate(value);
  if (!date) return fallback;

  try {
    return date.toLocaleString(locale, options);
  } catch {
    return fallback;
  }
}

/**
 * Formats a date for datetime-local input value (YYYY-MM-DDTHH:mm).
 * Returns empty string if invalid (inputs handle empty gracefully).
 */
export function toDateTimeLocalValue(value: unknown): string {
  // Try Temporal-based formatting if available
  if (isTemporalSupported()) {
    const instant = toSafeInstant(value);
    if (instant) {
      try {
        const zonedDateTime = instant.toZonedDateTimeISO(Temporal.Now.timeZoneId());
        // Format as YYYY-MM-DDTHH:mm for datetime-local inputs
        const iso = zonedDateTime.toString();
        return iso.slice(0, 16);
      } catch {
        // Fall through to Date-based formatting
      }
    }
  }

  // Fallback to Date-based formatting
  const date = toSafeDate(value);
  if (!date) return "";

  try {
    return date.toISOString().slice(0, 16);
  } catch {
    return "";
  }
}

/**
 * Creates a Date from datetime-local input value, or returns current date if invalid.
 */
export function fromDateTimeLocalValue(value: string): Date {
  if (!value) return new Date();

  // Try Temporal-based parsing if available
  if (isTemporalSupported()) {
    try {
      const plainDateTime = Temporal.PlainDateTime.from(value);
      const zonedDateTime = plainDateTime.toZonedDateTime(Temporal.Now.timeZoneId());
      return new Date(zonedDateTime.epochMilliseconds);
    } catch {
      // Fall through to Date-based parsing
    }
  }

  // Fallback to Date-based parsing
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

/**
 * An assessment's reporting period as one date range in the reader's language,
 * or null when either end is missing. Create Assessment stores each end as UTC
 * midnight of the calendar day the author picked, so the range is read in UTC:
 * a reader west of it would otherwise see the day before. An end the calendar
 * cannot hold reads as missing: the attestation keeps each end as a uint256,
 * and the range formatter fails on one beyond a Date's reach.
 */
export function formatReportingPeriod(
  intl: Pick<IntlShape, "formatDateTimeRange">,
  start: number | null | undefined,
  end: number | null | undefined
): string | null {
  if (!start || !end) return null;
  const from = normalizeTimestamp(start);
  const to = normalizeTimestamp(end);
  if (Number.isNaN(new Date(from).getTime()) || Number.isNaN(new Date(to).getTime())) return null;
  return intl.formatDateTimeRange(from, to, { dateStyle: "medium", timeZone: "UTC" });
}
