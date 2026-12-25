#!/usr/bin/env node
// A new test file with three cases or fewer needs a stated reason (testing.md § Test budget): add
// cases to the file that already covers the subject, and open a new file only for a new subject or
// a different environment. A case in a new file whose every assertion is `toHaveClass` needs one
// too: class names prove styling, not what the user sees or can do.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parseBaseArgs, resolveGitBase, runGit } from "../lib/git-guardrails.mjs";
import { blankNonCode } from "./shared-mutation-surface.mjs";

const scriptPath = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(scriptPath), "../..");
const testPath = /\.test\.[cm]?[jt]sx?$/;
// The marker opens a comment line, and its reason is the rest of that line.
const ALLOWANCE =
  /^[ \t]*(?:\/\/+|\/\*+|\*)[ \t]*TEST-QUALITY:[ \t]*allow-small-test-file[ \t]+-[ \t]+(.*?)[ \t]*(?:\*\/)?[ \t]*$/gm;
// A reason says why in words: a template such as <reason>, a lone word, or a TODO is not one.
const TEMPLATE_REASON = /^<[^>]*>$/;
const DEFERRED_REASON = /^(?:todo|tbd|fixme)\b/i;
const TWO_WORDS = /[A-Za-z]{2,}[^A-Za-z]+[A-Za-z]{2,}/;
export const MINIMUM_NEW_FILE_CASES = 4;

// `it(`/`test(` with modifiers, but not a method such as `pattern.test(`.
const CASE_CALL = /(?<![.\w$])(?:it|test)(?:\s*\.\s*(?:only|skip|todo|concurrent|sequential|fails))*\s*(?:\(|\.\s*(?:skipIf|runIf)\s*\()/g;
const TABLE_CALL = /(?<![.\w$])(?:it|test|describe)(?:\s*\.\s*(?:only|skip|concurrent|sequential|fails))*\s*\.\s*(?:each|for)\s*(\(|`)/g;

// Rows of the inline array literal that opens at `start`, or undefined when there is none.
function inlineRows(code, start) {
  let index = start;
  while (/\s/.test(code[index] ?? "")) index += 1;
  if (code[index] !== "[") return undefined;
  let depth = 0;
  let rows = 0;
  let sawValue = false;
  for (; index < code.length; index += 1) {
    const char = code[index];
    if ("[({".includes(char)) {
      depth += 1;
      if (depth > 1) sawValue = true;
      continue;
    }
    if ("])}".includes(char)) {
      depth -= 1;
      if (depth === 0) return rows + (sawValue ? 1 : 0);
      continue;
    }
    if (depth === 1 && char === ",") {
      if (sawValue) rows += 1;
      sawValue = false;
    } else if (depth >= 1 && !/\s/.test(char)) {
      sawValue = true;
    }
  }
  return undefined;
}

/**
 * The cases a test file declares: one per `it`/`test` call, and one per row of an `.each`/`.for`
 * table. A table whose rows are not written inline counts as the minimum, since its size is unknown.
 */
export function countTestCases(source) {
  const code = blankNonCode(source, { jsx: true });
  let cases = [...code.matchAll(CASE_CALL)].length;
  for (const match of code.matchAll(TABLE_CALL)) {
    const opener = match.index + match[0].length;
    if (match[1] === "`") {
      const end = code.indexOf("`", opener);
      const body = code.slice(opener, end === -1 ? code.length : end);
      cases += body.split("\n").filter((line) => line.includes("${")).length;
    } else {
      cases += inlineRows(code, opener) ?? MINIMUM_NEW_FILE_CASES;
    }
  }
  return cases;
}

/** Whether an allowance comment's reason says why in words. */
export function isReason(reason) {
  const text = reason.trim();
  return !TEMPLATE_REASON.test(text) && !DEFERRED_REASON.test(text) && TWO_WORDS.test(text);
}

export function hasSmallTestFileAllowance(source) {
  return [...source.matchAll(ALLOWANCE)].some(([, reason]) => isReason(reason));
}

// A case keeps its class-only assertions when a comment inside it gives a reason, held to the same
// rules as the small-file reason.
const CLASS_ONLY_ALLOWANCE = /TEST-QUALITY:[ \t]*allow-class-only[ \t]+-[ \t]+(.*?)[ \t]*(?:\*\/)?[ \t]*$/gm;
const hasClassOnlyAllowance = (text) => [...text.matchAll(CLASS_ONLY_ALLOWANCE)].some(([, reason]) => isReason(reason));
const EXPECT_CALL = /(?<![.\w$])expect(?:\s*\.\s*soft)?\s*\(/g;
// The matcher chained on an `expect(...)` call, past `.not`, `.resolves` or `.rejects`.
const CHAINED_MATCHER = /^\s*(?:\.\s*(?:not|resolves|rejects)\s*)*\.\s*(to[A-Z]\w*)\s*\(/;

// The index of the bracket that closes the one at `open`, or the end of the code.
function closingBracket(code, open) {
  let depth = 0;
  for (let index = open; index < code.length; index += 1) {
    if ("([{".includes(code[index])) depth += 1;
    else if (")]}".includes(code[index]) && --depth === 0) return index;
  }
  return code.length;
}

// The matchers asserted in code[start, end): only the one chained on each `expect(...)`, so a
// method inside an argument, such as `toHaveClass(name.toLowerCase())`, is not a matcher.
function assertionMatchers(code, start, end) {
  const names = [];
  for (const match of code.slice(start, end).matchAll(EXPECT_CALL)) {
    const close = closingBracket(code, start + match.index + match[0].length - 1);
    const chained = code.slice(close + 1, end).match(CHAINED_MATCHER);
    if (chained) names.push(chained[1]);
  }
  return names;
}

/**
 * The 1-based lines of cases whose assertions are all `toHaveClass`. A case marks a deliberate
 * one with `// TEST-QUALITY: allow-class-only - <reason>` inside its body.
 */
export function classOnlyCases(source) {
  const code = blankNonCode(source, { jsx: true });
  const lines = [];
  // Each case's own call: `it(name, fn)`, the call after `it.skipIf(cond)`, and the call after an
  // `it.each`/`test.for` table, which runs one case per row from one callback.
  const calls = [];
  for (const match of code.matchAll(CASE_CALL)) {
    const open = match.index + match[0].length - 1;
    const conditional = /(?:skipIf|runIf)\s*\($/.test(match[0]);
    calls.push({ index: match.index, open: conditional ? code.indexOf("(", closingBracket(code, open) + 1) : open });
  }
  for (const match of code.matchAll(TABLE_CALL)) {
    if (match[0].startsWith("describe")) continue;
    const opener = match.index + match[0].length;
    const tableEnd = match[1] === "`" ? code.indexOf("`", opener) : closingBracket(code, opener - 1);
    calls.push({ index: match.index, open: tableEnd < 0 ? -1 : code.indexOf("(", tableEnd + 1) });
  }
  for (const { index, open } of calls.sort((left, right) => left.index - right.index)) {
    if (open < 0) continue;
    const end = closingBracket(code, open);
    const matchers = assertionMatchers(code, open, end);
    const classOnly = matchers.length > 0 && matchers.every((name) => name === "toHaveClass");
    if (classOnly && !hasClassOnlyAllowance(source.slice(open, end))) {
      // Counted in the source: blankNonCode keeps offsets but can drop a line break, as after an
      // apostrophe in JSX text, which it reads as an unclosed string.
      lines.push(source.slice(0, index).split("\n").length);
    }
  }
  return lines;
}

/** The new test files among `files` with cases that assert only class names, by line. */
export function classOnlyNewTestCases(files, readSource) {
  return files
    .filter((file) => testPath.test(file))
    .flatMap((file) => classOnlyCases(readSource(file)).map((line) => ({ file, line })));
}

/** The new test files among `files` that declare too few cases and give no reason. */
export function smallNewTestFiles(files, readSource) {
  return files
    .filter((file) => testPath.test(file))
    .flatMap((file) => {
      const source = readSource(file);
      const cases = countTestCases(source);
      return cases < MINIMUM_NEW_FILE_CASES && !hasSmallTestFileAllowance(source) ? [{ file, cases }] : [];
    });
}

function namesFrom(output) {
  return output.split(/\r?\n/).filter(Boolean);
}

function main() {
  try {
    const args = parseBaseArgs(process.argv.slice(2));
    const base = resolveGitBase({ repoRoot, explicitBase: args.base });
    const added = new Set([
      ...(base ? namesFrom(runGit(repoRoot, ["diff", "--name-only", "--diff-filter=A", `${base}...HEAD`]).stdout) : []),
      ...namesFrom(runGit(repoRoot, ["diff", "--name-only", "--diff-filter=A", "HEAD"]).stdout),
      ...namesFrom(runGit(repoRoot, ["ls-files", "--others", "--exclude-standard"]).stdout),
    ]);
    const candidates = [...added].filter((file) => testPath.test(file) && existsSync(path.join(repoRoot, file))).sort();
    const readSource = (file) => readFileSync(path.join(repoRoot, file), "utf8");
    const failures = smallNewTestFiles(candidates, readSource);
    if (failures.length > 0) {
      console.error(
        `A new test file needs at least ${MINIMUM_NEW_FILE_CASES} cases, or a TEST-QUALITY: allow-small-test-file - reason comment ` +
          "saying why its cases cannot join the file that already covers the subject:",
      );
      for (const { file, cases } of failures) console.error(`- ${file} (${cases} case${cases === 1 ? "" : "s"})`);
    }
    const classOnly = classOnlyNewTestCases(candidates, readSource);
    if (classOnly.length > 0) {
      console.error(
        "A case in a new test file asserts only class names, which proves styling, not behavior. Assert what " +
          "the user sees or can do, or add // TEST-QUALITY: allow-class-only - <reason> inside the case:",
      );
      for (const { file, line } of classOnly) console.error(`- ${file}:${line}`);
    }
    if (failures.length > 0 || classOnly.length > 0) process.exit(1);
    console.log(`New test files: ${candidates.length}, none too small or class-only without a reason.`);
  } catch (error) {
    console.error(`Small test file check could not run: ${error.message}`);
    process.exit(2);
  }
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(scriptPath)) main();
