#!/usr/bin/env node
// Tests that may not run, or are not meant to stay, say so (testing.md § Test budget and
// § Ephemeral proof). A conditional skip either cannot skip on a CI runner or gives its reason, so
// a missing tool never drops proof quietly, and a diagnostic spec carries an expiry date.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { codeOnly, testFilesIn } from "./check-cn-mocks.mjs";
import { isReason } from "./check-small-test-files.mjs";

const scriptPath = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(scriptPath), "../..");

// `.skipIf(cond)` and `.runIf(cond)`: the condition is the call's argument.
const CONDITIONAL_CALL = /\.\s*(skipIf|runIf)\s*\(/g;
// `describe.skip` used as a value, as in `cond ? describe : describe.skip`, in Vitest's spelling or
// Playwright's `test.describe.skip`. A direct `.skip(` call is Check 2's: it needs an issue, an
// owner and an expiry.
const SKIP_VALUE = /(?<![.\w$])(?:test\s*\.\s*)?(?:describe|it|test)\s*\.\s*skip\b(?!\s*\()/g;
const IDENTIFIER = /(?<![.\w$])[A-Za-z_$][\w$]*/g;
// Set to "true" on a runner: GitHub sets both, and a hand-run `CI=true` gate sets the second.
const RUNNER_FLAG = /^\s*process\s*\.\s*env\s*\.\s*(?:GITHUB_ACTIONS|CI)\s*===\s*["']true["']\s*$/;
// The marker sits in a comment, and its reason is the rest of that line.
const ALLOWANCE = /(?:\/\/+|\/\*+|^[ \t]*\*)[ \t]*TEST-QUALITY:[ \t]*allow-ci-skip[ \t]+-[ \t]+(.*?)[ \t]*(?:\*\/)?[ \t]*$/;
const DIAGNOSTIC_FILE = /\.diagnostic\.(?:test|spec)\.[cm]?[jt]sx?$/;
const EXPIRY = /^[ \t]*\/\/+[ \t]*EXPIRES:[ \t]*(\d{4}-\d{2}-\d{2})[ \t]+-[ \t]+(.*?)[ \t]*$/m;
// A diagnostic spec lives for one problem: its date is at most this far ahead, and renewing it
// past that takes a new date and the reason it is still needed.
const MAX_EXPIRY_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

// A name as literal text inside a regular expression: every metacharacter escaped, backslash too.
function literal(name) {
  return name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function lineOf(text, index) {
  return text.slice(0, index).split("\n").length;
}

// Past the bracket that closes the one at `open` in blanked code, or the end of the code.
function pastClosingBracket(code, open) {
  let depth = 0;
  for (let at = open; at < code.length; at += 1) {
    if ("([{".includes(code[at])) depth += 1;
    else if (")]}".includes(code[at]) && --depth === 0) return at + 1;
  }
  return code.length;
}

// Where `const name = <value>` puts its value, as offsets into the file, or undefined.
function declaredValue(code, name) {
  const declaration = new RegExp(`(?<![.\\w$])(?:const|let|var)\\s+${literal(name)}\\s*=`).exec(code);
  if (!declaration) return undefined;
  const start = declaration.index + declaration[0].length;
  let depth = 0;
  let end = start;
  for (; end < code.length; end += 1) {
    if ("([{".includes(code[end])) depth += 1;
    else if (")]}".includes(code[end])) depth -= 1;
    else if (code[end] === ";" && depth === 0) break;
    if (depth < 0) break;
  }
  return { at: declaration.index, start, end };
}

// The bracketed conditions where a flag may be read: a `skipIf` or `runIf` call's, and an `if`,
// `while` or `switch` statement's. Each is [first offset inside, closing bracket offset].
function readingConditions(code) {
  const opens = [...code.matchAll(/\.\s*(?:skipIf|runIf)\s*\(|(?<![.\w$])(?:if|while|switch)\s*\(/g)];
  return opens.map((match) => {
    const open = match.index + match[0].length - 1;
    return [open + 1, pastClosingBracket(code, open) - 1];
  });
}

// Whether `name` is bound exactly once in the file, by a plain `const`, and only read elsewhere.
// Rather than recognise every way a name can be bound again (a parameter, typed or destructured, a
// function, a second declarator, a default), this accepts a use only where it is surely a read:
// inside a condition `readingConditions` finds, not assigned there, and, when that condition holds
// a function whose parameters could bind it, outside every bracket. Any other use declines the
// flag, so its skip has to give a reason.
function boundOnceByConst(code, name) {
  const word = literal(name);
  const declarations = [...code.matchAll(new RegExp(`(?<![.\\w$])(const|let|var)\\s+${word}(?![\\w$])`, "g"))];
  if (declarations.length !== 1 || declarations[0][1] !== "const") return false;
  const declared = declarations[0].index + declarations[0][0].length - name.length;
  const conditions = readingConditions(code);
  return [...code.matchAll(new RegExp(`(?<![.\\w$])${word}(?![\\w$])`, "g"))].every(({ index }) => {
    if (index === declared) return true;
    if (/^\s*=(?!=)/.test(code.slice(index + name.length))) return false;
    return conditions.some(([from, to]) => {
      if (index < from || index >= to) return false;
      if (!/=>|(?<![\w$.])function(?![\w$])/.test(code.slice(from, to))) return true;
      let depth = 0;
      for (let at = from; at < index; at += 1) {
        if ("([{".includes(code[at])) depth += 1;
        else if (")]}".includes(code[at])) depth -= 1;
      }
      return depth === 0;
    });
  });
}

// The condition's terms around its outermost `operator` ("&&" or "||"), or undefined when it is not
// such a chain: a conditional or a comma at the top level, an arrow there (the condition is then a
// function, always truthy; a callback inside a term is fine), or for "&&" an "||" there, which
// binds looser.
function topLevelTerms(condition, operator) {
  const terms = [];
  let depth = 0;
  let start = 0;
  for (let at = 0; at < condition.length; at += 1) {
    const char = condition[at];
    const pair = condition.slice(at, at + 2);
    if ("([{".includes(char)) depth += 1;
    else if (")]}".includes(char)) depth -= 1;
    else if (depth === 0 && pair === operator) {
      terms.push(condition.slice(start, at).trim());
      start = at + 2;
      at += 1;
    } else if (depth === 0 && (char === "?" || char === "," || pair === "=>" || (operator === "&&" && pair === "||"))) {
      return undefined;
    }
  }
  terms.push(condition.slice(start).trim());
  return terms;
}

// Whether the `@@` that ends `probe`, put in place of the `cut` characters at `at`, survives
// codeOnly, which blanks comments and strings alike: it does only where it lands in code.
function isCodeAt(source, at, cut, probe) {
  const changed = source.slice(0, at) + probe + source.slice(at + cut);
  const end = at + probe.length;
  return codeOnly(changed).slice(end - 2, end) === "@@";
}

// A reason given in a comment on the line at `line` (1-based) or the one above it. Marker text
// inside a string or template is not one. A comment is real when its `//` or `/*` opener is code,
// or, for a line inside a block comment, when closing a block just before the marker turns what
// follows into code (inside a string or template it stays text).
function allowedAt(source, lineStarts, line) {
  return [line, line - 1].some((at) => {
    if (at < 1 || at > lineStarts.length) return false;
    const start = lineStarts[at - 1];
    const text = source.slice(start, source.indexOf("\n", start) < 0 ? source.length : source.indexOf("\n", start));
    const match = ALLOWANCE.exec(text);
    if (!match || !isReason(match[1])) return false;
    const opener = start + match.index + match[0].search(/\S/);
    const marker = start + match.index + match[0].indexOf("TEST-QUALITY");
    return (source[opener] === "/" && isCodeAt(source, opener, 2, "@@")) || isCodeAt(source, marker, 0, "*/@@");
  });
}

/**
 * The 1-based lines of conditional skips that could drop a test on a CI runner without saying so.
 * `flag` below is a name declared as `process.env.GITHUB_ACTIONS === "true"` (or `CI`). A `skipIf`
 * passes when its condition is an `&&` chain with `!flag` as a whole term: on a runner that is
 * false, so the test runs and a missing tool fails it. A `runIf` has the opposite sense and passes
 * when its condition is an `||` chain with `flag` as a whole term, which is true on a runner. The
 * flag nested in brackets, compared, or negated the other way certifies nothing, and neither does
 * a name the file binds more than once, not by a plain `const`, or uses anywhere but as a whole
 * term of a skip's or a control statement's condition. `describe.skip` used as a value has no such
 * form. Any other conditional skip needs a `TEST-QUALITY: allow-ci-skip - <reason>` comment on its
 * line or the line above; for a skip used as a value, on the first line of its statement or the
 * line above that; or, when its condition reads one name and nothing else, on that name's
 * declaration, if the file binds it once with `const` and only reads it in conditions.
 */
export function unguardedConditionalSkips(source) {
  const code = codeOnly(source);
  const lineStarts = [0, ...[...source.matchAll(/\n/g)].map(({ index }) => index + 1)];
  const sites = [];
  for (const match of code.matchAll(CONDITIONAL_CALL)) {
    const open = match.index + match[0].length - 1;
    sites.push({ kind: match[1], at: match.index, from: open + 1, to: pastClosingBracket(code, open) - 1 });
  }
  for (const match of code.matchAll(SKIP_VALUE)) {
    // The statement so far: back to the last statement or block boundary.
    const from = Math.max(...[";", "{", "}"].map((mark) => code.lastIndexOf(mark, match.index))) + 1;
    sites.push({ kind: "skipValue", at: match.index, from, to: match.index });
  }
  const unguarded = [];
  for (const { kind, at, from, to } of sites.sort((a, b) => a.at - b.at)) {
    const condition = code.slice(from, to);
    const names = [...new Set(condition.match(IDENTIFIER) ?? [])];
    const declared = names.map((name) => ({ name, value: declaredValue(code, name) })).filter(({ value }) => value);
    const flags = declared.filter(
      ({ name, value }) => RUNNER_FLAG.test(source.slice(value.start, value.end)) && boundOnceByConst(code, name),
    );
    // skipIf(a && !flag) is false on a runner; runIf(a || flag) is true there. Either way it runs.
    const terms = kind === "skipIf" ? topLevelTerms(condition, "&&") : kind === "runIf" ? topLevelTerms(condition, "||") : undefined;
    const runsOnRunner = flags.some(({ name }) =>
      terms?.some((term) => (kind === "skipIf" ? new RegExp(`^!\\s*${literal(name)}$`).test(term) : term === name)),
    );
    const line = lineOf(code, at);
    // A skip used as a value may sit lines below its statement's start, as in a wrapped const.
    const statementLine = kind === "skipValue" ? lineOf(code, from + Math.max(0, code.slice(from).search(/\S/))) : line;
    // A declaration's reason holds only for a name bound there alone, so the skip reads that value.
    const onlyName = names.length === 1 && declared.length === 1 && boundOnceByConst(code, declared[0].name) ? declared[0] : undefined;
    const explained =
      allowedAt(source, lineStarts, line) ||
      allowedAt(source, lineStarts, statementLine) ||
      (onlyName !== undefined && allowedAt(source, lineStarts, lineOf(code, onlyName.value.at)));
    if (!runsOnRunner && !explained) unguarded.push(line);
  }
  return [...new Set(unguarded)];
}

/** Whether a path names a diagnostic spec: a probe written to investigate one problem. */
export function isDiagnosticSpec(file) {
  return DIAGNOSTIC_FILE.test(file);
}

/**
 * What is wrong with a diagnostic spec's expiry on `today` (YYYY-MM-DD), or undefined. It needs a
 * `// EXPIRES: YYYY-MM-DD - <reason>` line whose date has not passed and is at most
 * `MAX_EXPIRY_DAYS` ahead.
 */
export function diagnosticExpiryProblem(source, today) {
  const [, date, reason] = EXPIRY.exec(source) ?? [];
  if (!date || !isReason(reason)) return "has no `// EXPIRES: YYYY-MM-DD - <reason>` line";
  // A date the calendar does not have, such as 2027-02-30, parses but does not read back the same.
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return `has an expiry that is not a date (${date})`;
  if (date < today) return `expired on ${date}: delete it, or renew the date with the reason it is still needed`;
  const latest = new Date(Date.parse(`${today}T00:00:00Z`) + MAX_EXPIRY_DAYS * DAY_MS).toISOString().slice(0, 10);
  if (date > latest) {
    return `expires on ${date}, more than ${MAX_EXPIRY_DAYS} days ahead: set it no later than ${latest}; renewing it later is one line with the reason it is still needed`;
  }
  return undefined;
}

function main() {
  try {
    const listed = execFileSync("git", ["-C", repoRoot, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    const files = testFilesIn(listed.split("\0")).filter((file) => existsSync(path.join(repoRoot, file)));
    const today = new Date().toISOString().slice(0, 10);
    const skips = [];
    const expiries = [];
    for (const file of files) {
      const source = readFileSync(path.join(repoRoot, file), "utf8");
      for (const line of unguardedConditionalSkips(source)) skips.push(`${file}:${line}`);
      const problem = isDiagnosticSpec(file) ? diagnosticExpiryProblem(source, today) : undefined;
      if (problem) expiries.push(`${file} ${problem}`);
    }
    if (skips.length > 0) {
      console.error(
        'A conditional skip must not drop a test on a CI runner unseen. With `flag` declared as process.env.GITHUB_ACTIONS === "true", write skipIf(missing && !flag) ' +
          "or runIf(present || flag) so a runner runs the test, or say why it may skip there with // TEST-QUALITY: allow-ci-skip - <reason>:",
      );
      for (const location of skips) console.error(`- ${location}`);
    }
    if (expiries.length > 0) {
      console.error("A diagnostic spec is temporary and carries an expiry date:");
      for (const problem of expiries) console.error(`- ${problem}`);
    }
    if (skips.length > 0 || expiries.length > 0) process.exit(1);
    const diagnostics = files.filter(isDiagnosticSpec).length;
    console.log(
      `Temporary tests: ${files.length} test files, every conditional skip runs on a CI runner or says why not; ${diagnostics} diagnostic spec${diagnostics === 1 ? "" : "s"}, none expired.`,
    );
  } catch (error) {
    console.error(`Temporary test check could not run: ${error.message}`);
    process.exit(2);
  }
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(scriptPath)) main();
