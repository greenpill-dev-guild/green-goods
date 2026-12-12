#!/usr/bin/env node
// No test mocks the cn class-merge helper (testing.md § Test budget). A mocked cn joins class
// names that the real helper merges, so class assertions behind it can pass on markup nobody sees.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { blankNonCode } from "./shared-mutation-surface.mjs";

const scriptPath = fileURLToPath(import.meta.url);
const repoRoot = path.resolve(path.dirname(scriptPath), "../..");
// The same tracked and new test files check-test-quality.sh discovers, Solidity aside.
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
// A call in code: comments and strings are blanked first, so text that only mentions a mock,
// such as a commented-out call or a fixture string, is not one.
const MOCK_CALL = /(?<![.\w$])vi\s*\.\s*(?:mock|doMock)\s*\(/g;
const CN_MODULE = /(?:^|\/)utils\/styles\/cn(?:\.[cm]?[jt]sx?)?$/;
// blankNonCode keeps the code inside a template's `${...}` as written, quoted strings included,
// so any quoted string still left is blanked here too.
const QUOTED_STRING = /'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g;

function blankCodeAndStrings(source) {
  return blankNonCode(source).replace(QUOTED_STRING, (literal) => " ".repeat(literal.length));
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

/** The 1-based lines of `vi.mock` and `vi.doMock` calls whose module is the cn helper. */
export function cnMockLines(source) {
  const code = blankCodeAndStrings(source);
  const lines = [];
  for (const match of code.matchAll(MOCK_CALL)) {
    const specifier = firstStringArgument(source, match.index + match[0].length);
    if (specifier && CN_MODULE.test(specifier)) lines.push(code.slice(0, match.index).split("\n").length);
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
