import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CaptureResult } from "posthog-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  dropDevelopmentHostExceptions,
  dropExtensionExceptions,
  dropSkippedTransitionExceptions,
  initializePostHog,
  protectReportingCeremonies,
  redactExceptionText,
  segmentEvent,
  tagExternalExceptions,
} from "../../modules/app/posthog-browser";
import { getTelemetrySegmentation } from "../../modules/app/telemetry-context";
import { recordCrash } from "../../modules/app/crash-reports";
import { restoreExceptionTopLevelProps, setBrowserReplayPath } from "../../modules/app/posthog";

const posthogMock = vi.hoisted(() => ({
  capture: vi.fn(),
  captureException: vi.fn(),
  config: { api_host: "" },
  get_distinct_id: vi.fn(() => "test-distinct-id"),
  identify: vi.fn(),
  init: vi.fn(),
  getFeatureFlag: vi.fn(),
  onFeatureFlags: vi.fn(),
  register: vi.fn(),
  reset: vi.fn(),
  startSessionRecording: vi.fn(),
  stopSessionRecording: vi.fn(),
}));

vi.mock("posthog-js", () => ({ posthog: posthogMock }));

const makeEvent = (properties: Record<string, unknown>, event = "$exception"): CaptureResult =>
  ({ event, properties }) as unknown as CaptureResult;

const sharedSrcDir = fileURLToPath(new URL("../../", import.meta.url));
const IMPORT_FROM = /^\s*import\s+(?!["'])([^;]*?)\s+from\s+["']([^"']+)["']/gm;
const SIDE_EFFECT_IMPORT = /^\s*import\s+["']([^"']+)["']/gm;
const EXPORT_FROM =
  /^\s*export\s+(type\s+)?(\*(?:\s+as\s+[\w$]+)?|\{[^;]*?\})\s*from\s+["']([^"']+)["']/gm;
const DYNAMIC_IMPORT = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;
const REGEX_KEYWORD_BEFORE = /\b(?:return|case|throw|in|of|typeof|void|delete|yield|await)\s*$/;

function blankNonCode(source: string): string {
  let out = "";
  let i = 0;
  let last = "";
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") {
        out += " ";
        i += 1;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end === -1 ? source.length : end + 2;
      out += source.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const keep = /(?:\bfrom|\bimport)\s*\(?\s*$/.test(out.slice(-40));
      let end = i + 1;
      while (end < source.length && source[end] !== ch && source[end] !== "\n") {
        end += source[end] === "\\" ? 2 : 1;
      }
      const body = source.slice(i + 1, end);
      out += ch + (keep ? body : body.replace(/[^\n]/g, " ")) + ch;
      i = end + 1;
      last = ch;
      continue;
    }
    if (ch === "`") {
      out += "`";
      i += 1;
      let depth = 0;
      while (i < source.length) {
        const cur = source[i];
        if (depth === 0 && cur === "`") break;
        if (depth === 0 && cur === "\\") {
          out += "  ";
          i += 2;
          continue;
        }
        if (depth === 0 && cur === "$" && source[i + 1] === "{") {
          out += "${";
          i += 2;
          depth = 1;
          continue;
        }
        if (depth > 0) {
          if (cur === "{") depth += 1;
          else if (cur === "}") depth -= 1;
          out += cur;
        } else {
          out += cur === "\n" ? "\n" : " ";
        }
        i += 1;
      }
      out += "`";
      i += 1;
      last = "`";
      continue;
    }
    if (
      ch === "/" &&
      (last === "" ||
        "(,=:[!&|?{};+-*%<>~^".includes(last) ||
        REGEX_KEYWORD_BEFORE.test(out.slice(-20)))
    ) {
      let end = i + 1;
      let inClass = false;
      while (end < source.length && source[end] !== "\n") {
        if (source[end] === "\\") {
          end += 2;
          continue;
        }
        if (source[end] === "[") inClass = true;
        else if (source[end] === "]") inClass = false;
        else if (source[end] === "/" && !inClass) break;
        end += 1;
      }
      out += `/${" ".repeat(Math.max(0, end - i - 1))}/`;
      i = end + 1;
      last = "/";
      continue;
    }
    out += ch;
    if (!/\s/.test(ch)) last = ch;
    i += 1;
  }
  return out;
}

function isTypeOnlyList(clause: string): boolean {
  const inner = clause.slice(1, -1).trim();
  if (!inner) return true;
  return inner
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .every((item) => /^type\s+(?!as\b)/.test(item));
}

function runtimeImportSpecifiers(source: string): string[] {
  const code = blankNonCode(source);
  const specifiers: string[] = [];
  for (const match of code.matchAll(IMPORT_FROM)) {
    const clause = match[1]?.trim();
    const specifier = match[2];
    if (!clause || !specifier) continue;
    if (/^type(?:\s+|\{)/.test(clause)) continue;
    if (clause.startsWith("{") && clause.endsWith("}") && isTypeOnlyList(clause)) continue;
    specifiers.push(specifier);
  }
  for (const match of code.matchAll(SIDE_EFFECT_IMPORT)) {
    if (match[1]) specifiers.push(match[1]);
  }
  for (const match of code.matchAll(EXPORT_FROM)) {
    if (match[1]) continue;
    const body = match[2]?.trim();
    const specifier = match[3];
    if (!body || !specifier) continue;
    if (body.startsWith("{") && body.endsWith("}") && isTypeOnlyList(body)) continue;
    specifiers.push(specifier);
  }
  for (const match of code.matchAll(DYNAMIC_IMPORT)) {
    if (match[1]) specifiers.push(match[1]);
  }
  return specifiers;
}

function resolveLocalModule(fromFile: string, specifier: string): string | null {
  if (specifier === "@green-goods/shared" || specifier.startsWith("@green-goods/shared/")) {
    // Follow the package's exports and fail the guard on an unresolvable self-reference.
    return createRequire(fromFile).resolve(specifier);
  }
  let base: string;
  if (specifier.startsWith(".")) {
    base = path.resolve(path.dirname(fromFile), specifier);
  } else if (specifier.startsWith("@/")) {
    base = path.resolve(sharedSrcDir, specifier.slice(2));
  } else if (specifier.startsWith("@shared/")) {
    base = path.resolve(sharedSrcDir, specifier.slice("@shared/".length));
  } else {
    return null;
  }
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, "index.ts"),
    path.join(base, "index.tsx"),
  ]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

function collectRuntimeImportGraph(entryFile: string): {
  visited: string[];
  externalSpecifiers: Array<{ from: string; specifier: string }>;
} {
  const visited = new Set<string>();
  const externalSpecifiers: Array<{ from: string; specifier: string }> = [];
  const queue = [entryFile];
  while (queue.length > 0) {
    const file = queue.shift();
    if (!file || visited.has(file)) continue;
    visited.add(file);
    const source = readFileSync(file, "utf8");
    for (const specifier of runtimeImportSpecifiers(source)) {
      const localTarget = resolveLocalModule(file, specifier);
      if (localTarget) {
        if (!visited.has(localTarget)) queue.push(localTarget);
      } else if (!specifier.startsWith(".")) {
        externalSpecifiers.push({
          from: path.relative(sharedSrcDir, file).split(path.sep).join("/"),
          specifier,
        });
      }
    }
  }
  return { visited: [...visited], externalSpecifiers };
}

describe("dropExtensionExceptions", () => {
  it("drops the verified frameless extension tab error", () => {
    const out = dropExtensionExceptions(
      makeEvent({
        $exception_list: [
          {
            type: "Error",
            value: "No tab with id: 1980836477.",
            mechanism: { handled: false, synthetic: true },
          },
        ],
      })
    );

    expect(out).toBeNull();
  });

  it("keeps unrelated frameless application exceptions", () => {
    const event = makeEvent({
      $exception_list: [
        {
          type: "UnhandledRejection",
          value: "Non-Error promise rejection captured with value: failed",
          mechanism: { handled: false, synthetic: true },
        },
      ],
    });

    expect(dropExtensionExceptions(event)).toBe(event);
  });

  it("keeps a matching message without the extension autocapture mechanism", () => {
    const event = makeEvent({
      $exception_list: [
        {
          type: "Error",
          value: "No tab with id: 1980836477.",
          mechanism: { handled: true, synthetic: false },
        },
      ],
    });

    expect(dropExtensionExceptions(event)).toBe(event);
  });

  it("drops an exception whose frame filename contains extension://", () => {
    const out = dropExtensionExceptions(
      makeEvent({
        $exception_list: [
          {
            type: "TypeError",
            value: "undefined is not an object",
            stacktrace: {
              frames: [{ filename: "chrome-extension://abc/content.js" }],
            },
          },
        ],
      })
    );

    expect(out).toBeNull();
  });

  it("keeps an exception raised by Green Goods code", () => {
    const event = makeEvent({
      $exception_list: [
        {
          type: "TypeError",
          value: "Cannot read properties of null",
          stacktrace: {
            frames: [{ filename: "https://www.greengoods.app/assets/index.js" }],
          },
        },
      ],
    });

    expect(dropExtensionExceptions(event)).toBe(event);
  });

  it("passes non-exception events through untouched", () => {
    const event = makeEvent({ $current_url: "/gardens" }, "$pageview");
    expect(dropExtensionExceptions(event)).toBe(event);
  });

  it("leaves the event untouched when there is no $exception_list", () => {
    const event = makeEvent({});
    expect(dropExtensionExceptions(event)).toBe(event);
  });

  it("handles a null event safely", () => {
    expect(dropExtensionExceptions(null)).toBeNull();
  });
});

describe("dropDevelopmentHostExceptions", () => {
  it("drops an exception raised on localhost", () => {
    const event = makeEvent({
      $current_url: "https://localhost:3001/?mockAuth=1&presentation=1",
      $exception_list: [{ type: "TypeError", value: "Failed to fetch" }],
    });

    expect(dropDevelopmentHostExceptions(event)).toBeNull();
  });

  it("drops an exception raised on a loopback address", () => {
    const event = makeEvent({
      $current_url: "http://127.0.0.1:3001/gardens",
      $exception_list: [{ type: "TypeError", value: "Failed to fetch" }],
    });

    expect(dropDevelopmentHostExceptions(event)).toBeNull();
  });

  it("drops an exception raised on a Cloudflare dev tunnel host", () => {
    const event = makeEvent({
      $current_url: "https://calm-forest-1234.trycloudflare.com/gardens",
      $exception_list: [{ type: "TypeError", value: "Failed to fetch" }],
    });

    expect(dropDevelopmentHostExceptions(event)).toBeNull();
  });

  it("keeps an exception raised on the production host", () => {
    const event = makeEvent({
      $current_url: "https://www.greengoods.app/gardens",
      $exception_list: [{ type: "TypeError", value: "Failed to fetch" }],
    });

    expect(dropDevelopmentHostExceptions(event)).toBe(event);
  });

  it("passes non-exception events through untouched", () => {
    const event = makeEvent({ $current_url: "https://localhost:3001/" }, "$pageview");
    expect(dropDevelopmentHostExceptions(event)).toBe(event);
  });

  it("handles a null event safely", () => {
    expect(dropDevelopmentHostExceptions(null)).toBeNull();
  });
});

describe("dropSkippedTransitionExceptions", () => {
  // posthog-js records a DOMException as type "DOMException" and value "<name>: <message>".
  const makeDomExceptionEvent = (value: string) =>
    makeEvent({
      $exception_list: [
        { type: "DOMException", value, mechanism: { handled: false, synthetic: false } },
      ],
    });

  it.each([
    // Chromium, current and older wording
    "AbortError: Transition was skipped. New ViewTransition started",
    "AbortError: Transition was skipped",
    // WebKit, including Chrome on iOS
    "AbortError: Old view transition aborted by new view transition.",
    "AbortError: Skipping view transition because skipTransition() was called.",
    // Gecko
    "AbortError: Skipped ViewTransition due to another transition starting",
  ])("drops the skipped view transition %s", (value) => {
    expect(dropSkippedTransitionExceptions(makeDomExceptionEvent(value))).toBeNull();
  });

  it.each([
    // Other skip reasons stay visible; a duplicate view-transition-name, for one, is a real bug
    "InvalidStateError: Transition was aborted because of invalid state",
    "InvalidStateError: Skipping view transition because viewport size changed.",
    // An aborted request is not a view transition
    "AbortError: The user aborted a request.",
  ])("keeps %s", (value) => {
    const event = makeDomExceptionEvent(value);
    expect(dropSkippedTransitionExceptions(event)).toBe(event);
  });

  it("keeps a non-DOMException error that quotes the skip message", () => {
    const event = makeEvent({
      $exception_list: [{ type: "Error", value: "Transition was skipped" }],
    });

    expect(dropSkippedTransitionExceptions(event)).toBe(event);
  });

  it("passes non-exception events through untouched", () => {
    const event = makeEvent({ $current_url: "/home" }, "$pageview");
    expect(dropSkippedTransitionExceptions(event)).toBe(event);
  });

  it("leaves the event untouched when there is no $exception_list", () => {
    const event = makeEvent({});
    expect(dropSkippedTransitionExceptions(event)).toBe(event);
  });

  it("handles a null event safely", () => {
    expect(dropSkippedTransitionExceptions(null)).toBeNull();
  });
});

describe("segmentEvent", () => {
  it("replaces a returning browser's stale segmentation on the first pageview (PRD-1560)", () => {
    // PostHog sends this pageview from inside init, with the last visit's persisted properties.
    const out = segmentEvent(
      makeEvent(
        {
          $current_url: "https://greengoods.app/",
          release: "previous-release",
          is_test_account: true,
        },
        "$pageview"
      )
    );

    expect(out?.properties).toMatchObject({
      $current_url: "https://greengoods.app/",
      ...getTelemetrySegmentation(),
    });
    expect(out?.properties.release).not.toBe("previous-release");
    // Earlier builds registered a test flag; test traffic is filtered in PostHog now.
    expect(out?.properties).not.toHaveProperty("is_test_account");
  });
});

describe("segmentEvent on a kept crash report", () => {
  const crashed = { environment: "preview", app_surface: "admin", release: "release-that-crashed" };

  it.each([
    "error_tracked",
    "$exception",
  ])("keeps the release, environment and surface that crashed on %s", (event) => {
    // A later build delivers the report; `crash-reports` stored where the crash happened.
    const out = segmentEvent(
      makeEvent({ ...crashed, crash_report_id: "5b0c1b0e-0000-4000-8000-000000000001" }, event)
    );

    expect(out?.properties).toMatchObject(crashed);
  });

  it("stamps this build on an ordinary event that names another release", () => {
    const out = segmentEvent(makeEvent(crashed, "error_tracked"));

    expect(out?.properties).toMatchObject(getTelemetrySegmentation());
    expect(out?.properties.release).not.toBe(crashed.release);
  });

  it("stamps this build where a kept report stored no segmentation", () => {
    const out = segmentEvent(
      makeEvent({ crash_report_id: "5b0c1b0e-0000-4000-8000-000000000002" }, "error_tracked")
    );

    expect(out?.properties).toMatchObject(getTelemetrySegmentation());
  });
});

describe("redactExceptionText", () => {
  const email = "gardener@example.org";
  const wallet = "0x1111111111111111111111111111111111111111";

  it("redacts an email and an account address from an uncaught error the SDK captured", () => {
    // The shape posthog-js sends for an unhandled rejection it captured itself.
    const out = redactExceptionText(
      makeEvent({
        $current_url: "https://greengoods.app/home",
        $exception_message: `Sign-in failed for ${email} from ${wallet}`,
        $exception_type: "UnhandledRejection",
        $exception_list: [
          {
            type: "UnhandledRejection",
            value: `Sign-in failed for ${email} from ${wallet}`,
            mechanism: { handled: false, synthetic: false },
            stacktrace: {
              type: "raw",
              frames: [
                {
                  filename: "https://greengoods.app/assets/main-abc123.js",
                  function: "signIn",
                  lineno: 12,
                  context_line: `throw new Error("no account for ${email} at ${wallet}")`,
                },
              ],
            },
          },
        ],
      })
    );

    const serialized = JSON.stringify(out);
    expect(serialized).not.toContain(email);
    expect(serialized).not.toContain(wallet);
    expect(out?.properties.$exception_message).toBe(
      "Sign-in failed for [REDACTED_EMAIL] from [REDACTED_WALLET]"
    );
    // What groups and symbolicates the error is kept.
    expect(out?.properties.$exception_list[0]).toMatchObject({
      type: "UnhandledRejection",
      mechanism: { handled: false, synthetic: false },
      stacktrace: {
        frames: [
          {
            filename: "https://greengoods.app/assets/main-abc123.js",
            function: "signIn",
            lineno: 12,
          },
        ],
      },
    });
    expect(out?.properties.$current_url).toBe("https://greengoods.app/home");
  });

  const percentEncodeEvery = (text: string) =>
    Array.from(text, (char) => `%${char.charCodeAt(0).toString(16).padStart(2, "0")}`).join("");

  it.each([
    ["plainly", email, wallet],
    ["percent-encoded", encodeURIComponent(email), percentEncodeEvery(wallet)],
    [
      "encoded twice",
      encodeURIComponent(encodeURIComponent(email)),
      `%2530%2578${wallet.slice(2)}`,
    ],
    [
      "inside a query string",
      `/login?email=${encodeURIComponent(email)}`,
      `?from=%30x${wallet.slice(2)}`,
    ],
  ])("redacts an email and account address written %s through the whole before_send chain", (_form, emailText, walletText) => {
    initializePostHog(`redaction-chain-${_form}`);
    const chain = posthogMock.init.mock.calls.at(-1)?.[1].before_send as Array<
      (event: CaptureResult | null) => CaptureResult | null
    >;
    const message = `Sign-in failed for ${emailText} from ${walletText}`;

    const out = chain.reduce<CaptureResult | null>(
      (event, step) => step(event),
      makeEvent({
        $current_url: "https://greengoods.app/home",
        $exception_message: message,
        $exception_list: [{ type: "Error", value: message, mechanism: { handled: false } }],
      })
    );

    const serialized = JSON.stringify(out);
    expect(out?.properties.$exception_message).toContain("[REDACTED_EMAIL]");
    expect(out?.properties.$exception_message).toContain("[REDACTED_WALLET]");
    expect(out?.properties.$exception_list[0].value).toBe(out?.properties.$exception_message);
    for (const leaked of [email, emailText, wallet, walletText, "example.org", "1111111111"]) {
      expect(serialized).not.toContain(leaked);
    }
  });

  const runChain = (message: string, key: string) => {
    initializePostHog(key);
    const chain = posthogMock.init.mock.calls.at(-1)?.[1].before_send as Array<
      (event: CaptureResult | null) => CaptureResult | null
    >;
    return chain.reduce<CaptureResult | null>(
      (event, step) => step(event),
      makeEvent({
        $exception_message: message,
        $exception_list: [{ type: "Error", value: message, mechanism: { handled: false } }],
      })
    );
  };

  const unusualEmail = "name!@example.invalid";
  const unicodeEmail = "josé@éxample.invalid";

  it.each([
    ["an unusual local part plainly", unusualEmail, unusualEmail],
    ["an unusual local part percent-encoded", unusualEmail, "name%21%40example.invalid"],
    ["an unusual local part fully encoded", unusualEmail, percentEncodeEvery(unusualEmail)],
    [
      "an unusual local part encoded twice",
      unusualEmail,
      encodeURIComponent(percentEncodeEvery(unusualEmail)),
    ],
    ["a Unicode email percent-encoded", unicodeEmail, encodeURIComponent(unicodeEmail)],
    [
      "a Unicode email encoded twice",
      unicodeEmail,
      encodeURIComponent(encodeURIComponent(unicodeEmail)),
    ],
  ])("redacts %s through the whole before_send chain", (form, email, emailText) => {
    const out = runChain(`Sign-in failed for ${emailText} today`, `redaction-email-${form}`);

    expect(out?.properties.$exception_message).toBe("Sign-in failed for [REDACTED_EMAIL] today");
    expect(out?.properties.$exception_list[0].value).toBe(
      "Sign-in failed for [REDACTED_EMAIL] today"
    );
    const serialized = JSON.stringify(out);
    for (const leaked of [email, emailText, "example.invalid", "xample.invalid"]) {
      expect(serialized).not.toContain(leaked);
    }
  });

  const quotedEmail = '"jane doe"@example.invalid';
  const apostropheEmail = "o'brien@example.invalid";

  it.each([
    ["a quoted local part plainly", quotedEmail, quotedEmail],
    ["a quoted local part fully encoded", quotedEmail, percentEncodeEvery(quotedEmail)],
    [
      "a quoted local part encoded twice",
      quotedEmail,
      encodeURIComponent(percentEncodeEvery(quotedEmail)),
    ],
    ["an apostrophe local part plainly", apostropheEmail, apostropheEmail],
    ["an apostrophe local part with only @ encoded", apostropheEmail, "o'brien%40example.invalid"],
    [
      "an apostrophe local part encoded twice",
      apostropheEmail,
      encodeURIComponent(encodeURIComponent(apostropheEmail)),
    ],
  ])("redacts all of %s through the whole before_send chain", (form, email, emailText) => {
    const out = runChain(`Sign-in failed for ${emailText} today`, `redaction-local-${form}`);

    expect(out?.properties.$exception_message).toBe("Sign-in failed for [REDACTED_EMAIL] today");
    const serialized = JSON.stringify(out);
    for (const leaked of [email, emailText, "jane", "brien", "example.invalid"]) {
      expect(serialized).not.toContain(leaked);
    }
  });

  it("replaces only the email in a plain query string", () => {
    const message = "GET /login?q=a&email=gardener@example.invalid&next=x failed";
    const out = runChain(message, "redaction-query-plain");

    const expected = "GET /login?q=a&email=[REDACTED_EMAIL]&next=x failed";
    expect(out?.properties.$exception_message).toBe(expected);
    expect(out?.properties.$exception_list[0].value).toBe(expected);
  });

  it("replaces only the email behind an encoded query delimiter", () => {
    const message = "GET /login%3Fq%3Da%26email%3Dgardener%2540example.invalid failed";
    const out = runChain(message, "redaction-query-encoded-delimiters");

    expect(out?.properties.$exception_message).toBe(
      "GET /login%3Fq%3Da%26email%3D[REDACTED_EMAIL] failed"
    );
  });

  it("redacts an encoded email in a query string and keeps its other escapes as they were", () => {
    const message = `GET /login?q=a%26b&email=gardener%40example.org&next=x%26y%3Dz failed`;
    const out = runChain(message, "redaction-query-ampersand");

    const expected = "GET /login?q=a%26b&email=[REDACTED_EMAIL]&next=x%26y%3Dz failed";
    expect(out?.properties.$exception_message).toBe(expected);
    expect(out?.properties.$exception_list[0].value).toBe(expected);
  });

  it("keeps percent escapes that hide no email or account address", () => {
    const message = "GET /search?q=green%20goods%2C%20gardens failed";
    const out = redactExceptionText(makeEvent({ $exception_message: message }));
    expect(out?.properties.$exception_message).toBe(message);
  });

  it("passes other events through untouched", () => {
    const event = makeEvent({ note: `${email} ${wallet}` }, "$pageview");
    expect(redactExceptionText(event)).toBe(event);
    expect(redactExceptionText(null)).toBeNull();
  });
});

describe("initializePostHog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("protects ceremony pages, drops development-host exceptions first, and tags external ones last", () => {
    initializePostHog("test-project-key");

    expect(posthogMock.init).toHaveBeenCalledWith(
      "test-project-key",
      expect.objectContaining({
        before_send: [
          protectReportingCeremonies,
          dropDevelopmentHostExceptions,
          restoreExceptionTopLevelProps,
          dropExtensionExceptions,
          dropSkippedTransitionExceptions,
          tagExternalExceptions,
          redactExceptionText,
          segmentEvent,
        ],
      })
    );
  });

  it("starts with replay disabled on permissions and resumes only after leaving reporting", () => {
    vi.stubGlobal("window", { location: { pathname: "/agent/reporting/permissions", hash: "" } });
    try {
      initializePostHog("reporting-replay-key");

      expect(posthogMock.init).toHaveBeenCalledWith(
        "reporting-replay-key",
        expect.objectContaining({
          disable_session_recording: true,
          session_recording: { maskAllInputs: true },
        })
      );
      setBrowserReplayPath("/agent/reporting/recover/request");
      expect(posthogMock.startSessionRecording).not.toHaveBeenCalled();

      setBrowserReplayPath("/gardens");
      setBrowserReplayPath("/gardens/another");
      expect(posthogMock.startSessionRecording).toHaveBeenCalledTimes(1);

      setBrowserReplayPath("/agent/reporting/permissions");
      setBrowserReplayPath("/agent/reporting/recover/request");
      expect(posthogMock.stopSessionRecording).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("sends a crash kept before the transport connected, at the time it happened", () => {
    // Offline holds the report back, as a crash before analytics loads would.
    vi.stubGlobal("navigator", { onLine: false });
    const error = new Error("Garden screen failed");
    recordCrash(error, { source: "RouteErrorBoundary:unknown" });
    expect(posthogMock.capture).not.toHaveBeenCalled();

    vi.stubGlobal("navigator", { onLine: true });
    initializePostHog("project-key-after-crash");
    vi.unstubAllGlobals();

    expect(posthogMock.capture).toHaveBeenCalledWith(
      "error_tracked",
      expect.objectContaining({ source: "RouteErrorBoundary:unknown" }),
      // Sent at once: the page that shows a crash screen is usually reloaded next.
      // Past posthog-js's own burst limit too, which would drop it silently after a held backlog.
      {
        timestamp: expect.any(Date),
        uuid: expect.any(String),
        skip_client_rate_limiting: true,
        send_instantly: true,
      }
    );
    expect(posthogMock.captureException).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Garden screen failed" }),
      expect.objectContaining({ source: "RouteErrorBoundary:unknown" })
    );
  });

  it("sends an event tracked before the transport connected in the batch, at its own time", async () => {
    // A page where analytics has not loaded yet.
    vi.resetModules();
    const { track } = await import("../../modules/app/posthog");
    const browser = await import("../../modules/app/posthog-browser");

    track("garden_viewed", { garden_address: "0x1" });
    expect(posthogMock.capture).not.toHaveBeenCalled();
    browser.initializePostHog("project-key-held-events");

    expect(posthogMock.capture).toHaveBeenCalledWith(
      "garden_viewed",
      expect.objectContaining({ garden_address: "0x1" }),
      { timestamp: expect.any(Date), uuid: expect.any(String), skip_client_rate_limiting: true }
    );
  });

  it("walks Shared package exports when checking runtime imports", () => {
    const file = resolveLocalModule(
      fileURLToPath(import.meta.url),
      "@green-goods/shared/public-contracts/ens-registration"
    );
    expect(file).toBe(path.join(sharedSrcDir, "public-contracts/ens-registration.ts"));
    expect(collectRuntimeImportGraph(file!).externalSpecifiers).toContainEqual(
      expect.objectContaining({ specifier: "viem" })
    );
  });

  it("does not import viem from posthog-browser or its runtime dependencies", () => {
    const entryFile = fileURLToPath(
      new URL("../../modules/app/posthog-browser.ts", import.meta.url)
    );
    const { visited, externalSpecifiers } = collectRuntimeImportGraph(entryFile);
    const viemImports = externalSpecifiers.filter(
      ({ specifier }) => specifier === "viem" || specifier.startsWith("viem/")
    );

    expect(visited).toContain(
      fileURLToPath(new URL("../../public-contracts/ens-registration-flag.ts", import.meta.url))
    );
    expect(viemImports).toEqual([]);
  });
});

describe("Profile username rollout", () => {
  it("opens only on a fresh boolean enable and closes on an evaluation failure", async () => {
    vi.resetModules();
    const { initializePostHog } = await import("../../modules/app/posthog-browser");
    const rollout = await import("../../modules/ens/registration-rollout");
    expect(rollout.isEnsRegistrationEnabled()).toBe(false);

    initializePostHog("username-rollout-test");
    const notify = posthogMock.onFeatureFlags.mock.calls.at(-1)?.[0];
    expect(notify).toBeTypeOf("function");
    posthogMock.getFeatureFlag.mockReturnValue("control");
    notify([], {}, { errorsLoading: false });
    expect(rollout.isEnsRegistrationEnabled()).toBe(false);
    posthogMock.getFeatureFlag.mockReturnValue(true);
    notify(["profile-ens-registration"], {}, { errorsLoading: false });
    expect(rollout.isEnsRegistrationEnabled()).toBe(true);
    expect(posthogMock.getFeatureFlag).toHaveBeenCalledWith("profile-ens-registration", {
      send_event: false,
      fresh: true,
    });
    notify([], {}, { errorsLoading: true });
    expect(rollout.isEnsRegistrationEnabled()).toBe(false);
  });
});

describe("protectReportingCeremonies", () => {
  const LOCATOR = "Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MGFi";

  it("keeps the route but drops chat link locators, and their queries, from every property", () => {
    const out = protectReportingCeremonies({
      event: "page_view",
      properties: {
        $current_url: `https://www.greengoods.app/agent/reporting/${LOCATOR}?lang=es&chosen=1797000000`,
        path: `/agent/reporting/recover/${LOCATOR}`,
        nested: { $referrer: `https://www.greengoods.app/agent/reporting/${LOCATOR}?x=1` },
      },
      $set_once: { $initial_pathname: `/agent/reporting/${LOCATOR}` },
    } as unknown as CaptureResult);

    expect(JSON.stringify(out)).not.toContain(LOCATOR);
    // The chat's language and choice time would tie one person's visits together.
    expect(JSON.stringify(out)).not.toContain("1797000000");
    expect(out?.properties.$current_url).toBe(
      "https://www.greengoods.app/agent/reporting/:requestId"
    );
    expect(out?.properties.path).toBe("/agent/reporting/recover/:requestId");
  });

  it("drops a buffered recording of permissions after the visitor has left the page", () => {
    const frame = (href: string) => ({ type: 4, data: { href } });
    const publicFrame = frame("https://www.greengoods.app/gardens");
    const makeSnapshot = (frames: ReturnType<typeof frame>[]) =>
      makeEvent({ $snapshot_data: frames }, "$snapshot");

    expect(
      protectReportingCeremonies(
        makeSnapshot([publicFrame, frame("https://www.greengoods.app/agent/reporting/permissions")])
      )
    ).toBeNull();
    expect(
      protectReportingCeremonies(
        makeSnapshot([frame("https://www.greengoods.app/#/agent/reporting/permissions")])
      )
    ).toBeNull();
    expect(protectReportingCeremonies(makeSnapshot([publicFrame]))).not.toBeNull();
  });

  // A page view sends the query apart from the path, so the path holds no locator to match.
  it.each([
    [`/agent/reporting/${LOCATOR}`, false],
    ["/agent/reporting/permissions", true],
    ["/gardens", true],
  ])("drops a page view's query only on a ceremony page (%s)", (path, kept) => {
    const out = protectReportingCeremonies(
      makeEvent({ path, search: "?lang=es&chosen=1797000000" }, "page_view")
    );

    expect(out?.properties.search).toBe(kept ? "?lang=es&chosen=1797000000" : undefined);
  });

  it("sends no recordings or element captures from a ceremony page", () => {
    vi.stubGlobal("window", { location: { pathname: `/agent/reporting/${LOCATOR}` } });
    try {
      expect(protectReportingCeremonies(makeEvent({}, "$snapshot"))).toBeNull();
      expect(protectReportingCeremonies(makeEvent({}, "$autocapture"))).toBeNull();
      expect(protectReportingCeremonies(makeEvent({}, "page_view"))).not.toBeNull();
      vi.stubGlobal("window", { location: { pathname: "/agent/reporting/permissions" } });
      expect(protectReportingCeremonies(makeEvent({}, "$snapshot"))).toBeNull();
      expect(protectReportingCeremonies(makeEvent({}, "page_view"))).not.toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
