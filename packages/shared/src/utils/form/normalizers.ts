/**
 * Form Field Normalizers
 *
 * Shared normalization functions for form fields.
 * Used by both Zod schemas (preprocess) and react-hook-form watch values
 * to ensure consistent data transformation.
 *
 * @module utils/form/normalizers
 */

/** Digits with at most one decimal point or comma: no exponent, grouping or unit. */
const TYPED_NUMBER = /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/;

/** "1,500" and "1.500" are one and a half to some people and fifteen hundred to others. */
const THOUSANDS_OR_DECIMALS = /^[+-]?[1-9]\d{0,2}[.,]\d{3}$/;

/**
 * Reads a number a person typed, for a number field's `setValueAs` and its schema. A point and a
 * comma both mark decimals. Text it cannot read one way only comes back as it was typed, so the
 * schema refuses it and the field still shows it.
 *
 * Use it with a text input: in an English browser a number input drops the comma before any code
 * sees it, so "1,5" arrives as 15.
 */
export function readTypedNumber(value: unknown): number | string | undefined {
  if (typeof value === "number") return value;
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (text === "") return undefined;
  if (!TYPED_NUMBER.test(text) || THOUSANDS_OR_DECIMALS.test(text)) return value;
  const number = Number(text.replace(",", "."));
  return Math.abs(number) <= Number.MAX_SAFE_INTEGER ? number : value;
}

/**
 * Normalizes time spent input (in hours) to minutes.
 *
 * Handles:
 * - Number (converts hours to minutes)
 * - Typed text (read by readTypedNumber, then converted)
 * - Empty string/null/undefined (returns undefined)
 *
 * @param value - Raw form value (hours, can be decimal like 1.5)
 * @returns Time spent in minutes or undefined
 */
export function normalizeTimeSpentMinutes(value: unknown): number | undefined {
  const hours = readTypedNumber(value);
  if (typeof hours !== "number" || Number.isNaN(hours) || hours < 0) return undefined;
  // Convert hours to minutes, round to nearest minute
  return Math.round(hours * 60);
}

/**
 * Formats time spent (in minutes) for display.
 *
 * Note: normalizeTimeSpentMinutes is the usual producer of this value.
 *
 * @param minutes - Time spent in minutes
 * @returns Formatted string like "2h 30m" or "45m"
 */
export function formatTimeSpent(minutes: number | undefined): string {
  if (minutes === undefined || !Number.isFinite(minutes) || minutes <= 0) return "";

  // Defensive rounding to handle non-integer inputs
  const roundedMinutes = Math.round(minutes);

  const hours = Math.floor(roundedMinutes / 60);
  const mins = roundedMinutes % 60;

  if (hours === 0) {
    return `${mins}m`;
  }
  if (mins === 0) {
    return `${hours}h`;
  }
  return `${hours}h ${mins}m`;
}
