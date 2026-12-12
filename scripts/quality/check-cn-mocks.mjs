#!/usr/bin/env node
// No test mocks the cn class-merge helper (testing.md § Test budget). A mocked cn joins class
// names that the real helper merges, so class assertions behind it can pass on markup nobody sees.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(scriptPath), "../..");
// The same tracked and new test files check-test-quality.sh discovers, Solidity aside.
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
// A call in code: comments, strings, template text and regular expressions are blanked first, so
// text that only mentions a mock, such as a commented-out call or a fixture string, is not one.
const MOCK_CALL = /(?<![.\w$])vi\s*\.\s*(?:mock|doMock)\s*\(/g;
const CN_MODULE = /(?:^|\/)utils\/styles\/cn(?:\.[cm]?[jt]sx?)?$/;
// A factory property named cn, as in `{ cn: fake }` or `{ ...actual, cn: fake }`.
const CN_KEY = /(?<![\w$.])cn\s*:/;
// A slash after one of these, or after a keyword below, opens a regular expression, not a division.
const REGEX_AFTER = "(,=:[!&|?{};+-*%<>~^";
const REGEX_AFTER_KEYWORD = /\b(?:return|typeof|case|do|else|in|of|new|delete|void|throw|instanceof|yield|await)\s*$/;

/**
 * The source with everything but code blanked: comments, quoted strings, template text and regular
 * expressions become spaces, line breaks and offsets stay. A template's `${...}` expressions are
 * code and are read the same way, so a comment, string or template nested in one is blanked too.
 */
export function codeOnly(source) {
  const chars = source.split("");
  const blank = (from, to) => {
    for (let at = from; at < to; at += 1) if (chars[at] !== "\n") chars[at] = " ";
  };
  // Past the end of the quoted string or regular expression opening at `start`.
  const literalEnd = (start, close, inClassAware) => {
    let at = start + 1;
    let inClass = false;
    while (at < source.length && source[at] !== "\n") {
      if (source[at] === "\\") at += 1;
      else if (inClassAware && source[at] === "[") inClass = true;
      else if (inClassAware && source[at] === "]") inClass = false;
      else if (source[at] === close && !inClass) return at + 1;
      at += 1;
    }
    return Math.min(at, source.length);
  };
  // Reads code from `start`. Inside a template expression it returns past the closing brace.
  const readCode = (start, inExpression) => {
    let at = start;
    let depth = 0;
    let last = "";
    while (at < source.length) {
      const char = source[at];
      const next = source[at + 1];
      if (char === "/" && next === "/") {
        const end = source.indexOf("\n", at);
        const stop = end < 0 ? source.length : end;
        blank(at, stop);
        at = stop;
      } else if (char === "/" && next === "*") {
        const end = source.indexOf("*/", at + 2);
        const stop = end < 0 ? source.length : end + 2;
        blank(at, stop);
        at = stop;
      } else if (char === '"' || char === "'") {
        const stop = literalEnd(at, char, false);
        blank(at, stop);
        at = stop;
        last = char;
      } else if (char === "`") {
        at = readTemplate(at);
        last = char;
      } else if (
        char === "/" &&
        // A JSX tag's slash, as in `</p>` or `<Chip {...props} />`, is code: read as a regular
        // expression it would blank the bracket after it and stretch the mock call's range.
        !(last === "<" || (last === "}" && next === ">")) &&
        (last === "" || REGEX_AFTER.includes(last) || REGEX_AFTER_KEYWORD.test(source.slice(Math.max(0, at - 16), at)))
      ) {
        const stop = literalEnd(at, "/", true);
        blank(at, stop);
        at = stop;
        last = "/";
      } else {
        if (inExpression && char === "{") depth += 1;
        if (inExpression && char === "}") {
          if (depth === 0) return at + 1;
          depth -= 1;
        }
        if (!/\s/.test(char)) last = char;
        at += 1;
      }
    }
    return at;
  };
  // Blanks a template's text from the backtick at `start`, reads its expressions as code, and
  // returns past the closing backtick.
  const readTemplate = (start) => {
    blank(start, start + 1);
    let at = start + 1;
    while (at < source.length && source[at] !== "`") {
      if (source[at] === "\\") {
        blank(at, at + 2);
        at += 2;
      } else if (source[at] === "$" && source[at + 1] === "{") {
        blank(at, at + 2);
        const close = readCode(at + 2, true);
        blank(close - 1, close);
        at = close;
      } else {
        blank(at, at + 1);
        at += 1;
      }
    }
    blank(at, at + 1);
    return at + 1;
  };
  readCode(0, false);
  return chars.join("");
}

// The string the call's first argument starts with, read from the source at `index`: a module
// path, or the one inside `import("...")`.
function firstStringArgument(source, index) {
  let at = index;
  while (/\s/.test(source[at] ?? "")) at += 1;
  if (source.startsWith("import", at)) {
    at = source.indexOf("(", at) + 1;
    while (/\s/.test(source[at] ?? "")) at += 1;
  }
  const quote = source[at];
  if (!quote || !"\"'`".includes(quote)) return undefined;
  const end = source.indexOf(quote, at + 1);
  return end < 0 ? undefined : source.slice(at + 1, end);
}

/** The test files among repository paths, as check-test-quality.sh finds them (Solidity aside). */
export function testFilesIn(paths) {
  return [...new Set(paths)].filter((file) => TEST_FILE.test(file)).sort();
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

/**
 * The 1-based lines of `vi.mock` and `vi.doMock` calls that fake the cn helper: its own module, or
 * any module whose factory defines a `cn` key, such as a barrel that re-exports it.
 */
export function cnMockLines(source) {
  const code = codeOnly(source);
  const lines = [];
  for (const match of code.matchAll(MOCK_CALL)) {
    const open = match.index + match[0].length - 1;
    const specifier = firstStringArgument(source, open + 1);
    const call = code.slice(open, pastClosingBracket(code, open));
    if ((specifier && CN_MODULE.test(specifier)) || CN_KEY.test(call)) {
      lines.push(code.slice(0, match.index).split("\n").length);
    }
  }
  return lines;
}

function main() {
  try {
    const listed = execFileSync("git", ["-C", repoRoot, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    const files = testFilesIn(listed.split("\0")).filter((file) => existsSync(path.join(repoRoot, file)));
    const found = files.flatMap((file) =>
      cnMockLines(readFileSync(path.join(repoRoot, file), "utf8")).map((line) => `${file}:${line}`),
    );
    if (found.length > 0) {
      console.error("Tests use the real cn class-merge helper; these mock it:");
      for (const location of found) console.error(`- ${location}`);
      process.exit(1);
    }
    console.log(`cn mocks: ${files.length} test files, none mocks the class-merge helper.`);
  } catch (error) {
    console.error(`cn mock check could not run: ${error.message}`);
    process.exit(2);
  }
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(scriptPath)) main();
