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

// Whether `name` is bound exactly once in the file, by a plain `const`. A second declaration, a
// destructured one, or a parameter of that name could be the binding a condition reads instead, and
// `let` or `var` can be reassigned, so none of those is taken for the flag.
function boundOnceByConst(code, name) {
  const word = literal(name);
  const declarations = [...code.matchAll(new RegExp(`(?<![.\\w$])(const|let|var)\\s+${word}(?![\\w$])`, "g"))];
  if (declarations.length !== 1 || declarations[0][1] !== "const") return false;
  const destructured = new RegExp(`(?<![.\\w$])(?:const|let|var)\\s*[{[][^=;]*(?<![.\\w$])${word}(?![\\w$])[^=;]*[}\\]]\\s*=`);
  const parameter = new RegExp(
    `(?<![.\\w$])${word}\\s*=>|\\(([^()]*,)?\\s*(?:\\.\\.\\.)?${word}\\s*(?:=[^,()]*)?(,[^()]*)?\\)\\s*(?:=>|\\{)|catch\\s*\\(\\s*${word}\\s*\\)`,
  );
  return !destructured.test(code) && !parameter.test(code);
}

// The condition's terms around its outermost `operator` ("&&" or "||"), or undefined when it is not
// such a chain: a conditional or a comma at the top level, a function (always truthy), or for "&&"
// an "||" there, which binds looser.
function topLevelTerms(condition, operator) {
  if (condition.includes("=>")) return undefined;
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
    } else if (depth === 0 && (char === "?" || char === "," || (operator === "&&" && pair === "||"))) return undefined;
  }
  terms.push(condition.slice(start).trim());
  return terms;
}

// A reason given in a comment on the line at `line` (1-based) or the one above it. Marker text
// inside a string is not one: a comment opens after an even number of each quote on its line.
function allowedAt(lines, line) {
  return [line, line - 1].some((at) => {
    const text = lines[at - 1] ?? "";
    const match = ALLOWANCE.exec(text);
    if (!match || !isReason(match[1])) return false;
    const before = text.slice(0, match.index);
    return ['"', "'", "`"].every((quote) => before.split(quote).length % 2 === 1);
  });
}

/**
 * The 1-based lines of conditional skips that could drop a test on a CI runner without saying so.
 * `flag` below is a name declared as `process.env.GITHUB_ACTIONS === "true"` (or `CI`). A `skipIf`
 * passes when its condition is an `&&` chain with `!flag` as a whole term: on a runner that is
 * false, so the test runs and a missing tool fails it. A `runIf` has the opposite sense and passes
 * when its condition is an `||` chain with `flag` as a whole term, which is true on a runner. The
 * flag nested in brackets, compared, or negated the other way certifies nothing, and neither does
 * a name the file binds more than once or not by a plain `const`. `describe.skip` used as a value
 * has no such form. Any other conditional skip needs a
 * `TEST-QUALITY: allow-ci-skip - <reason>` comment on its line, the line above, or the declaration
 * of a name its condition reads.
 */
export function unguardedConditionalSkips(source) {
  const code = codeOnly(source);
  const lines = source.split("\n");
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
    const declared = [...new Set(condition.match(IDENTIFIER) ?? [])]
      .map((name) => ({ name, value: declaredValue(code, name) }))
      .filter(({ value }) => value);
    const flags = declared.filter(
      ({ name, value }) => RUNNER_FLAG.test(source.slice(value.start, value.end)) && boundOnceByConst(code, name),
    );
    // skipIf(a && !flag) is false on a runner; runIf(a || flag) is true there. Either way it runs.
    const terms = kind === "skipIf" ? topLevelTerms(condition, "&&") : kind === "runIf" ? topLevelTerms(condition, "||") : undefined;
    const runsOnRunner = flags.some(({ name }) =>
      terms?.some((term) => (kind === "skipIf" ? new RegExp(`^!\\s*${literal(name)}$`).test(term) : term === name)),
    );
    const line = lineOf(code, at);
    const explained = allowedAt(lines, line) || declared.some(({ value }) => allowedAt(lines, lineOf(code, value.at)));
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
 * `// EXPIRES: YYYY-MM-DD - <reason>` line whose date has not passed.
 */
export function diagnosticExpiryProblem(source, today) {
  const [, date, reason] = EXPIRY.exec(source) ?? [];
  if (!date || !isReason(reason)) return "has no `// EXPIRES: YYYY-MM-DD - <reason>` line";
  // A date the calendar does not have, such as 2027-02-30, parses but does not read back the same.
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return `has an expiry that is not a date (${date})`;
  if (date < today) return `expired on ${date}: delete it, or renew the date with the reason it is still needed`;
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
