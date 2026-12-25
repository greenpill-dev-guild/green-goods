import { withoutQuotedRequest } from "../../utils/errors/extract-message";
import { redactPrivatePaths } from "./private-paths";

const REDACTED = "[REDACTED]";
const REDACTED_EMAIL = "[REDACTED_EMAIL]";
const REDACTED_TOKEN = "[REDACTED_TOKEN]";
const REDACTED_WALLET = "[REDACTED_WALLET]";

/**
 * An email's local part starts at the start of the text, after whitespace or a quote, after
 * a URL delimiter, or after a backslash or an at sign, so in `?q=a&email=jane@example.org` only
 * `jane@example.org` is an email, and so is the one in JSON's escaped `\njane@example.org` or in
 * `@jane@example.org`. An unquoted local part holds any other character, apostrophes and Unicode
 * letters included; a quoted one (`"jane doe"@example.org`) holds anything on one line but a quote.
 */
const LOCAL_PART_BOUNDARIES = new Set(Array.from("\"'`/?&=:;,<>()[]\\@"));
const NOT_IN_LOCAL_PART = new Set(Array.from('@"`\\/?&=:;,<>()[]'));
const WHITESPACE = /\s/;
/** A dotted domain whose last label starts with a letter, read from just after the `@`. */
const DOMAIN_PATTERN = /(?:[\p{L}\p{M}\p{N}-]+\.)+\p{L}[\p{L}\p{M}\p{N}-]+/uy;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g;
const WALLET_PATTERN = /0x[a-fA-F0-9]{40}/g;
const URL_PATTERN = /\bhttps?:\/\/[^\s"'<>]+/g;
const HEX_PAIR_PATTERN = /^[0-9A-Fa-f]{2}$/;
/** Text encoded twice (`%2540`) is decoded twice; beyond this it is left as it is. */
const MAX_DECODE_PASSES = 3;
const SENSITIVE_ASSIGNMENT_PATTERN =
  /\b(api[_-]?key|apikey|token|credential[_-]?id|credentialId|wallet[_-]?address|smart[_-]?account[_-]?address)=([^&\s"'<>]+)/gi;
const MAX_STRING_LENGTH = 4_000;
const MAX_ARRAY_LENGTH = 50;
const MAX_DEPTH = 8;

const SENSITIVE_KEY_PATTERN =
  /(authorization|cookie|token|secret|password|private|session|jwt|api[_-]?key|platform[_-]?id|sender|credential|wallet|address|email|distinct|replay|user[_-]?(?:id|name)|chat[_-]?id|thread[_-]?id)/i;

export type RedactedTelemetryValue =
  | null
  | boolean
  | number
  | string
  | RedactedTelemetryValue[]
  | { [key: string]: RedactedTelemetryValue };

export function redactTelemetryString(value: string): string {
  return redactPersonalData(
    redactPrivatePaths(withoutQuotedRequest(value)).replace(JWT_PATTERN, REDACTED_TOKEN)
  )
    .replace(SENSITIVE_ASSIGNMENT_PATTERN, (_match, key: string) => `${key}=${REDACTED}`)
    .replace(URL_PATTERN, redactUrl)
    .slice(0, MAX_STRING_LENGTH);
}

export function sanitizeTelemetryValue(value: unknown): RedactedTelemetryValue {
  return sanitizeValue(value, 0, new WeakSet<object>());
}

export function sanitizeTelemetryContext(value: Record<string, unknown>): Record<string, unknown> {
  return sanitizeTelemetryValue(value) as Record<string, unknown>;
}

/** Decoded text with, for each UTF-16 unit, the span of the original word it was decoded from. */
interface MappedText {
  text: string;
  starts: number[];
  ends: number[];
}

function escapeByteAt(text: string, index: number): number | null {
  if (text[index] !== "%") return null;
  const hex = text.slice(index + 1, index + 3);
  return HEX_PAIR_PATTERN.test(hex) ? Number.parseInt(hex, 16) : null;
}

function utf8SequenceLength(leadByte: number): number {
  if (leadByte < 0x80) return 1;
  if (leadByte >= 0xf0 && leadByte < 0xf8) return 4;
  if (leadByte >= 0xe0) return 3;
  if (leadByte >= 0xc0) return 2;
  return 0;
}

/** Decode one layer of percent escapes, one UTF-8 character at a time, keeping each span. */
function decodeOnce(input: MappedText): MappedText {
  const output: MappedText = { text: "", starts: [], ends: [] };
  const emit = (chars: string, from: number, to: number) => {
    output.text += chars;
    for (let unit = 0; unit < chars.length; unit += 1) {
      output.starts.push(input.starts[from]);
      output.ends.push(input.ends[to]);
    }
  };

  let index = 0;
  while (index < input.text.length) {
    const lead = escapeByteAt(input.text, index);
    const length = lead === null ? 0 : utf8SequenceLength(lead);
    let sequence = "";
    for (let byte = 0; byte < length; byte += 1) {
      if (escapeByteAt(input.text, index + byte * 3) === null) break;
      sequence += input.text.slice(index + byte * 3, index + byte * 3 + 3);
    }
    let decoded: string | null = null;
    if (length > 0 && sequence.length === length * 3) {
      try {
        decoded = decodeURIComponent(sequence);
      } catch {
        decoded = null;
      }
    }
    if (decoded === null) {
      // Not an escape, or not whole UTF-8: the character stays as it was.
      emit(input.text[index], index, index);
      index += 1;
      continue;
    }
    emit(decoded, index, index + sequence.length - 1);
    index += sequence.length;
  }
  return output;
}

interface Redaction {
  start: number;
  end: number;
  marker: string;
}

function isLocalPartBoundary(char: string | undefined): boolean {
  return char === undefined || WHITESPACE.test(char) || LOCAL_PART_BOUNDARIES.has(char);
}

function isLocalPartChar(char: string): boolean {
  return !WHITESPACE.test(char) && !NOT_IN_LOCAL_PART.has(char);
}

/** The end of the domain after an `@` at `index`, or null when no email continues there. */
function emailEndAt(text: string, index: number): number | null {
  if (text[index] !== "@") return null;
  DOMAIN_PATTERN.lastIndex = index + 1;
  return DOMAIN_PATTERN.test(text) ? DOMAIN_PATTERN.lastIndex : null;
}

/**
 * The `[start, end)` span of each email in the text, read left to right in one pass: every
 * quoted or unquoted run is read once, so the scan stays linear.
 */
function findEmails(text: string): Array<[number, number]> {
  const spans: Array<[number, number]> = [];
  let index = 0;
  while (index < text.length) {
    if (!isLocalPartBoundary(text[index - 1])) {
      index += 1;
      continue;
    }
    if (text[index] === '"') {
      let close = index + 1;
      while (close < text.length && text[close] !== '"' && text[close] !== "\n") close += 1;
      const end = close > index + 1 && text[close] === '"' ? emailEndAt(text, close + 1) : null;
      if (end !== null) spans.push([index, end]);
      index = end ?? index + 1;
      continue;
    }
    let runEnd = index;
    while (runEnd < text.length && isLocalPartChar(text[runEnd])) runEnd += 1;
    if (runEnd === index) {
      index += 1;
      continue;
    }
    // A leading apostrophe quotes the email rather than starting it.
    let start = index;
    while (start < runEnd && text[start] === "'") start += 1;
    const end = start < runEnd ? emailEndAt(text, runEnd) : null;
    if (end !== null) spans.push([start, end]);
    index = end ?? runEnd;
  }
  return spans;
}

/** Decode up to `MAX_DECODE_PASSES` layers of percent escapes, keeping each character's span. */
function decodeWithSpans(value: string): MappedText {
  let mapped: MappedText = {
    text: value,
    starts: Array.from({ length: value.length }, (_unit, index) => index),
    ends: Array.from({ length: value.length }, (_unit, index) => index + 1),
  };
  for (let pass = 0; pass < MAX_DECODE_PASSES; pass += 1) {
    const next = decodeOnce(mapped);
    if (next.text === mapped.text) break;
    mapped = next;
  }
  return mapped;
}

/**
 * Replace every email and account address, written plainly or percent-encoded (twice-encoded
 * text included), as in a query string an error quotes, and the value of a percent-encoded
 * sensitive assignment (`token%3D...`), which the plain assignment pass cannot read. Matches are
 * found in the decoded text and their original, encoded spans replaced; every other byte stays
 * as it was, so an unrelated `%26` stays `%26`.
 */
function redactPersonalData(value: string): string {
  const mapped: MappedText | null = value.includes("%") ? decodeWithSpans(value) : null;
  const text = mapped?.text ?? value;
  const redactions: Redaction[] = [];
  const add = (first: number, end: number, marker: string) =>
    redactions.push({
      start: mapped ? mapped.starts[first] : first,
      end: mapped ? mapped.ends[end - 1] : end,
      marker,
    });

  for (const [start, end] of findEmails(text)) add(start, end, REDACTED_EMAIL);
  for (const match of text.matchAll(WALLET_PATTERN)) {
    add(match.index, match.index + match[0].length, REDACTED_WALLET);
  }
  if (mapped) {
    for (const match of text.matchAll(SENSITIVE_ASSIGNMENT_PATTERN)) {
      const end = match.index + match[0].length;
      add(end - match[2].length, end, REDACTED);
    }
  }
  if (redactions.length === 0) return value;

  // At one start the longer span wins, and a span that overlaps a replaced one widens it, so no
  // tail of a longer match (an assignment holding an email) survives.
  redactions.sort((left, right) => left.start - right.start || right.end - left.end);
  let result = "";
  let cursor = 0;
  for (const { start, end, marker } of redactions) {
    if (start < cursor) {
      cursor = Math.max(cursor, end);
      continue;
    }
    result += value.slice(cursor, start) + marker;
    cursor = end;
  }
  return result + value.slice(cursor);
}

function redactUrl(value: string): string {
  try {
    const url = new URL(value);
    return `${url.origin}${redactTelemetryString(url.pathname)}`;
  } catch {
    return REDACTED;
  }
}

function sanitizeValue(
  value: unknown,
  depth: number,
  seen: WeakSet<object>
): RedactedTelemetryValue {
  if (value === null || value === undefined) return null;

  if (typeof value === "string") return redactTelemetryString(value);
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "symbol" || typeof value === "function") return String(value);

  if (depth >= MAX_DEPTH) return "[REDACTED_DEPTH]";

  if (value instanceof Error) {
    return {
      name: redactTelemetryString(value.name),
      message: redactTelemetryString(value.message),
      stack: value.stack ? redactTelemetryString(value.stack) : null,
    };
  }

  if (value instanceof URL) return redactUrl(value.toString());
  if (value instanceof Date) return value.toISOString();

  if (Array.isArray(value)) {
    return value.slice(0, MAX_ARRAY_LENGTH).map((entry) => sanitizeValue(entry, depth + 1, seen));
  }

  if (typeof value === "object") {
    if (seen.has(value)) return "[REDACTED_CIRCULAR]";
    seen.add(value);

    const output: Record<string, RedactedTelemetryValue> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      const safeKey = redactTelemetryString(key);
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        output[safeKey] = REDACTED;
        continue;
      }
      output[safeKey] = sanitizeValue(entry, depth + 1, seen);
    }
    return output;
  }

  return REDACTED;
}
