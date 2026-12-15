import { withoutQuotedRequest } from "../../utils/errors/extract-message";
import { redactPrivatePaths } from "./private-paths";

const REDACTED = "[REDACTED]";
const REDACTED_EMAIL = "[REDACTED_EMAIL]";
const REDACTED_TOKEN = "[REDACTED_TOKEN]";
const REDACTED_WALLET = "[REDACTED_WALLET]";

/**
 * An email in the permissive sense: a local part of any characters but space, `@` and the
 * RFC 5322 specials (so every atext character, `!#$%&'*+/=?^_{|}~-`, and any Unicode letter),
 * then `@` and a dotted domain whose last label starts with a letter. A match starts only where
 * a local part can start, which keeps the scan linear.
 */
const EMAIL_PATTERN =
  /(?<![^\s@"(),:;<>[\]\\])[^\s@"(),:;<>[\]\\]+@(?:[\p{L}\p{M}\p{N}-]+\.)+\p{L}[\p{L}\p{M}\p{N}-]+/gu;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g;
const WALLET_PATTERN = /0x[a-fA-F0-9]{40}/g;
const URL_PATTERN = /\bhttps?:\/\/[^\s"'<>]+/g;
// A word holding a percent escape, such as `alice%40example.com` from a query string.
const ENCODED_WORD_PATTERN = /(?<![^\s"'<>])[^\s"'<>]*%[0-9A-Fa-f]{2}[^\s"'<>]*/g;
const HEX_PAIR_PATTERN = /^[0-9A-Fa-f]{2}$/;
/** In a word that holds escapes, these characters written as they are separate query fields. */
const QUERY_DELIMITERS = new Set(["&", "=", "?"]);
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
  return redactEncodedPersonalData(redactPrivatePaths(withoutQuotedRequest(value)))
    .replace(JWT_PATTERN, REDACTED_TOKEN)
    .replace(EMAIL_PATTERN, REDACTED_EMAIL)
    .replace(WALLET_PATTERN, REDACTED_WALLET)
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

/**
 * An email or account address can arrive percent-encoded, as in a query string an error quotes.
 * A word holding escapes is decoded (twice-encoded text included) and every email or address
 * found in the decoded text has its original, encoded span replaced. The rest of the word keeps
 * its exact bytes, so an unrelated `%26` stays `%26`. In such a word an `&`, `=` or `?` written
 * as it is separates query fields and so bounds an email; one that was encoded does not.
 */
function redactEncodedPersonalData(value: string): string {
  if (!value.includes("%")) return value;
  return value.replace(ENCODED_WORD_PATTERN, (word) => {
    let mapped: MappedText = {
      text: word,
      starts: Array.from({ length: word.length }, (_unit, index) => index),
      ends: Array.from({ length: word.length }, (_unit, index) => index + 1),
    };
    for (let pass = 0; pass < MAX_DECODE_PASSES; pass += 1) {
      const next = decodeOnce(mapped);
      if (next.text === mapped.text) break;
      mapped = next;
    }

    // Split by UTF-16 unit so indexes line up with the spans.
    const searchable = mapped.text
      .split("")
      .map((char, index) =>
        mapped.ends[index] - mapped.starts[index] === 1 && QUERY_DELIMITERS.has(char) ? " " : char
      )
      .join("");
    const redactions: Redaction[] = [];
    for (const [pattern, marker] of [
      [EMAIL_PATTERN, REDACTED_EMAIL],
      [WALLET_PATTERN, REDACTED_WALLET],
    ] as const) {
      for (const match of searchable.matchAll(pattern)) {
        const first = match.index;
        const last = first + match[0].length - 1;
        redactions.push({ start: mapped.starts[first], end: mapped.ends[last], marker });
      }
    }
    if (redactions.length === 0) return word;

    redactions.sort((left, right) => left.start - right.start);
    let result = "";
    let cursor = 0;
    for (const { start, end, marker } of redactions) {
      if (start < cursor) continue;
      result += word.slice(cursor, start) + marker;
      cursor = end;
    }
    return result + word.slice(cursor);
  });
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
